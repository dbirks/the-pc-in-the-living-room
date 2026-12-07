/*
 * m33tstf.S — m33tst.S (spikes/busytown-int33log) with ONE byte changed: the
 * /0Ch call mask is FFFFh, the mask Busytown installs, not 003Fh. Same banner,
 * same wait, same reporting, so spikes/busytown-x/sweep.mjs reads either build
 * the same way. Why: DOSBox-X gates the user-handler call on
 * `mouse.sub_mask & event type` (src/ints/mouse.cpp, INT74_Handler), so a mask
 * difference is one candidate reason the game's handler behaves unlike ours.
 *
 * Build: ./build.sh. Original m33tst.S is 0BSD, Retro Learning; this copy is too.
 *
 * m33tst.S — a self-test for the m33log hook, and a positive control for the
 * question the Busytown log has to answer: does this DOSBox ever call a game's
 * INT 33h/0Ch event handler at all?
 *
 * Retro Learning, original work, 0BSD / public domain. Build: ./build.sh.
 *
 * Every call is written out longhand, with its own numbers in the arguments, and
 * the answer is printed by the test itself — so the logger's `f=`/`in=`/`out=`
 * lines can be checked against a known input, with no clever code in the test to
 * hide behind. Then it waits (ESC, or about 60 s) while the harness moves and
 * clicks, and reports what its handler was handed.
 *
 * stdout:
 *   TST drv=FFFF btn=0003 mode=0012
 *   TST fn=0000 in=1100,2200,3300 out=FFFF,0003,....,....
 *   ...
 *   TST wait
 *   TST done events=0005 presses=0002 last=0002,0000,00C0,0078,0000,0000
 *
 * Functions that would change the driver's state for the later taps (/07h, /08h,
 * /16h, /17h, /1Ah) are not called. Mode 12h, the mode Busytown boots in.
 */

        .code16
        .text
        .globl _start

_start:
        xorb    %ah, %ah
        movb    $0x12, %al                    /* VGA mode 12h, like the game   */
        int     $0x10

        xorw    %ax, %ax                      /* /00h: is a driver there?      */
        int     $0x33
        movw    %ax, g_drv
        movw    %bx, g_btn
        movw    $msg_drv, %dx
        call    puts
        movw    g_drv, %ax
        call    puthex
        movw    $msg_btn, %dx
        call    puts
        movw    g_btn, %ax
        call    puthex
        movw    $msg_mode, %dx
        call    puts
        movw    $0x0012, %ax
        call    puthex
        call    putnl

/* Each call below is written out longhand: the function number and a stamp of
 * its own in the arguments, so the logger's line can be read against it. */

        movw    $0x0000, %ax
        movw    $0x1100, %bx
        movw    $0x2200, %cx
        movw    $0x3300, %dx
        call    probe

        movw    $0x0003, %ax
        movw    $0x1103, %bx
        movw    $0x2203, %cx
        movw    $0x3303, %dx
        call    probe

        movw    $0x0004, %ax
        movw    $0x1104, %bx
        movw    $0x2204, %cx                  /* /04h: set the position        */
        movw    $0x0104, %dx
        call    probe

        movw    $0x0003, %ax
        xorw    %bx, %bx
        xorw    %cx, %cx
        xorw    %dx, %dx
        call    probe                         /* where is it now?              */

        movw    $0x0005, %ax
        xorw    %bx, %bx
        movw    $0x1105, %cx
        movw    $0x3305, %dx
        call    probe

        movw    $0x0006, %ax
        xorw    %bx, %bx
        movw    $0x1106, %cx
        movw    $0x3306, %dx
        call    probe

        movw    $0x000b, %ax
        movw    $0x110b, %bx
        movw    $0x220b, %cx
        movw    $0x330b, %dx
        call    probe

        movw    $0x0011, %ax
        movw    $0x1111, %bx
        movw    $0x2211, %cx
        movw    $0x3311, %dx
        call    probe

        movw    $0x0015, %ax
        movw    $0x1115, %bx
        movw    $0x2215, %cx
        movw    $0x3315, %dx
        call    probe

        pushw   %es
        movw    $0x0024, %ax
        xorw    %bx, %bx
        
        movw    $0x2224, %cx
        movw    $0x3324, %dx
        call    probe
        popw    %es

        movw    $0x0026, %ax
        xorw    %bx, %bx
        movw    $0x2226, %cx
        movw    $0x3326, %dx
        call    probe

        movw    $0x0031, %ax
        xorw    %bx, %bx
        movw    $0x2231, %cx
        movw    $0x3331, %dx
        call    probe

        movw    $0x004d, %ax
        xorw    %bx, %bx
        movw    $0x224d, %cx
        movw    $0x334d, %dx
        call    probe

        movw    $0x006d, %ax
        xorw    %bx, %bx
        movw    $0x226d, %cx
        movw    $0x336d, %dx
        call    probe

        pushw   %es
        movw    %cs, %ax
        movw    %ax, %es
        movw    $0x000c, %ax
        movw    $0xffff, %cx                  /* every event, as the game asks   */
        movw    $my_handler, %dx
        call    probe
        popw    %es

/* wait for the harness to move and click */
        movw    $msg_wait, %dx
        call    puts
        call    putnl
        movw    $100, g_left                  /* ~50 s: the harness taps in    */
wait_loop:
        movb    $0x01, %ah                    /* a key ends the wait           */
        int     $0x16
        jz      no_key
        xorb    %ah, %ah
        int     $0x16
        cmpb    $0x1b, %al
        je      done
no_key:
        call    wait_tick
        decw    g_left
        jnz     wait_loop
done:
        movw    $msg_done, %dx
        call    puts
        movw    g_events, %ax
        call    puthex
        movw    $msg_presses, %dx
        call    puts
        movw    g_presses, %ax
        call    puthex
        movw    $msg_last, %dx
        call    puts
        movw    g_e_ax, %ax
        call    puthex
        call    putcomma
        movw    g_e_bx, %ax
        call    puthex
        call    putcomma
        movw    g_e_cx, %ax
        call    puthex
        call    putcomma
        movw    g_e_dx, %ax
        call    puthex
        call    putcomma
        movw    g_e_si, %ax
        call    puthex
        call    putcomma
        movw    g_e_di, %ax
        call    puthex
        call    putnl
        xorb    %ah, %ah
        movb    $0x03, %al                    /* text mode again               */
        int     $0x10
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret

/* probe: AX=function, BX/CX/DX=args. Calls the driver, prints the question and
 * the answer, and restores the arguments for the caller. */
probe:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %es
        pushw   %di
        pushw   %si
        pushw   %bp
        movw    %ax, g_p_fn
        movw    %bx, g_p_bx
        movw    %cx, g_p_cx
        movw    %dx, g_p_dx
        movw    %es, g_p_es
        int     $0x33
        movw    %ax, g_p_oa
        movw    %bx, g_p_ob
        movw    %cx, g_p_oc
        movw    %dx, g_p_od
        movw    %es, g_p_oes
        movw    $msg_fn, %dx
        call    puts
        movw    g_p_fn, %ax
        call    puthex
        movw    $msg_in, %dx
        call    puts
        movw    g_p_bx, %ax
        call    puthex
        call    putcomma
        movw    g_p_cx, %ax
        call    puthex
        call    putcomma
        movw    g_p_dx, %ax
        call    puthex
        movw    $msg_out, %dx
        call    puts
        movw    g_p_oa, %ax
        call    puthex
        call    putcomma
        movw    g_p_ob, %ax
        call    puthex
        call    putcomma
        movw    g_p_oc, %ax
        call    puthex
        call    putcomma
        movw    g_p_od, %ax
        call    puthex
        movw    $msg_es, %dx
        call    puts
        movw    g_p_oes, %ax
        call    puthex
        call    putnl
        popw    %bp
        popw    %si
        popw    %di
        popw    %es
        popw    %dx
        popw    %cx
        popw    %bx
        ret

/* the event handler the driver is supposed to call */
my_handler:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %ds
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_events
        testb   $0x02, 14(%bp)                /* the mask bit for a left press */
        jz      no_press
        incw    g_presses
no_press:
        movw    14(%bp), %ax
        movw    %ax, g_e_ax
        movw    12(%bp), %ax
        movw    %ax, g_e_bx
        movw    10(%bp), %ax
        movw    %ax, g_e_cx
        movw    8(%bp), %ax
        movw    %ax, g_e_dx
        movw    6(%bp), %ax
        movw    %ax, g_e_si
        movw    4(%bp), %ax
        movw    %ax, g_e_di
        popw    %bp
        popw    %ds
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        lret

/* wait_tick: about one BIOS tick, so the loop is not a busy wait */
wait_tick:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        xorb    %ah, %ah
        int     $0x1a
        movw    %dx, %bx
        addw    $9, %bx                       /* half a second at 18.2 Hz      */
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

puts:                                        /* DX = $-string                   */
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movb    $0x09, %ah
        int     $0x21
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

puthex:                                      /* AX = value                      */
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %ax, g_hex
        movb    $4, %bl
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
        decb    %bl
        jnz     ph_loop
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

putcomma:
        pushw   %ax
        pushw   %dx
        movb    $0x2c, %dl
        movb    $0x02, %ah
        int     $0x21
        popw    %dx
        popw    %ax
        ret

putnl:
        pushw   %dx
        movw    $msg_nl, %dx
        movb    $0x09, %ah
        int     $0x21
        popw    %dx
        ret

msg_nl:         .asciz "\015\012$"
msg_drv:        .asciz "TST drv=$"
msg_btn:        .asciz " btn=$"
msg_mode:       .asciz " mode=$"
msg_fn:         .asciz "\015\012TST fn=$"
msg_in:         .asciz " in=$"
msg_out:        .asciz " out=$"
msg_es:         .asciz " es=$"
msg_wait:       .asciz "\015\012TST wait$"
msg_done:       .asciz "\015\012TST done events=$"
msg_presses:    .asciz " presses=$"
msg_last:       .asciz " last=$"

        .align 2
g_drv:          .word 0
g_btn:          .word 0
g_left:         .word 0
g_p_fn:         .word 0
g_p_bx:         .word 0
g_p_cx:         .word 0
g_p_dx:         .word 0
g_p_es:         .word 0
g_p_oa:         .word 0
g_p_ob:         .word 0
g_p_oc:         .word 0
g_p_od:         .word 0
g_p_oes:        .word 0
g_hex:          .word 0
g_events:       .word 0
g_presses:      .word 0
g_e_ax:         .word 0
g_e_bx:         .word 0
g_e_cx:         .word 0
g_e_dx:         .word 0
g_e_si:         .word 0
g_e_di:         .word 0
