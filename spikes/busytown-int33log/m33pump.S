/*
 * m33pump.S — a shim that does the one thing this js-dos DOSBox will not do on
 * its own: call a game's INT 33h/0Ch user event handler.
 *
 * Retro Learning, Busytown (1993) investigation. Original work, 0BSD / public
 * domain. Build: ./build.sh (the same toolchain and flags as
 * fixtures/dos-mouse/mouse.S and m33log.S).
 *
 * WHY. spikes/busytown-int33log/README.md has the log: BUSYTOWN.EXE installs an
 * event handler (INT 33h/0Ch, call mask FFFFh) and then polls /03h and /0Bh, and
 * this emulator never once calls that handler. A game that paints its pointer
 * and reads its clicks from the callback therefore shows no cursor and ignores
 * every tap, which is the C4 reading carried since commit 40f76ab. Games that
 * poll (our own fixtures/dos-mouse) are unaffected: /03h, /05h and /0Bh work.
 *
 * WHAT IT DOES. An INT 33h hook that chains everything unchanged — the driver
 * still answers the game, and the answer the driver gave is what the game gets —
 * and remembers the handler and call mask the game installs. Then, at the end of
 * every call the game makes, it reads the driver once with /03h (which changes
 * nothing), works out what moved since the last look — the pointer position, and
 * button transitions edge-detected from the button state — and for each
 * condition the game asked to hear about, calls the game's handler with the
 * registers the MS driver contract specifies:
 *
 *   AX = the condition bit, BX = the button state, CX/DX = the position,
 *   SI/DI = the position delta since the last look, in mickey-like units.
 *
 * The game is called with its own DS and ES, restored from our frame, so it
 * cannot tell the difference from a driver calling it.
 *
 * MEASURED. With our own handler installed by m33tst.com it works: after three
 * host-side taps, m33tst reports `events=000C presses=0003` with the last event
 * at (01BF,0137) = (447,311) for a tap aimed at (0.70,0.65) of 640x480 = (448,
 * 312). The shim is transparent for Busytown too — the town map comes up and
 * stays up, byte-for-byte the same picture statistics as with no TSR at all.
 * BUT firing the game's handler from inside the game's own INT 33h call kills
 * Busytown within a second (the guest picture goes black and stays black): the
 * game is not reentrant there. The version that pumps from the INT 1Ch tick
 * instead — which is where a hardware driver would call from — is the obvious
 * next step and has NOT been measured on Busytown yet; see README.md.
 *
 * It never calls /05h or /06h, because reading those CLEARS the driver's press
 * and release counters and would steal clicks from a game that polls them, and
 * it never calls /0Bh, which would eat the mickey counts. The price is that
 * SI/DI are the position delta, not the driver's own mickey total.
 *
 * Usage from [autoexec]:  M33PUMP.COM      pump
 *                         M33PUMP.COM V    also answer INT 33h/24h as 8.20
 *                         M33PUMP.COM R    also re-apply 0..639 x 0..479 after a
 *                                          driver reset (DOSBox says 199 rows)
 *                         M33PUMP.COM N    note only: hook, chain, never pump —
 *                                          the transparency control
 *                         M33PUMP.COM X    look but never fire: the control that
 *                                          says whether firing is what kills it
 * Condition bits: 1 moved, 2 left press, 4 left release, 8 right press,
 * 16 right release, 32 middle press, 64 middle release.
 *
 * Handler rules, the ones that cost a debugging session each: nothing of ours
 * may be referenced before DS is loaded with our own segment; the game's
 * registers go back on the frame before we chain and the driver's answer goes
 * back after it; DS and BP stay ours across the chain because
 * `lcall *g_oldfar` has to read the far pointer out of our own data; and a
 * re-entrant INT 33h (the game's own handler polling) is chained and nothing
 * else. Resident block: under 1 KB.
 */

        .code16
        .text
        .globl _start

        .equ OPT_VER,    1
        .equ OPT_RANGE,  2
        .equ OPT_NOPUMP, 4
        .equ OPT_NOFIRE, 8

        .equ C_MOVE,     1
        .equ C_LPRESS,   2
        .equ C_LREL,     4
        .equ C_RPRESS,   8
        .equ C_RREL,     16
        .equ C_MPRESS,   32
        .equ C_MREL,     64

/* the frame our hook builds; SP points at the saved ES */
        .equ F_ES,    0
        .equ F_DS,    2
        .equ F_BP,    4
        .equ F_DI,    6
        .equ F_SI,    8
        .equ F_DX,   10
        .equ F_CX,   12
        .equ F_BX,   14
        .equ F_AX,   16

_start:
        movb    0x80, %cl                    /* the command tail               */
        testb   %cl, %cl
        jz      hooked
        xorw    %di, %di
parse:
        movb    0x81(%di), %al
        incw    %di
        cmpb    $0x56, %al                   /* V */
        je      set_ver
        cmpb    $0x76, %al
        je      set_ver
        cmpb    $0x52, %al                   /* R */
        je      set_rng
        cmpb    $0x72, %al
        je      set_rng
        cmpb    $0x4E, %al                   /* N: note only */
        je      set_nopump
        cmpb    $0x6E, %al
        je      set_nopump
        cmpb    $0x58, %al                   /* X: look, never fire */
        je      set_nofire
        cmpb    $0x78, %al
        je      set_nofire
        jmp     parse_next
set_ver:
        orb     $OPT_VER, g_opts
        jmp     parse_next
set_rng:
        orb     $OPT_RANGE, g_opts
        jmp     parse_next
set_nopump:
        orb     $OPT_NOPUMP, g_opts
        jmp     parse_next
set_nofire:
        orb     $OPT_NOFIRE, g_opts
parse_next:
        decb    %cl
        jnz     parse

hooked:
        movw    %cs, %ax
        movw    %ax, g_seg
        movb    $0x35, %ah                   /* ask for the driver's vector    */
        movb    $0x33, %al
        int     $0x21
        movw    %bx, g_oldfar                /* a far pointer: offset first    */
        movw    %es, g_oldfar+2
        movb    $0x25, %ah                   /* and stand in front of it       */
        movb    $0x33, %al
        movw    $h33, %dx
        int     $0x21

        movw    $msg_b0, %dx
        movb    $0x09, %ah
        int     $0x21

        movb    $0x31, %ah                   /* stay resident                  */
        xorb    %al, %al
        movw    $((g_end - _start + 0x100 + 15) / 16), %dx
        int     $0x21
        jnc     gone
        movw    $msg_fail, %dx
        movb    $0x09, %ah
        int     $0x21
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
gone:
        ret

/* ------------------------------------------------------------------ */
/* h33 — chain, remember the game's handler, then pump                  */
/* ------------------------------------------------------------------ */
h33:
        pushfw
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        pushw   %ds
        pushw   %es
        movw    %sp, %bp                     /* the frame base; the game's BP  */
        movw    %cs, %ax                     /* is already saved, so BP is free */
        movw    %ax, %ds                     /* DS is ours from here on        */
        movw    %bp, g_frame                 /* fire() borrows DS/ES from here */
        movw    F_AX(%bp), %ax               /* the function the game asked    */
        cmpb    $0, g_busy                   /* for, read from the frame, not  */
        jne     reentrant                    /* from AX: AX is about to be used */
        movb    $1, g_busy
        movw    %ax, g_fn

        cmpw    $0x000c, g_fn                /* note the handler the game      */
        je      note_handler
        cmpw    $0x0014, g_fn
        jne     chain
note_handler:
        movw    %es, %ax
        testw   %ax, %ax
        jz      chain
        cmpw    $0, %dx
        je      chain
        movw    %es, g_h_seg
        movw    %dx, g_h_ofs
        movw    %cx, g_h_mask
        movw    %dx, g_far_target            /* far pointer: offset, then seg  */
        movw    %es, g_far_target+2
        movw    $1, g_live
        call    prime                        /* start from the state right now */

chain:
        movw    F_DX(%bp), %dx               /* the driver gets the game's own */
        movw    F_CX(%bp), %cx               /* registers back, not the ones   */
        movw    F_BX(%bp), %bx               /* our bookkeeping left lying     */
        movw    F_AX(%bp), %ax
        movw    F_SI(%bp), %si
        movw    F_DI(%bp), %di
        movw    F_ES(%bp), %es
        pushfw                               /* the frame its IRET pops        */
        lcall   *g_oldfar

        pushw   %ax                          /* keep the driver's answer: a    */
        movw    %cs, %ax                     /* draft reloaded DS here with    */
        movw    %ax, %ds                     /* `mov %cs,%ax` and handed the   */
        popw    %ax                          /* game AX = our segment instead  */
                                             /* of FFFF, which is how Busytown */
                                             /* decided it had no mouse and    */
                                             /* quit to the prompt             */
        testb   $OPT_VER, g_opts
        jz      no_ver
        cmpw    $0x0024, g_fn
        jne     no_ver
        movw    $0x0814, %bx                 /* report driver 8.20             */
no_ver:
        movw    %ax, F_AX(%bp)               /* the answer the game gets       */
        movw    %bx, F_BX(%bp)
        movw    %cx, F_CX(%bp)
        movw    %dx, F_DX(%bp)
        cmpw    $0x0014, g_fn                /* /14h and /1Fh answer in ES:DX  */
        je      keep_es
        cmpw    $0x001f, g_fn
        je      keep_es
        jmp     rng
keep_es:
        movw    %es, F_ES(%bp)
rng:
        testb   $OPT_RANGE, g_opts
        jz      no_rng
        cmpw    $0x0000, g_fn
        je      reapply
        cmpw    $0x0021, g_fn
        jne     no_rng
reapply:
        movw    $0x0007, %ax                 /* the window a 640x480 game      */
        movw    $0x0000, %cx                 /* expects: a driver reset leaves */
        movw    $0x027f, %dx                 /* DOSBox saying 199 rows         */
        pushfw
        lcall   *g_oldfar
        movw    $0x0008, %ax
        movw    $0x0000, %cx
        movw    $0x01df, %dx
        pushfw
        lcall   *g_oldfar
        movw    %cs, %ax
        movw    %ax, %ds
no_rng:
        testb   $OPT_NOPUMP, g_opts
        jnz     done_pump
        call    pump_once
done_pump:
        movb    $0, g_busy
        jmp     out

reentrant:
        incw    g_nest
        movw    F_DX(%bp), %dx
        movw    F_CX(%bp), %cx
        movw    F_BX(%bp), %bx
        movw    F_AX(%bp), %ax
        movw    F_SI(%bp), %si
        movw    F_DI(%bp), %di
        movw    F_ES(%bp), %es
        pushfw
        lcall   *g_oldfar

out:
        popw    %es
        popw    %ds
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popfw
        iret

/* prime: take the driver's word for where things are now, so the act of
 * installing a handler is not itself reported as a movement. */
prime:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    $0x0003, %ax
        xorb    %bl, %bl
        pushfw
        lcall   *g_oldfar
        movw    %cx, g_col
        movw    %dx, g_row
        movw    %bx, g_btn
        movw    $0, g_mx
        movw    $0, g_my
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* pump_once: DS is ours. One /03h — the only driver call here, and it changes
 * nothing — then work out what a driver would have reported. */
pump_once:
        cmpw    $0, g_live
        je      po_ret
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    $0, g_cond
        movw    $0x0003, %ax
        xorb    %bl, %bl
        pushfw
        lcall   *g_oldfar
        cmpw    g_col, %cx
        jne     po_moved
        cmpw    g_row, %dx
        je      po_btn
po_moved:
        movw    %cx, %ax
        subw    g_col, %ax
        movw    %ax, g_mx
        movw    %dx, %ax
        subw    g_row, %ax
        movw    %ax, g_my
        movw    %cx, g_col
        movw    %dx, g_row
        movw    g_cond, %ax
        orb     $C_MOVE, %al
        movw    %ax, g_cond
po_btn:
        movw    %bx, g_newbtn                /* button edges, from /03h alone  */
        movw    %bx, %ax
        xorw    g_btn, %ax
        movw    %ax, g_diff
        andw    g_newbtn, %ax
        movw    %ax, g_down                  /* set now, clear before          */
        movw    g_diff, %ax
        andw    g_btn, %ax
        movw    %ax, g_up                    /* clear now, set before          */
        movw    g_newbtn, %ax
        movw    %ax, g_btn
        testb   $1, g_down
        jz      po_p1
        movw    g_cond, %ax
        orb     $C_LPRESS, %al
        movw    %ax, g_cond
po_p1:
        testb   $2, g_down
        jz      po_p2
        movw    g_cond, %ax
        orb     $C_RPRESS, %al
        movw    %ax, g_cond
po_p2:
        testb   $4, g_down
        jz      po_r1
        movw    g_cond, %ax
        orb     $C_MPRESS, %al
        movw    %ax, g_cond
po_r1:
        testb   $1, g_up
        jz      po_r2
        movw    g_cond, %ax
        orb     $C_LREL, %al
        movw    %ax, g_cond
po_r2:
        testb   $2, g_up
        jz      po_r3
        movw    g_cond, %ax
        orb     $C_RREL, %al
        movw    %ax, g_cond
po_r3:
        testb   $4, g_up
        jz      po_bit_loop
        movw    g_cond, %ax
        orb     $C_MREL, %al
        movw    %ax, g_cond
po_bit_loop:
        testb   $OPT_NOFIRE, g_opts
        jz      po_go
        movw    g_cond, %ax                  /* X: count what we would have    */
        andw    g_h_mask, %ax
        jz      po_out
        incw    g_would
        jmp     po_out
po_go:
        movw    $1, g_bit
po_bit:
        movw    g_bit, %ax
        andw    g_cond, %ax
        jz      po_bit_next
        andw    g_h_mask, %ax                /* only what the game asked for   */
        jz      po_bit_next
        movw    g_bit, %ax                   /* AX = the condition bit         */
        call    fire
po_bit_next:
        shlw    $1, g_bit
        movw    g_bit, %ax
        cmpw    $0x0080, %ax
        jb      po_bit
po_out:
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
po_ret:
        ret

/* fire: AX = the condition bit. Call the game's handler with its own DS:ES, as
 * a driver taking the call from hardware context would. */
fire:
        pushw   %es
        pushw   %ds
        movw    g_frame, %bp
        movw    F_ES(%bp), %es
        movw    F_DS(%bp), %ds
        movw    g_btn, %bx
        movw    g_col, %cx
        movw    g_row, %dx
        movw    g_mx, %si
        movw    g_my, %di
        lcall   *g_far_target
        popw    %ds
        popw    %es
        ret

msg_b0:         .asciz "\015\012M33PUMP hooked\015\012$"
msg_fail:       .asciz "\015\012M33PUMP TSR-FAILED\015\012$"

        .align 2
g_opts:         .word 0
g_seg:          .word 0
g_oldfar:       .word 0, 0
g_frame:        .word 0
g_fn:           .word 0
g_busy:         .byte 0
g_nest:         .word 0
g_live:         .word 0
g_h_seg:        .word 0
g_h_ofs:        .word 0
g_h_mask:       .word 0
g_far_target:   .word 0, 0
g_cond:         .word 0
g_bit:          .word 0
g_would:        .word 0
g_col:          .word 0
g_row:          .word 0
g_btn:          .word 0
g_newbtn:       .word 0
g_diff:         .word 0
g_down:         .word 0
g_up:           .word 0
g_mx:           .word 0
g_my:           .word 0

g_end:
