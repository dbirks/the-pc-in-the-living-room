/*
 * picmask.S — the 8259 observer (and, on request, re-arm tool) for the Busytown
 * IRQ12 question.  Original work, 0BSD.  Build: ./build.sh → PICMASK.COM (a .COM
 * TSR; the recipe is GNU as --32 + GNU ld -N --oformat binary -Ttext 0x100, the
 * same two lines spikes/busytown-native/build.sh uses).
 *
 * WHY THIS EXISTS
 *
 * spikes/busytown-native measured `M3374 t=3192 fired=0001`: one INT 74h entry
 * for a whole js-dos session of Busytown on its map, against ten for three taps
 * in native DOSBox Staging.  DOSBox enters a game's INT 33h /0Ch handler from
 * one place only — the INT 74h callback — so either something masks the line,
 * or the request is raised and lost, or it is raised, taken, and never ended.
 * Those are different failures with different fixes, and only the guest can
 * tell them apart: ports 21h and A1h read back the IMR, and OCW3 reads back the
 * slave's IRR and ISR.  Nothing built before this read those registers.
 *
 * THE CODE PATH UNDER TEST (js-dos 8.5.4 → js-dos/emulators@v8.5.3, whose
 * native/dosbox submodule is pinned at 528578d5a6f7; note that the wasm does NOT
 * compile that repo's src/ints/mouse.cpp — see the README, section 1)
 *
 *   jsdos-mouse.cpp:316  Mouse_AddEvent — every move/press queues an event and
 *                                   then PIC_ActivateIRQ(MOUSE_IRQ) (L334), but
 *                                   only `if (!mouse.timer_in_progress)` (L331)
 *   jsdos-mouse.cpp:307  MOUSE_Limit_Events — the only thing that clears that
 *                                   flag; re-arms the activation while events
 *                                   are queued
 *   pic.cpp:92    PIC_Controller::raise_irq — `if ((irr & bit) == 0)` FIRST, so
 *                 a request already latched in irr makes every later activation
 *                 a silent no-op, and `if ((bit&imrr)&isrr) activate()`, so
 *                 EITHER mask bit — or a stuck in-service bit — swallows it
 *   pic.cpp:160   start_irq — clears irr and SETS isr: this is what a taken
 *                 mouse interrupt leaves behind, and only an EOI ends it
 *   pic.cpp:213   OCW2 specific EOI — clears exactly one isr bit, then
 *                 check_after_EOI: what a guest can do about a stuck one
 *   pic.cpp:372   PIC_SetIRQMask writes the IMR a guest reads at A1h (pic.cpp:289)
 *   jsdos-mouse.cpp:238/730 — the emulator masks IRQ12 when the PS/2 callback
 *                 path is off and un-masks it on INT 33h /00h
 *
 * HOOKS, and the two bugs the first runs of this program caught in itself
 *
 *   INT 33h (`T`) — census + register sample, chained, and it NEVER calls DOS:
 *         the caller is the game inside its own mouse-driver traffic, and the
 *         two runs that printed from here ended with the title stuck at text
 *         mode under a screen of our own green text.
 *         It also has to save AX before anything does: the first build compared
 *         %cs against the function list, which is why it reported
 *         `ax=0192 coth=ALL` — 0x0192 is this program's own code segment.
 *   INT 74h — pure counter plus a sample. It does not print: three dump lines
 *         painted over a 640x480 picture measured 9.86 % "changed by the click",
 *         which is how this spike nearly reported a working mouse.
 *   INT 09h (`K`) — the read-out. A Shift make/break is inert to this title
 *         (spikes/busytown-mouse probed the keys on the map: all of them sat
 *         under the idle control), so the harness can ask for the registers at
 *         an exact moment, from a context where DOS is already in use anyway.
 *   INT 1Ch (`D`) — timer tick. Useless as a metronome here and kept only to
 *         show why: this title replaces INT 08h (a run read `v8=031C:391D`,
 *         where the BIOS keeps `F000:xxxx`) and does not chain to the stub that
 *         issues `int 0x1c` (callback.cpp:251), so the BIOS tick counter stops
 *         and a TSR that times itself against it goes mute. That is also why
 *         spikes/busytown-native's `M3374 fired=0001` cannot be read as a
 *         session total: its print throttle is that same frozen counter, and
 *         g_74 is only ever sampled when a line is allowed out.
 *
 * Every chain is `%cs`-qualified: spikes/busytown-native section 4 documents
 * that an unqualified `ljmp *g_old` after a `popw %ds` reads the far pointer
 * through the interrupted program's data segment — the bug behind the black
 * canvases of spikes/busytown-int33log and busytown-x.  INT 08h is never hooked:
 * that spike measured this title will not boot with a hook on it.
 *
 * Command tail (PSP tail at 0x80):
 *   T  hook INT 33h (census + sample; never prints)
 *   K  hook INT 09h (sample + print — this is the read-out)
 *   U  fix (a): re-clear slave IMR bit 4 / master IMR bit 2 when found set
 *   E  fix (b): OCW2 specific EOI for IRQ12 when its ISR bit is found set
 * There is deliberately no `R`: re-setting the caller's IF from a hook means
 * editing the FLAGS that pushfw left on the stack, and the first attempt at it
 * edited this program's own saved-frame slot instead.  Whether the caller had
 * IF set is measured (iff=) and left alone.
 *   D<nnn>  also print from INT 1Ch every nnn entries (default 400)
 *   M<nn>   at most nn printed lines per hook (default 24)
 *
 * Lines, on stdout (js-dos forwards them as CommandInterface.onStdout):
 *
 *   PICM installed old1c=.. old33=.. old74=.. indos=.. im2=XX im1=XX
 *   PIC2 k=NNNN t=NNNN im2=XX im1=XX sirr=XX sigr=XX n33=NNNN n74=NNNN
 *        fix=NNNN nsk=NNNN eoi=NNNN iff=NNNN      (t = the BIOS tick counter: k
 *        growing while t does not is the title owning the clock)
 *   PIC3 n=NNNN im2=XX im1=XX sirr=XX sigr=XX n74=NNNN ax=XXXX c00=.. c0B=..
 *        c03=.. c05=.. c06=.. coth=.. v8=SSSS:OOOO v1c=SSSS:OOOO
 *
 * The two numbers this spike exists for are `im1` (bit 4 = IRQ12 masked?) and
 * the pair `sirr`/`sigr`: raised-and-masked, or taken-and-never-ended, are
 * different diseases, and only `sigr&0x10` with `sirr&0x00` says the latter.
 */

        .code16
        .text
        .globl _start

        .equ DUMP_DEFAULT, 400
        .equ LINE_MAX_DEFAULT, 24
        .equ FLAG_UNMASK, 1                       /* U                           */
        .equ FLAG_FORCE,  2                       /* F                           */
        .equ FLAG_INT33,  4                       /* T                           */
        .equ FLAG_KBD,    8                       /* K                           */
        .equ FLAG_EOI,    16                      /* E                           */

_start:
/* --- command tail ---------------------------------------------------------- */
        movw    $0, g_flags
        movw    $DUMP_DEFAULT, %ax
        movw    %ax, g_dump_ticks
        movw    $LINE_MAX_DEFAULT, %ax
        movw    %ax, g_line_max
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
        movw    $g_flags, %di
        cmpb    $0x55, %al
        je      set_unmask                        /* 'U'                         */
        cmpb    $0x75, %al
        je      set_unmask
        cmpb    $0x46, %al
        je      set_force                         /* 'F'                         */
        cmpb    $0x66, %al
        je      set_force
        cmpb    $0x54, %al
        je      set_int33                         /* 'T'                         */
        cmpb    $0x74, %al
        je      set_int33
        cmpb    $0x4B, %al
        je      set_kbd                           /* 'K'                         */
        cmpb    $0x6B, %al
        je      set_kbd
        cmpb    $0x45, %al
        je      set_eoi                           /* 'E'                         */
        cmpb    $0x65, %al
        je      set_eoi
        cmpb    $0x44, %al
        je      num_dump                          /* 'D'nnn                      */
        cmpb    $0x64, %al
        je      num_dump
        cmpb    $0x4D, %al
        je      num_max                           /* 'M'nn                       */
        cmpb    $0x6D, %al
        je      num_max
        jmp     tail_loop
set_unmask:
        orb     $FLAG_UNMASK, g_flags
        jmp     tail_loop
set_force:
        orb     $FLAG_FORCE, g_flags
        jmp     tail_loop
set_int33:
        orb     $FLAG_INT33, g_flags
        jmp     tail_loop
set_kbd:
        orb     $FLAG_KBD, g_flags
        jmp     tail_loop
set_eoi:
        orb     $FLAG_EOI, g_flags
        jmp     tail_loop
num_dump:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_dump_ticks
        jmp     tail_loop
num_max:
        call    read_number
        testw   %dx, %dx
        jz      tail_loop
        movw    %dx, g_line_max
        jmp     tail_loop

/* --- vectors, InDOS, and the state at install time ------------------------- */
tail_done:
        movb    $0x35, %ah                        /* INT 1Ch                      */
        movb    $0x1c, %al
        int     $0x21
        movw    %bx, g_old1c
        movw    %es, g_old1c+2
        movb    $0x35, %ah                        /* INT 33h                      */
        movb    $0x33, %al
        int     $0x21
        movw    %bx, g_old33
        movw    %es, g_old33+2
        movb    $0x35, %ah                        /* INT 09h                      */
        movb    $0x09, %al
        int     $0x21
        movw    %bx, g_old9
        movw    %es, g_old9+2
        movb    $0x35, %ah                        /* INT 74h                      */
        movb    $0x74, %al
        int     $0x21
        movw    %bx, g_old74
        movw    %es, g_old74+2
        movb    $0x34, %ah                        /* where does DOS keep InDOS?   */
        int     $0x21
        movw    %bx, g_indos
        movw    %es, g_indos+2

        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        call    tick_now
        call    ivt
        call    sample
        popw    %ds

        movb    $0x25, %ah                        /* h1c on INT 1Ch               */
        movb    $0x1c, %al
        movw    $h1c, %dx
        int     $0x21
        movb    $0x25, %ah                        /* h74 on INT 74h               */
        movb    $0x74, %al
        movw    $h74, %dx
        int     $0x21
        testb   $FLAG_INT33, g_flags
        jz      no33                              /* h33 on INT 33h, if T         */
        movb    $0x25, %ah
        movb    $0x33, %al
        movw    $h33, %dx
        int     $0x21
no33:
        testb   $FLAG_KBD, g_flags
        jz      no9                               /* h9 on INT 09h, if K          */
        movb    $0x25, %ah
        movb    $0x09, %al
        movw    $h9, %dx
        int     $0x21
no9:

/* --- banner, then go resident ---------------------------------------------- */
        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movw    g_old1c+2, %ax
        movw    $l_1c, %di
        call    puthex
        movw    g_old1c, %ax
        movw    $l_1c+5, %di
        call    puthex
        movw    g_old33+2, %ax
        movw    $l_33, %di
        call    puthex
        movw    g_old33, %ax
        movw    $l_33+5, %di
        call    puthex
        movw    g_old74+2, %ax
        movw    $l_74, %di
        call    puthex
        movw    g_old74, %ax
        movw    $l_74+5, %di
        call    puthex
        movw    g_indos+2, %ax
        movw    $l_in, %di
        call    puthex
        movw    g_indos, %ax
        movw    $l_in+5, %di
        call    puthex
        movb    g_im2, %al
        movw    $l_im2, %di
        call    puthex2
        movb    g_im1, %al
        movw    $l_im1, %di
        call    puthex2
        movb    $0x09, %ah
        movw    $line_head, %dx
        int     $0x21
        popw    %ds

        movb    $0x31, %ah                        /* keep the whole image resident */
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

/* --- read_number: decimal digits after the letter, DX = value -------------- */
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
        addw    %cx, %dx                          /* dx = 10*dx                   */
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

/* --- h74: count the dispatch, sample it, and say so in one short line ------- */
/* Printing from here is the one channel this title is known to tolerate: it is
 * what spikes/busytown-native's M3374 did, and Busytown reached its map and
 * opened a location behind that hook.  The line is kept near 40 characters on
 * purpose — a dump line is painted at the text cursor, and three lines of 80
 * characters measured 9.86 % of a 640x480 picture, which is how a run of this
 * spike nearly reported a click that had not happened.  40 characters is 0.2 %. */
h74:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_74
        call    sample
        call    print_pic7
        RESTOREALL
        popfw
        ljmp    *%cs:g_old74

/* --- h33: census and sample, from inside the game's own driver traffic ------ */
h33:
        pushfw
        SAVEALL
        movw    %sp, %bp                          /* ten words sit above the       */
        movw    18(%bp), %ax                      /* caller: pushfw plus nine      */
        movw    %ax, g_last_ax                    /* saves, AX pushed first and so */
        movw    24(%bp), %ax                      /* pushfw + nine saves: AX at 18 */
        testb   $0x02, %ah                        /* by pushfw + SAVEALL           */
        jz      no_if
        incw    g_if_on
no_if:
        pushw   %cs
        popw    %ds
        pushw   %cs
        popw    %es
        cmpw    $0, g_busy
        jne     h33_chain
        movw    $1, g_busy
        incw    g_33
        movw    g_last_ax, %ax
        cmpw    $0x0000, %ax
        je      count_00
        cmpw    $0x0003, %ax
        je      count_03
        cmpw    $0x0005, %ax
        je      count_05
        cmpw    $0x0006, %ax
        je      count_06
        cmpw    $0x000b, %ax
        je      count_0b
        cmpw    $0x000c, %ax
        je      count_0c
        incw    g_noth
        jmp     counted
count_00:
        incw    g_n00
        jmp     counted
count_03:
        incw    g_n03
        jmp     counted
count_05:
        incw    g_n05
        jmp     counted
count_06:
        incw    g_n06
        jmp     counted
count_0b:
        incw    g_n0b
        jmp     counted
count_0c:
        incw    g_n0c
counted:
        call    ivt
        call    sample
        movb    g_im1, %al                        /* memory to memory is not an   */
        movb    %al, g_p_im1                      /* instruction here: relay it   */
        movb    g_im2, %al
        movb    %al, g_p_im2
        movb    g_sirr, %al
        movb    %al, g_p_sirr
        movb    g_sigr, %al
        movb    %al, g_p_sigr
        call    unmask_maybe
        call    eoi_maybe
h33_busy_done:
        movw    $0, g_busy
h33_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old33

/* --- h1c: the tick sampler, present mainly to show it does not tick --------- */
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
        call    sample
        call    unmask_maybe
        call    eoi_maybe
        movw    g_line_max, %ax
        cmpw    %ax, g_1clines
        jae     h1c_busy_done
        movw    g_ticks, %cx
        subw    g_last_tick, %cx
        jb      h1c_busy_done
        cmpw    g_dump_ticks, %cx
        jb      h1c_busy_done
        call    print_pic2
h1c_busy_done:
        movw    $0, g_busy
h1c_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old1c

/* --- h9: the read-out the harness asks for with an inert Shift press --------- */
h9:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        cmpw    $0, g_busy
        jne     h9_chain
        movw    $1, g_busy
        incw    g_kbd
        call    tick_now
        call    ivt
        call    sample
        call    unmask_maybe
        call    eoi_maybe
        call    print_pic2
        call    print_pic3
        movw    $0, g_busy
