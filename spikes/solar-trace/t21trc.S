/*
 * t21trc.S — INT 21h file-access tracer TSR, our own source, 0BSD.
 * Build with ./build.sh (GNU as + GNU ld, AT&T syntax, like this repo's other
 * DOS programs — nasm is not installed here).
 *
 * Why. research/compatibility/msb-solar-system.json has sat at C3 for six rounds
 * with one symptom: MSBSOLAR.EXE launches inside the Windows 3.1 guest and answers
 * "Problem loading or finding files. Please run Magic School Bus Setup again.".
 * Every round so far *reasoned* about the cause (missing media runtime — closed by
 * measurement in spikes/win31-vfw; CD layer/ISO structures — closed by ADR 0017;
 * drive letter, working directory, memory gate — varied in place, no change) and
 * nobody ever asked the guest which name it could not find. This TSR answers that:
 * it hooks INT 21h before Windows loads, records the file name and (by trampolining
 * the call) the returned error code of every open / extended open / find-first /
 * find-next / get-set-attribute, plus every EXEC as a timeline marker, into a ring
 * buffer in low memory. `TCDUMP.COM` (tcdump.S) prints the buffer.
 *
 * It also keeps a 256-word histogram of *every* INT 21h function it sees, which is
 * how the run answers the prior question — does a pre-Windows hook see a Windows
 * 3.1 guest's file I/O at all? An empty traced ring next to a busy histogram of
 * non-file functions would mean the guest's file API bypasses DOS (32-bit FS
 * manager), and the honest conclusion is "try `win /s`" — the task's fallback.
 *
 * Rules this code obeys, because the last two TSR authors in this repo were bitten
 * by exactly these (spikes/busytown-int33log/m33log.S h74 returns through the
 * *interrupted program's* DS, spikes/busytown-x found the same class of bug):
 *   - the hook saves every register it touches and the flags, sets DS := CS before
 *     touching its own data, and restores DS/ES from the frame it pushed, not from
 *     what happens to be in the register;
 *   - every control transfer out of the hook is `%cs`-qualified (`ljmp *%cs:T_OLD21`,
 *     `movw %cs, 22(%bp)`), never a bare far pointer read through DS;
 *   - reading the caller's ASCIIZ happens with DS := caller's DS and stores through
 *     a `%cs:` override, so a wild DS cannot make us write into the interrupted
 *     program;
 *   - the hook never calls DOS on its own path. File I/O for the log happens in
 *     TCDUMP, at the DOS prompt, where DOS is idle.
 *
 * The trampoline. To see the *result* of a call we must see it return. For a traced
 * call the hook overwrites the return far pointer on the guest stack with our `post`
 * stub and keeps the real one in a slot table; `post` records AX and CF, then jumps
 * to the real target. Two known limits, both deliberate:
 *   - AH=4Bh (EXEC) is never trampolined: a child program's exit restores the
 *     parent's stack, which would silently undo the patch and leak a depth slot.
 *     EXEC records are therefore status `--` (entry only). A fresh EXEC at depth 0
 *     also clears the depth, which is what keeps a leaked slot from ever
 *     accumulating across program launches.
 *   - depth is capped at 8; past that the hook passes calls through unrecorded
 *     rather than corrupt anything, and T_NESTMAX reports the high-water mark.
 *   `T21TRC N` disables the trampoline entirely (entry records only) — the switch to
 *     fall back on if a guest ever dies with this hook loaded.
 *
 * Ring buffers: 256 traced records (newest overwrite oldest, T_OVF counts wraps) and
 * a separate 128-record ring that only ever receives *failed* calls, so a noisy boot
 * cannot push the interesting failures out of the log.
 *
 * Private API on INT 5Dh (unused in the IBM/DOS vector list, and Windows 3.1 does
 * not claim it): AX=0xD1C0 → DX=T_VER (alive); AX=0xD1C1 → reset counters and rings,
 * DX=0xD1C0; AX=0xD1C2 → flush C:\TRACE.BIN now, ignoring the throttle, DX=0 on a
 * write that landed and DX=0xFFFF when the attempt was refused (busy / DOS busy /
 * nothing new); anything else chains to the previous vector untouched.
 *
 * The DOS-idle flush (the point of this round; spikes/solar-trace/README.md §5).
 * The buffer is only readable from DOS and the Windows run cannot be brought back
 * to a prompt, so the TSR writes the raw block itself — header + rings, T_BUFSZ
 * bytes, one image starting at memory offset T_HDR — to C:\TRACE.BIN, out of the
 * idle notifications, which are the documented places where a TSR may call DOS:
 *   INT 28h          DOS idle, raised by DOS while its keyboard wait loops spin;
 *   INT 2Fh/AX=1680h "release current VM time slice", the idle call a program makes
 *                    voluntarily — under Windows 3.x this is how a TSR gets service
 *                    (and DOS is idle when KERNEL issues it).
 * Both hooks count themselves (T_28CNT, T_2FALL/T_2FCNT) *before* they decide, so a
 * run that produces no file is still measurable: T_FSKIP says "DOS was busy", T_FNEW
 * "nothing new", T_FTHRO "throttled", and T_28CNT=0/T_2FCNT=0 with a busy histogram
 * says this guest never hands an idle point to a TSR at all — which is the evidence
 * the task's fallback (`win /s`, standard mode) is asking for.
 * Safety, per the classic TSR recipe (Art of Assembly ch.18-3, tsrdemo2.asm, RBIL
 * INT 28): re-entrancy guard first (T_BUSY, and while it is set the INT 21h hook
 * chains without recording so our own create/write/close calls stay out of the log),
 * the InDOS byte must read 0 (truly idle) or 1 (the INT 28h convention — then it is
 * cleared for the duration and put back to 1 afterwards, which is exactly what the
 * interrupted DOS expects to find), every segment register is saved and restored
 * from the pushed frame, and every exit is `%cs`-qualified.
 */

        .code16
        .text
        .globl _start
        .equ T_EMIT, 1

_start:
        jmp     install
        .byte   0x90
        .include "trace.inc"

/* --- saturating 16-bit increment: a wrapped counter is worse than a stuck one --- */
        .macro  SATINC where
        incw    \where
        jne     9f
        decw    \where
9:
        .endm

/* ======================= the INT 21h hook ==============================
 * Stack on entry: 0 = retIP, 2 = retCS, 4 = FLAGS (all pushed by the trap).
 * After the ten pushes below, BP addresses the frame:
 *   0 BP  2 DI  4 SI  6 DX  8 CX  10 BX  12 AX  14 ES  16 DS  18 FLAGS
 *  20 retIP  22 retCS  24 FLAGS-on-entry
 * Every register below BP is saved, so the body may use them freely.
 */
h21:
        pushfw
        pushw   %ds
        pushw   %es
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        cmpw    $0, T_BUSY                  /* our own idle flush is calling DOS:  */
        jne     chain                       /* chain, and keep it out of the log   */
        SATINC  T_TOTAL
        movw    12(%bp), %ax                /* the caller's AX                     */
        movb    %ah, %bl
        xorb    %bh, %bh
        addw    %bx, %bx
        incw    T_HIST(%bx)                 /* histogram of everything             */
        cmpb    $0x3d, %ah
        je      tr0
        cmpb    $0x6c, %ah
        je      tr1
        cmpb    $0x4e, %ah
        je      tr2
        cmpb    $0x4f, %ah
        je      tr3
        cmpb    $0x43, %ah
        je      tr4
        cmpb    $0x4b, %ah
        je      tr5
        jmp     chain
tr0:    movw    $S_OPEN,  %si
        jmp     traced
tr1:    movw    $S_XOPEN, %si
        jmp     traced
tr2:    movw    $S_FIND1, %si
        jmp     traced
tr3:    movw    $S_FINDN, %si
        jmp     traced
tr4:    movw    $S_ATTR,  %si
        jmp     traced
tr5:    movw    $S_EXEC,  %si

/* --- a call we care about: write the record, then arm the trampoline ---- */
traced:
        cmpw    $8, T_NEST
        jge     chain                       /* nesting cap: pass through unrecorded */
        cmpw    $S_EXEC, %si
        jne     rec_go
        cmpw    $0, T_NEST                  /* a fresh program image: forget stale  */
        jne     rec_go
        movw    $0, T_NEST
rec_go:
        movw    T_HEAD, %bx
        incw    T_HEAD
        cmpw    $T_NREC, T_HEAD
        jne     2f
        movw    $0, T_HEAD
        SATINC  T_OVF
2:
        movw    $T_RECSZ, %ax
        mulw    %bx                           /* DX:AX = idx * sizeof(record)         */
        addw    $T_RING, %ax
        movw    %ax, T_CURREC
        movw    %ax, %di
        movw    $R_LIVE, R_TAG(%di)
        movw    12(%bp), %ax
        movb    %ah, R_FN(%di)
        movb    $ST_PEND, R_ST(%di)
        movw    $0, R_ERR(%di)
        movw    22(%bp), %ax
        movw    %ax, R_CS(%di)
        movw    T_SEQ, %ax
        movw    %ax, R_SEQ(%di)
        movw    %si, R_IDX(%di)
        SATINC  T_SEQ
        SATINC  T_TRACED
/* --- the name: read through the caller's DS, store through %cs: ---------- */
        addw    $R_NAME, %di
        movw    6(%bp), %ax                   /* the caller's DX                    */
        cmpw    $S_XOPEN, %si
        jne     3f
        addw    $10, %ax                      /* 6Ch: ASCIIZ sits at DS:DX+10       */
3:
        movw    %ax, %si
        movw    $39, %cx
        pushw   %ds
        movw    16(%bp), %ax
        movw    %ax, %ds                      /* DS := the interrupted program's    */
4:
        movb    (%si), %al
        testb   %al, %al
        je      5f
        movb    %al, %cs:(%di)
        incw    %si
        incw    %di
        decw    %cx
        jne     4b
5:
        movb    $0, %cs:(%di)                 /* always terminated, even truncated  */
        popw    %ds
/* --- arm: stash the real return target, point the stack at `post` -------- */
        cmpw    $S_EXEC, %si
        je      chain
        cmpw    $0, T_FLAGS
        jne     chain                       /* `T21TRC N` → entry records only     */
        movw    T_NEST, %bx
        addw    %bx, %bx
        addw    %bx, %bx
        addw    %bx, %bx
        addw    $T_NESTAB, %bx               /* slot = T_NESTAB + depth * 8        */
        movw    20(%bp), %ax
        movw    %ax, 0(%bx)
        movw    22(%bp), %ax
        movw    %ax, 2(%bx)
        movw    T_CURREC, %ax
        movw    %ax, 4(%bx)
        movw    $post, 20(%bp)
        movw    %cs, 22(%bp)
        movw    T_NEST, %ax
        incw    %ax
        movw    %ax, T_NEST
        cmpw    T_NESTMAX, %ax
        jle     6f
        movw    %ax, T_NESTMAX
6:
        jmp     chain

/* --- out: hand the trap to the handler we displaced, untouched ----------- */
chain:
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popw    %es
        popw    %ds
        popfw
        ljmp    *%cs:T_OLD21

/* ======================= the trampoline target =========================
 * Entered by the real handler's RETF, so the stack here is
 *   0 = retIP (ours, stale now), 2 = retCS, 4 = the FLAGS DOS left for the caller.
 * Frame after the eight pushes:
 *   0 BP  2 DI  4 SI  6 BX  8 ES  10 DS  12 AX  14 FLAGS  16 retIP  18 retCS
 */
post:
        pushfw
        pushw   %ax
        pushw   %ds
        pushw   %es
        pushw   %bx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        movw    T_NEST, %ax
        decw    %ax
        jns     7f                            /* counter lost (should not happen):  */
        movw    $0, T_NEST                    /* stay sane and use slot 0           */
        movw    $0, %ax
        jmp     7f
7:
        movw    %ax, T_NEST
        movw    %ax, %bx
        addw    %bx, %bx
        addw    %bx, %bx
        addw    %bx, %bx
        addw    $T_NESTAB, %bx
        movw    0(%bx), %ax
        movw    %ax, T_TMPFAR                 /* where the caller must actually go  */
        movw    2(%bx), %ax
        movw    %ax, T_TMPFAR+2
        movw    4(%bx), %di                   /* the record to patch                */
        testb   $1, 14(%bp)                   /* CF as DOS returned it              */
        jz      post_ok
        movw    12(%bp), %ax
        movw    %ax, R_ERR(%di)
        movb    $ST_ERR, R_ST(%di)
        SATINC  T_FAILED
        movw    R_IDX(%di), %ax
        addw    %ax, %ax
        movw    %ax, %si
        incw    T_FNFAIL(%si)
        call    copy_to_fail
        jmp     post_out
post_ok:
        movb    $ST_OK, R_ST(%di)
        movw    R_IDX(%di), %ax
        addw    %ax, %ax
        movw    %ax, %si
        incw    T_FNOK(%si)
post_out:
        popw    %bp
        popw    %di
        popw    %si
        popw    %bx
        popw    %es
        popw    %ds
        popw    %ax
        popfw
        ljmp    *%cs:T_TMPFAR

/* --- duplicate the patched record into the failures-only ring ------------ */
copy_to_fail:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %es
        movw    T_FHEAD, %bx
        incw    T_FHEAD
        cmpw    $T_NFAIL, T_FHEAD
        jne     1f
        movw    $0, T_FHEAD
        SATINC  T_FOVF
1:
        movw    $T_RECSZ, %ax
        mulw    %bx
        addw    $T_FRING, %ax
        movw    %ax, %di
        movw    T_CURREC, %si
        movw    %cs, %ax
        movw    %ax, %es
        cld
        movw    $(T_RECSZ / 2), %cx
        rep movsw                             /* DS = ES = CS here                  */
        popw    %es
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* ======================= the idle hooks =================================
 * Both are entered exactly like the INT 21h trap, so the frame is the same
 * (0 BP 2 DI 4 SI 6 DX 8 CX 10 BX 12 AX 14 ES 16 DS 18 FLAGS 20 retIP 22 retCS)
 * and both exit by restoring it untouched and `%cs`-chaining to whoever was
 * there before us. Nothing about the interrupted program may change: an INT 2Fh
 * chain carries Windows' own notifications, so the non-idle case must be free.
 */
h28:
        pushfw
        pushw   %ds
        pushw   %es
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        SATINC  T_28CNT
        call    idle_try
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popw    %es
        popw    %ds
        popfw
        ljmp    *%cs:T_OLD28

h2f:
        pushfw
        pushw   %ds
        pushw   %es
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        SATINC  T_2FALL
        movw    12(%bp), %ax
        cmpw    $0x1680, %ax                /* only the idle call interests us     */
        jne     h2f_out
        SATINC  T_2FCNT
        call    idle_try
h2f_out:
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popw    %es
        popw    %ds
        popfw
        ljmp    *%cs:T_OLD2F

/* --- idle_try: may this idle spend a flush? (DS = CS, all regs are ours) ---
 * Ordered cheap → dear: guard, the two throttle floors, new-data, DOS state.
 * T_FORCE skips the throttle, which is what makes the INT 5Dh API a deterministic
 * control. Every gate that refuses has its own counter, so "the file never
 * appeared" can still be told apart from "the file is empty" and "no idle ever
 * happened" — and from "the throttle was too tight", which is exactly what the
 * first two versions of this gate got wrong (ticks alone: 58 292 refusals of
 * 58 294 idles, because the tick counter does not move while the guest HLTs; 96
 * idles alone: a rewrite storm that took the wasm down with an ErrnoError). */
idle_try:
        cmpw    $0, T_BUSY
        jne     it_busy
        pushw   %ds
        movw    $0x40, %ax
        movw    %ax, %ds
        movw    0x6c, %ax                   /* BIOS tick counter, 18.2 Hz          */
        popw    %ds
        movw    %ax, T_TICK
        cmpw    $0, T_FORCE                 /* the API's forced flush skips both   */
        jne     it_data                     /* floors, which is what makes the     */
        incw    T_FIDLE                     /*                                    */
        movw    T_FIDLE, %ax                /* floor 1, an idle-count window: a   */
        cmpw    T_FPER, %ax                 /* guest parked on a modal dialog     */
        jb      it_thro                     /* raises INT 28h by the million (the  */
        movw    %ax, %cx                    /* counter saturates inside a minute), */
        subw    T_FTK, %cx                  /* so idles alone cannot pace the      */
        cmpw    $16, %cx                    /* write; floor 2, a BIOS-tick window, */
        jb      it_thro                     /* because at 96 idles the 20 KB       */
                                            /* rewrite storm killed the wasm with  */
                                            /* an ErrnoError                       */
it_data:
        cmpw    $0, T_FORCE
        jne     it_dos
        movw    T_SEQ, %ax                  /* nothing new recorded? nothing to do */
        cmpw    T_FSEQ, %ax
        je      it_new
it_dos:
        movw    T_INDOS + 2, %cx            /* ES:BX -> the InDOS byte             */
        movw    %cx, %es
        movw    T_INDOS, %bx
        movb    %es:(%bx), %al
        xorb    %ah, %ah
        movw    %ax, T_28V
        cmpb    $8, %al
        jae     it_gate
        movb    %al, %bl
        xorb    %bh, %bh
        addw    %bx, %bx
        incw    T_IDLEH(%bx)
it_gate:
        testb   $0xff, %al
        jz      it_go                       /* 0 → DOS is really idle              */
        cmpb    $1, %al
        jne     it_skip
        movb    $0, %es:(%bx)               /* 1 → the INT 28h convention: borrow  */
                                            /*   DOS, and give it back as 1 below  */
it_go:
        movw    $1, T_BUSY
        SATINC  T_28FL
        call    do_flush
        movw    T_SEQ, %ax
        movw    %ax, T_FSEQ
        movw    T_TICK, %ax
        movw    %ax, T_FTK
        movw    $0, T_FIDLE
        movw    $0, T_FORCE
        cmpw    $1, T_28V
        jne     it_out
        movw    T_INDOS, %bx                /* put InDOS back the way we found it  */
        movw    T_INDOS + 2, %ax
        movw    %ax, %es
        movb    $1, %es:(%bx)
it_out:
        movw    $0, T_BUSY
        ret
it_busy:
        SATINC  T_FBUSY
        ret
it_thro:
        SATINC  T_FTHRO
        ret
it_new:
        SATINC  T_FNEW
        ret
it_skip:
        SATINC  T_FSKIP
        ret

/* --- do_flush: create / write / close C:\TRACE.BIN with the raw block ------
 * DS is CS already. The buffer *is* the block (offset T_HDR), so this copies
 * nothing and allocates nothing; 2 KB chunks because a single 20 732-byte write
 * through an emulated DOS is a bigger ask than ten small ones, and a short
 * write is resumed from wherever DOS got to. Status composes the stage with
 * the DOS error: C0ee create, 40ee write, 41ee a write that got nowhere, 80ee
 * close. No formatting, no numbers in the file: the decoder on the host side
 * (decode.mjs) knows the layout from trace.inc.                              */
do_flush:
        pushw   %es
        movw    %cs, %ax
        movw    %ax, %es
        movw    $0, T_FSTAT
        movw    $0, T_FBYTES
        movw    $fname, %dx
        movb    $0x3c, %ah                  /* create/truncate                     */
        xorb    %al, %al
        int     $0x21
        jnc     df_store
        andb    $0x7f, %al
        xorb    %ah, %ah
        orw     $0xc000, %ax
        movw    %ax, T_FSTAT
        jmp     df_out
df_store:
        movw    %ax, T_FH                       /* THE handle: AH=3Ch answers in AX,   */
                                                /* and handle 0 (what T_FH held       */
                                                /* without this) is CON               */
df_loop:
        movw    T_FBYTES, %si
        movw    $T_BUFSZ, %cx
        subw    %si, %cx
        jz      df_ok
        cmpw    $0x400, %cx
        jbe     df_sz
        movw    $0x400, %cx
df_sz:
        movw    $T_HDR, %dx
        addw    %si, %dx
        movb    $0x40, %ah
        movw    T_FH, %bx
        int     $0x21
        jnc     df_made
        andb    $0x7f, %al
        xorb    %ah, %ah
        orw     $0x4000, %ax
        movw    %ax, T_FSTAT
        jmp     df_close
df_made:
        testw   %ax, %ax
        jz      df_none
        addw    %ax, T_FBYTES
        jmp     df_loop
df_none:
        movw    $0x41ee, %ax
        movw    %ax, T_FSTAT
        jmp     df_close
df_ok:
        movb    $0x3e, %ah
        movw    T_FH, %bx
        int     $0x21
        jnc     df_good
        andb    $0x7f, %al
        xorb    %ah, %ah
        orw     $0x8000, %ax
        movw    %ax, T_FSTAT
        jmp     df_out
df_good:
        SATINC  T_28OK
        jmp     df_out
df_close:
        movb    $0x3e, %ah
        movw    T_FH, %bx
        int     $0x21
df_out:
        popw    %es
        ret

/* ======================= the INT 5Dh private API ======================== */
h5d:
        cmpw    $0xd1c0, %ax
        je      api_alive
        cmpw    $0xd1c1, %ax
        je      api_reset
        cmpw    $0xd1c2, %ax
        je      api_force
        ljmp    *%cs:T_OLD5D
api_force:
        pushfw
        pushw   %ds
        pushw   %es
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        pushw   %di
        pushw   %bp
        movw    %sp, %bp
        movw    %cs, %ax
        movw    %ax, %ds
        movw    T_28OK, %ax
        movw    $1, T_FORCE
        call    idle_try                    /* the caller is calling *us*, so DOS   */
                                            /* is idle here and the flush runs inline */
        movw    $0xffff, %dx                /* refused: no new flush landed         */
        cmpw    T_28OK, %ax
        je      api_force_out
        movw    T_FSTAT, %dx                /* 0 = the file is on disk              */
api_force_out:
        movw    %dx, 6(%bp)                 /* the pops below restore DX from the   */
                                            /* frame, so the answer goes into the   */
                                            /* saved slot, not the register         */
        popw    %bp
        popw    %di
        popw    %si
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        popw    %es
        popw    %ds
        popfw
        ljmp    *%cs:T_OLD5D
api_alive:
        movw    $T_VER, %dx
        lret
api_reset:
        pushw   %ds
        pushw   %es
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        call    treset
        movw    $T_MAGICV, %dx
        popw    %es
        popw    %ds
        lret

/* --- clear counters, histogram and both rings (DS = ES = CS) ------------- */
treset:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %di
        movw    $0, T_TOTAL
        movw    $0, T_TRACED
        movw    $0, T_FAILED
        movw    $0, T_SEQ
        movw    $0, T_HEAD
        movw    $0, T_FHEAD
        movw    $0, T_OVF
        movw    $0, T_FOVF
        movw    $0, T_NEST
        movw    $0, T_NESTMAX
        movw    $0, T_CURREC
        movw    $T_FNFAIL, %di
        movw    $16, %cx
        xorw    %ax, %ax
        rep stosw
        movw    $T_HIST, %di
        movw    $256, %cx
        rep stosw
        movw    $T_RING, %di
        movw    $((T_TEND - T_RING) / 2), %cx
        rep stosw
/* The idle-flush counters go too (T_28CNT..T_TICK), but not the two vectors this
 * TSR does not own: clearing those while resident would strand the chain. T_FPER
 * is a setting, so it is re-armed after the clear.                              */
        movw    $T_28CNT, %di
        movw    $((T_FIDLE + 2 - T_28CNT) / 2), %cx
        xorw    %ax, %ax
        rep stosw
        movw    $T_IDLEH, %di
        movw    $8, %cx
        rep stosw
        movw    $2048, T_FPER                /* idles between flushes, ~1 s of spin */
        popw    %di
        popw    %cx
        popw    %bx
        popw    %ax
        ret

/* ======================= install ======================================= */
install:
        movw    %cs, %ax
        movw    %ax, %ds
        movb    0x81, %al                     /* tail " N" or "N": try both places  */
        cmpb    $0x20, %al
        jne     t_a1
        movb    0x82, %al
        jmp     t_a2
t_a1:
        movb    0x82, %al
t_a2:
        cmpb    $0x4e, %al
        je      set_notrap
        cmpb    $0x6e, %al
        jne     t_b
set_notrap:
        movw    $1, T_FLAGS
t_b:
        movb    $0x09, %ah
        movw    $msg_p1, %dx
        int     $0x21
        movb    $0x35, %ah                    /* where INT 21h is now                */
        movb    $0x21, %al
        int     $0x21
        movw    %bx, T_OLD21
        movw    %es, T_OLD21+2
        movb    $0x35, %ah                    /* and INT 5Dh                         */
        movb    $T_INTAPI, %al
        int     $0x21
        movw    %bx, T_OLD5D
        movw    %es, T_OLD5D+2
        movb    $0x34, %ah                    /* InDOS, printed for the record       */
        int     $0x21
        movw    %bx, T_INDOS
        movw    %es, T_INDOS+2
        movb    $0x2f, %ah                    /* DTA at install time                 */
        int     $0x21
        movw    %bx, T_DTA
        movw    %es, T_DTA+2
        movb    $0x62, %ah                    /* our PSP                             */
        int     $0x21
        movw    %bx, T_PSP
        pushw   %ds
        movw    $0x40, %ax                    /* BIOS tick counter, 18.2 Hz          */
        movw    %ax, %ds
        movw    0x6c, %ax
        movw    %ax, T_TICK0
        popw    %ds
        movw    %cs, %ax
        movw    %ax, %es
        call    treset
        movb    $0x09, %ah
        movw    $msg_p2, %dx
        int     $0x21
        movb    $0x35, %ah                    /* and INT 28h / INT 2Fh, for the flush */
        movb    $0x28, %al
        int     $0x21
        movw    %bx, T_OLD28
        movw    %es, T_OLD28+2
        movw    T_OLD28+2, %ax
        movw    $l_28, %di
        call    puthex
        movw    T_OLD28, %ax
        movw    $l_28+5, %di
        call    puthex
        movb    $0x35, %ah
        movb    $0x2f, %al
        int     $0x21
        movw    %bx, T_OLD2F
        movw    %es, T_OLD2F+2
        movb    $0x25, %ah                    /* stand in front of INT 5Dh, then 21h */
        movb    $T_INTAPI, %al
        movw    $h5d, %dx
        int     $0x21
        movb    $0x25, %ah
        movb    $0x21, %al
        movw    $h21, %dx
        int     $0x21
        movb    $0x25, %ah                    /* the idle hooks go last: once they   */
        movb    $0x28, %al                    /* are in, a flush may spend DOS       */
        movw    $h28, %dx
        int     $0x21
        movb    $0x25, %ah
        movb    $0x2f, %al
        movw    $h2f, %dx
        int     $0x21
/* --- banner: what we displaced, so a log line proves the hook is the one  --- */
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movw    T_OLD21+2, %ax
        movw    $l_21, %di
        call    puthex
        movw    T_OLD21, %ax
        movw    $l_21+5, %di
        call    puthex
        movw    T_INDOS+2, %ax
        movw    $l_in, %di
        call    puthex
        movw    T_INDOS, %ax
        movw    $l_in+5, %di
        call    puthex
        movw    T_FLAGS, %ax                  /* 0001 = trampoline OFF (tail N)      */
        movw    $l_tr, %di
        call    puthex
        movw    $2048, T_FPER                  /* the window is a setting, not a       */
                                              /* constant: treset owns it, but set   */
                                              /* it here too for the no-reset case   */
        movb    $0x09, %ah
        movw    $line_head, %dx
        int     $0x21
        movb    $0x31, %ah                    /* stay resident, whole image          */
        xorb    %al, %al
        movw    $T_RESIDENT, %dx
        int     $0x21
        jnc     made_it
        movb    $0x09, %ah
        movw    $msg_fail, %dx
        int     $0x21
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret
made_it:
        movb    $0x09, %ah                    /* p3: the hook is live and resident   */
        movw    $msg_p3, %dx
        int     $0x21
gone:
        ret

/* --- AX → four hex digits at CS:DI (same helper shape as m3374.S) -------- */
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
        movb    %al, (%di)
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
        .ascii "T21TRC installed old21="
l_21:   .ascii "0000:0000 indos="
l_in:   .ascii "0000:0000 old28="
l_28:   .ascii "0000:0000 trap="
l_tr:   .ascii "0000 flush=c:\\trace.bin\r\n$"
fname:  .asciz "c:\\trace.bin"

msg_p1:
        .ascii "T21TRC p1 tail-parsed\r\n$"
msg_p2:
        .ascii "T21TRC p2 cleared, hooking\r\n$"
msg_p3:
        .ascii "T21TRC p3 resident\r\n$"
msg_fail:
        .ascii "T21TRC could not stay resident\r\n$"
