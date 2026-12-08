/*
 * trace.inc — the memory layout the tracer TSR (t21trc.S) writes and that the
 * dumper (tcdump.S) reads, as absolute offsets inside the TSR's load segment.
 *
 * Both programs are .COM images built with `ld -Ttext 0x100`, so each lives in
 * one segment starting at offset 0, and a .COM begins executing at 0x100 — so
 * the trace block cannot begin there. t21trc.S opens the image with a 3-byte
 * `jmp install` + one NOP and the block starts at T_HDR = 0x104. tcdump finds it
 * through the INT 5Dh vector (AH=35h): for a .COM the vector's *segment* is the
 * TSR's PSP == its data segment, so the offsets below are what it reads.
 * T_MAGIC/T_VER are checked first, so a foreign owner of INT 5Dh is reported
 * instead of misread.
 *
 * Every offset is derived from the one before it, so the block cannot drift: the
 * emitter in this file only lays down `.space` runs of those same constants.
 *
 * Every field is a word (2 bytes): no 32-bit stores inside an interrupt handler.
 * The counters are 16-bit and *saturate* (`incw` / `jne` / `decw`), because a
 * Windows 3.1 session passes 65 535 DOS calls easily and a wrapped counter would
 * be worse than a stuck one.
 */

        .equ T_MAGICV, 0xd1c0       /* word at T_MAGIC: the block is ours        */
        .equ T_VER,    0x5431       /* word at T_VER: 'T1'                       */
        .equ T_INTAPI, 0x5d         /* the private vector this TSR owns          */

/* --- header ------------------------------------------------------------ */
        .equ T_HDR,    0x104        /* image offset of the block                 */
        .equ T_MAGIC,  T_HDR        /* word T_MAGICV                             */
        .equ T_VEROF,  T_MAGIC + 2  /* word T_VER                                */
        .equ T_FLAGS,  T_VEROF + 2  /* word bit0 = 1 → no trampoline (tail `N`)  */
        .equ T_CURREC, T_FLAGS + 2  /* word record offset of the pending record  */
        .equ T_TOTAL,  T_CURREC + 2 /* word INT 21h calls seen (saturating)      */
        .equ T_TRACED, T_TOTAL + 2  /* word traced calls recorded                */
        .equ T_FAILED, T_TRACED + 2 /* word traced calls that returned an error  */
        .equ T_SEQ,    T_FAILED + 2 /* word next record sequence number          */
        .equ T_HEAD,   T_SEQ + 2    /* word traced-ring write index              */
        .equ T_FHEAD,  T_HEAD + 2   /* word failure-ring write index             */
        .equ T_OVF,    T_FHEAD + 2  /* word traced-ring wraps                    */
        .equ T_FOVF,   T_OVF + 2    /* word failure-ring wraps                   */
        .equ T_NEST,   T_FOVF + 2   /* word trampoline depth now                 */
        .equ T_NESTMAX,T_NEST + 2   /* word trampoline depth high-water          */
        .equ T_OLD21,  T_NESTMAX + 2/* far   previous INT 21h handler            */
        .equ T_OLD5D,  T_OLD21 + 4  /* far   previous INT 5Dh handler            */
        .equ T_INDOS,  T_OLD5D + 4  /* far   DOS InDOS flag (AH=34h)             */
        .equ T_DTA,    T_INDOS + 4  /* far   DTA at install time (AH=2Fh)        */
        .equ T_PSP,    T_DTA + 4    /* word our PSP segment (AH=62h)             */
        .equ T_TICK0,  T_PSP + 2    /* word BIOS tick counter at install         */
        .equ T_FNFAIL, T_TICK0 + 2  /* 8 words: errors per traced function slot  */
        .equ T_FNOK,   T_FNFAIL + 16/* 8 words: successes per traced slot        */
        .equ T_NESTAB, T_FNOK + 16  /* 8 slots × 8 B: retIP, retCS, recOff, rsvd */
        .equ T_TMPFAR, T_NESTAB + 64/* far   jump target staged for `post`       */

/* --- the DOS-idle flush (README §5, this is what solar-flush adds) --------
 * The block is only readable from DOS, and the Windows run cannot be brought
 * back to a prompt, so the hook below takes the idle notifications themselves
 * as its chance to write the raw block out with DOS calls:
 *   INT 28h  — DOS idle (raised by DOS itself while it waits for the keyboard);
 *   INT 2Fh/AX=1680h — "release current VM time slice", the idle call a program
 *     makes voluntarily, which is also the documented way a TSR gets service
 *     from inside Windows 3.x (RBIL INT 2F/1680, the Windows 3.1 DDK chapter on
 *     INT 2Fh notifications; both URLs in the spike README's §9).
 * The write happens only when DOS looks idle (InDOS 0, or 1 — the INT 28h
 * convention, temporarily cleared for the duration of our own calls), when a
 * traced record has appeared since the last flush, and at most every T_FPER
 * BIOS ticks. Everything the flush decides is counted here, so a run that
 * produces no C:\TRACE.BIN can still be read as a number. All of it lives in
 * the flushed range (T_HDR..T_TEND), so the file is self-describing.        */
        .equ T_OLD28,  T_TMPFAR + 4 /* far   previous INT 28h handler            */
        .equ T_OLD2F,  T_OLD28 + 4  /* far   previous INT 2Fh handler            */
        .equ T_28CNT,  T_OLD2F + 4  /* word INT 28h entries (saturating)         */
        .equ T_2FCNT,  T_28CNT + 2  /* word INT 2Fh entries with AX=1680h        */
        .equ T_2FALL,  T_2FCNT + 2  /* word every INT 2Fh entry seen             */
        .equ T_2F15,   T_2FALL + 2  /* word INT 2Fh entries with AH=15h — MSCDEX:
                                      the CD-ROM API. If the media check reaches
                                      the disc at all, this is where it shows up. */
        .equ T_28FL,   T_2F15  + 2  /* word flush attempts started               */
        .equ T_28OK,   T_28FL + 2   /* word flushes that wrote the whole block   */
        .equ T_FSTAT,  T_28OK + 2   /* word last flush status (0 = ok, see below)*/
        .equ T_FBYTES, T_FSTAT + 2  /* word bytes written by the last flush      */
        .equ T_FSEQ,   T_FBYTES + 2 /* word T_SEQ captured by the last flush     */
        .equ T_FTK,    T_FSEQ + 2   /* word BIOS tick at the last flush          */
        .equ T_28V,    T_FTK + 2    /* word InDOS byte seen at the last idle     */
        .equ T_FSKIP,  T_28V + 2    /* word idles refused: InDOS > 1             */
        .equ T_FBUSY,  T_FSKIP + 2  /* word idles refused: a flush was running   */
        .equ T_FNEW,   T_FBUSY + 2  /* word idles refused: nothing new to write  */
        .equ T_FTHRO,  T_FNEW + 2   /* word idles refused: throttle window       */
        .equ T_BUSY,   T_FTHRO + 2  /* word != 0 → inside the flush (guard)      */
        .equ T_FORCE,  T_BUSY + 2   /* word != 0 → ignore the throttle once      */
        .equ T_FPER,   T_FORCE + 2  /* word throttle window in BIOS ticks        */
        .equ T_FH,     T_FPER + 2   /* word the flush's file handle              */
        .equ T_TICK,   T_FH + 2     /* word BIOS tick staged by the idle hook    */
        .equ T_FIDLE,  T_TICK + 2   /* word idles counted since the last flush —
                                      the throttle. Not the BIOS tick counter: a
                                      guest sitting on a modal dialog spins INT 28h
                                      hundreds of times while 0040:006C crawls, and
                                      not T_28CNT either: that one saturates at
                                      0xFFFF inside the first second of the storm,
                                      and a saturating window is a closed window.  */
        .equ T_IDLEH,  T_FIDLE + 2   /* 8 words: histogram of the InDOS byte 0..7 */
        .equ T_EHDR,   T_IDLEH + 16 /* first byte of the reserved gap left over  */

        .equ T_HIST,   0x200        /* 256 words, one per INT 21h function code  */

/* --- records and rings ------------------------------------------------- */
        .equ T_RECSZ,  52
        .equ T_NREC,   256          /* traced ring slots                         */
        .equ T_NFAIL,  128          /* failure ring slots                        */
        .equ R_TAG,    0            /* word 0x5aa5 once written                  */
        .equ R_FN,     2            /* byte  INT 21h function code               */
        .equ R_ST,     3            /* byte  0 = ok, 1 = error, 0xee = no outcome*/
        .equ R_ERR,    4            /* word  returned AX when R_ST = 1           */
        .equ R_CS,     6            /* word  caller CS pushed by the trap        */
        .equ R_SEQ,    8            /* word  sequence number                     */
        .equ R_IDX,    10           /* word  index into the traced-function list */
        .equ R_NAME,   12           /* 40 bytes: ASCIIZ, forced-terminated       */
        .equ T_RING,   0x400
        .equ T_FRING,  T_RING + T_NREC * T_RECSZ      /* 0x3800                  */
        .equ T_TEND,   T_FRING + T_NFAIL * T_RECSZ    /* 0x5200                  */
/* What the idle flush writes: one raw image of the block, header first, so
 * file offset 0 is memory offset T_HDR. T_FSTAT composes the stage that gave
 * up with its DOS error: 0xC0|ee create, 0x40|ee write, 0x80|ee close, and
 * 0x41ee for a write that made no progress.                                  */
        .equ T_BUFSZ,  T_TEND - T_HDR /* = 20732 bytes today                     */

/* The TSR keeps itself resident with INT 21h/3100h and DX = this many
 * paragraphs: the block plus 2 KB of headroom for the code that follows it.
 * build.sh fails the build if the real image is larger, so the headroom can
 * never silently become a shortfall.                                   */
        .equ T_RESIDENT, 0x600      /* 24 576 B — code headroom included         */

/* --- traced function slots (index = R_IDX) ----------------------------- */
        .equ S_OPEN,   0            /* 3Dh                                      */
        .equ S_XOPEN,  1            /* 6Ch  (name at DS:DX+10)                  */
        .equ S_FIND1,  2            /* 4Eh                                      */
        .equ S_FINDN,  3            /* 4Fh                                      */
        .equ S_ATTR,   4            /* 43h                                      */
        .equ S_EXEC,   5            /* 4Bh  — entry only, never an outcome      */
        .equ S_NFUN,   6

        .equ R_LIVE,   0x5aa5
        .equ ST_OK,    0
        .equ ST_ERR,   1
        .equ ST_PEND,  0xee

/* --- emission (t21trc.S only) ------------------------------------------
 * One `.word`/`.space` run per field, in the order the equates above define,
 * and a guard on every adjacency: if an equate and the emission ever disagree,
 * the build stops instead of shipping a block whose code overlaps a ring (that
 * mistake cost this spike a whole debug cycle: the hook was written over by its
 * own failure records, 12 bytes before it executed).
 */
        .ifdef T_EMIT
        .if (T_CURREC + 2) != T_TOTAL
        .error "layout: T_TOTAL does not follow T_CURREC"
        .endif
        .if (T_TOTAL + 8) != T_HEAD
        .error "layout: T_HEAD does not follow T_SEQ"
        .endif
        .if (T_HEAD + 8) != T_NEST
        .error "layout: T_NEST does not follow T_FOVF"
        .endif
        .if (T_NEST + 4) != T_OLD21
        .error "layout: T_OLD21 does not follow T_NESTMAX"
        .endif
        .if (T_OLD21 + 4) != T_OLD5D
        .error "layout: T_OLD5D does not follow T_OLD21"
        .endif
        .if (T_OLD5D + 4) != T_INDOS
        .error "layout: T_INDOS does not follow T_OLD5D"
        .endif
        .if (T_INDOS + 4) != T_DTA
        .error "layout: T_DTA does not follow T_INDOS"
        .endif
        .if (T_DTA + 4) != T_PSP
        .error "layout: T_PSP does not follow T_DTA"
        .endif
        .if (T_PSP + 2) != T_TICK0
        .error "layout: T_TICK0 does not follow T_PSP"
        .endif
        .if (T_TICK0 + 2) != T_FNFAIL
        .error "layout: T_FNFAIL does not follow T_TICK0"
        .endif
        .if (T_FNFAIL + 16) != T_FNOK
        .error "layout: T_FNOK does not follow T_FNFAIL"
        .endif
        .if (T_FNOK + 16) != T_NESTAB
        .error "layout: T_NESTAB does not follow T_FNOK"
        .endif
        .if (T_NESTAB + 64) != T_TMPFAR
        .error "layout: T_TMPFAR does not follow T_NESTAB"
        .endif
        .if (T_TMPFAR + 4) != T_OLD28
        .error "layout: T_OLD28 does not follow T_TMPFAR"
        .endif
        .if (T_OLD28 + 4) != T_OLD2F
        .error "layout: T_OLD2F does not follow T_OLD28"
        .endif
        .if (T_OLD2F + 4) != T_28CNT
        .error "layout: T_28CNT does not follow T_OLD2F"
        .endif
        .if (T_28CNT + 42) != T_IDLEH
        .error "layout: the 21 idle-flush words must run T_28CNT..T_FIDLE"
        .endif
        .if (T_IDLEH + 16) != T_EHDR
        .error "layout: T_EHDR must follow the InDOS histogram"
        .endif
        .if T_EHDR > T_HIST
        .error "layout: the idle-flush header reaches into the histogram"
        .endif
        .if T_BUFSZ >= 0x8000
        .error "layout: the flushed block must fit one word of bytes"
        .endif
        .if (T_HIST + 512) != T_RING
        .error "layout: the histogram must be 256 words and end at T_RING"
        .endif
        .if (T_RING + T_NREC * T_RECSZ) != T_FRING
        .error "layout: the traced ring must end where the failure ring starts"
        .endif
        .if (T_FRING + T_NFAIL * T_RECSZ) != T_TEND
        .error "layout: the failure ring must end at T_TEND"
        .endif
        .word T_MAGICV                       /* T_MAGIC  = 0x104                */
        .word T_VER                          /* T_VEROF                         */
        .word 0, 0                           /* T_FLAGS, T_CURREC               */
        .word 0, 0, 0, 0                     /* T_TOTAL, T_TRACED, T_FAILED, T_SEQ */
        .word 0, 0, 0, 0                     /* T_HEAD, T_FHEAD, T_OVF, T_FOVF   */
        .word 0, 0                           /* T_NEST, T_NESTMAX                */
        .word 0, 0                           /* T_OLD21 (far: offset, segment)   */
        .word 0, 0                           /* T_OLD5D                          */
        .word 0, 0                           /* T_INDOS                          */
        .word 0, 0                           /* T_DTA                            */
        .word 0                              /* T_PSP                            */
        .word 0                              /* T_TICK0                          */
        .space (T_FNOK - T_FNFAIL)             /* T_FNFAIL: 8 words                */
        .space (T_NESTAB - T_FNOK)             /* T_FNOK:   8 words                */
        .space (T_TMPFAR - T_NESTAB)           /* T_NESTAB: 8 slots × 8 B          */
        .space (T_OLD28 - T_TMPFAR)            /* T_TMPFAR (far)                   */
        .space (T_OLD2F - T_OLD28)             /* T_OLD28 (far)                    */
        .space (T_28CNT - T_OLD2F)             /* T_OLD2F (far)                    */
        .space (T_IDLEH - T_28CNT)             /* T_28CNT .. T_FIDLE: derived, never */
        .space (T_EHDR - T_IDLEH)              /* the InDOS histogram              */
        .space T_HIST - T_EHDR              /* reserved up to the histogram     */
        .space T_RING - T_HIST               /* T_HIST: 256 words                */
        .space T_NREC * T_RECSZ              /* the traced ring                  */
        .space T_NFAIL * T_RECSZ             /* the failure ring                 */
        .endif