h9_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old9

/* --- tick_now: g_now = BIOS tick counter; DS = CS --------------------------- */
tick_now:
        pushw   %ds
        movw    $0x0040, %ax
        movw    %ax, %ds
        movw    0x006c, %ax
        popw    %ds
        movw    %ax, g_now
        ret

/* --- ivt: the clock's two vectors; DS = CS --------------------------------- */
/* Reading these is how a run says who owns INT 08h: the BIOS keeps it at
 * F000:xxxx, and one Busytown run read 031C:391D.                             */
ivt:
        pushw   %ds
        xorw    %ax, %ax
        movw    %ax, %ds
        movw    0x0020, %si
        movw    0x0022, %di
        movw    0x0070, %bp
        popw    %ds
        movw    %si, g_v8o
        movw    %di, g_v8s
        movw    %bp, g_vco
        pushw   %ds
        xorw    %ax, %ax
        movw    %ax, %ds
        movw    0x0072, %bp
        popw    %ds
        movw    %bp, g_vcs
        ret

/* --- sample: 21h, A1h, and the slave IRR/ISR; DS = CS ---------------------- */
sample:
        /* An OCW3 read-select sticks.  pic.cpp:197 latches which register the next
         * `in` returns and pic.cpp:286 keeps serving that one until another OCW3,
         * so the previous sample left the slave selecting its ISR: a plain
         * `in 0xA1` after it reports in-service bits, not the mask.  Select the
         * IMR (OCW3 marker bit 3, RR=00) on both chips before reading a mask.   */
        movw    $0x00a0, %dx
        movb    $0x08, %al
        outb    %al, %dx
        movw    $0x0020, %dx
        outb    %al, %dx
        movw    $0x0021, %dx
        inb     %dx, %al
        movb    %al, g_im2
        movw    $0x00a1, %dx
        inb     %dx, %al
        movb    %al, g_im1
        movw    $0x00a0, %dx
        movb    $0x0a, %al                        /* OCW3: bit3 marks it, bit2     */
        outb    %al, %dx                          /* selects a read, bit0 = 0 →   */
        inb     %dx, %al                          /* IRR; pic.cpp:197/281 honour   */
        movb    %al, g_sirr                       /* it and SMM stays untouched    */
        movb    $0x0b, %al
        outb    %al, %dx
        inb     %dx, %al
        movb    %al, g_sigr
        testb   $0x10, g_im1
        jz      sample_nolatch
        incw    g_nsk
        cmpw    $0, g_fsk
        jne     sample_nolatch
        movw    g_now, %ax
        movw    %ax, g_fsk
sample_nolatch:
        testb   $0x10, g_sigr                     /* taken and never ended        */
        jz      sample_out
        incw    g_nisr
sample_out:
        ret

/* --- unmask_maybe: fix (a); DS = CS ---------------------------------------- */
unmask_maybe:
        testb   $FLAG_UNMASK, g_flags
        jz      um_out
        movb    g_im1, %al
        andb    $0xef, %al
        cmpb    g_im1, %al
        je      um_cascade
        movb    %al, g_im1
        movw    $0x00a1, %dx
        outb    %al, %dx
        incw    g_fix
um_cascade:
        movb    g_im2, %al
        andb    $0xfb, %al
        cmpb    g_im2, %al
        je      um_out
        movb    %al, g_im2
        movw    $0x0021, %dx
        outb    %al, %dx
        incw    g_fix
um_out:
        ret

/* --- eoi_maybe: fix (b); DS = CS ------------------------------------------- */
/* `sigr=10, sirr=00` in the first in-game run: the slave held IRQ12 in service
 * with nothing pending and the IMR clear.  pic.cpp:92 raises an IRQ only when
 * `(bit&imrr)&isrr`, so a stuck in-service bit masks the mouse line exactly as
 * an IMR bit would, and it survives every later activation attempt.  An OCW2
 * specific EOI for slave level 4 (0x64) is what pic.cpp:213 wants, and its
 * check_after_EOI re-presents anything the line still holds.                   */
eoi_maybe:
        testb   $FLAG_EOI, g_flags
        jz      eoi_out
        testb   $0x10, g_sigr
        jz      eoi_out
        movw    $0x00a0, %dx
        movb    $0x64, %al
        outb    %al, %dx
        incw    g_eoi
eoi_out:
        ret

/* --- indos_idle: carry flag set when it is safe to call DOS ---------------- */
indos_idle:
        testb   $FLAG_FORCE, g_flags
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

/* --- print_pic7: the dispatch-time line, DS = CS ---------------------------- */
print_pic7:
        call    indos_idle
        jnc     pp7_out
        movw    g_line_max, %ax
        cmpw    %ax, g_74lines
        jae     pp7_out
        incw    g_74lines
        movw    %cs, %ax
        movw    %ax, %es
        movb    g_im1, %al
        movw    $p7_im1, %di
        call    puthex2
        movb    g_im2, %al
        movw    $p7_im2, %di
        call    puthex2
        movb    g_sirr, %al
        movw    $p7_sirr, %di
        call    puthex2
        movb    g_sigr, %al
        movw    $p7_sigr, %di
        call    puthex2
        movb    g_p_sigr, %al                       /* ISR as the game's own polling */
        movw    $p7_psigr, %di                      /* saw it: read from INT 33h,   */
        call    puthex2                             /* not from inside INT 74h      */
        movb    g_p_sirr, %al
        movw    $p7_psirr, %di
        call    puthex2
        movb    g_p_im1, %al
        movw    $p7_pim1, %di
        call    puthex2
        movw    g_n03, %ax
        movw    $p7_c03, %di
        call    puthex
        movw    g_n0b, %ax
        movw    $p7_c0B, %di
        call    puthex
        movw    g_noth, %ax
        movw    $p7_co, %di
        call    puthex
        movw    g_ticks, %ax                      /* our tick entries: if this is */
        movw    $p7_k, %di                        /* stuck while n33 runs, the    */
        call    puthex                            /* title owns the clock         */
        movw    g_now, %ax
        movw    $p7_t, %di
        call    puthex
        movw    g_last_ax, %ax                    /* the census, printed: the two */
        movw    $p7_ax, %di                       /* earlier runs disagreed about */
        call    puthex                            /* whether AX reaches us        */
        movw    g_if_on, %ax
        mulw    g_100
        cmpw    $0, g_33
        je      p7_if_done
        divw    g_33
p7_if_done:
        movw    $p7_if, %di
        call    puthex
        movw    g_74, %ax
        movw    $p7_n74, %di
        call    puthex
        movw    g_33, %ax
        movw    $p7_n33, %di
        call    puthex
        movw    g_fix, %ax
        movw    $p7_fix, %di
        call    puthex
        movw    g_n00, %ax
        movw    $p7_c00, %di
        call    puthex
        movw    g_n0c, %ax
        movw    $p7_c0c, %di
        call    puthex
        movw    g_eoi, %ax
        movw    $p7_eoi, %di
        call    puthex
        movb    $0x09, %ah
        movw    $pic7_line, %dx
        int     $0x21
pp7_out:
        ret

/* --- print_pic2 / print_pic3: DS = CS, and only from a safe hook ----------- */
print_pic2:
        call    indos_idle
        jnc     pp2_out
        movw    g_line_max, %ax
        cmpw    %ax, g_1clines
        jae     pp2_out
        movw    g_ticks, %ax
        movw    %ax, g_last_tick
        incw    g_1clines
        call    fill_pic2
        movb    $0x09, %ah
        movw    $pic2_line, %dx
        int     $0x21
pp2_out:
        ret

print_pic3:
        call    indos_idle
        jnc     pp3_out
        movw    g_line_max, %ax
        cmpw    %ax, g_33lines
        jae     pp3_out
        incw    g_33lines
        call    fill_pic3
        movb    $0x09, %ah
        movw    $pic3_line, %dx
        int     $0x21
pp3_out:
        ret

fill_pic2:
        movw    %cs, %ax
        movw    %ax, %es
        movw    $p2_now, %di
        movw    g_ticks, %ax
        call    puthex
        movw    $p2_tick, %di
        movw    g_now, %ax
        call    puthex
        movb    g_im2, %al
        movw    $p2_im2, %di
        call    puthex2
        movb    g_im1, %al
        movw    $p2_im1, %di
        call    puthex2
        movb    g_sirr, %al
        movw    $p2_sirr, %di
        call    puthex2
        movb    g_sigr, %al
        movw    $p2_sigr, %di
        call    puthex2
        movw    g_33, %ax
        movw    $p2_n33, %di
        call    puthex
        movw    g_74, %ax
        movw    $p2_n74, %di
        call    puthex
        movw    g_fix, %ax
        movw    $p2_fix, %di
        call    puthex
        movw    g_nsk, %ax
        movw    $p2_nsk, %di
        call    puthex
        movw    g_eoi, %ax
        movw    $p2_eoi, %di
        call    puthex
        xorw    %ax, %ax                          /* iff = % of the INT 33h calls  */
        cmpw    $0, g_33                          /* this program saw with IF set  */
        jz      fp2_iff_done                      /* (mul/div by zero both lie)    */
        movw    g_if_on, %ax
        mulw    g_100
        divw    g_33
fp2_iff_done:
        movw    $p2_iff, %di
        call    puthex
        ret

fill_pic3:
        movw    %cs, %ax
        movw    %ax, %es
        movw    $p3_n, %di
        movw    g_33, %ax
        call    puthex
        movb    g_im2, %al
        movw    $p3_im2, %di
        call    puthex2
        movb    g_im1, %al
        movw    $p3_im1, %di
        call    puthex2
        movb    g_sirr, %al
        movw    $p3_sirr, %di
        call    puthex2
        movb    g_sigr, %al
        movw    $p3_sigr, %di
        call    puthex2
        movw    g_74, %ax
        movw    $p3_n74, %di
        call    puthex
        movw    g_last_ax, %ax
        movw    $p3_ax, %di
        call    puthex
        movw    g_n00, %ax
        movw    $p3_c00, %di
        call    puthex
        movw    g_n0b, %ax
        movw    $p3_c0b, %di
        call    puthex
        movw    g_n03, %ax
        movw    $p3_c03, %di
        call    puthex
        movw    g_noth, %ax
        movw    $p3_coth, %di
        call    puthex
        movw    g_v8s, %ax
        movw    $p3_v8s, %di
        call    puthex
        movw    g_v8o, %ax
        movw    $p3_v8o, %di
        call    puthex
        movw    g_vcs, %ax
        movw    $p3_vcs, %di
        call    puthex
        movw    g_vco, %ax
        movw    $p3_vco, %di
        call    puthex
        ret

/* --- puthex: AX -> four hex digits at ES:DI -------------------------------- */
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

/* --- puthex2: AL -> two hex digits at ES:DI -------------------------------- */
puthex2:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movb    %al, %dh                          /* the byte, kept in a saved reg */
        movb    %al, %cl
        shrb    $4, %cl
        andb    $0x0f, %cl                        /* high nibble                   */
        movb    %cl, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, %es:(%di)
        incw    %di
        movb    %dh, %al
        andb    $0x0f, %al                        /* low nibble                    */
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
        .ascii "PICM installed old1c="
l_1c:   .ascii "0000:0000 old33="
l_33:   .ascii "0000:0000 old74="
l_74:   .ascii "0000:0000 indos="
l_in:   .ascii "0000:0000 im2="
l_im2:  .ascii "XX im1="
l_im1:  .ascii "XX\r\n$"

pic2_line:
        .ascii "PIC2 k="
p2_now: .ascii "0000 t="
p2_tick: .ascii "0000 im2="
p2_im2: .ascii "XX im1="
p2_im1: .ascii "XX sirr="
p2_sirr: .ascii "XX sigr="
p2_sigr: .ascii "XX n33="
p2_n33: .ascii "0000 n74="
p2_n74: .ascii "0000 fix="
p2_fix: .ascii "0000 nsk="
p2_nsk: .ascii "0000 eoi="
p2_eoi: .ascii "0000 iff="
p2_iff: .ascii "0000\r\n$"

pic3_line:
        .ascii "PIC3 n="
p3_n:   .ascii "0000 im2="
p3_im2: .ascii "XX im1="
p3_im1: .ascii "XX sirr="
p3_sirr: .ascii "XX sigr="
p3_sigr: .ascii "XX n74="
p3_n74: .ascii "0000 ax="
p3_ax:  .ascii "XXXX c00="
p3_c00: .ascii "0000 c0B="
p3_c0b: .ascii "0000 c03="
p3_c03: .ascii "0000 coth="
p3_coth: .ascii "0000 v8="
p3_v8s: .ascii "0000:"
p3_v8o: .ascii "0000 v1c="
p3_vcs: .ascii "0000:"
p3_vco: .ascii "0000\r\n$"

pic7_line:
        .ascii "PIC7 im1="
p7_im1: .ascii "XX im2="
p7_im2: .ascii "XX sir="
p7_sirr: .ascii "XX sig="
p7_sigr: .ascii "XX p="
p7_psigr: .ascii "XX q="
p7_psirr: .ascii "XX pi="
p7_pim1: .ascii "XX c3="
p7_c03:  .ascii "0000 cB="
p7_c0B:  .ascii "0000 co="
p7_co:   .ascii "0000 k="
p7_k:    .ascii "0000 t="
p7_t:    .ascii "0000 ax="
p7_ax:   .ascii "XXXX if="
p7_if:   .ascii "0000 n74="
p7_n74:  .ascii "0000 n33="
p7_n33:  .ascii "0000 fx="
p7_fix:  .ascii "0000 r0="
p7_c00:  .ascii "0000 rC="
p7_c0c:  .ascii "0000 eo="
p7_eoi:  .ascii "0000\r\n$"

        .align 8

msg_fail:
        .ascii "PICM could not stay resident\r\n$"

        .align 8
g_flags:       .byte 0
g_im1:         .byte 0
g_im2:         .byte 0
g_sirr:        .byte 0
g_sigr:        .byte 0
g_tail_len:    .word 0
g_dump_ticks:  .word 0
g_line_max:    .word 0
g_1clines:     .word 0
g_33lines:     .word 0
g_74lines:     .word 0
g_busy:        .word 0
g_ticks:       .word 0
g_now:         .word 0
g_last_tick:   .word 0
g_33:          .word 0
g_74:          .word 0
g_kbd:         .word 0
g_fix:         .word 0
g_eoi:         .word 0
g_nsk:         .word 0
g_nisr:        .word 0
g_fsk:         .word 0
g_if_on:       .word 0
g_100:         .word 100
g_last_ax:     .word 0
g_n00:         .word 0
g_n03:         .word 0
g_n05:         .word 0
g_n06:         .word 0
g_n0b:         .word 0
g_n0c:         .word 0
g_noth:        .word 0
g_v8s:         .word 0
g_v8o:         .word 0
g_p_im1:       .byte 0
g_p_im2:       .byte 0
g_p_sirr:      .byte 0
g_p_sigr:      .byte 0
g_vcs:         .word 0
g_vco:         .word 0
g_indos:       .word 0, 0
g_old1c:       .word 0, 0
g_old33:       .word 0, 0
g_old9:        .word 0, 0
g_old74:       .word 0, 0
_end:
