import io, re, sys

p = 'picmask.S'
s = io.open(p, encoding='utf-8').read()
before = len(s)

def sub(a, b):
    global s
    if a not in s:
        sys.exit('MISSING:\n' + a[:200])
    s = s.replace(a, b, 1)

# ---- v2 note ---------------------------------------------------------------
sub(' * Where it samples, and why there are two hooks.',
""" * v2, after two bugs of my own were caught by the first two runs:
 *   - the census compared AX after `movw %cs,%ax` had already clobbered it, so
 *     every in-game line said `ax=0192 coth=ALL` and meant nothing;
 *   - the print cadence timed itself against the BIOS tick counter at 0040:6C,
 *     and this title takes INT 08h for itself (one run printed `v8=031C:391D`,
 *     where the BIOS keeps `F000:xxxx`): it spoke once at the loading screen
 *     and never again, on a clock the game had stopped.
 * So the cadence now runs on this program's own entry count, AX is saved before
 * anything touches it, and a `K` hook on INT 09h lets the harness ask for a
 * sample at a chosen moment with a harmless Shift press.
 *
 * Where it samples, and why there are two hooks.""")

# ---- K / A tail letters ----------------------------------------------------
sub("        .equ FLAG_INT33,  4                       /* T                           */",
    "        .equ FLAG_INT33,  4                       /* T                           */\n"
    "        .equ FLAG_KBD,    8                       /* K                           */")

sub("""        cmpb    $0x44, %al                        /* 'D'nnn                      */""",
"""        cmpb    $0x4B, %al                        /* 'K'                          */
        je      set_kbd
        cmpb    $0x6B, %al
        je      set_kbd
        cmpb    $0x44, %al                        /* 'D'nnn                      */""")

sub("""set_int33:
        orb     $FLAG_INT33, g_flags
        jmp     tail_loop""",
"""set_kbd:
        orb     $FLAG_KBD, g_flags
        jmp     tail_loop
set_int33:
        orb     $FLAG_INT33, g_flags
        jmp     tail_loop""")

# ---- save the INT 09h vector, install h9 -----------------------------------
sub("""        movb    $0x35, %ah                        /* INT 74h: the driver dispatch */""",
"""        movb    $0x35, %ah                        /* INT 09h: the keyboard, for K  */
        movb    $0x09, %al
        int     $0x21
        movw    %bx, g_old9
        movw    %es, g_old9+2
        movb    $0x35, %ah                        /* INT 74h: the driver dispatch */""")

sub("""no33:

/* --- banner, then go resident""",
"""no33:
        testb   $FLAG_KBD, g_flags                /* h9 on INT 09h, if K          */
        jz      no9
        movb    $0x25, %ah
        movb    $0x09, %al
        movw    $h9, %dx
        int     $0x21
no9:

/* --- banner, then go resident""")

# ---- census: AX saved before %cs touches it --------------------------------
sub("""        incw    g_33
        movw    %ax, g_last_ax
        cmpw    $0x0003, %ax""",
"""        incw    g_33
        movw    %ax, g_saved_ax                   /* the caller's AX, untouched  */
        cmpw    $0x0003, %ax""")
sub("""counted:
        call    sample""", """counted:
        movw    g_saved_ax, %ax
        movw    %ax, g_last_ax
        call    sample""")

# ---- cadence: our own entries, not the clock the game owns -----------------
sub("""        movw    g_now, %cx
        subw    g_last_tick, %cx
        jb      h1c_busy_done                     /* the counter wrapped          */
        cmpw    g_dump_ticks, %cx
        jb      h1c_busy_done""",
"""        movw    g_ticks, %cx                      /* OUR entries: 0040:6C is a   */
        subw    g_last_tick, %cx                  /* clock this title stops, so  */
        jb      h1c_busy_done                     /* it cannot be the metronome  */
        cmpw    g_dump_ticks, %cx
        jb      h1c_busy_done""")
sub("""        movw    g_now, %ax
        movw    %ax, g_last_tick
        incw    g_1clines""",
"""        movw    g_ticks, %ax
        movw    %ax, g_last_tick
        incw    g_1clines""")

# ---- the line carries both clocks ------------------------------------------
sub("""        movw    $p2_now, %di
        movw    g_now, %ax
        call    puthex""",
"""        movw    $p2_now, %di
        movw    g_ticks, %ax
        call    puthex
        movw    g_ticks, %ax
        cmpw    g_now, %ax
        jne     p2_live
        movb    $0x31, p2_own                      /* same number twice: the BIOS */
        jmp     p2_own_done                       /* clock has not moved since   */
p2_live:
        movb    $0x30, p2_own
p2_own_done:""")
sub('''p2_now: .ascii "0000 im2="''', '''p2_now: .ascii "0000 clk="
p2_own: .ascii "0 im2="''')
sub('''        .ascii "PIC2 t="
p2_now:''', '''        .ascii "PIC2 k="
p2_now:''')

# ---- h9: the on-demand sample ----------------------------------------------
sub("""/* --- h74: count one driver dispatch, chain --------------------------------- */""",
"""/* --- h9: INT 09h, the sample the harness asks for --------------------------- */
/* A Shift press is inert to this title (spikes/busytown-mouse: keys other than
 * Escape do nothing on the map, and Escape is our own overlay), so the harness
 * can request "tell me the PIC registers right now" at any moment.            */
h9:
        pushfw
        SAVEALL
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        cmpw    $0, g_busy
        jne     h9_chain
        movw    $1, g_busy
        incw    g_kbd
        call    tick_now
        call    sample
        call    unmask_maybe
        call    print_maybe2
        movw    $0, g_ask
        movw    $0, g_busy
h9_chain:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old9

/* --- h74: count one driver dispatch, chain --------------------------------- */""")

# ---- h74 also records the registers at the moment of a dispatch ------------
sub("""        movw    %ax, %ds
        incw    g_74
        RESTOREALL
        popfw
        ljmp    *%cs:g_old74""",
"""        movw    %ax, %ds
        incw    g_74
        call    tick_now
        call    sample                            /* the state as the driver enters */
        cmpw    g_dump_max, g_74lines
        jae     h74_done
        incw    g_74lines
        call    fill_pic2
        movb    $0x09, %ah
        movw    $pic2_line, %dx
        int     $0x21
h74_done:
        RESTOREALL
        popfw
        ljmp    *%cs:g_old74""")

sub("""g_last_ax:     .word 0""",
"""g_last_ax:     .word 0
g_saved_ax:    .word 0
g_ask:         .word 0
g_kbd:         .word 0
g_74lines:     .word 0
g_old9:        .word 0, 0""")

io.open(p, 'w', encoding='utf-8').write(s)
print('patched', before, '->', len(s))
