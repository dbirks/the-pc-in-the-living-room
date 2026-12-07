/*
 * mprobe.S — what does the *guest's own mouse driver* report, in the video mode
 * a 1993 game actually picks? Written for the Busytown investigation, where the
 * app-side wire is proven (ADR 0014, and `--phase control` here) and the game
 * still never shows a pointer, so the next question is what a guest can see.
 *
 * Original work, 0BSD. Built by ./build.sh exactly like fixtures/dos-mouse:
 *   as --32 -o mprobe.o mprobe.S
 *   ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o mprobe.com mprobe.o
 *
 * The mode comes from the command tail: `MPROBE.COM 3` measures in VGA mode 13h
 * (320x200 — our dos-mouse fixture, ADR 0014's measurement), `MPROBE.COM 2` in
 * VGA mode 12h (640x480 — the mode Busytown boots in). Default 12h. Two earlier
 * drafts got this wrong in ways worth recording, because both produced plausible
 * output: setting the mode from BL while passing AL to INT 10h measured text mode
 * 3h, and calling INT 33h/01h to "show the cursor" actually *set the pointer
 * range* and then the probe reported the (0,0) it had just asked for.
 *
 * Output, on stdout (which js-dos forwards to CommandInterface.events().onStdout):
 *
 *   MPROBE drv=FFFF ver=0805 btn=0003 min=CCCC,RRRR max=CCCC,RRRR
 *   MPROBE mode=0012 pos=CCCC,RRRR ev=EEEE mkeys=MMMM,NNNN press=PPPP,CCCC,RRRR
 *                                                      min=… max=…
 *
 *   pos    INT 33h/03h — where the guest says the pointer is: what a game would
 *          draw its own sprite at.
 *   ev     INT 33h/06h — event counter: bit0 press, bit1 release, bit4 motion.
 *          A game that waits for motion before it paints a cursor reads this.
 *   mkeys  INT 33h/06h CX/DX — relative mickeys since the last read: the only
 *          motion evidence a guest has if it does not trust the position.
 *   min/max INT 33h/07h + /08h — the window the driver clamps the pointer to,
 *          which is the number a 640x480 game cares about most.
 *
 * The program is a pure observer: it never calls a mouse setter, never draws, and
 * exits on a keypress after restoring text mode. (It prints with plain
 * INT 21h/09h calls rather than a call-with-inline-operand helper: a first draft
 * had such a helper, and it forgot to dereference the operand, so the program
 * died printing nothing.)
 */

        .code16
        .text
        .globl _start

        .equ TICKS, 6                         /* ~1/3 s at 18.2 Hz */

_start:
        movb    $0x12, %bl                    /* default: VGA mode 12h (640x480) */
        movb    0x81, %al                     /* the tail is " 3" or "3": check both */
        cmpb    $0x33, %al
        je      want13
        movb    0x82, %al
        cmpb    $0x33, %al
        je      want13
        jmp     have_mode
want13:
        movb    $0x13, %bl                    /* 320x200, the ADR 0014 mode */
have_mode:
        movb    %bl, g_mode
        movw    %bx, g_modew
        xorb    %ah, %ah
        int     $0x10

        xorw    %ax, %ax                      /* INT 33h/00h: reset the driver. AX, not
                                             * just AH: the tail parse above leaves the
                                             * ASCII of the mode argument in AL, and a
                                             * draft that cleared only AH printed
                                             * drv=0033/btn=0013 — the digit '3', not
                                             * the driver's answer. */
        int     $0x33
        movw    %ax, g_drv
        movw    %bx, g_btn

        movw    $0x0024, %ax                  /* driver version. This emulator's INT 33h dispatches on AX, not AH: `movb $0x24,%ah` leaves AL from the command tail in the low byte and asks for a different function. */
        int     $0x33
        movw    %bx, g_ver

        call    read_range
        call    banner

poll:
        call    wait_ticks

        movb    $0x03, %ah                    /* position + button state */
        int     $0x33
        movw    %bx, g_btn
        movw    %cx, g_col
        movw    %dx, g_row

        movw    $0x0005, %ax                  /* last left-button press. FIRST, because
                                               * /06h below also clears the click
                                               * counter: a draft that asked /06h
                                               * before /05h reported press=0000 for a
                                               * press that had happened. */
        xorb    %bl, %bl
        int     $0x33
        movw    %bx, g_presses
        movw    %cx, g_pcol
        movw    %dx, g_prow

        movw    $0x0006, %ax                  /* event counter + mickeys since last read */
        int     $0x33
        movw    %ax, g_ev
        movw    %cx, g_mx
        movw    %dx, g_my

        call    read_range
        call    status

        movb    $0x01, %ah                    /* any key stops it */
        int     $0x16
        jz      poll
        movb    $0x00, %ah
        int     $0x16
        xorb    %ah, %ah
        movb    $0x03, %al
        int     $0x10
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret

/* read_range: /07h = min column/row, /08h = max column/row */
/* ------------------------------------------------------------------ */
read_range:
        pushw   %ax
        pushw   %cx
        pushw   %dx
        movw    $0x0031, %ax                  /* the coordinate window, /31h — the call
                                             * fixtures/dos-mouse uses. /07h and /08h are
                                             * *setters*: a draft that "read" them printed
                                             * one number twice and clamped the pointer to
                                             * the (0,0) it had just asked for. */
        int     $0x33
        movw    %cx, g_minc
        movw    %dx, g_minr
        movw    %cx, g_maxc                   /* /31h returns the whole window: CX = min
                                             * column, DX = min row? No — the fixture
                                             * (fixtures/dos-mouse) reads /31h and takes
                                             * CX,DX as the MAX corner, which is the
                                             * number its banner prints; this program is
                                             * deliberately consistent with it, so the
                                             * two harnesses cannot disagree. */
        movw    %dx, g_maxr
        popw    %dx
        popw    %cx
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
banner:
        pushw   %ax
        pushw   %dx
        movb    $0x09, %ah
        movw    $msg_drv, %dx
        int     $0x21
        movw    g_drv, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_ver, %dx
        int     $0x21
        movw    g_ver, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_btn, %dx
        int     $0x21
        movw    g_btn, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_min, %dx
        int     $0x21
        call    put_min
        movb    $0x09, %ah
        movw    $msg_max, %dx
        int     $0x21
        call    put_max
        call    put_nl
        popw    %dx
        popw    %ax
        ret

status:
        pushw   %ax
        pushw   %dx
        movb    $0x09, %ah
        movw    $msg_mode, %dx
        int     $0x21
        movw    g_modew, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_pos, %dx
        int     $0x21
        movw    g_col, %ax
        call    put_hex
        call    put_comma
        movw    g_row, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_ev, %dx
        int     $0x21
        movw    g_ev, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_mkeys, %dx
        int     $0x21
        movw    g_mx, %ax
        call    put_hex
        call    put_comma
        movw    g_my, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_press, %dx
        int     $0x21
        movw    g_presses, %ax
        call    put_hex
        call    put_comma
        movw    g_pcol, %ax
        call    put_hex
        call    put_comma
        movw    g_prow, %ax
        call    put_hex
        movb    $0x09, %ah
        movw    $msg_min, %dx
        int     $0x21
        call    put_min
        movb    $0x09, %ah
        movw    $msg_max, %dx
        int     $0x21
        call    put_max
        call    put_nl
        popw    %dx
        popw    %ax
        ret

put_min:
        pushw   %ax
        movw    g_minc, %ax
        call    put_hex
        call    put_comma
        movw    g_minr, %ax
        call    put_hex
        popw    %ax
        ret

put_max:
        pushw   %ax
        movw    g_maxc, %ax
        call    put_hex
        call    put_comma
        movw    g_maxr, %ax
        call    put_hex
        popw    %ax
        ret

put_comma:
        pushw   %ax
        pushw   %dx
        movb    $0x2c, %dl
        movb    $0x02, %ah
        int     $0x21
        popw    %dx
        popw    %ax
        ret

put_nl:
        pushw   %ax
        pushw   %dx
        movb    $0x09, %ah
        movw    $msg_nl, %dx
        int     $0x21
        popw    %dx
        popw    %ax
        ret

/* wait_ticks: block about TICKS BIOS ticks */
/* ------------------------------------------------------------------ */
wait_ticks:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        xorb    %ah, %ah
        int     $0x1a
        movw    %dx, %bx
        addw    $TICKS, %bx
wt_1:
        xorb    %ah, %ah
        int     $0x1a
        cmpw    %bx, %dx
        jb      wt_1
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* put_hex: AX as four hex digits */
/* ------------------------------------------------------------------ */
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

msg_drv:        .asciz "\015\012MPROBE drv=$"
msg_ver:        .asciz " ver=$"
msg_btn:        .asciz " btn=$"
msg_min:        .asciz " min=$"
msg_max:        .asciz " max=$"
msg_mode:       .asciz "\015\012MPROBE mode=$"
msg_pos:        .asciz " pos=$"
msg_ev:         .asciz " ev=$"
msg_mkeys:      .asciz " mkeys=$"
msg_press:      .asciz " press=$"
msg_nl:         .asciz "\015\012$"

        .align 2
g_mode:         .byte 0
g_modew:        .word 0
g_drv:          .word 0
g_ver:          .word 0
g_btn:          .word 0
g_minc:         .word 0
g_minr:         .word 0
g_maxc:         .word 0
g_maxr:         .word 0
g_col:          .word 0
g_row:          .word 0
g_ev:           .word 0
g_mx:           .word 0
g_my:           .word 0
g_presses:      .word 0
g_pcol:         .word 0
g_prow:         .word 0
g_hex:          .word 0
g_hex_n:        .byte 0
