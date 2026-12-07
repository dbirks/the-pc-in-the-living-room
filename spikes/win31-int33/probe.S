/*
 * probe.S — original DOS .COM that reads the INT 33h *user callback* of the
 * emulator we actually ship, so that the absolute-pointer question can be answered
 * with the emulator's own numbers instead of by watching a Windows cursor.
 *
 * Retro Learning. License: 0BSD (original work, no third-party code).
 * Build: ./build.sh (GNU as + GNU ld, same toolchain as fixtures/dos-mouse/mouse.S).
 *
 * Why this exists: VBMOUSE.DRV (docs/adr/0019) converts an INT 33h event to a
 * Windows position only when the event's AX carries bit 8 — the absolute-device
 * extension javispedro proposed and DOSBox-X merged in aec29ce2 (2022-10-04):
 *
 *     reg_ax = type | (!MOUSE_IsLocked() ? MOUSE_ABSOLUTE & mouse.sub_mask : 0)
 *
 * Without that bit the driver falls back to the SI/DI mickey counters, which turns
 * an absolute `sendMouseMotion` into a *relative* jump — exactly the behaviour
 * spikes/win31-int33/measure-abs.mjs measures. So: print what the callback gets.
 *
 * stdout lines (js-dos forwards them to CommandInterface.events().onStdout):
 *   PROBE drv=FFFF ver=XXXX btn=X max=CX,DX caps=XXXX win=A,B;C,D
 *   PROBE HANDLER set
 *   CB   n=NN ax=XXXX bx=XXXX cx=XXXX dx=XXXX si=XXXX di=XXXX   (one per callback)
 *   POLL cx=XXXX dx=XXXX btn=XXXX                               (INT 33h/03h)
 *   PROBE DONE
 * ESC (or any key) exits, so the harness can also just close the browser.
 */

        .code16
        .text
        .globl _start

        .equ SLOTS, 32          /* callback records kept, 16 bytes each */

_start:
        xorw    %ax, %ax        /* INT 33h/00h: reset, FFFF = a driver is there */
        int     $0x33
        movw    %ax, g_drv
        movw    %bx, g_btn
        cmpw    $0xffff, %ax
        jne     nodrv

        movw    $0x0024, %ax    /* driver version in BX */
        int     $0x33
        movw    %bx, g_ver

        movw    $0x0011, %ax    /* capabilities (CuteMouse wheel API probe) */
        int     $0x33
        movw    %ax, g_caps
        movw    %cx, g_caps2

        movw    $0x0026, %ax    /* max coordinates: BX=-1, CX/DX filled by driver */
        movw    $0xffff, %bx
        xorw    %cx, %cx
        xorw    %dx, %dx
        int     $0x33
        movw    %cx, g_maxx
        movw    %dx, g_maxy
        movw    %bx, g_maxrc

        movw    $0x0031, %ax    /* the window the driver is currently clipping to */
        int     $0x33
        movw    %cx, g_winx
        movw    %dx, g_winy

        call    banner

        /* Do what VBMOUSE.DRV's Enable() does, in its order, so that what the
           callback reports afterwards is what the Windows driver would see:
           speed 1:1, then the coordinate *window* it derives from the driver's
           own maximum (max_x*8, max_y*16), then the handler. */
        movw    $0x000f, %ax    /* INT 33h/0Fh: mickey ratio 1:1 */
        movw    $1, %cx
        movw    $1, %dx
        int     $0x33
        movw    g_maxx, %ax
        shl     $3, %ax         /* the driver's max_x * 8 */
        movw    %ax, g_winx_set
        movw    $0x0007, %ax    /* INT 33h/07h: horizontal window 0..max_x */
        xorw    %cx, %cx
        movw    g_winx_set, %dx
        int     $0x33
        movw    g_maxy, %ax
        shl     $4, %ax         /* and max_y * 16 */
        movw    %ax, g_winy_set
        movw    $0x0008, %ax    /* INT 33h/08h: vertical window */
        xorw    %cx, %cx
        movw    g_winy_set, %dx
        int     $0x33
        movw    $0x0031, %ax    /* ask the driver back what its window is now */
        int     $0x33
        movw    %cx, g_wina
        movw    %dx, g_winb
        movb    $0x09, %ah
        movw    $msg_wins, %dx
        int     $0x21
        movw    g_winx_set, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_semi, %dx
        int     $0x21
        movw    g_winy_set, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_arrow, %dx
        int     $0x21
        movw    g_wina, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_semi, %dx
        int     $0x21
        movw    g_winb, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21

        movw    $0x000c, %ax    /* install the user callback, every event bit */
        movw    $0xffff, %cx
        pushw   %cs             /* mov es,cs is not an instruction */
        popw    %es
        movw    $handler, %dx
        int     $0x33
        movb    $0x09, %ah
        movw    $msg_handler, %dx
        int     $0x21

main_loop:
        call    print_pending   /* every callback record the ring has, in order */
        call    print_poll      /* and one INT 33h/03h line per BIOS tick pair */
        movb    $0x01, %ah      /* INT 16h/0101h: a key waiting? */
        int     $0x16
        jz      no_key
        xorb    %ah, %ah        /* INT 16h/0000h: take it */
        int     $0x16
        jmp     quit
no_key:
        jmp     main_loop

quit:
        movw    $0x000c, %ax    /* uninstall the callback before we go */
        xorw    %cx, %cx
        pushw   %cs
        popw    %es
        xorw    %dx, %dx
        int     $0x33
        movb    $0x09, %ah
        movw    $msg_done, %dx
        int     $0x21
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret

nodrv:
        movb    $0x09, %ah
        movw    $msg_nodrv, %dx
        int     $0x21
        movb    $0x4c, %ah
        movb    $1, %al
        int     $0x21
        ret

/* ------------------------------------------------------------------ */
/* the INT 33h user callback                                          */
/*                                                                    */
/* Called by the driver with AX=event flags (bit 8 = the absolute      */
/* extension), BX=button state, CX/DX=position, SI/DI=mickey counters. */
/* It runs with interrupts off and must not call DOS, so it only stashes */
/* the six words in a ring and returns; print_pending() drains it.     */
/* ------------------------------------------------------------------ */
handler:
        pushw   %bp
        pushw   %ds
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %sp, %bp        /* 16-bit addressing has no SP base */
        movw    g_cnt, %si
        incw    %si
        movw    %si, g_cnt
        andw    $(SLOTS - 1), %si
        shl     $4, %si
        addw    $g_ring, %si
        movw    10(%bp), %ax
        movw    %ax, 0(%si)
        movw    8(%bp), %ax
        movw    %ax, 2(%si)
        movw    6(%bp), %ax
        movw    %ax, 4(%si)
        movw    4(%bp), %ax
        movw    %ax, 6(%si)
        movw    2(%bp), %ax
        movw    %ax, 8(%si)
        movw    0(%bp), %ax
        movw    %ax, 10(%si)
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popw    %ds
        popw    %bp
        lret                    /* the driver called us far; nothing to clean */

/* ------------------------------------------------------------------ */
/* print_pending: drain the ring through stdout                        */
/* ------------------------------------------------------------------ */
print_pending:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
pp_more:
        movw    g_cnt, %ax
        cmpw    g_print, %ax
        je      pp_done
        movw    g_print, %bx
        incw    %bx
        movw    %bx, g_print
        andw    $(SLOTS - 1), %bx
        shl     $4, %bx
        addw    $g_ring, %bx            /* BX = the oldest record's offset */
        movw    %bx, g_slot
        movb    $0x09, %ah
        movw    $msg_cb, %dx
        int     $0x21
        movw    g_print, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_axeq, %dx
        int     $0x21
        movw    g_slot, %si
        movw    0(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_bxeq, %dx
        int     $0x21
        movw    2(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_cxeq, %dx
        int     $0x21
        movw    4(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_dxeq, %dx
        int     $0x21
        movw    6(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_sieq, %dx
        int     $0x21
        movw    8(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_dieq, %dx
        int     $0x21
        movw    10(%si), %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21
        jmp     pp_more
pp_done:
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
/* print_poll: INT 33h/03h once per 8 BIOS ticks — the position the     */
/* driver reports when asked, as opposed to what it pushed at us        */
/* ------------------------------------------------------------------ */
print_poll:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        xorb    %ah, %ah
        int     $0x1a                   /* CX:DX = BIOS tick counter */
        movw    %dx, %ax
        subw    g_tick, %ax
        cmpw    $8, %ax
        jb      po_done
        movw    %dx, g_tick
        movw    $0x0003, %ax
        int     $0x33
        movw    %cx, g_pollx
        movw    %dx, g_polyy
        movw    %bx, g_pollb
        movb    $0x09, %ah
        movw    $msg_poll, %dx
        int     $0x21
        movw    g_pollx, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_dxeq, %dx
        int     $0x21
        movw    g_polyy, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_btn2, %dx
        int     $0x21
        movw    g_pollb, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21
po_done:
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
/* banner / put_hex                                                    */
/* ------------------------------------------------------------------ */
banner:
        movb    $0x09, %ah
        movw    $msg_start, %dx
        int     $0x21
        movw    g_drv, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_ver2, %dx
        int     $0x21
        movw    g_ver, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_btn, %dx
        int     $0x21
        movw    g_btn, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_max2, %dx
        int     $0x21
        movw    g_maxx, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_comma, %dx
        int     $0x21
        movw    g_maxy, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_caps, %dx
        int     $0x21
        movw    g_caps, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_win, %dx
        int     $0x21
        movw    g_winx, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_semi, %dx
        int     $0x21
        movw    g_winy, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21
        ret

/* put_hex: print AX as four hex digits through INT 21h/02h */
put_hex:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %ax, g_hex
        movb    $4, g_hex_n
ph_loop:
        movw    g_hex, %ax
        rolw    $4, %ax
        movw    %ax, g_hex
        andb    $0x0f, %al
        cmpb    $10, %al
        jb      ph_digit
        addb    $7, %al
ph_digit:
        addb    $0x30, %al
        movb    %al, %dl
        movb    $0x02, %ah
        int     $0x21
        decb    g_hex_n
        jnz     ph_loop
        popw    %dx
        popw    %cx
        popw    %bx
        ret

/* ------------------------------------------------------------------ */
/* data                                                               */
/* ------------------------------------------------------------------ */
msg_start:      .ascii  "\015\012PROBE drv=$"
msg_ver2:       .ascii  " ver=$"
msg_btn:        .ascii  " btn=$"
msg_btn2:       .ascii  " btn=$"
msg_max2:       .ascii  " max=$"
msg_caps:       .ascii  " caps=$"
msg_win:        .ascii  " win=$"
msg_semi:       .ascii  ",$"
msg_comma:      .ascii  ",$"
msg_wins:       .ascii  "\015\012PROBE WINDOW asked=$, set=$"
msg_arrow:      .ascii  " -> read $"
msg_handler:    .ascii  "\015\012PROBE HANDLER set\015\012$"
msg_done:       .ascii  "\015\012PROBE DONE\015\012$"
msg_nodrv:      .ascii  "\015\012PROBE NODRV\015\012$"
msg_cb:         .ascii  "\015\012CB   n=$"
msg_axeq:       .ascii  " ax=$"
msg_bxeq:       .ascii  " bx=$"
msg_cxeq:       .ascii  " cx=$"
msg_dxeq:       .ascii  " dx=$"
msg_sieq:       .ascii  " si=$"
msg_dieq:       .ascii  " di=$"
msg_poll:       .ascii  "\015\012POLL cx=$"
msg_nl:         .ascii  "\015\012$"

g_drv:
        .word   0
g_ver:
        .word   0
g_btn:
        .word   0
g_caps:
        .word   0
g_caps2:
        .word   0
g_maxx:
        .word   0
g_maxy:
        .word   0
g_maxrc:
        .word   0
g_winx:
        .word   0
g_winy:
        .word   0
g_cnt:
        .word   0
g_print:
        .word   0
g_slot:
        .word   0
g_tick:
        .word   0
g_pollx:
        .word   0
g_polyy:
        .word   0
g_pollb:
        .word   0
g_winx_set:
        .word   0
g_winy_set:
        .word   0
g_wina:
        .word   0
g_winb:
        .word   0
g_hex:
        .word   0
g_hex_n:
        .byte   0
g_pad:
        .byte   0
        /* The callback ring, SLOTS records of 6 words + 4 spare. The fill byte is
           0xAA, not 0: `ld --oformat binary` puts zero-filled space in .bss, which a
           .COM load does not clear, and the ring would start out as garbage. Only
           records the callback actually wrote are ever read (g_print < g_cnt), so the
           contents do not matter — being *present in the file* does. */
        .align 16
g_ring:
        .space  SLOTS * 16, 0xAA
g_end:
