/*
 * m33log.S — a chained INT 33h logging TSR: what does a 1993 game ASK the mouse
 * driver, and what does the driver ANSWER?
 *
 * Retro Learning, Busytown (1993) investigation. Original work, 0BSD / public
 * domain, no third-party code, so it may live in the repo like fixtures/dos-mouse.
 *
 * Why: spikes/busytown-setup proved the app-side wire is alive (our own
 * fixtures/dos-mouse answers aimed taps in the same harness) and MPROBE.COM
 * proved what the driver answers a probe (present FFFF, version 8.05, window
 * 639x199). Both left the real question unasked: BUSYTOWN.EXE may not call the
 * functions we assume, or may call ones DOSBox does not implement. Only a handler
 * in front of the driver that chains can say.
 *
 * Build: ./build.sh — the same toolchain and flags as fixtures/dos-mouse/mouse.S:
 *   as --32 -o m33log.o m33log.S
 *   ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o m33log.com m33log.o
 *
 * Run from [autoexec] before the game:
 *   M33LOG.COM        log only
 *   M33LOG.COM V      log, and answer INT 33h/24h as 8.20 (BX=0814) instead of
 *                     DOSBox's 8.05          — the version-gate experiment
 *   M33LOG.COM R      log, and after every driver reset re-apply the pointer
 *                     window 0..639 x 0..479 — the range experiment
 *
 * Output: stdout only (js-dos forwards it as onStdout); nothing to read back out
 * of the guest filesystem. Lines:
 *
 *   M33 t=1A2B n=07FF u=0000 opts=0001 dumps=0003
 *   M33 f=0003 n=0120 in=0000,01C0,0078 out=0003,0000,01C0,0078 @16A0:023E
 *   M33 f=006D n=0001 in=0000,0000,0000 out=006D,0000,0000,0000 @16A0:0118
 *   M33 uir live=0001 mask=003F target=16A0:0B2C fired=0000 last=0001,0001,...
 *
 * One line per function number the game really called: n = how many times,
 * in/out = the arguments of and the driver's answer to the FIRST such call,
 * @ = the caller CS:IP (which code segment the game's mouse layer lives in).
 * `t=` is the BIOS tick counter, so two dumps give the call rate.
 * The uir line is about INT 33h/0Ch (and /14h): `target` is the game's own
 * routine, we put our stub in the driver's place, and `fired` counts how often
 * the driver called the game back — a handler installed and never fired is
 * exactly Busytown's symptom.
 * Function numbers outside 00h..3Fh (004Dh copyright, 006Dh version string,
 * vendor calls) get their own table, so an unexpected call is never invisible.
 *
 * Dumps are throttled — a function seen for the first time, ~200 calls since the
 * last dump, ~2 s of ticks with traffic, ScrollLock turned on — and capped at 30.
 *
 * Safety notes for anyone reusing this. The handler runs with interrupts off
 * (they were off when it was entered) and restores every register and the flags.
 * It calls DOS (INT 21h, to print) only from the game's own INT 33h call, i.e.
 * never while the game is inside a DOS call, which is the one thing that would
 * really crash it. It chains by pushing a fake interrupt frame and CALLing the
 * saved vector: DOSBox's INT 33h stub ends in IRET, which pops exactly those six
 * bytes, so the call returns with our frame intact. A driver that ended in RETF
 * instead would not like that, and neither would one that read DS on entry — DS
 * and BP stay OURS across the chain (the game's are on the frame and go back to
 * it on the way out), because `lcall *g_oldfar` has to read the far pointer from
 * our own data. DOSBox's INT 33h only ever looks at ES:DX. First version got
 * this backwards in both directions: it chained with the registers the
 * bookkeeping had left in them, so the driver saw AX=0000 for every function and
 * answered every call as a reset, and it read the tick counter while DS pointed
 * at 0040, so the values landed in the BIOS data area. Both produced a plausible
 * looking log. Resident size is under 3 KB.
 */

        .code16
        .text
        .globl _start

/* option bits, from the command tail */
        .equ OPT_VER,    1
        .equ OPT_RANGE,  2
        .equ OPT_NOSUB,  4

/* per-function record, 32 bytes (so the index is a shift), table 00h..3Fh */
        .equ R_CNT,   0                 /* calls, saturating at FFFFh          */
        .equ R_INB,   2                 /* first call's BX                     */
        .equ R_INC,   4                 /* first call's CX                     */
        .equ R_IND,   6                 /* first call's DX                     */
        .equ R_OUTA,  8                 /* the driver's AX to that first call  */
        .equ R_OUTB, 10
        .equ R_OUTC, 12
        .equ R_OUTD, 14
        .equ R_CS,   16                 /* caller CS of that first call        */
        .equ R_IP,   18                 /* caller IP of that first call        */
        .equ R_SIZE, 32
        .equ R_MAX,  64
        .equ O_MAX,   8                 /* "other function" slots              */

/* the frame our handler builds; SP points at the saved ES */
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

/* the stub's frame: the registers the game's handler is called with */
        .equ U_DS,    0
        .equ U_BP,    2
        .equ U_DI,    4
        .equ U_SI,    6
        .equ U_DX,    8
        .equ U_CX,   10
        .equ U_BX,   12
        .equ U_AX,   14

        .equ DUMP_MAX, 30

_start:
        movb    0x80, %cl                    /* command tail length            */
        testb   %cl, %cl
        jz      probed
        xorw    %di, %di
parse:
        movb    0x81(%di), %al
        incw    %di
        cmpb    $0x56, %al                   /* V or v */
        je      set_ver
        cmpb    $0x76, %al
        je      set_ver
        cmpb    $0x53, %al                   /* S or s: no substitution       */
        je      set_nosub
        cmpb    $0x73, %al
        je      set_nosub
        cmpb    $0x52, %al                   /* R or r */
        je      set_rng
        cmpb    $0x72, %al
        je      set_rng
        jmp     parse_next
set_ver:
        orb     $OPT_VER, g_opts
        jmp     parse_next
set_rng:
        orb     $OPT_RANGE, g_opts
        jmp     parse_next
set_nosub:
        orb     $OPT_NOSUB, g_opts
parse_next:
        decb    %cl
        jnz     parse

probed:
        movw    %cs, %ax
        movw    %ax, g_seg
        movb    $0x35, %ah                   /* what the driver's vector is    */
        movb    $0x33, %al
        int     $0x21
        movw    %bx, g_old_off
        movw    %es, g_old_seg
        call    probe_driver                 /* ver + window, straight from it */

        movb    $0x25, %ah                   /* install our handler            */
        movb    $0x33, %al
        movw    $h33, %dx
        int     $0x21

        movb    $0x35, %ah                   /* hook INT 74h to count the      */
        movb    $0x74, %al                   /* driver's own event dispatches  */
        int     $0x21
        movw    %bx, g_old74
        movw    %es, g_old74+2
        movb    $0x25, %ah
        movb    $0x74, %al
        movw    $h74, %dx
        int     $0x21

        call    banner                       /* one line: loaded, and as what  */

        movb    $0x31, %ah                   /* keep the whole image resident  */
        xorb    %al, %al
        movw    $((g_end - _start + 0x100 + 15) / 16), %dx
        int     $0x21
        jnc     gone
        movb    $0x09, %ah
        movw    $msg_fail, %dx
        int     $0x21
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
gone:
        ret

/* ------------------------------------------------------------------ */
/* probe_driver: ask the driver itself, before we stand in front of it  */
/* ------------------------------------------------------------------ */
probe_driver:
        movw    g_old_off, %ax
        movw    %ax, g_oldfar
        movw    g_old_seg, %ax
        movw    %ax, g_oldfar+2
        movw    $0x0024, %ax                 /* version: BH major, BL minor    */
        xorb    %bl, %bl
        pushfw
        lcall   *g_oldfar
        movw    %bx, g_pver
        movw    $0x0031, %ax                 /* window: AX/BX min, CX/DX max   */
        pushfw
        lcall   *g_oldfar
        movw    %ax, g_pmina
        movw    %bx, g_pminb
        movw    %cx, g_pmaxc
        movw    %dx, g_pmaxd
        ret

/* ------------------------------------------------------------------ */
/* banner                                                              */
/* ------------------------------------------------------------------ */
banner:
        movw    $msg_b0, %dx
        call    pstr
        movw    g_opts, %ax
        call    phex
        movw    $msg_b1, %dx
        call    pstr
        movw    g_old_seg, %ax
        call    phex
        movw    $msg_col, %dx
        call    pstr
        movw    g_old_off, %ax
        call    phex
        movw    $msg_b2, %dx
        call    pstr
        movw    g_pver, %ax
        call    phex
        movw    $msg_b3, %dx
        call    pstr
        movw    g_pmina, %ax
        call    phex
        call    pcom
        movw    g_pminb, %ax
        call    phex
        movw    $msg_b4, %dx
        call    pstr
        movw    g_pmaxc, %ax
        call    phex
        call    pcom
        movw    g_pmaxd, %ax
        call    phex
        movw    $msg_nl, %dx
        call    pstr
        ret

/* ------------------------------------------------------------------ */
/* h33 — the chained handler                                           */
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
        movw    %sp, %bp                     /* frame base; the game's BP is   */
        movw    %cs, %ax                     /* already saved on the frame     */
        movw    %ax, %ds                     /* our data is in our CS — and    */
        movw    F_AX(%bp), %ax               /* NOTHING of ours may be touched */
        cmpb    $0, g_busy                   /* before DS is ours: a first      */
        jne     reentrant                    /* draft stored the function       */
        movb    $1, g_busy                   /* number here, with the game's   */
        movw    %ax, g_fn                    /* DS still loaded, and wrote it  */
        movw    F_IP(%bp), %ax               /* into the game's own memory     */
        movw    %ax, g_cip
        movw    F_CS(%bp), %ax
        movw    %ax, g_ccs
        movw    %es, g_ces
        movw    $0, g_sub_es                 /* no handler substitution yet    */
        movb    $0, g_rec_first

        cmpw    $R_MAX, g_fn
        jae     other_rec
        movw    g_fn, %ax
        shl     $5, %ax                      /* R_SIZE = 32                    */
        movw    $g_tab, %di
        addw    %ax, %di
        jmp     have_rec
other_rec:
        call    find_other                   /* DI = its record                */
have_rec:
        movw    %di, g_rec
        cmpw    $0, R_CNT(%di)
        jne     counted
        movw    %bx, R_INB(%di)              /* first call of this kind        */
        movw    %cx, R_INC(%di)
        movw    %dx, R_IND(%di)
        movw    g_ccs, %ax
        movw    %ax, R_CS(%di)
        movw    g_cip, %ax
        movw    %ax, R_IP(%di)
        movb    $1, g_rec_first
        movb    $1, g_new
counted:
        cmpw    $0xffff, R_CNT(%di)
        jae     noinc
        incw    R_CNT(%di)
noinc:
        incw    g_total
        jnz     noflop
        incw    g_total_hi
noflop:
        movw    g_total, %ax
        subw    g_dump_calls, %ax
        movw    %ax, g_since

        movw    g_fn, %ax                    /* /0Ch and /14h: log the game's  */
        cmpw    $0x000c, %ax                 /* user handler and let the driver */
        je      sub_handler                  /* call our stub instead          */
        cmpw    $0x0014, %ax
        jne     decided
sub_handler:
        call    uir_sub
decided:
        call    read_bios
        call    decide
chain:
        movw    g_sub_es, %ax
        testw   %ax, %ax
        jz      chain2
        movw    %ax, F_ES(%bp)
        movw    g_sub_dx, %ax
        movw    %ax, F_DX(%bp)
chain2:
        movw    F_DX(%bp), %dx               /* the driver gets the game's own */
        movw    F_CX(%bp), %cx               /* registers back, not the ones   */
        movw    F_BX(%bp), %bx               /* our bookkeeping left lying     */
        movw    F_AX(%bp), %ax
        movw    F_SI(%bp), %si
        movw    F_DI(%bp), %di
        movw    F_ES(%bp), %es               /* possibly our stub, see uir_sub */
        pushfw                               /* the frame the driver's IRET    */
        lcall   *g_oldfar                    /* pops: so we come back here     */
        testb   $OPT_VER, g_opts             /* the version-gate experiment    */
        jz      no_ver
        cmpw    $0x0024, g_fn
        jne     no_ver
        movw    $0x0814, %bx                 /* report 8.20                    */
