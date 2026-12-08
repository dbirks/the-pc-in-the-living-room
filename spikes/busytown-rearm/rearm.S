/*
 * rearm.S — REARM.COM: a guest-side re-arm for the js-dos mouse limiter that
 * keeps the game's own INT 74h handler.  Original work, 0BSD.
 *
 * THE GATE (js-dos 8.5.4 → js-dos/emulators@v8.5.3, native/jsdos/jsdos-mouse.cpp
 * — the mouse device the wasm actually compiles; read it, not src/ints/mouse.cpp)
 *
 *   :331  if (!mouse.timer_in_progress) {          <- Mouse_AddEvent
 *   :332      mouse.timer_in_progress = true;
 *   :333      PIC_AddEvent(MOUSE_Limit_Events,MOUSE_DELAY);
 *   :334      PIC_ActivateIRQ(MOUSE_IRQ);
 *   :335  }                                        <- while this bool is set the
 *       driver queues events and never touches the PIC: the mouse interrupt is
 *       dead with a full queue, and spikes/busytown-irq12 measured exactly that
 *       shape (masks clear, ISR clear, 3 INT 74h entries per session).
 *   :307  MOUSE_Limit_Events clears it, :793 Mouse_AfterNewVideoMode clears it
 *       plus PIC_RemoveEvents(MOUSE_Limit_Events) (794), :1305 MOUSE_Init clears
 *       it.  Those are ALL the writes of `false` in the file.
 *
 * GUEST-VISIBLE WAYS TO CLEAR IT, from the same source
 *
 *   INT 33h /00h  → :853 Mouse_ResetHardware (:729 unmask IRQ12) then falls
 *                   through to /21h → Mouse_Reset(:816) → :818
 *                   Mouse_AfterNewVideoMode(false).  Clears the flag AND zeroes
 *                   mouse.sub_mask (:844) and recentres the pointer (:834) —
 *                   i.e. it erases the game's /0Ch registration.  This is the
 *                   lever spikes/busytown-irq12 called unshippable.
 *   INT 33h /21h  → the same Mouse_Reset without the IRQ12 unmask.
 *   INT 10h AX=00nn → int10.cpp:54-57 `Mouse_BeforeNewVideoMode(true);
 *                   INT10_SetVideoMode(reg_al); Mouse_AfterNewVideoMode(true);`
 *                   — clears the flag but reprograms CRTC/VGC and clears the
 *                   screen, i.e. it erases the game's picture.
 *   INT 10h AH=11, AL=10..1F, AL *unhandled* → int10.cpp:209
 *                   `if ((reg_al&0xf0)==0x10) Mouse_BeforeNewVideoMode(false);`
 *                   then the switch falls to :316 `default: LOG_ERROR(...)` and
 *                   int10.cpp:318 `if ((reg_al&0xf0)==0x10)
 *                   Mouse_AfterNewVideoMode(false);`.  AL=15 is not one of the
 *                   implemented cases (00,10,01,11,02,12,03,13,04,14,20,21,22,
 *                   23,24,30), so the call does nothing to the font, nothing to
 *                   CRTC, nothing to video memory — and it still runs the whole
 *                   of Mouse_AfterNewVideoMode, which is the only thing in the
 *                   file that clears the stuck flag *and* leaves mouse.sub_mask,
 *                   mouse.sub_seg, mouse.sub_ofs and mouse.col/row alone.
 *
 * **INT 10h AX=1115 is the clearing call this TSR uses.**  AfterNewVideoMode
 * does have three side effects worth restoring, and this program restores all
 * of them from a snapshot taken immediately before the clear:
 *
 *   :795  mouse.events = 0                 (the queued events are lost — the
 *                                           reason the gate waits for a window
 *                                           in which no dispatch happened, so
 *                                           what we drop is a queue that was
 *                                           never going to be serviced)
 *   :788  min_x/max_x/min_y/max_y := the mode's full range   → re-apply /07h,/08h
 *   :799  doubleSpeedThreshold := 64                          → re-apply /1Ah
 *                                           (read back first with /1Bh)
 *
 * WHAT IT DOES NOT DO: no printing from the INT 33h hook (spikes/busytown-irq12
 * §3 bug 1: a TSR that prints from there left the title stuck at text mode under
 * its own green text), no hook on INT 08h (that spike measured this title will
 * not boot with one), every chain `%cs`-qualified, and DS/ES restored from the
 * frame, not from a register we clobbered — the last three TSRs in this repo died
 * on exactly that.
 *
 * THE GATE: re-arm only when (a) we have personally witnessed the game's /0Ch,
 * (b) at least N driver calls have passed since the last check, (c) INT 74h has
 * been silent for a whole window, (d) G calls have passed since the last arm,
 * (e) no button is currently reported down (so a press the game already saw is
 * never split from its release by the queue flush).  While the mouse answers,
 * dispatches keep happening and this thing does nothing at all.
 *
 * Lines on stdout (prefix PICR so spikes/busytown-irq12's reader picks them up):
 *   PICR installed win=.. gap=.. max=.. clear=INT10-1115|INT33-00 vec=.. indos=..
 *   PICR a=AAAA c=CCCC s=SSSS 74=NNNN 33=NNNN h=SSSS:OOOO m=MMMM k=KKKK t=TTTT   (text mode, every D ticks)
 *   PICR a=AAAA c=CCCC 74=NNNN h=SSSS:OOOO m=MMMM                                 (graphics, at most M)
 *
 * Command tail:  Z X P Q  N<nnn> G<nnn> D<nnn> M<nn>
 */

        .code16
        .text
        .globl _start

/* The frame our INT 33h hook leaves: pushfw then nine pushes, ES last.  These
 * are the offsets spikes/busytown-int33log validated against m33tst.com (its
 * census is the one this repo believes); spikes/busytown-irq12's PIC7 census is
 * off by one word and reads F_FLAG — see that spike's README §3.             */
        .equ F_ES,    0
        .equ F_DS,    2
        .equ F_BP,    4
        .equ F_DI,    6
        .equ F_SI,    8
        .equ F_DX,   10
        .equ F_CX,   12
        .equ F_BX,   14
        .equ F_AX,   16
        .equ F_FLAG, 18
        .equ F_IP,   20
        .equ F_CS,   22

        .equ FLAG_Z, 1                        /* clear with INT 33h /00h        */
        .equ FLAG_X, 2                        /* require the position to change  */
        .equ FLAG_P, 4                        /* print even when InDOS is set   */
        .equ FLAG_Q, 8                        /* no printing at all             */
        .equ FLAG_A, 16                       /* dump from the tick hook in any */
                                              /* mode: the only way to see the  */
                                              /* counters when INT 74h is dead  */

        .equ WIN_DEFAULT,  16                 /* driver calls per window        */
        .equ GAP_DEFAULT,  64                 /* driver calls between arms      */
        .equ DUMP_DEFAULT, 32                 /* ticks between text dumps       */
        .equ MAX_DEFAULT,  3                  /* graphics-mode dump lines       */
        .equ REC_LEN, l_rec_end - picr_line    /* one telemetry record          */

_start:
/* --- command tail --------------------------------------------------------- */
        movw    $0, g_flags
        movw    $WIN_DEFAULT, %ax
        movw    %ax, g_win
        movw    $GAP_DEFAULT, %ax
        movw    %ax, g_gap
        movw    $DUMP_DEFAULT, %ax
        movw    %ax, g_dump
        movw    $MAX_DEFAULT, %ax
        movw    %ax, g_max
        movb    0x80, %al
        andw    $0x00ff, %ax
        movw    %ax, g_tail_len
        xorb    %bh, %bh
        xorb    %bl, %bl
tail_loop:
        cmpw    g_tail_len, %bx
        jae     tail_done
        incw    %bx
        movb    0x80(%bx), %al
        cmpb    $0x5A, %al                    /* 'Z'                            */
        je      set_z
        cmpb    $0x46, %al                    /* 'F' = z, kept from the drafts  */
        je      set_z
        cmpb    $0x58, %al                    /* 'X'                            */
        je      set_x
        cmpb    $0x50, %al                    /* 'P'                            */
        je      set_p
        cmpb    $0x51, %al                    /* 'Q'                            */
        je      set_q
        cmpb    $0x4E, %al                    /* 'N'nnn                         */
        je      num_win
        cmpb    $0x47, %al                    /* 'G'nnn                         */
        je      num_gap
        cmpb    $0x44, %al                    /* 'D'nnn                         */
        je      num_dump
        cmpb    $0x4D, %al                    /* 'M'nn                          */
        je      num_max
        cmpb    $0x41, %al                    /* 'A'                            */
        je      set_a
        cmpb    $0x54, %al                    /* 'T'nnn  tick-dump line cap     */
        je      num_tmax
        cmpb    $0x57, %al                    /* 'W'nnn  file record every nnn  */
        je      num_wfile
        jmp     tail_loop
set_z:
        orb     $FLAG_Z, g_flags
        jmp     tail_loop
set_x:
        orb     $FLAG_X, g_flags
        jmp     tail_loop
set_p:
        orb     $FLAG_P, g_flags
        jmp     tail_loop
set_q:
        orb     $FLAG_Q, g_flags
        jmp     tail_loop
num_win:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_win
        jmp     tail_loop
num_gap:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_gap
        jmp     tail_loop
num_dump:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_dump
        jmp     tail_loop
num_max:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_max
        jmp     tail_loop
set_a:
        orb     $FLAG_A, g_flags
        jmp     tail_loop
num_tmax:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_text_max
        jmp     tail_loop
num_wfile:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_filevery
        jmp     tail_loop

/* --- state at install time ------------------------------------------------ */
tail_done:
        movb    $0x35, %ah                    /* INT 33h                        */
        movb    $0x33, %al
        int     $0x21
        movw    %bx, g_old33
        movw    %es, g_old33+2
        movb    $0x35, %ah                    /* INT 74h                        */
        movb    $0x74, %al
        int     $0x21
        movw    %bx, g_old74
        movw    %es, g_old74+2
        movb    $0x35, %ah                    /* INT 1Ch                        */
        movb    $0x1c, %al
        int     $0x21
        movw    %bx, g_old1c
        movw    %es, g_old1c+2
        movb    $0x34, %ah                    /* InDOS, so a dump can ask DOS   */
        int     $0x21
        movw    %bx, g_indos
        movw    %es, g_indos+2

        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        call    tick_now
        call    snap_pos                      /* seed the position we restore   */
        call    snap_range
        call    snap_sens
        call    vmode
        popw    %ds

        cmpw    $0, g_filevery                /* W: C:\RARM.TXT, the telemetry   */
        je      no_open                       /* channel that costs the game    */
        pushw   %ds                           /* nothing at all — the in-game   */
        movw    %cs, %ax                      /* picture stays the picture      */
        movw    %ax, %ds                       /* because nothing is painted on */
        movw    $0x3c00, %ax                   /* it, and the harness reads the */
        xorw    %cx, %cx                       /* file back through            */
        movw    $fname, %dx                    /* ci.fsReadFile('c/rarm.txt')   */
        int     $0x21
        jc      open_bad
        movw    %ax, g_fhandle
        movw    $1, g_fileok
        movw    %ax, %es                       /* one record at once: an empty   */
        call    fill_long                      /* file means the create failed,  */
        movw    g_fhandle, %bx                 /* one record means the hook is   */
        movw    $REC_LEN, %cx                  /* just not being entered         */
        movw    $picr_line, %dx
        movb    $0x40, %ah
        int     $0x21
open_bad:
        popw    %ds
no_open:

        movb    $0x25, %ah                    /* h33 on INT 33h — the engine of */
        movb    $0x33, %al                    /* this TSR: both the witness and */
        movw    $h33, %dx                     /* the clock, because this title  */
        int     $0x21                         /* does not tick INT 1Ch (§1C)    */
        movb    $0x25, %ah                    /* h74 on INT 74h — the liveness  */
        movb    $0x74, %al                    /* probe and the only in-game dump */
        movw    $h74, %dx
        int     $0x21
        movb    $0x25, %ah                    /* h1c on INT 1Ch — text-mode dump */
        movb    $0x1c, %al
        movw    $h1c, %dx
        int     $0x21
        movw    g_max, %ax                    /* the graphics budget, in lines  */
        movw    %ax, g_74lines

/* --- banner, then go resident -------------------------------------------- */
        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movw    g_old33+2, %ax
        movw    $l_33, %di
        call    puthex
        movw    g_old33, %ax
        movw    $l_33+5, %di
        call    puthex
        movw    g_indos+2, %ax
        movw    $l_in, %di
        call    puthex
        movw    g_indos, %ax
        movw    $l_in+5, %di
        call    puthex
        movw    g_win, %ax
        movw    $l_win, %di
        call    puthex
        movw    g_gap, %ax
        movw    $l_gap, %di
        call    puthex
        testb   $FLAG_Z, g_flags
        jz      bn_10
        movw    $l_z, %si
        jmp     bn_done
bn_10:
        movw    $l_10, %si
bn_done:
        movw    $l_clr, %di
        movw    $10, %cx
        cld
        rep movsb                             /* 10 bytes: a movw would write 2 */
        movb    g_mode, %al
        movw    $l_md, %di
        call    puthex2
        movb    $0x09, %ah
        movw    $line_head, %dx
        int     $0x21
        popw    %ds

        movb    $0x31, %ah                    /* stay resident, all of it       */
        xorb    %al, %al
        movw    $((_end - _start + 0x100 + 15) / 16), %dx
        int     $0x21
        jnc     gone
        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        movb    $0x09, %ah
        movw    $msg_fail, %dx
        int     $0x21
        popw    %ds
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
gone:
        ret

/* --- read_number: decimal digits after the letter, DX = value ------------- */
read_number:
        xorw    %dx, %dx
rn_loop:
        cmpw    g_tail_len, %bx
        jae     rn_done
        incw    %bx
        movb    0x80(%bx), %al
        subb    $0x30, %al
        cmpb    $0x09, %al
        ja      rn_done
        andw    $0x00ff, %ax
        pushw   %ax
        movw    %dx, %cx
        shlw    $3, %dx
        shlw    $1, %cx
        addw    %cx, %dx
        popw    %ax
        addw    %ax, %dx
        jmp     rn_loop
rn_done:
        ret

        .macro  SAVEALL
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        pushw   %ds
        pushw   %es
        .endm
        .macro  RESTOREALL
        popw    %es
        popw    %ds
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        .endm

/* --- h74: the liveness probe; also the only place a line may be painted ---- */
/* spikes/busytown-native proved Busytown reaches its map and opens a location
 * behind an INT 74h hook that prints, so this is a safe context — but a dump
 * line IS painted at the text cursor, which is why the graphics-mode line is
 * 46 characters (≈2 % of a 640x480 picture) and the default cap is 3.        */
h74:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_74
        testb   $FLAG_Q, g_flags
        jnz     h74_out
        cmpw    $0, g_74lines                 /* countdown, M lines in game     */
        je      h74_out
        cmpw    $0, g_arms                    /* the first dispatch always speaks */
        jne     h74_gate                      /* (the TSR is alive and it says so) */
        cmpw    $0x0001, g_74
        jne     h74_out
h74_gate:
        call    vmode
        movb    g_mode, %al                   /* text mode: the tick hook owns  */
        cmpb    $0x03, %al                    /* the talking there, and a dump  */
        jbe     h74_out                       /* in text mode costs nothing     */
        cmpb    $0x07, %al
        je      h74_out
        call    indos_idle                    /* DOS busy? keep the line budget */
        jnc     h74_pr                        /* and try the next dispatch      */
        jmp     h74_out
h74_pr:
        decw    g_74lines
        testb   $FLAG_A, g_flags              /* same one-row rule, A only      */
        jz      h74_fill
        call    home_cursor
h74_fill:
        call    fill_short
        movb    $0x09, %ah
        movw    $picg_line, %dx
        int     $0x21
h74_out:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old74

/* --- h33: the witness, the clock, and the hand that re-arms ---------------- */
h33:
        pushfw
        SAVEALL
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        cmpw    $0, g_busy                    /* our own /03h,/04h,/07h,/14h... */
        jne     h33_chain                     /* pass straight through: we are  */
        movw    $1, g_busy                    /* already inside, and the census */
        movw    F_AX(%bp), %ax                /* must not count our own traffic */
        incw    g_33
        cmpw    $0x000c, %ax                  /* witness the game's handler     */
        je      seen_0c
        cmpw    $0x0014, %ax                  /* and any exchange of it         */
        je      seen_14
        jmp     checked
seen_0c:
        movw    F_ES(%bp), %ax
        movw    %ax, g_rseg
        movw    F_DX(%bp), %ax
        movw    %ax, g_rofs
        movw    F_CX(%bp), %ax
        movw    %ax, g_rmask
        incw    g_n0c
        jmp     checked
seen_14:
        movw    F_ES(%bp), %ax
        movw    %ax, g_rseg
        movw    F_DX(%bp), %ax
        movw    %ax, g_rofs
        movw    F_CX(%bp), %ax
        movw    %ax, g_rmask
        incw    g_n14
checked:
        call    vmode
        call    check_arm
        call    file_check
        movw    $0, g_busy
h33_chain:
        RESTOREALL                            /* the caller's DS/ES come back    */
        popfw
        ljmp    *%cs:g_old33

/* --- h1c: text-mode dump only (§1C: this title stops the BIOS tick) -------- */
h1c:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        cmpw    $0, g_busy
        jne     h1c_chain
        movw    $1, g_busy
        incw    g_ticks
        call    tick_now
        call    vmode
        testb   $FLAG_Q, g_flags
        jnz     h1c_busy_done
        movb    g_mode, %al                   /* text modes 0..3 and 7 print by */
        cmpb    $0x03, %al                    /* default; graphics only under A, */
        jbe     h1c_idle                      /* where the line lands on the    */
        cmpb    $0x07, %al                    /* game's own picture and is       */
        je      h1c_idle                      /* measured as picture change      */
        testb   $FLAG_A, g_flags
        jz      h1c_busy_done
h1c_idle:
        call    indos_idle                    /* a DOS write from here must not */
        jc      h1c_dump                      /* land inside someone's call     */
        jmp     h1c_busy_done
h1c_dump:
        testb   $FLAG_A, g_flags              /* the diagnostic channel paints  */
        jz      hd_nohome                     /* over one fixed row on purpose, */
        movb    g_mode, %al                   /* so eight dumps cost one row of */
        cmpb    $0x03, %al                    /* the picture and not eight      */
        jbe     hd_nohome
        cmpb    $0x07, %al
        je      hd_nohome
        call    home_cursor
hd_nohome:
        cmpw    $0, g_text_max
        je      h1c_busy_done
        movw    g_ticks, %ax
        subw    g_last_dump, %ax
        cmpw    g_dump, %ax
        jb      h1c_busy_done
        movw    g_ticks, %ax
        movw    %ax, g_last_dump
        decw    g_text_max
        incw    g_1clines
        call    fill_long
        movb    $0x09, %ah
        movw    $picr_line, %dx
        int     $0x21
h1c_busy_done:
        movw    $0, g_busy
h1c_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old1c

/* --- check_arm: the gate; DS = CS, g_busy set, IF clear ------------------- */
check_arm:
        cmpw    $0, g_rseg                    /* nothing witnessed → nothing to */
        je      ca_out                        /* protect: this TSR stays out    */
        movw    g_33, %ax
        subw    g_lastcheck, %ax
        cmpw    g_win, %ax
        jb      ca_out                        /* window not full                */
        movw    g_33, %ax
        movw    %ax, g_lastcheck
        movw    g_74, %ax
        cmpw    g_last74, %ax
        jne     ca_alive
        jmp     ca_silent
ca_alive:
        movw    g_74, %ax                     /* the interrupt spoke: the mouse */
        movw    %ax, g_last74                 /* is alive, hands off            */
        jmp     ca_out
ca_silent:
        movw    g_33, %ax
        subw    g_lastarm, %ax
        cmpw    g_gap, %ax
        jb      ca_out                        /* gap too short: don't thrash    */
        call    snap_pos                      /* buttons must be up ...         */
        cmpw    $0, g_btn
        jne     ca_skip
        testb   $FLAG_X, g_flags              /* ... and, under X, the position */
        jz      do_arm                        /* must have moved since the last */
        movw    g_x, %ax                      /* sample, i.e. the host pointer  */
        cmpw    g_sx, %ax                     /* is live and we are not fixing  */
        jne     do_arm                        /* an idle screen                 */
        movw    g_y, %ax
        cmpw    g_sy, %ax
        je      ca_skip
do_arm:
        call    rearm
        jmp     ca_out
ca_skip:
        incw    g_skips
ca_out:
        ret

/* --- rearm: snapshot, clear, restore; DS = CS, IF clear, no DOS ----------- */
rearm:
/* 1. /14h with the values we believe, which is a read AND a refresh: the
 *    driver answers with what it actually holds (CX mask, DX ofs, ES seg) and
 *    we never leave it unregistered, not even for one instruction.           */
        call    set_handler                   /* installs g_r*, returns old     */
        movw    %cx, g_ox
        movw    %dx, g_oo
        pushw   %es
        popw    %ax
        movw    %ax, g_os
        cmpw    g_rseg, %ax
        jne     re_mis
        movw    g_rofs, %bx
        cmpw    %bx, g_oo
        jne     re_mis
        movw    g_rmask, %bx
        cmpw    %bx, g_ox
        jne     re_mis
        jmp     re_snap
re_mis:
        incw    g_mismatch                    /* the game moved it behind our   */
        testw   %ax, %ax                      /* back, but only if what came    */
        jz      re_snap                       /* back is a registration, and    */
        cmpw    $0x6362, %ax                  /* then install that instead of   */
        je      re_snap                       /* what we guessed                */
        cmpw    $0, g_ox
        je      re_snap
        movw    %ax, g_rseg
        movw    g_oo, %ax
        movw    %ax, g_rofs
        movw    g_ox, %ax
        movw    %ax, g_rmask
        call    set_handler
re_snap:
        call    snap_range                    /* /31h: what /07h /08h must give */
        call    snap_sens                     /* /1Bh: what /1Ah must give     */
        call    snap_pos                      /* /03h: what /04h must give     */
        movw    g_x, %ax
        movw    %ax, g_sx
        movw    g_y, %ax
        movw    %ax, g_sy
/* 2. the clearing call */
        testb   $FLAG_Z, g_flags
        jnz     re_z
        movw    $0x1115, %ax                  /* int10.cpp:209 + :316 + :318 →  */
        int     $0x10                         /* Mouse_AfterNewVideoMode(false) */
        jmp     re_cleared
re_z:
        movw    $0x0000, %ax                  /* Mouse_ResetHardware +          */
        int     $0x33                         /* Mouse_Reset + AutoLock(true)   */
re_cleared:
        incw    g_clears
/* 3. restore everything the clear touched */
        call    set_handler                   /* /14h: mask, ES:DX            */
        call    set_range                     /* /07h, /08h                   */
        call    set_sens                      /* /1Ah                         */
        call    set_pos                       /* /04h                         */
        incw    g_arms
        movw    g_33, %ax
        movw    %ax, g_lastarm
        call    snap_pos                      /* what the game will read next   */
        call    vmode
        ret

/* --- the driver calls, all of them re-entering our own hook --------------- */
snap_pos:                                     /* /03h → g_btn, g_x, g_y         */
        xorb    %ah, %ah
        movb    $0x03, %al
        int     $0x33
        movw    %bx, g_btn
        movw    %cx, g_x
        movw    %dx, g_y
        ret
snap_range:                                   /* /31h → min_x,min_y,max_x,max_y */
        movw    $0x0031, %ax
        int     $0x33
        movw    %ax, g_minx
        movw    %bx, g_miny
        movw    %cx, g_maxx
        movw    %dx, g_maxy
        ret
snap_sens:                                    /* /1Bh → bx,cx,dx                */
        movw    $0x001b, %ax
        int     $0x33
        movw    %bx, g_sbx
        movw    %cx, g_scx
        movw    %dx, g_sdx
        ret
set_handler:                                  /* /14h: CX=mask, ES:DX=seg:ofs  */
        movw    $0x0014, %ax
        movw    g_rmask, %cx
        movw    g_rofs, %dx
        movw    g_rseg, %es
        int     $0x33
        ret
set_range:                                    /* /07h then /08h                */
        movw    $0x0007, %ax
        movw    g_minx, %cx
        movw    g_maxx, %dx
        int     $0x33
        movw    $0x0008, %ax
        movw    g_miny, %cx
        movw    g_maxy, %dx
        int     $0x33
        ret
set_sens:                                     /* /1Ah: BX,CX,DX                */
        movw    $0x001a, %ax
        movw    g_sbx, %bx
        movw    g_scx, %cx
        movw    g_sdx, %dx
        int     $0x33
        ret
set_pos:                                      /* /04h: CX,DX                   */
        movw    $0x0004, %ax
        movw    g_x, %cx
        movw    g_y, %dx
        int     $0x33
        ret

/* --- file_check / dump_file: the silent telemetry channel ------------------ */
/* spikes/busytown-irq12 proved there is no safe in-game print for this title:
 * INT 1Ch never ticks behind its INT 08h (measured again here: an `A` build with
 * a 300-tick dump period printed nothing in game) and INT 74h is the very thing
 * that is dead, so the counters have to leave the guest some other way.  InDOS
 * is checked first, and the write is one DOS call per W records.              */
file_check:
        cmpw    $0, g_filevery
        je      fc_out
        cmpw    $0, g_fileok
        je      fc_out
        movw    g_33, %ax
        subw    g_lastfile, %ax
        cmpw    g_filevery, %ax
        jb      fc_out
        movw    g_33, %ax
        movw    %ax, g_lastfile
        call    indos_idle
        jnc     fc_out
        call    fill_long
        testb   $FLAG_A, g_flags              /* A: the same cadence goes to    */
        jz      fc_file                       /* stdout instead, all of it on   */
                                              /* one row of the picture         */
        cmpw    $0, g_text_max
        je      fc_out
        decw    g_text_max
        call    home_cursor
        movb    $0x09, %ah
        movw    $picr_line, %dx
        int     $0x21
        ret
fc_file:
        cmpw    $0, g_fileok
        je      fc_out
        movw    g_fhandle, %bx
        movw    $REC_LEN, %cx
        movw    $picr_line, %dx
        movb    $0x40, %ah
        int     $0x21
        jc      fc_bad
        ret
fc_bad:
        movw    $0, g_fileok                  /* a handle that stopped working  */
fc_out:
        ret

/* --- home_cursor: BIOS teletype cursor to row 0 col 0, DS = CS ------------- */
home_cursor:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    $0x0200, %ax
        xorw    %dx, %dx
        int     $0x10
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* --- tick_now / vmode: BIOS data area, DS = CS ---------------------------- */
tick_now:
        pushw   %ds
        movw    $0x0040, %ax
        movw    %ax, %ds
        movw    0x006c, %ax
        popw    %ds
        movw    %ax, g_now
        ret

vmode:
        pushw   %ds
        movw    $0x0040, %ax
        movw    %ax, %ds
        movb    0x0049, %al
        popw    %ds
        movb    %al, g_mode
        ret

/* --- indos_idle: carry set when a DOS call is safe ------------------------ */
indos_idle:
        testb   $FLAG_P, g_flags
        jnz     idle_yes
        pushw   %es
        movw    g_indos+2, %ax
        movw    %ax, %es
        movw    g_indos, %bx
        cmpb    $0, %es:(%bx)
        popw    %es
        jne     idle_no
idle_yes:
        stc
        ret
idle_no:
        clc
        ret

/* --- fill_long / fill_short: ES = CS on entry ----------------------------- */
fill_long:
        movw    %cs, %ax
        movw    %ax, %es
        movw    g_arms, %ax
        movw    $p_arms, %di
        call    puthex
        movw    g_clears, %ax
        movw    $p_clears, %di
        call    puthex
        movw    g_74, %ax
        movw    $p_74, %di
        call    puthex
        movw    g_33, %ax
        movw    $p_33, %di
        call    puthex
        movw    g_rseg, %ax
        movw    $p_seg, %di
        call    puthex
        movw    g_rofs, %ax
        movw    $p_ofs, %di
        call    puthex
        movw    g_rmask, %ax
        movw    $p_mask, %di
        call    puthex
        movw    g_ticks, %ax
        movw    $p_ticks, %di
        call    puthex
        movw    g_now, %ax
        movw    $p_now, %di
        call    puthex
        movw    g_mismatch, %ax
        movw    $p_mis, %di
        call    puthex
        movb    g_mode, %al
        movw    $p_mode, %di
        call    puthex2
        ret

fill_short:
        movw    %cs, %ax
        movw    %ax, %es
        movw    g_arms, %ax
        movw    $q_arms, %di
        call    puthex
        movw    g_clears, %ax
        movw    $q_clears, %di
        call    puthex
        movw    g_74, %ax
        movw    $q_74, %di
        call    puthex
        movw    g_rseg, %ax
        movw    $q_seg, %di
        call    puthex
        movw    g_rofs, %ax
        movw    $q_ofs, %di
        call    puthex
        movw    g_rmask, %ax
        movw    $q_mask, %di
        call    puthex
        ret


/* --- puthex: AX -> four hex digits at ES:DI ------------------------------- */
puthex:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %ax, %dx
        movb    $12, %cl
ph_loop:
        movw    %dx, %ax
        shrw    %cl, %ax
        andb    $0x0f, %al
        movb    %al, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, %es:(%di)
        incw    %di
        subb    $4, %cl
        jns     ph_loop
        popw    %dx
        popw    %cx
        popw    %bx
        ret

/* --- puthex2: AL -> two hex digits at ES:DI ------------------------------- */
puthex2:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movb    %al, %dh
        movb    %al, %cl
        shrb    $4, %cl
        andb    $0x0f, %cl
        movb    %cl, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, %es:(%di)
        incw    %di
        movb    %dh, %al
        andb    $0x0f, %al
        movb    %al, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, %es:(%di)
        incw    %di
        popw    %dx
        popw    %cx
        popw    %bx
        ret

digits:
        .ascii "0123456789ABCDEF"

line_head:
        .ascii "PICR installed vec="
l_33:   .ascii "0000:0000 indos="
l_in:   .ascii "0000:0000 win="
l_win:  .ascii "0000 gap="
l_gap:  .ascii "0000 clear="
l_clr:  .ascii "INT10-1115 mode="
l_md:   .ascii "XX\r\n$"
l_10:   .ascii "INT10-1115"
l_z:    .ascii "INT33-0000"

picr_line:
        .ascii "PICR a="
p_arms:    .ascii "0000 c="
p_clears:  .ascii "0000 74="
p_74:      .ascii "0000 33="
p_33:      .ascii "0000 h="
p_seg:     .ascii "0000:"
p_ofs:     .ascii "0000 m="
p_mask:    .ascii "0000 k="
p_ticks:   .ascii "0000 t="
p_now:     .ascii "0000 x="
p_mis:     .ascii "0000 md="
p_mode:    .ascii "XX\r\n$"
l_rec_end:
        .align 8
fname:   .ascii "\\RARM.TXT"
        .byte 0

/* 46 characters: a line painted over the town map is measured, so keep it
 * short — spikes/busytown-irq12 §3 bug 2 is the reason this exists.          */
picg_line:
        .ascii "PICR a="
q_arms:    .ascii "0000 c="
q_clears:  .ascii "0000 74="
q_74:      .ascii "0000 h="
q_seg:     .ascii "0000:"
q_ofs:     .ascii "0000 m="
q_mask:    .ascii "0000\r\n$"

        .align 8
msg_fail:
        .ascii "PICR could not stay resident\r\n$"

        .align 8
g_flags:       .word 0
g_tail_len:    .word 0
g_win:         .word 0
g_gap:         .word 0
g_dump:        .word 0
g_max:         .word 0
g_text_max:    .word 400
g_1clines:     .word 0
g_74lines:     .word 0
g_busy:        .word 0
g_ticks:       .word 0
g_now:         .word 0
g_last_dump:   .word 0
g_33:          .word 0
g_74:          .word 0
g_lastcheck:   .word 0
g_last74:      .word 0
g_lastarm:     .word 0
g_arms:        .word 0
g_clears:      .word 0
g_skips:       .word 0
g_mismatch:    .word 0
g_rseg:        .word 0
g_rofs:        .word 0
g_rmask:       .word 0
g_ox:          .word 0
g_oo:          .word 0
g_os:          .word 0
g_n0c:         .word 0
g_n14:         .word 0
g_btn:         .word 0
g_x:           .word 0
g_y:           .word 0
g_sx:          .word 0
g_sy:          .word 0
g_minx:        .word 0
g_miny:        .word 0
g_maxx:        .word 0
g_maxy:        .word 0
g_sbx:         .word 0
g_scx:         .word 0
g_sdx:         .word 0
g_mode:        .byte 0
g_filevery:    .word 0
g_lastfile:    .word 0
g_fhandle:     .word 0
g_fileok:      .word 0
g_indos:       .word 0, 0
g_old33:       .word 0, 0
g_old74:       .word 0, 0
g_old1c:       .word 0, 0
_end:
