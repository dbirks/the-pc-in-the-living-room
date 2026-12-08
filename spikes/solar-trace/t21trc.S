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
 * DX=0xD1C0; anything else chains to the previous vector untouched.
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

/* ======================= the INT 5Dh private API ======================== */
h5d:
        cmpw    $0xd1c0, %ax
        je      api_alive
        cmpw    $0xd1c1, %ax
        je      api_reset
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
        movb    $0x25, %ah                    /* stand in front of INT 5Dh, then 21h */
        movb    $T_INTAPI, %al
        movw    $h5d, %dx
        int     $0x21
        movb    $0x25, %ah
        movb    $0x21, %al
        movw    $h21, %dx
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
l_in:   .ascii "0000:0000 trap="
l_tr:   .ascii "0000 ring=256 fail=128\r\n$"

msg_p1:
        .ascii "T21TRC p1 tail-parsed\r\n$"
msg_p2:
        .ascii "T21TRC p2 cleared, hooking\r\n$"
msg_p3:
        .ascii "T21TRC p3 resident\r\n$"
msg_fail:
        .ascii "T21TRC could not stay resident\r\n$"