no_ver:
        movw    %ax, F_AX(%bp)               /* the answer the game gets       */
        movw    %bx, F_BX(%bp)
        movw    %cx, F_CX(%bp)
        movw    %dx, F_DX(%bp)
        cmpb    $0, g_rec_first              /* remember that first answer     */
        je      no_store
        movw    g_rec, %di
        movw    %ax, R_OUTA(%di)
        movw    %bx, R_OUTB(%di)
        movw    %cx, R_OUTC(%di)
        movw    %dx, R_OUTD(%di)
no_store:
        cmpw    $0x0014, g_fn                /* /14h and /1Fh answer in ES:DX:  */
        je      es_done                      /* leave what the driver put in   */
        cmpw    $0x001f, g_fn                /* ES there and only there; AX is */
        je      es_done                      /* free again, it is on the frame */
        movw    g_ces, %ax
        movw    %ax, F_ES(%bp)
es_done:
        testb   $OPT_RANGE, g_opts           /* the range experiment           */
        jz      no_rng
        cmpw    $0x0000, g_fn
        je      reapply
        cmpw    $0x0021, g_fn
        jne     no_rng
reapply:
        movw    $0x0007, %ax                 /* horizontal window 0..639       */
        movw    $0x0000, %cx
        movw    $0x027f, %dx
        pushfw
        lcall   *g_oldfar
        movw    $0x0008, %ax                 /* vertical window 0..479         */
        movw    $0x0000, %cx
        movw    $0x01df, %dx
        pushfw
        lcall   *g_oldfar
        movw    %cs, %ax
        movw    %ax, %ds                     /* (the pushfw above is consumed   */
no_rng:                                      /*  by the driver's IRET)          */
        movb    $0, g_busy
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

/* reentrant: we are already inside a call, so nothing may be recorded —
 * the per-call state is a single set of globals. Chain and get out. */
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

/* h74 — count the driver's INT 74h dispatches and pass them straight on.
 * The dispatch reaches the game's handler only if the driver decided to call
 * it, so this counts "the driver delivered an event", nothing more. */
h74:
        pushw   %ax
        pushw   %ds
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_74
        popw    %ds
        popw    %ax
        ljmp    *g_old74                     /* the frame below us is the      */
                                             /* driver's, untouched            */

/* ------------------------------------------------------------------ */
/* uir_sub: record the game's handler, substitute our stub              */
/* ------------------------------------------------------------------ */
uir_sub:
        movw    %es, %ax
        testw   %ax, %ax
        jz      uir_off
        testb   $OPT_NOSUB, g_opts            /* record only, and count the     */
        jz      uir_sub2                      /* driver's own dispatches via    */
        movw    %es, g_uir_seg                 /* an INT 74h hook instead        */
        movw    %dx, g_uir_ofs
        movw    %cx, g_uir_mask
        movw    $1, g_uir_live
        ret
uir_sub2:
        cmpw    $0, %dx
        je      uir_off
        movw    %es, g_uir_seg
        movw    %dx, g_uir_ofs
        movw    %dx, g_uir_target            /* a far pointer: offset first    */
        movw    %es, g_uir_target+2
        movw    %cx, g_uir_mask
        movw    $1, g_uir_live
        movw    g_seg, %ax
        movw    %ax, g_sub_es
        movw    $ustub, %ax
        movw    %ax, g_sub_dx
        ret
uir_off:
        movw    $0, g_uir_live
        ret

/* The stub the driver calls instead of the game's handler: records the event,
 * then jumps to the game's routine with every register as it found them. */
ustub:
        pushfw
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        pushw   %ds
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        incw    g_uir_n
        movw    U_AX(%bp), %ax
        movw    %ax, g_uir_a
        movw    U_BX(%bp), %ax
        movw    %ax, g_uir_b
        movw    U_CX(%bp), %ax
        movw    %ax, g_uir_c
        movw    U_DX(%bp), %ax
        movw    %ax, g_uir_d
        movw    U_SI(%bp), %ax
        movw    %ax, g_uir_si
        movw    U_DI(%bp), %ax
        movw    %ax, g_uir_di
        popw    %ds
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popfw
        ljmp    *g_uir_target

/* ------------------------------------------------------------------ */
/* find_other: a slot for a function number outside the main table.     */
/* AX is the function; returns DI = its record (scratch when full).     */
/* ------------------------------------------------------------------ */
find_other:
        pushw   %bx
        pushw   %cx
        xorw    %bx, %bx                     /* index                          */
fo_loop:
        cmpw    g_oth_n, %bx
        jae     fo_new
        movw    %bx, %cx
        addw    %cx, %cx                     /* 2 * index                      */
        movw    $g_oth_fn, %di
        addw    %cx, %di
        movw    (%di), %ax
        cmpw    g_fn, %ax
        je      fo_calc
        incw    %bx
        jmp     fo_loop
fo_new:
        movw    g_oth_n, %bx
        cmpw    $O_MAX, %bx
        jae     fo_dummy
        movw    %bx, %cx
        addw    %cx, %cx
        movw    $g_oth_fn, %di
        addw    %cx, %di
        movw    g_fn, %ax
        movw    %ax, (%di)
        incw    g_oth_n
fo_calc:
        movw    %bx, %ax
        shl     $5, %ax
        movw    $g_oth_tab, %di
        addw    %ax, %di
        jmp     fo_out
fo_dummy:
        movw    $g_oth_dummy, %di
fo_out:
        popw    %cx
        popw    %bx
        ret

/* ------------------------------------------------------------------ */
/* read_bios: the tick counter and the ScrollLock latch. Called between the   */
/* bookkeeping and the chain, so it may use any register the game passed in:  */
/* those live on the frame and are reloaded from it.                          */
/* ------------------------------------------------------------------ */
read_bios:
        pushw   %ds
        movw    $0x40, %dx                   /* DX = the BIOS data segment     */
        movw    %dx, %ds
        movb    0x17, %dh                    /* keyboard shift flags           */
        andb    $0x10, %dh                   /* bit 4 = ScrollLock latched     */
        movw    0x6c, %ax                    /* low 16 bits of the tick count  */
        movw    %cs, %dx
        movw    %dx, %ds                     /* store in OUR data, not at 0040 */
        movw    %ax, g_tick
        movb    %dh, g_sl_now
        popw    %ds
        ret

/* ------------------------------------------------------------------ */
/* decide: print now? and print if so                                   */
/* ------------------------------------------------------------------ */
decide:
        cmpb    $0, g_new
        jne     want
        cmpw    $200, g_since
        jae     want
        movw    g_tick, %ax
        subw    g_dump_tick, %ax
        cmpw    $36, %ax                    /* ~2 s at 18.2 Hz                 */
        jb      no_want
        cmpw    $0, g_since
        je      no_want
want:
        movb    $1, g_want
no_want:
        movb    g_sl_now, %al
        testb   %al, %al
        jz      no_sl
        cmpb    $0, g_sl_prev
        jne     no_sl
        movb    $1, g_want                  /* ScrollLock was just turned on   */
no_sl:
        movb    g_sl_now, %al
        movb    %al, g_sl_prev
        cmpb    $0, g_want
        je      no_dump
        cmpw    $DUMP_MAX, g_dumps
        jae     no_dump
        call    do_dump
        movb    $0, g_want
        movb    $0, g_new
        movw    g_total, %ax
        movw    %ax, g_dump_calls
        movw    g_tick, %ax
        movw    %ax, g_dump_tick
        incw    g_dumps
no_dump:
        ret

/* ------------------------------------------------------------------ */
/* do_dump                                                            */
/* ------------------------------------------------------------------ */
do_dump:
        movw    $msg_h0, %dx
        call    pstr
        movw    g_tick, %ax
        call    phex
        movw    $msg_h1, %dx
        call    pstr
        movw    g_total, %ax
        call    phex
        movw    $msg_h2, %dx
        call    pstr
        movw    g_uir_n, %ax
        call    phex
        movw    $msg_h3, %dx
        call    pstr
        movw    g_opts, %ax
        call    phex
        movw    $msg_h4, %dx
        call    pstr
        movw    g_dumps, %ax
        call    phex
        movw    $msg_h5, %dx
        call    pstr
        movw    g_fn, %ax
        call    phex
        movw    $msg_h6, %dx
        call    pstr
        movw    g_rec, %ax
        call    phex
        movw    $msg_h7, %dx
        call    pstr
        movw    g_ccs, %ax
        call    phex
        movw    $msg_col, %dx
        call    pstr
        movw    g_cip, %ax
        call    phex
        movw    $msg_h8, %dx
        call    pstr
        movw    0x10(%bp), %ax
        call    phex
        movw    $msg_h9, %dx
        call    pstr
        movw    g_nest, %ax
        call    phex
        movw    $msg_ha, %dx
        call    pstr
        movw    g_74, %ax
        call    phex
        movw    $msg_nl, %dx
        call    pstr

        movw    $0, g_ix
dl_loop:
        movw    g_ix, %ax
        movw    %ax, g_dump_fn
        shl     $5, %ax
        movw    $g_tab, %di
        addw    %ax, %di
        cmpw    $0, R_CNT(%di)
        je      dl_next
        call    dump_rec
dl_next:
        incw    g_ix
        cmpw    $R_MAX, g_ix
        jb      dl_loop

        movw    $0, g_ix
do_loop:
        movw    g_ix, %ax
        cmpw    g_oth_n, %ax
        jae     do_done
        addw    %ax, %ax
        movw    $g_oth_fn, %di
        addw    %ax, %di
        movw    (%di), %ax
        movw    %ax, g_dump_fn
        movw    g_ix, %ax
        shl     $5, %ax
        movw    $g_oth_tab, %di
        addw    %ax, %di
        cmpw    $0, R_CNT(%di)
        je      do_next
        call    dump_rec
do_next:
        incw    g_ix
        jmp     do_loop
do_done:
        call    dump_uir
        ret

/* dump_rec: DI = record, g_dump_fn = its function number */
dump_rec:
        pushw   %ax
        pushw   %cx
        movw    $msg_r0, %dx
        call    pstr
        movw    g_dump_fn, %ax
        call    phex
        movw    $msg_r1, %dx
        call    pstr
        movw    R_CNT(%di), %ax
        call    phex
        movw    $msg_r2, %dx
        call    pstr
        movw    R_INB(%di), %ax
        call    phex
        call    pcom
        movw    R_INC(%di), %ax
        call    phex
        call    pcom
        movw    R_IND(%di), %ax
        call    phex
        movw    $msg_r3, %dx
        call    pstr
        movw    R_OUTA(%di), %ax
        call    phex
        call    pcom
        movw    R_OUTB(%di), %ax
        call    phex
        call    pcom
        movw    R_OUTC(%di), %ax
        call    phex
        call    pcom
        movw    R_OUTD(%di), %ax
        call    phex
        movw    $msg_r4, %dx
        call    pstr
        movw    R_CS(%di), %ax
        call    phex
        movw    $msg_col, %dx
        call    pstr
        movw    R_IP(%di), %ax
        call    phex
        movw    $msg_nl, %dx
        call    pstr
        popw    %cx
        popw    %ax
        ret

/* dump_uir: the INT 33h/0Ch handler we are standing in front of */
dump_uir:
        movw    $msg_u0, %dx
        call    pstr
        movw    g_uir_live, %ax
        call    phex
        movw    $msg_u1, %dx
        call    pstr
        movw    g_uir_mask, %ax
        call    phex
        movw    $msg_u2, %dx
        call    pstr
        movw    g_uir_seg, %ax
        call    phex
        movw    $msg_col, %dx
        call    pstr
        movw    g_uir_ofs, %ax
        call    phex
        movw    $msg_u3, %dx
        call    pstr
        movw    g_uir_n, %ax
        call    phex
        movw    $msg_u4, %dx
        call    pstr
        movw    g_uir_a, %ax
        call    phex
        call    pcom
        movw    g_uir_b, %ax
        call    phex
        call    pcom
        movw    g_uir_c, %ax
        call    phex
        call    pcom
        movw    g_uir_d, %ax
        call    phex
        call    pcom
        movw    g_uir_si, %ax
        call    phex
        call    pcom
        movw    g_uir_di, %ax
        call    phex
        movw    $msg_nl, %dx
        call    pstr
        ret

/* ------------------------------------------------------------------ */
/* print helpers: all of them leave every register as they found it     */
/* ------------------------------------------------------------------ */
pstr:                                        /* DX = offset of a $-string      */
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

phex:                                        /* AX = value, four hex digits    */
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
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
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

pcom:                                        /* one comma                      */
        pushw   %ax
        pushw   %dx
        movb    $0x2c, %dl
        movb    $0x02, %ah
        int     $0x21
        popw    %dx
        popw    %ax
        ret

/* ------------------------------------------------------------------ */
/* messages                                                            */
/* ------------------------------------------------------------------ */
msg_fail:       .asciz "\015\012M33 TSR-FAILED$"
msg_nl:         .asciz "\015\012$"
msg_col:        .asciz ":$"
msg_b0:         .asciz "\015\012M33 install opts=$"
msg_b1:         .asciz " vec=$"
msg_b2:         .asciz " ver=$"
msg_b3:         .asciz " min=$"
msg_b4:         .asciz " max=$"
msg_h0:         .asciz "\015\012M33 t=$"
msg_h1:         .asciz " n=$"
msg_h2:         .asciz " u=$"
msg_h3:         .asciz " opts=$"
msg_h4:         .asciz " dumps=$"
msg_h5:         .asciz " seen=$"
msg_h6:         .asciz " rec=$"
msg_h7:         .asciz " from=$"
msg_h8:         .asciz " frax=$"
msg_h9:         .asciz " nest=$"
msg_ha:         .asciz " int74=$"
msg_r0:         .asciz "\015\012M33 f=$"
msg_r1:         .asciz " n=$"
msg_r2:         .asciz " in=$"
msg_r3:         .asciz " out=$"
msg_r4:         .asciz " @$"
msg_u0:         .asciz "\015\012M33 uir live=$"
msg_u1:         .asciz " mask=$"
msg_u2:         .asciz " target=$"
msg_u3:         .asciz " fired=$"
msg_u4:         .asciz " last=$"

/* ------------------------------------------------------------------ */
/* data (zero at load: the linker writes the zeros into the file)      */
/* ------------------------------------------------------------------ */
        .align 2
g_opts:         .word 0
g_seg:          .word 0
g_old_off:      .word 0
g_old_seg:      .word 0
g_oldfar:       .word 0, 0
g_pver:         .word 0
g_pmina:        .word 0
g_pminb:        .word 0
g_pmaxc:        .word 0
g_pmaxd:        .word 0
g_fn:           .word 0
g_cip:          .word 0
g_ccs:          .word 0
g_ces:          .word 0
g_rec:          .word 0
g_rec_first:    .byte 0
g_new:          .byte 0
g_busy:         .byte 0
g_nest:         .word 0
g_want:         .byte 0
g_sub_es:       .word 0
g_sub_dx:       .word 0
g_total:        .word 0
g_total_hi:     .word 0
g_since:        .word 0
g_dump_calls:   .word 0
g_dump_tick:    .word 0
g_dumps:        .word 0
g_tick:         .word 0
g_sl_now:       .byte 0
g_sl_prev:      .byte 0
g_ix:           .word 0
g_dump_fn:      .word 0
g_oth_n:        .word 0
g_hex:          .word 0
g_uir_live:     .word 0
g_uir_mask:     .word 0
g_uir_seg:      .word 0
g_uir_ofs:      .word 0
g_uir_target:   .word 0, 0
g_uir_n:        .word 0
g_uir_a:        .word 0
g_uir_b:        .word 0
g_uir_c:        .word 0
g_uir_d:        .word 0
g_uir_si:       .word 0
g_uir_di:       .word 0
g_old74:        .word 0, 0
g_74:           .word 0

g_tab:          .space R_SIZE * R_MAX
g_oth_fn:       .word 0,0,0,0,0,0,0,0
g_oth_tab:      .space R_SIZE * O_MAX
g_oth_dummy:    .space R_SIZE

g_end:
