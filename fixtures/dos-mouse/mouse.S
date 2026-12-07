/*
 * mouse.S - original DOS .COM fixture that proves pointer input reaches a guest.
 *
 * Retro Learning. License: 0BSD / public domain (original work, no third-party
 * code). Build: ./build.sh (GNU as + GNU ld; nasm is not installed on these
 * machines, so the source is AT&T syntax like fixtures/dos-counter/counter.S).
 * It supports the mouse decision in docs/adr/0014-jsdos-mouse.md.
 *
 * What it draws (VGA mode 13h, 320x200):
 *   - the screen is solid BLUE (palette 1) and nothing moves unless the guest
 *     mouse state changes, so a host-side pixel diff over the picture is an
 *     idle control of about zero;
 *   - an 8x8 box top-left: BRIGHT GREEN when INT 33h/00h answered AX=0xFFFF
 *     (a mouse driver is there), RED when it did not — so a test can tell "no
 *     driver" apart from "driver, but nothing arrives";
 *   - a 3x3 WHITE dot at the position INT 33h/03h reports, every poll: where
 *     the *guest* thinks the pointer is. Moving the host pointer drags a white
 *     trail, which is the motion evidence;
 *   - a 20x20 LIGHT RED block centred on the position INT 33h/05h reports for
 *     every left-button press: a click mark at a known point;
 *   - one YELLOW 6x6 tick per registered press along the top, so a test can
 *     count clicks without parsing the picture;
 *   - the driver's own cursor is turned on with INT 33h/01h.
 *   - on stdout (INT 21h/09h, INT 21h/02h), which js-dos forwards to
 *     `CommandInterface.events().onStdout`, one banner line
 *       MOUSEFIX drv=FFFF ver=0805 btn=0002 max=03FF,00C7
 *     and one line per press: PRESS col=0050 row=0037. The banner is how a
 *     spike reads the driver's version and coordinate range — the numbers a
 *     game checks — without parsing pixels.
 *   - ESC restores text mode 3 and exits through INT 21h/4Ch.
 *
 * Coordinates: DOSBox reports the mouse in a 0..639 x 0..199 space in mode 13h,
 * so the pixel column is (returned column / 2) and the pixel row is the row.
 */

        .code16
        .text
        .globl _start

        .equ SCR_W, 320
        .equ SCR_H, 200

_start:
        xorb    %ah, %ah              /* AX=0013h: VGA mode 13h */
        movb    $0x13, %al
        int     $0x10

        xorw    %ax, %ax              /* INT 33h/00h: reset driver */
        int     $0x33
        movw    %ax, g_driver         /* FFFFh when a mouse is present */
        movw    %bx, g_buttons

        movw    $0x0001, %ax          /* INT 33h/01h: show the cursor */
        int     $0x33

        movw    $0x0024, %ax          /* INT 33h/24h: driver version in BX */
        int     $0x33
        movw    %bx, g_version
        movw    $0x0031, %ax          /* INT 33h/31h: min/max coordinate range */
        int     $0x33
        movw    %cx, g_maxx
        movw    %dx, g_maxy
        call    banner

        call    fill_screen           /* blue background */
        call    draw_frame
        call    draw_status

main_loop:
        movb    $0x03, %ah            /* INT 33h/03h: BX=buttons CX/DX=position */
        int     $0x33
        movw    %cx, g_col
        movw    %dx, g_row
        call    draw_dot

        movw    $0x0005, %ax          /* INT 33h/05h: left-button press data */
        xorb    %bl, %bl
        int     $0x33                 /* AX=state, BX=count, CX/DX=press spot */
        testw   %bx, %bx
        jz      no_press
        incw    g_presses
        movw    %cx, g_press_col
        movw    %dx, g_press_row
        call    print_press
        call    draw_tick
        call    draw_block
no_press:

        movb    $0x01, %ah            /* INT 16h/0101h: key waiting? */
        int     $0x16
        jz      no_key
        xorb    %ah, %ah              /* INT 16h/0000h: read it */
        int     $0x16
        cmpb    $0x1b, %al
        je      quit
no_key:
        call    wait_tick             /* one BIOS tick: about 55 ms */
        jmp     main_loop

quit:
        movw    $0x0003, %ax
        int     $0x10
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret

/* ------------------------------------------------------------------ */
/* banner / print_press: the stdout side of the fixture                */
/* ------------------------------------------------------------------ */
banner:
        movb    $0x09, %ah            /* INT 21h/09h: $-terminated string */
        movw    $msg_start, %dx
        int     $0x21
        movw    g_driver, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_ver, %dx
        int     $0x21
        movw    g_version, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_btn, %dx
        int     $0x21
        movw    g_buttons, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_max, %dx
        int     $0x21
        movw    g_maxx, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_comma, %dx
        int     $0x21
        movw    g_maxy, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21
        ret

print_press:
        movb    $0x09, %ah            /* "MOUSEFIX PRESS col=" */
        movw    $msg_press, %dx
        int     $0x21
        movw    g_press_col, %ax
        call    put_hex
        movb    $0x09, %ah            /* " row=" */
        movw    $msg_roweq, %dx
        int     $0x21
        movw    g_press_row, %ax
        call    put_hex
        movb    $0x09, %ah            /* cr-lf */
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
/* wait_tick: block until the low word of the BIOS tick counter moves  */
/* ------------------------------------------------------------------ */
wait_tick:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        xorb    %ah, %ah
        int     $0x1a                 /* CX:DX = tick counter */
        movw    %dx, %bx
wt_1:
        xorb    %ah, %ah
        int     $0x1a
        cmpw    %dx, %bx
        je      wt_1
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
/* fill_screen: the whole 320x200 screen to palette 1 (blue)           */
/* ------------------------------------------------------------------ */
fill_screen:
        pushw   %es
        pushw   %di
        movw    $0xa000, %ax
        movw    %ax, %es
        movw    $0x0101, %ax          /* blue in both bytes */
        movw    $0, %di
        movw    $(SCR_W * SCR_H / 2), %cx
        cld
        rep stosw
        popw    %di
        popw    %es
        ret

/* draw_frame: a 1 px grey rectangle: the picture's geometry, visibly  */
/*             320x200 and not something the host scaled badly.        */
/* ------------------------------------------------------------------ */
draw_frame:
        movw    $0, g_x
        movw    $0, g_y
        movb    $8, g_c
        movw    $SCR_W, g_w
        movw    $1, g_h
        call    fill_box
        movw    $0, g_x
        movw    $(SCR_H - 1), g_y
        movb    $8, g_c
        movw    $SCR_W, g_w
        movw    $1, g_h
        call    fill_box
        movw    $0, g_x
        movw    $0, g_y
        movb    $8, g_c
        movw    $1, g_w
        movw    $SCR_H, g_h
        call    fill_box
        movw    $(SCR_W - 1), g_x
        movw    $0, g_y
        movb    $8, g_c
        movw    $1, g_w
        movw    $SCR_H, g_h
        call    fill_box
        ret

/* draw_status: 8x8 driver box, green when INT 33h answered, red when not.
 * y = 24: INT 21h console writes print at text row 0, which in mode 13h is
 * pixel rows 0..15, and the box must survive the banner line.               */
/* ------------------------------------------------------------------ */
draw_status:
        movw    $3, g_x
        movw    $24, g_y
        cmpw    $0xffff, g_driver
        jne     ds_no
        movb    $10, g_c
        jmp     ds_go
ds_no:
        movb    $12, g_c
ds_go:
        movw    $8, g_w
        movw    $8, g_h
        call    fill_box
        ret

/* draw_dot: 3x3 white square at the position the driver reports */
/* ------------------------------------------------------------------ */
draw_dot:
        movw    g_col, %ax
        shrw    $1, %ax
        movw    %ax, g_x
        subw    $1, g_x
        movw    g_row, %ax
        movw    %ax, g_y
        subw    $1, g_y
        movb    $15, g_c
        movw    $3, g_w
        movw    $3, g_h
        call    fill_box
        ret

/* draw_block: 20x20 red block centred on the press position          */
/* ------------------------------------------------------------------ */
draw_block:
        movw    g_press_col, %cx
        movw    g_press_row, %dx
        shrw    $1, %cx
        movw    %cx, g_x
        subw    $10, g_x
        movw    %dx, g_y
        subw    $10, g_y
        movb    $12, g_c
        movw    $20, g_w
        movw    $20, g_h
        call    fill_box
        ret

/* draw_tick: one yellow 6x6 tick per press along the top, x = 16 + 8n */
/* ------------------------------------------------------------------ */
draw_tick:
        movw    g_presses, %ax
        decw    %ax                   /* the tick for *this* press */
        addw    %ax, %ax
        addw    %ax, %ax
        addw    %ax, %ax
        addw    %ax, %ax              /* x = (presses - 1) * 16 */
        cmpw    $280, %ax
        jae     dt_ret
        movw    %ax, g_x
        addw    $16, g_x
        movw    $182, g_y              /* along the bottom: the top strip is under
                                          the app's round Home button, whose
                                          translucent circle changes the pixel
                                          values a host test would read */
        movb    $14, g_c
        movw    $6, g_w
        movw    $6, g_h
        call    fill_box
dt_ret:
        ret

/* ------------------------------------------------------------------ */
/* fill_box: paint g_c over g_x,g_y, g_w wide, g_h high. Writes the    */
/* mode 13h framebuffer at A000:0 directly (one byte per pixel) and    */
/* clips at the screen edges, because 320x200 has no wrap-around.      */
/* Clobbers nothing the caller cares about.                            */
/* ------------------------------------------------------------------ */
fill_box:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %es
        call    clamp_box
        cmpw    $0, g_w
        je      fb_out
        cmpw    $0, g_h
        je      fb_out
        movw    $0xa000, %ax
        movw    %ax, %es
        movw    g_y, %ax
        movw    $SCR_W, %bx
        mulw    %bx                   /* DX:AX = y * 320, DX is 0 (< 64000) */
        addw    g_x, %ax
        movw    %ax, %di
        cld
fb_row:
        movb    g_c, %al
        movw    g_w, %cx
        rep stosb
        movw    $SCR_W, %ax
        subw    g_w, %ax
        addw    %ax, %di
        decw    g_h
        jnz     fb_row
fb_out:
        popw    %es
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* clamp_box: move g_x/g_y into the screen and shrink g_w/g_h to fit */
/* ------------------------------------------------------------------ */
clamp_box:
        pushw   %ax
        /* left edge */
        movw    g_x, %ax
        testw   %ax, %ax
        jns     cb_x1
        negw    %ax                   /* AX = -x: the part that hangs off left */
        cmpw    g_w, %ax
        jbe     cb_x0
        movw    g_w, %ax
cb_x0:
        subw    %ax, g_w
        movw    $0, g_x
cb_x1:
        movw    g_x, %ax
        testw   %ax, %ax
        jns     cb_x2
        movw    $0, g_x
cb_x2:
        cmpw    $SCR_W, %ax
        jb      cb_x3
        movw    $SCR_W, g_x
        movw    $0, g_w
cb_x3:
        /* width must not run past the right edge */
        movw    g_x, %ax
        addw    g_w, %ax
        cmpw    $SCR_W, %ax
        jbe     cb_y1
        movw    $SCR_W, %ax
        subw    g_x, %ax
        movw    %ax, g_w
cb_y1:
        /* top edge */
        movw    g_y, %ax
        testw   %ax, %ax
        jns     cb_y2
        negw    %ax
        cmpw    g_h, %ax
        jbe     cb_y0
        movw    g_h, %ax
cb_y0:
        subw    %ax, g_h
        movw    $0, g_y
cb_y2:
        movw    g_y, %ax
        testw   %ax, %ax
        jns     cb_y3
        movw    $0, g_y
cb_y3:
        cmpw    $SCR_H, %ax
        jb      cb_y4
        movw    $SCR_H, g_y
        movw    $0, g_h
cb_y4:
        movw    g_y, %ax
        addw    g_h, %ax
        cmpw    $SCR_H, %ax
        jbe     cb_done
        movw    $SCR_H, %ax
        subw    g_y, %ax
        movw    %ax, g_h
cb_done:
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
/* data                                                               */
/* ------------------------------------------------------------------ */
msg_start:      .ascii  "\015\012MOUSEFIX drv=$"
msg_ver:        .ascii  " ver=$"
msg_btn:        .ascii  " btn=$"
msg_max:        .ascii  " max=$"
msg_comma:      .ascii  ",$"
msg_press:      .ascii  "\015\012MOUSEFIX PRESS col=$"
msg_roweq:      .ascii  " row=$"
msg_nl:         .ascii  "\015\012$"
g_press_col:
        .word   0
g_press_row:
        .word   0
g_version:
        .word   0
g_maxx:
        .word   0
g_maxy:
        .word   0
g_hex:
        .word   0
g_hex_n:
        .byte   0
g_pad2:
        .byte   0
g_driver:
        .word   0
g_buttons:
        .word   0
g_presses:
        .word   0
g_col:
        .word   0
g_row:
        .word   0
g_x:
        .word   0
g_y:
        .word   0
g_w:
        .word   0
g_h:
        .word   0
g_c:
        .byte   0
g_pad:
        .byte   0
g_end:
        .word   0
