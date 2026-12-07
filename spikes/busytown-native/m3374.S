/*
 * m3374.S — count the mouse driver's own INT 74h dispatches, hook nothing else.
 * Original work, 0BSD. Build with ./build.sh (GNU as + GNU ld; nasm is not
 * installed here, so the source is AT&T syntax like this repo's other DOS
 * programs).
 *
 * Why this exists. Every observer built so far for the Busytown callback
 * question hooks INT 33h, and spikes/busytown-x measured that the hook is what
 * stops the dispatch: the same m33tst.com that reports `events=000C
 * presses=0003` bare reports `fired=0000` behind M33LOG.COM S. So the number
 * research/compatibility/busytown-1993.json owes — does the driver enter the
 * game's `/0Ch` handler while Busytown sits on its map and a tap arrives —
 * cannot be taken with those tools. INT 74h is the interrupt a driver raises to
 * call a `/0Ch` handler, and a hook on that vector alone is outside both
 * takeover paths that broke the earlier probes (DOSBox's Mouse_SetPS2State
 * masking IRQ12, DOSBox-X's AUX_INT33_Takeover()).
 *
 * Transparency rules:
 *   - it never calls and never replaces INT 33h: no /00h (that would unmask
 *     IRQ12 and change the thing under test), no /24h, no range query;
 *   - the INT 74h hook saves flags and every register it touches, and chains
 *     through a `%cs`-qualified operand. That prefix is load-bearing: at hook
 *     time DS is the interrupted program's, so an unqualified `*g_old74` reads
 *     the far pointer out of the GAME's data segment and jumps to whatever the
 *     game keeps there. spikes/busytown-int33log/m33log.S's h74 ends in
 *     `ljmp *g_old74` after `popw %ds`, which is exactly that bug, and it is the
 *     best candidate explanation for the black guest pictures that spike and
 *     m33pump both ended on;
 *   - a second, optional hook on INT 08h exists only to print, and `M3374 N`
 *     turns it off (then the print happens on the way out of the INT 74h hook).
 *     Native DOSBox Staging showed why the switch is needed: with the timer hook
 *     installed Busytown never reaches its title card at all (frame mean 3.1
 *     instead of the map's 150), so a clock-hooking observer cannot measure this
 *     title;
 *   - printing obeys the BIOS InDOS flag unless `A` says otherwise, at most
 *     every ~10 s, at most 40 lines.
 *
 * Output, on stdout (js-dos forwards it as CommandInterface.onStdout):
 *
 *   M3374 installed old74=SSSS:OOOO indos=SSSS:OOOO clock=01
 *   M3374 t=NNNN fired=NNNN          up to 40 lines, ~10 s apart
 *
 * `fired` counts INT 74h entries and `t` is the BIOS tick counter, so consecutive
 * lines give a rate. Entries growing while a tap is in flight proves the driver
 * dispatched; what the game's handler then did with it is a different question,
 * which is why this program answers only the first.
 */

        .code16
        .text
        .globl _start

        .equ DUMP_TICKS, 182                  /* ~10 s at the 18.2 Hz tick       */
        .equ DUMP_MAX, 40

_start:
/* --- command tail: A = ignore InDOS, N = no timer hook ---------------- */
        movw    $0, g_force
        movw    $0, g_noclock
        movb    0x81, %al                     /* the tail is " A" or "A"; try both */
        cmpb    $0x20, %al
        jne     tail_second
        movb    0x82, %al
        jmp     tail_test
tail_second:
        cmpb    $0x20, %al                    /* "AN", "NA": the second letter too  */
        jne     tail_third
        movb    0x83, %al
        jmp     tail_test
tail_third:
        movb    0x82, %al
tail_test:
        cmpb    $0x41, %al
        je      set_force
        cmpb    $0x61, %al
        je      set_force
        cmpb    $0x4E, %al
        je      set_noclock
        cmpb    $0x6E, %al
        jne     tail_done
set_noclock:
        movw    $1, g_noclock
        jmp     tail_done
set_force:
        movw    $1, g_force
tail_done:

/* --- save the vectors, ask where InDOS lives, then stand in front ----- */
        movb    $0x35, %ah                    /* INT 74h: the driver's dispatch    */
        movb    $0x74, %al
        int     $0x21
        movw    %bx, g_old74
        movw    %es, g_old74+2
        movb    $0x35, %ah                    /* INT 08h: a clock, nothing more    */
        movb    $0x08, %al
        int     $0x21
        movw    %bx, g_old8
        movw    %es, g_old8+2
        movb    $0x34, %ah                    /* where does DOS keep InDOS?        */
        int     $0x21
        movw    %bx, g_indos
        movw    %es, g_indos+2
        pushw   %ds                           /* and what does that byte say now?  */
        pushw   %es
        popw    %ds
        movb    (%bx), %al
        popw    %ds
        andw    $0x00ff, %ax
        movw    %ax, g_indos_now

        movb    $0x25, %ah                    /* h74 on INT 74h                    */
        movb    $0x74, %al
        movw    $h74, %dx
        int     $0x21
        cmpw    $0, g_noclock
        jne     no_clock_install
        movb    $0x25, %ah                    /* h8 on INT 08h, unless `M3374 N'   */
        movb    $0x08, %al
        movw    $h8, %dx
        int     $0x21
no_clock_install:

/* --- one banner line, then go resident -------------------------------- */
        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movw    g_old74+2, %ax
        movw    $l_74, %di
        call    puthex
        movw    g_old74, %ax
        movw    $l_74+5, %di
        call    puthex
        movw    g_indos+2, %ax
        movw    $l_ind, %di
        call    puthex
        movw    g_indos, %ax
        movw    $l_ind+5, %di
        call    puthex
        movw    g_indos_now, %ax
        movw    $l_now, %di
        call    puthex
        movw    g_noclock, %ax                /* 0001 = the timer hook is OFF      */
        xorw    $1, %ax
        movw    %ax, g_clock_shown
        movw    $l_clock, %di
        call    puthex
        movb    $0x09, %ah
        movw    $line_head, %dx
        int     $0x21
        popw    %ds

        movb    $0x31, %ah                    /* keep the whole image resident     */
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

/* --- save-everything prologue / epilogue ------------------------------ */
/* Kept as macros-by-label because the two hooks must leave the stack the way
 * they found it and one of them returns with `iret`, the other with `retf`.  */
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

/* --- h74: count one dispatch, maybe print, hand the interrupt back ---- */
h74:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_74
        cmpw    $0, g_noclock                 /* clockless? speak now, while we    */
        je      h74_chain                     /* still own the frame               */
        call    dump_maybe
h74_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old74                  /* the driver's handler gets exactly */
                                             /* the frame it was handed          */

/* --- h8: chain the timer, maybe print --------------------------------- */
h8:
        pushfw
        SAVEALL
        pushfw
        lcall   *%cs:g_old8                   /* the real clock first, so the tick  */
        movw    %cs, %ax                      /* counter is current when we look    */
        movw    %ax, %ds
        call    dump_maybe
        RESTOREALL
        popfw
        iret

/* --- dump_maybe: the print path, called from both hooks --------------- */
/* DS = CS. Saves everything it needs; never assumes DOS is idle.         */
dump_maybe:
        cmpw    $DUMP_MAX, g_dumps
        jae     dm_out
        cmpw    $0, g_busy
        jne     dm_out
        movw    $0x0040, %ax                  /* BIOS tick counter, low word       */
        movw    %ax, %es
        movw    %es:0x6c, %cx                 /* into CX: the next instruction     */
        movw    %cs, %ax                      /* clobbers AX                       */
        movw    %ax, %es
        subw    g_last_tick, %cx
        cmpw    $DUMP_TICKS, %cx
        jb      dm_out
        movw    g_indos+2, %ax                /* only while DOS is idle ...        */
        movw    %ax, %es
        movw    g_indos, %bx
        cmpb    $0, %es:(%bx)
        movw    %cs, %ax                      /* ... unless M3374 A was given      */
        movw    %ax, %es
        je      dm_go
        cmpw    $0, g_force
        je      dm_out
dm_go:
        movw    $1, g_busy
        movw    %cx, g_last_tick
        movw    $d_tick, %di
        movw    %cx, %ax
        call    puthex
        movw    g_74, %ax
        movw    %ax, g_last_74
        movw    $d_fired, %di
        call    puthex
        incw    g_dumps
        pushw   %ax
        pushw   %bx
        pushw   %dx
        movb    $0x09, %ah
        movw    $dump_line, %dx
        int     $0x21
        popw    %dx
        popw    %bx
        popw    %ax
        movw    $0, g_busy
dm_out:
        ret

/* --- puthex: AX -> four hex digits; DI = the FIRST of the four -------- */
/* Reads the nibbles most-significant-first by shifting a copy right by     */
/* 12, 8, 4 and 0, so the buffer reads the way a human reads it.           */
/* Clobbers ax, cx, dx, di. DS and ES must be CS.                         */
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

digits:
        .ascii "0123456789ABCDEF"

line_head:
        .ascii "M3374 installed old74="
l_74:   .ascii "0000:0000 indos="
l_ind:  .ascii "0000:0000 now="
l_now:  .ascii "0000 clock="
l_clock:.ascii "0000\r\n$"

dump_line:
        .ascii "M3374 t="
d_tick: .ascii "0000 fired="
d_fired:.ascii "0000\r\n$"

msg_fail:
        .ascii "M3374 could not stay resident\r\n$"

        .align 8
g_74:         .word 0
g_last_74:    .word 0
g_last_tick:  .word 0
g_dumps:      .word 0
g_busy:       .word 0
g_force:      .word 0
g_noclock:    .word 0
g_clock_shown:.word 0
g_indos:      .word 0, 0
g_indos_now:  .word 0
g_old74:      .word 0, 0
g_old8:       .word 0, 0
_end:
