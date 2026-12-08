/*
 * tcdump.S — print what T21TRC.COM recorded. Our own source, 0BSD.
 * Build with ./build.sh.
 *
 *   TCDUMP <path>   write the report to <path> *and* to stdout
 *   TCDUMP R        reset the counters and both rings, then exit
 *
 * There is no data API: the program asks INT 35h where INT 5Dh points, takes the
 * segment half of that answer as the tracer's own segment (true for a .COM — PSP ==
 * CS == DS), checks T_MAGIC/T_VER there, and reads the block at the fixed offsets of
 * trace.inc. If a foreign program owns INT 5Dh the magic check fails and the program
 * says so instead of dumping garbage.
 *
 * The report goes out twice — to stdout, which is how the js-dos harness sees a guest
 * program (CommandInterface.onStdout), and to the file — so a trace survives even when
 * the harness cannot read a guest-written file back out of the emulator's filesystem.
 *
 * The lines are deliberately compact and machine-readable; spikes/solar-trace/analyse.mjs
 * turns them into the ranked list of names the task asks for.
 *
 *   TC  tsr=SSSS old21=SSSS:OOOO psp=PPPP trap=0000       where the hook sits
 *   CNT total=N traced=N failed=N seq=N head=N ovf=N fhead=N fovf=N nest=N nmax=N
 *   FN  <code>:<ok>/<err>   one sextet, the six traced functions
 *   HX  <code>:<count> …    the INT 21h histogram, non-zero entries, 8 per line
 *   F   <idx> <seq> <fn> <st> <err> <cs> "<name>"        failed calls, oldest first
 *   R   <idx> <seq> <fn> <st> <err> <cs> "<name>"        every traced call
 *
 * Register discipline mirrors the tracer's: DS stays our own segment; the tracer's
 * memory is touched only by the two `rep movsw` copies below, which set DS/ES
 * explicitly and restore DS afterwards; no far jump goes through a pointer read via DS.
 */

        .code16
        .text
        .globl _start
        .include "trace.inc"

/* header fields as offsets into our copy of the tracer's block */
        .equ HH_FLAGS,  (T_FLAGS   - T_HDR)
        .equ HH_TOTAL,  (T_TOTAL   - T_HDR)
        .equ HH_TRACED, (T_TRACED  - T_HDR)
        .equ HH_FAILED,  (T_FAILED - T_HDR)
        .equ HH_SEQ,    (T_SEQ     - T_HDR)
        .equ HH_HEAD,   (T_HEAD    - T_HDR)
        .equ HH_FHEAD,  (T_FHEAD   - T_HDR)
        .equ HH_OVF,    (T_OVF     - T_HDR)
        .equ HH_FOVF,   (T_FOVF    - T_HDR)
        .equ HH_NEST,   (T_NEST    - T_HDR)
        .equ HH_NESTMAX,(T_NESTMAX - T_HDR)
        .equ HH_OLD21,  (T_OLD21   - T_HDR)
        .equ HH_INDOS,  (T_INDOS   - T_HDR)
        .equ HH_PSP,    (T_PSP     - T_HDR)
        .equ HH_TICK0,  (T_TICK0   - T_HDR)
        .equ HH_FNFAIL, (T_FNFAIL  - T_HDR)
        .equ HH_FNOK,   (T_FNOK    - T_HDR)
        .equ HH_HIST,   (T_HIST    - T_HDR)
        .equ HH_28CNT,  (T_28CNT   - T_HDR)
        .equ HH_2FCNT,  (T_2FCNT   - T_HDR)
        .equ HH_2FALL,  (T_2FALL   - T_HDR)
        .equ HH_2F15,   (T_2F15    - T_HDR)
        .equ HH_28FL,   (T_28FL    - T_HDR)
        .equ HH_28OK,   (T_28OK    - T_HDR)
        .equ HH_FSTAT,  (T_FSTAT   - T_HDR)
        .equ HH_FBYTES, (T_FBYTES  - T_HDR)
        .equ HH_FSEQ,   (T_FSEQ    - T_HDR)
        .equ HH_FTK,    (T_FTK     - T_HDR)
        .equ HH_28V,    (T_28V     - T_HDR)
        .equ HH_FSKIP,  (T_FSKIP   - T_HDR)
        .equ HH_FBUSY,  (T_FBUSY   - T_HDR)
        .equ HH_FNEW,   (T_FNEW    - T_HDR)
        .equ HH_FTHRO,  (T_FTHRO   - T_HDR)
        .equ HDR_W,     ((T_RING - T_HDR) / 2)   /* header + histogram, in words */

/* --- append the literal \name (length L_\name) to the line buffer -------- */
        .macro  PUT name
        pushw   %si
        pushw   %cx
        movw    $\name, %si
        movw    $L_\name, %cx
        call    puts
        popw    %cx
        popw    %si
        .endm

/* --- append the 4-hex-digit header field at \off ------------------------- */
        .macro  HPUT off
        movw    g_hdr+\off, %ax
        call    hx4
        .endm

/* --- append the 4-hex-digit record field at \off ------------------------- */
        .macro  RPUT off
        movw    g_rec+\off, %ax
        call    hx4
        .endm

_start:
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movb    $0, g_mode
/* --- the command tail: `R` alone = reset, anything else = the log path ---- */
/* BX = the tail bytes left, SI = the cursor. Skipping blanks first means
 * `TCDUMP r`, `TCDUMP  R` and `TCDUMPR`-with-a-space all reset, while a path
 * (which never trims to one character) never does. */
        movb    0x80, %bl
        xorb    %bh, %bh
        movw    $0x81, %si
rd1:
        testw   %bx, %bx
        jz      tail_done
        cmpb    $0x20, (%si)
        jne     rd2
        incw    %si
        decw    %bx
        jmp     rd1
rd2:
        cmpw    $1, %bx
        jne     tail_done
        movb    (%si), %al
        cmpb    $0x46, %al                    /* `F` = force a flush, then dump    */
        je      is_force
        cmpb    $0x66, %al
        je      is_force
        cmpb    $0x52, %al
        je      is_reset
        cmpb    $0x6e, %al
        jne     tail_done
is_reset:
        movb    $1, g_mode
        jmp     tail_done
is_force:
        movb    $2, g_mode
tail_done:
        cmpb    $0, g_mode
        jne     no_path
        testw   %bx, %bx
        jz      default_path
        movw    %bx, %cx
        cmpw    $63, %cx
        jbe     pc2
        movw    $63, %cx
pc2:
        movw    $g_path, %di
        call    puts
        movb    $0, (%di)
        jmp     have_path
default_path:
        movw    $g_path, %di
        movw    $s_defpath, %si
        movw    $L_s_defpath, %cx
        call    puts
        movb    $0, (%di)
have_path:
no_path:
/* --- is our tracer behind INT 5Dh? ---------------------------------------- */
        movb    $0x35, %ah
        movb    $T_INTAPI, %al
        int     $0x21                       /* AH=35h → ES:BX = the vector        */
        movw    %es, g_vecseg
        movw    %bx, g_vecoff
        movw    %es, %ax
        testw   %ax, %ax
        jz      no_tracer
        cmpw    $T_MAGICV, %es:T_MAGIC
        jne     no_tracer
        cmpw    $T_VER, %es:T_VEROF
        je      tracer_found
no_tracer:
        movw    $line, %di
        PUT s_notsr
        movw    g_vecseg, %ax
        call    hx4
        PUT s_colon
        movw    g_vecoff, %ax
        call    hx4
        call    emit
        movb    $0x4c, %ah
        movb    $2, %al
        int     $0x21
tracer_found:
        movw    g_vecseg, %ax
        movw    %ax, g_tsrseg
        cmpb    $2, g_mode
        jne     chk_reset
        movw    $0xd1c2, %ax                  /* T21TRC's own "flush now" function  */
        int     $T_INTAPI
        movw    $line, %di
        PUT     s_forced
        movw    %dx, %ax                      /* DX: 0000 landed, FFFF refused     */
        call    hx4
        call    emit
        call    verify_file                   /* and read it back with DOS calls:   */
                                              /* "status 0" is not "the bytes are    */
                                              /* on the file"                        */
chk_reset:
        cmpb    $1, g_mode
        jne     do_dump
        movw    $0xd1c1, %ax                /* the tracer's own reset function    */
        int     $T_INTAPI
        movw    $line, %di
        PUT s_reset
        movw    g_vecseg, %ax
        call    hx4
        call    emit
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
do_dump:
        call    readhdr
/* --- create the log file; the report is on stdout either way -------------- */
        movw    $0, g_fh
        cmpb    $0, g_path
        je      report
        movw    $g_path, %dx
        movb    $0x3c, %ah
        xorb    %al, %al
        int     $0x21
        jc      report
        movw    %ax, g_fh
report:
        call    l_hdr
        call    l_idle
        call    l_fns
        call    l_hist
        call    l_fails
        call    l_all
        movw    $line, %di
        PUT s_done
        call    emit
        cmpw    $0, g_fh
        je      quit_ok
        movb    $0x3e, %ah
        movw    g_fh, %bx
        int     $0x21
quit_ok:
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21

/* ======================= report sections =============================== */
l_hdr:
        movw    $line, %di
        PUT s_hdr1
        movw    g_tsrseg, %ax
        call    hx4
        PUT s_old21
        HPUT    HH_OLD21+2
        PUT s_colon
        HPUT    HH_OLD21
        PUT s_psp
        HPUT    HH_PSP
        PUT s_trap
        HPUT    HH_FLAGS
        call    emit
        movw    $line, %di
        PUT s_hdr2
        HPUT    HH_TOTAL
        PUT s_traced
        HPUT    HH_TRACED
        PUT s_failed
        HPUT    HH_FAILED
        PUT s_seq
        HPUT    HH_SEQ
        call    emit
        movw    $line, %di
        PUT s_hdr3
        HPUT    HH_HEAD
        PUT s_ovf
        HPUT    HH_OVF
        PUT s_fhead
        HPUT    HH_FHEAD
        PUT s_fovf
        HPUT    HH_FOVF
        call    emit
        movw    $line, %di
        PUT s_hdr4
        movw    g_hdr+HH_NEST, %ax
        call    hx2
        PUT s_nmax
        movw    g_hdr+HH_NESTMAX, %ax
        call    hx2
        PUT s_tick0
        HPUT    HH_TICK0
        call    emit
        ret

/* The idle flush, in two lines: the trigger counts, then what the last flush did.
 * `28=0000 2fi=0000` next to a busy CNT is the finding the task's fallback asks
 * for (this guest never hands a TSR an idle point); st!=0000 is a DOS error in the
 * create/write/close sequence itself, composed as C0ee/40ee/41ee/80ee.          */
l_idle:
        movw    $line, %di
        PUT     s_idle1
        HPUT    HH_28CNT
        PUT     s_2fi
        HPUT    HH_2FCNT
        PUT     s_2fa
        HPUT    HH_2FALL
        PUT     s_2f15
        HPUT    HH_2F15
        PUT     s_try
        HPUT    HH_28FL
        PUT     s_ok2
        HPUT    HH_28OK
        PUT     s_st
        HPUT    HH_FSTAT
        call    emit
        movw    $line, %di
        PUT     s_idle2
        HPUT    HH_FBYTES
        PUT     s_fseq
        HPUT    HH_FSEQ
        PUT     s_tk
        HPUT    HH_FTK
        PUT     s_ind
        HPUT    HH_28V
        PUT     s_rej
        HPUT    HH_FSKIP
        PUT     s_slash
        HPUT    HH_FBUSY
        PUT     s_slash
        HPUT    HH_FNEW
        PUT     s_slash
        HPUT    HH_FTHRO
        call    emit
        ret

/* The six traced functions with their successes and errors. All six zero next
 * to a large CNT total is the evidence that the guest never asked DOS — which
 * would mean Windows' own file manager answers the game, and the honest next
 * step is `win /s` (standard mode) instead of 386 enhanced.                  */
l_fns:
        movw    $line, %di
        PUT s_fns
        movw    $0, g_i
lf1:
        cmpw    $S_NFUN, g_i
        jae     lf2
        PUT s_sp1
        movw    g_i, %si
        movb    fn_codes(%si), %al
        call    hx2
        PUT s_colon
        movw    g_i, %ax
        addw    %ax, %ax
        movw    %ax, %bx
        movw    g_hdr+HH_FNOK(%bx), %ax
        call    hx4
        PUT s_slash
        movw    g_hdr+HH_FNFAIL(%bx), %ax
        call    hx4
        incw    g_i
        jmp     lf1
lf2:
        call    emit
        ret

/* The histogram of every INT 21h call, non-zero entries only, 8 per line. This
 * is what distinguishes "no DOS calls at all" from "no *file* DOS calls".     */
l_hist:
        movw    $line, %di
        PUT s_hist
        movw    $0, g_i
        movw    $0, g_col
lh1:
        cmpw    $256, g_i
        jae     lh3
        movw    g_i, %ax
        addw    %ax, %ax
        movw    %ax, %bx
        movw    g_hdr+HH_HIST(%bx), %ax
        testw   %ax, %ax
        jz      lh2
        cmpw    $8, g_col
        jb      lh1a
        call    emit
        movw    $line, %di
        movw    $0, g_col
lh1a:
        PUT s_sp1
        movw    g_i, %ax
        call    hx2
        PUT s_colon
        call    hx4
        incw    g_col
lh2:
        incw    g_i
        jmp     lh1
lh3:
        cmpw    $0, g_col
        jz      lh4
        call    emit
lh4:
        ret
/* --- the two rings, oldest surviving record first ------------------------ */
l_fails:
        movw    $line, %di
        PUT s_fhdr
        call    emit
        movb    $0, g_which
        movw    $T_FRING, g_rbase
        movw    $T_NFAIL, g_rslots
        movw    g_hdr+HH_FOVF, %ax
        movw    %ax, g_rwrap
        movw    g_hdr+HH_FHEAD, %ax
        movw    %ax, g_rhead
        call    ring
        ret

l_all:
        movw    $line, %di
        PUT s_ahdr
        call    emit
        movb    $1, g_which
        movw    $T_RING, g_rbase
        movw    $T_NREC, g_rslots
        movw    g_hdr+HH_OVF, %ax
        movw    %ax, g_rwrap
        movw    g_hdr+HH_HEAD, %ax
        movw    %ax, g_rhead
        call    ring
        ret

/* Walk one ring of the tracer's: after a wrap the write index *is* the oldest
 * slot, so print every slot from there; before a wrap, print slots 0..head-1. */
ring:
        movw    g_rwrap, %ax
        testw   %ax, %ax
        jz      r0
        movw    g_rhead, %ax
        movw    %ax, g_idx
        movw    g_rslots, %ax
        movw    %ax, g_cnt
        jmp     rloop
r0:
        movw    $0, g_idx
        movw    g_rhead, %ax
        movw    %ax, g_cnt
rloop:
        cmpw    $0, g_cnt
        je      rdone
        movw    $T_RECSZ, %ax
        mulw    g_idx
        addw    g_rbase, %ax
        movw    %ax, %si
        call    readrec
        movw    g_rec+R_TAG, %ax
        cmpw    $R_LIVE, %ax
        jne     rskip
        call    fmt_rec
rskip:
        incw    g_idx
        movw    g_idx, %ax
        cmpw    g_rslots, %ax
        jb      r1
        movw    $0, g_idx
r1:
        decw    g_cnt
        jmp     rloop
rdone:
        ret

fmt_rec:
        movw    $line, %di
        cmpb    $0, g_which
        jne     f_tagr
        PUT s_ftag
        jmp     f_tagdone
f_tagr:
        PUT s_rtag
f_tagdone:
        movw    g_idx, %ax
        call    hx4
        PUT s_sp1
        RPUT    R_SEQ
        PUT     s_sp1
        movb    g_rec+R_FN, %al
        xorb    %ah, %ah
        call    hx2
        PUT     s_sp1
        movb    g_rec+R_ST, %al
        cmpb    $ST_ERR, %al
        je      f_err
        cmpb    $ST_OK, %al
        je      f_ok
        PUT     s_pend
        jmp     f_stdone
f_err:
        PUT     s_errs
        jmp     f_stdone
f_ok:
        PUT     s_oks
f_stdone:
        PUT     s_sp1
        RPUT    R_ERR
        PUT     s_sp1
        RPUT    R_CS
        PUT     s_spq
        movw    $g_rec+R_NAME, %si
        call    putsz
        PUT     s_q
        call    emit
        ret

/* --- read C:\TRACE.BIN back through DOS, in `TCDUMP F` mode only -----------
 * open / seek-to-end / read 4 / close. The size is what the flush said it
 * wrote; the four bytes are the magic and the version the block carries.      */
verify_file:
        movw    $line, %di
        PUT     s_ver
        movw    $g_vpath, %dx
        movb    $0x3d, %ah
        xorb    %al, %al
        int     $0x21
        jc      vf_no
        movw    %ax, g_vfh
        movb    $0x42, %ah
        movw    g_vfh, %bx
        xorw    %cx, %cx
        xorw    %dx, %dx
        movb    $2, %al                       /* from end, offset 0 → the size     */
        int     $0x21
        jc      vf_close
        PUT     s_vsize
        pushw   %dx                           /* the size may exceed a word: show   */
        call    hx4                           /* the low word, which is all the     */
        popw    %dx                           /* flush ever writes                  */
        movb    $0x3f, %ah
        movw    g_vfh, %bx
        movw    $4, %cx
        movw    $g_vbuf, %dx
        int     $0x21
        jc      vf_close
        cmpw    $4, %ax
        jb      vf_close
        PUT     s_vgot
        movw    g_vbuf, %ax
        call    hx4
        PUT     s_vslash
        movw    g_vbuf + 2, %ax
        call    hx4
vf_close:
        pushw   %ax
        movb    $0x3e, %ah
        movw    g_vfh, %bx
        int     $0x21
        popw    %ax
        call    emit
        ret
vf_no:
        PUT     s_vno
        call    emit
        ret

/* ======================= the helpers =================================== */
/* Copy the tracer's header + histogram (0x104..0x400) into g_hdr. DS is the
 * tracer's segment only between the two moves; ES is ours, as `rep movsw`
 * writes through ES.                                                          */
readhdr:
        pushw   %ds
        pushw   %si
        pushw   %di
        pushw   %cx
        movw    g_tsrseg, %ax
        movw    %ax, %ds
        movw    %cs, %ax
        movw    %ax, %es
        movw    $T_HDR, %si
        movw    $g_hdr, %di
        movw    $HDR_W, %cx
        cld
        rep movsw
        popw    %cx
        popw    %di
        popw    %si
        popw    %ds
        ret

/* Copy one record into g_rec. SI = its offset inside the tracer's segment. */
readrec:
        pushw   %ax
        pushw   %ds
        pushw   %cx
        pushw   %di
        pushw   %si
        movw    g_tsrseg, %ax
        movw    %ax, %ds
        movw    %cs, %ax
        movw    %ax, %es
        movw    $g_rec, %di
        movw    $(T_RECSZ / 2), %cx
        cld
        rep movsw
        popw    %si
        popw    %di
        popw    %cx
        popw    %ds
        popw    %ax
        ret

/* DS:SI → DS:DI, CX bytes, CX must be non-zero */
puts:
        pushw   %ax
p_loop:
        movb    (%si), %al
        movb    %al, (%di)
        incw    %si
        incw    %di
        decw    %cx
        jne     p_loop
        popw    %ax
        ret

/* The record's file name: g_rec+R_NAME, stopped at its NUL, control bytes and
 * anything over 0x7e replaced by '.', at most 39 characters.                  */
putsz:
        pushw   %ax
        pushw   %cx
        movw    $39, %cx
pz1:
        movb    (%si), %al
        testb   %al, %al
        jz      pz2
        jb      pz_dot
        cmpb    $0x7f, %al
        jae     pz_dot
        movb    %al, (%di)
        jmp     pz_next
pz_dot:
        movb    $0x2e, %al
        movb    %al, (%di)
pz_next:
        incw    %di
        incw    %si
        decw    %cx
        jne     pz1
pz2:
        popw    %cx
        popw    %ax
        ret

/* AX → four hex digits at DS:DI (m3374.S's helper, same shape) */
hx4:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %ax, %dx
        movb    $12, %cl
h4a:
        movw    %dx, %ax
        shrw    %cl, %ax
        andb    $0x0f, %al
        movb    %al, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, (%di)
        incw    %di
        subb    $4, %cl
        jns     h4a
        popw    %dx
        popw    %cx
        popw    %bx
        ret

hx2:
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %ax, %dx
        movb    $4, %cl
h2a:
        movw    %dx, %ax
        shrw    %cl, %ax
        andb    $0x0f, %al
        movb    %al, %bl
        xorb    %bh, %bh
        movb    digits(%bx), %al
        movb    %al, (%di)
        incw    %di
        subb    $4, %cl
        jns     h2a
        popw    %dx
        popw    %cx
        popw    %bx
        ret

/* Write the line buffer to stdout and to the log file, then reset it.
 * Clobbers DI (leaves it at `line`) — every caller starts a line with
 * `movw $line, %di`, so that is the convention, not an accident.             */
emit:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        pushw   %si
        movw    %di, %cx
        subw    $line, %cx
        jz      emit_out
        movb    $0x40, %ah                  /* WriteFile(handle=1) — the console */
        movw    $1, %bx                     /* BX, not BH: 0x0100 is not handle 1 */
        movw    $line, %dx
        int     $0x21
        cmpw    $0, g_fh
        je      emit_out
        movb    $0x40, %ah
        movw    g_fh, %bx
        movw    $line, %dx
        int     $0x21
emit_out:
        popw    %si
        popw    %cx
        popw    %dx
        popw    %bx
        popw    %ax
        movw    $line, %di
        ret

/* ======================= data ========================================== */
g_mode:         .byte   0
g_which:        .byte   0
g_tsrseg:       .word   0
g_vecseg:       .word   0
g_vecoff:       .word   0
g_fh:           .word   0
g_i:            .word   0
g_col:          .word   0
g_idx:          .word   0
g_cnt:          .word   0
g_rbase:        .word   0
g_rslots:       .word   0
g_rwrap:        .word   0
g_rhead:        .word   0
g_path:         .space  66
g_vfh:          .word   0
g_vbuf:         .space  4
g_vpath:        .ascii  "c:\\trace.bin"
                .byte   0
s_ver:          .ascii  "TCDUMP verify c:\\trace.bin"
                .equ    L_s_ver, . - s_ver
s_vsize:        .ascii  " size="
                .equ    L_s_vsize, . - s_vsize
s_vgot:         .ascii  " first4="
                .equ    L_s_vgot, . - s_vgot
s_vslash:       .ascii  ":"
                .equ    L_s_vslash, . - s_vslash
s_vno:          .ascii  " VERIFY-FAIL (could not open)"
                .equ    L_s_vno, . - s_vno
g_rec:          .space  52
g_hdr:          .space  HDR_W * 2
line:           .space  128

digits:         .ascii  "0123456789ABCDEF"
fn_codes:       .byte   0x3d, 0x6c, 0x4e, 0x4f, 0x43, 0x4b

s_defpath:      .ascii  "c:\\trace.log"
                .equ    L_s_defpath, . - s_defpath
s_notsr:        .ascii  "TCDUMP no tracer behind int5d "
                .equ    L_s_notsr, . - s_notsr
s_reset:        .ascii  "TCDUMP reset dx="
                .equ    L_s_reset, . - s_reset
s_hdr1:         .ascii  "TC tsr="
                .equ    L_s_hdr1, . - s_hdr1
s_old21:        .ascii  " old21="
                .equ    L_s_old21, . - s_old21
s_colon:        .ascii  ":"
                .equ    L_s_colon, . - s_colon
s_psp:          .ascii  " psp="
                .equ    L_s_psp, . - s_psp
s_trap:         .ascii  " trap="
                .equ    L_s_trap, . - s_trap
s_hdr2:         .ascii  "CNT total="
                .equ    L_s_hdr2, . - s_hdr2
s_traced:       .ascii  " traced="
                .equ    L_s_traced, . - s_traced
s_failed:       .ascii  " failed="
                .equ    L_s_failed, . - s_failed
s_seq:          .ascii  " seq="
                .equ    L_s_seq, . - s_seq
s_hdr3:         .ascii  "RING head="
                .equ    L_s_hdr3, . - s_hdr3
s_ovf:          .ascii  " ovf="
                .equ    L_s_ovf, . - s_ovf
s_fhead:        .ascii  " fhead="
                .equ    L_s_fhead, . - s_fhead
s_fovf:         .ascii  " fovf="
                .equ    L_s_fovf, . - s_fovf
s_hdr4:         .ascii  "NEST "
                .equ    L_s_hdr4, . - s_hdr4
s_nmax:         .ascii  " max="
                .equ    L_s_nmax, . - s_nmax
s_tick0:        .ascii  " tick0="
                .equ    L_s_tick0, . - s_tick0
s_fns:          .ascii  "FN"
                .equ    L_s_fns, . - s_fns
s_idle1:        .ascii  "IDL 28="
                .equ    L_s_idle1, . - s_idle1
s_2fi:          .ascii  " 2fi="
                .equ    L_s_2fi, . - s_2fi
s_2fa:          .ascii  " 2fa="
                .equ    L_s_2fa, . - s_2fa
s_2f15:         .ascii  " 2f15="
                .equ    L_s_2f15, . - s_2f15
s_try:          .ascii  " try="
                .equ    L_s_try, . - s_try
s_ok2:          .ascii  " ok="
                .equ    L_s_ok2, . - s_ok2
s_st:           .ascii  " st="
                .equ    L_s_st, . - s_st
s_idle2:        .ascii  "ID2 bytes="
                .equ    L_s_idle2, . - s_idle2
s_fseq:         .ascii  " seq="
                .equ    L_s_fseq, . - s_fseq
s_tk:           .ascii  " tick="
                .equ    L_s_tk, . - s_tk
s_ind:          .ascii  " indos="
                .equ    L_s_ind, . - s_ind
s_rej:          .ascii  " refused="
                .equ    L_s_rej, . - s_rej
s_forced:       .ascii  "TCDUMP forced flush dx="
                .equ    L_s_forced, . - s_forced
s_hist:         .ascii  "HX"
                .equ    L_s_hist, . - s_hist
s_fhdr:         .ascii  "\r\nFAILURES oldest-first\r\n"
                .equ    L_s_fhdr, . - s_fhdr
s_ahdr:         .ascii  "\r\nTRACED oldest-first\r\n"
                .equ    L_s_ahdr, . - s_ahdr
s_done:         .ascii  "\r\nTCDUMP done\r\n"
                .equ    L_s_done, . - s_done
s_sp1:          .ascii  " "
                .equ    L_s_sp1, . - s_sp1
s_slash:        .ascii  "/"
                .equ    L_s_slash, . - s_slash
s_ftag:         .ascii  "F "
                .equ    L_s_ftag, . - s_ftag
s_rtag:         .ascii  "R "
                .equ    L_s_rtag, . - s_rtag
s_pend:         .ascii  "--"
                .equ    L_s_pend, . - s_pend
s_errs:         .ascii  "ER"
                .equ    L_s_errs, . - s_errs
s_oks:          .ascii  "OK"
                .equ    L_s_oks, . - s_oks
s_spq:          .ascii  " \""
                .equ    L_s_spq, . - s_spq
s_q:            .ascii  "\"\r\n"
                .equ    L_s_q, . - s_q
