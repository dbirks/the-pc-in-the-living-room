/*
 * tctest.S — TCTEST.COM, the tracer's positive control. Our own source, 0BSD.
 * Build with ./build.sh.
 *
 * DOSBox-X's *internal* shell commands (DIR, TYPE, ATTRIB) call its DOS emulation
 * directly instead of trapping INT 21h, so "the guest looked for a file" is not a
 * testable event from COMMAND.COM. This program is: it makes each traced call with a
 * real INT 21h, prints what DOS returned, and the dump must then carry a record that
 * agrees with the printout. Where they disagree, the tracer — not the guest — is the
 * thing under test.
 *
 * Cases, in order, with what each one is for:
 *   3Dh  open C:\WINDOWS\WIN.COM        exists            → OK, and a *success* record
 *   3Dh  open C:\WINDOWS\NOPE.TXT       missing           → ERR 0002 (file not found)
 *   43h  get attr C:\WINDOWS\NOSUCH.INI missing           → ERR 0002
 *   4Eh  find C:\WINDOWS\*.EXE          matches           → OK
 *   4Fh  find next                                      → OK or 12 (no more files)
 *   4Eh  find C:\NOTHERE\*.*            no such path      → ERR 0003
 *   6Ch  extended open C:\TCTEST.TMP    create new        → OK, name read at DS:DX+10
 *   43h  get attr C:\WINDOWS\WIN.COM    exists            → OK, a second success record
 *   3Dh  open D:\MISSING.ON.D           drive not ready   → ERR, the last case before quit
 *
 * Output, one line per call: `TCTEST n=<i> fn=<hex> ax=<hex> cf=<0|1>`.
 */

        .code16
        .text
        .globl _start

        .equ NCASE, 9

_start:
        movw    %cs, %ax
        movw    %ax, %ds
        movw    %ax, %es
        movw    $0, g_i
go:
        movw    g_i, %bx
        cmpw    $NCASE, %bx
        jae     finished
        movb    cases(%bx), %ah                 /* AH = the function to call       */
        movb    %ah, g_fn
        addw    %bx, %bx                        /* BX = 2·i: the word table `args` */
        movw    args(%bx), %dx                  /* this case's argument block      */
        xorb    %al, %al
        movw    $0x3000, %cx                    /* AH=6Ch wants the signature; the
                                                 * others ignore CX entirely.     */
        int     $0x21
        pushw   %ax
        pushfw
        popw    %ax
        movw    %ax, g_fl                       /* the flags DOS left us           */
        movw    $line, %di
        movw    $msg_head, %si
        movw    $(msg_head_end - msg_head), %cx
        call    puts
        movw    g_i, %ax
        call    hx2
        movw    $s_fn, %si
        movw    $(s_fn_end - s_fn), %cx
        call    puts
        movb    g_fn, %al
        xorb    %ah, %ah
        call    hx2
        movw    $s_ax, %si
        movw    $(s_ax_end - s_ax), %cx
        call    puts
        popw    %ax
        pushw   %ax
        call    hx4
        movw    $s_cf, %si
        movw    $(s_cf_end - s_cf), %cx
        call    puts
        movw    g_fl, %ax
        andb    $1, %al
        addw    $0x30, %ax
        movb    %al, (%di)
        incw    %di
        movw    $s_nl, %si
        movw    $(s_nl_end - s_nl), %cx
        call    puts
        call    emit
        incw    g_i
        jmp     go

finished:
        movw    $msg_done, %dx
        movb    $0x09, %ah
        int     $0x21
        /* clean up the file the 6Ch case may have created */
        movw    $name6c + 10, %dx
        movb    $0x41, %ah
        int     $0x21
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21

/* --- write the line buffer to stdout ------------------------------------- */
emit:
        pushw   %ax
        pushw   %bx
        pushw   %cx
        pushw   %dx
        movw    %di, %cx
        subw    $line, %cx
        jz      emit_out
        movb    $0x40, %ah
        movw    $1, %bx
        movw    $line, %dx
        int     $0x21
emit_out:
        popw    %dx
        popw    %cx
        popw    %bx
        popw    %ax
        movw    $line, %di
        ret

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

digits:
        .ascii  "0123456789ABCDEF"

/* --- the cases ---------------------------------------------------------- */
cases:
        .byte   0x3d, 0x3d, 0x43, 0x4e, 0x4f, 0x4e, 0x6c, 0x43, 0x3d
args:
        .word   name1, name2, name3, name4, name4, name6, name6c, name1, name9

name1:  .asciz  "c:\\windows\\win.com"
name2:  .asciz  "c:\\windows\\nope.txt"
name3:  .asciz  "c:\\windows\\nosuch.ini"
name4:  .asciz  "c:\\windows\\*.exe"
name6:  .asciz  "c:\\nothere\\*.*"
name9:  .asciz  "d:\\missing.on.d"

/* AH=6Ch wants DS:DX on a 10-byte header, the ASCIIZ at +10 and the extended
 * open info at +68: reserved, access mode, archive, size, date, time.       */
        .align  16
name6c:
        .space  10
        .asciz  "c:\\tctest.tmp"
        .space  68 - (10 + 14)
        .word   0                          /* +68 reserved                     */
        .word   0x0040 | 0x0002            /* +70 create new, read/write       */
        .word   0, 0                       /* +72 archive                      */
        .word   0, 0                       /* +74 size                         */
        .word   0, 0                       /* +78 date, time                   */

msg_head: .ascii "TCTEST n="
msg_head_end:
s_fn:     .ascii " fn="
s_fn_end:
s_ax:     .ascii " ax="
s_ax_end:
s_cf:     .ascii " cf="
s_cf_end:
s_nl:     .ascii "\r\n"
s_nl_end:
msg_done: .ascii "TCTEST done$"

        .align  2
g_i:      .word   0
g_fl:     .word   0
g_fn:     .byte   0
line:     .space  128
