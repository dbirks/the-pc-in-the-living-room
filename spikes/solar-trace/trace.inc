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
        .if (T_TMPFAR + 4) > T_HIST
        .error "layout: the header reaches into the histogram"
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
        .space 16                            /* T_FNFAIL: 8 words                */
        .space 16                            /* T_FNOK:   8 words                */
        .space 64                            /* T_NESTAB: 8 slots × 8 B          */
        .space 4                             /* T_TMPFAR (far)                   */
        .space T_HIST - (T_TMPFAR + 4)       /* reserved up to the histogram     */
        .space T_RING - T_HIST               /* T_HIST: 256 words                */
        .space T_NREC * T_RECSZ              /* the traced ring                  */
        .space T_NFAIL * T_RECSZ             /* the failure ring                 */
        .endif
