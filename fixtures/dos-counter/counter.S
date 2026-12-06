/*
 * counter.S - original DOS .COM fixture for the Retro Learning js-dos spike.
 *
 * Behaviour
 *   - on start: reads C:\SAVE.DAT (2-byte little-endian counter, missing => 0)
 *   - switches to VGA mode 13h (320x200, 1 byte per pixel)
 *   - fills the whole screen with one palette colour derived from the counter
 *   - draws the counter as five big block digits (3x5 cells of 8x8 px)
 *   - SPACE  => counter + 1, rewrites C:\SAVE.DAT immediately (2 bytes), redraws
 *   - ESC    => back to text mode 3 and exit via INT 21h/4Ch
 *
 * The background colour is g_palette[counter & 15], so the screen encodes the
 * counter twice (digits + colour) and the host test can verify it by reading
 * pixels out of CommandInterface.screenshot().  The solid bar at the bottom is
 * white while the last SAVE.DAT write succeeded and dark red when it failed.
 *
 * History: the first revision stored the counter as 5 ASCII digits. That
 * variant displayed `parsed + 9040` after a restore (see the "What failed"
 * section of the ADR); the binary format below is deterministic.
 *
 * Written for the "Retro Learning" project (docs/adr/0001-runtime-jsdos.md).
 * License: 0BSD / public domain (original work, no third-party code).
 *
 * Build (GNU binutils, no nasm needed):  see build.sh
 */

        .code16
        .text
        .globl _start

_start:
        call    read_save
        call    draw_frame
main_loop:
        xorw    %ax, %ax
        int     $0x16                 /* AH=00h: blocking key read, AL=ascii */
        cmpb    $0x1b, %al            /* ESC */
        je      quit
        cmpb    $0x20, %al            /* SPACE */
        jne     main_loop
        incw    g_counter
        call    write_save
        call    draw_frame
        jmp     main_loop
quit:
        movw    $0x0003, %ax          /* restore text mode */
        int     $0x10
        movb    $0x4c, %ah
        xorb    %al, %al
        int     $0x21
        ret

/* ------------------------------------------------------------------ */
/* read_save: g_counter = C:\SAVE.DAT as 2-byte little-endian (0 if none) */
/* ------------------------------------------------------------------ */
read_save:
        movw    $0, g_counter
        movb    $0x3d, %ah            /* open, AL=0 read only */
        xorb    %al, %al
        movw    $g_filename, %dx
        int     $0x21
        jc      rs_ret                /* no save file -> counter 0 */
        movw    %ax, %bx
        movb    $0x3f, %ah            /* read */
        movw    $g_buf, %dx
        movw    $2, %cx
        int     $0x21
        movw    %ax, g_len
        movb    $0x3e, %ah            /* close */
        int     $0x21
        cmpb    $2, g_len
        jb      rs_ret
        movw    g_buf, %ax
        movw    %ax, g_counter
rs_ret:
        ret

/* ------------------------------------------------------------------ */
/* write_save: C:\SAVE.DAT = 2 little-endian bytes of g_counter        */
/* ------------------------------------------------------------------ */
write_save:
        movw    g_counter, %ax
        movw    %ax, g_buf
        movb    $0x3c, %ah            /* create/truncate */
        xorb    %al, %al
        movw    $g_filename, %dx
        int     $0x21
        jc      ws_fail
        movw    %ax, %bx
        movb    $0x40, %ah            /* write */
        movw    $2, %cx
        movw    $g_buf, %dx
        int     $0x21
        jc      ws_fail
        movb    $0x3e, %ah            /* close */
        int     $0x21
        movb    $0, g_werr
        ret
ws_fail:
        movb    $1, g_werr
ws_ret:
        ret

/* ------------------------------------------------------------------ */
/* conv_digits: g_dig[0..4] = decimal digits of g_counter (MSD first) */
/* ------------------------------------------------------------------ */
conv_digits:
        movw    $g_dig+4, %di
        movw    g_counter, %ax
        movb    $5, %cl
cd_loop:
        xorb    %dh, %dh
        xorb    %dl, %dl
        divw    ten                   /* DX:AX / 10 -> AX quot, DX rem */
        movb    %dl, (%di)
        decw    %di
        loop    cd_loop
        ret

/* ------------------------------------------------------------------ */
/* draw_frame: mode 13h, solid background + 5 big digits + hint bar   */
/* ------------------------------------------------------------------ */
draw_frame:
        movw    $0x0013, %ax          /* VGA mode 13h: 320x200x8bpp */
        int     $0x10
        /* background colour = palette[counter & 15] */
        movw    g_counter, %ax
        andb    $0x0f, %al
        movb    %al, %bl
        xorb    %bh, %bh
        movw    $g_palette, %si
        addw    %bx, %si
        movb    (%si), %al
        movb    %al, g_color
        /* fill 64000 bytes of the framebuffer */
        pushw   %es
        movw    $0xa000, %ax
        movw    %ax, %es
        movw    $0, %di
        movb    g_color, %al
        movb    %al, %ah
        movw    $32000, %cx
        rep     stosw
        /* hint bar: strip at the bottom (y = 180..199); white = the last
           SAVE.DAT write succeeded, dark red = it failed */
        movw    $57600, %di           /* 180 * 320 */
        movb    $15, %al
        cmpb    $0, g_werr
        je      hb_ok
        movb    $4, %al
 hb_ok:
        movb    %al, %ah
        movw    $3200, %cx
        rep     stosw
        popw    %es
        call    draw_digits
        ret

/* ------------------------------------------------------------------ */
/* draw_digits: five 24x40 px block digits, centred at y=80           */
/* ------------------------------------------------------------------ */
draw_digits:
        call    conv_digits
        xorw    %bp, %bp              /* digit index */
dd_dig:
        movw    $g_dig, %si
        addw    %bp, %si
        movb    (%si), %al
        movb    %al, g_digit
        movw    $32, %ax              /* digit pitch = 24 px glyph + 8 px gap */
        mulw    %bp
        addw    $84, %ax              /* centred: (320 - (5*32 - 8)) / 2 */
        movw    %ax, g_x
        movb    $0, g_row
dd_row:
        movb    g_digit, %al
        movb    %al, %dl
        shlb    $2, %al
        addb    %dl, %al              /* digit * 5 */
        addb    g_row, %al
        xorb    %ah, %ah
        movw    $g_font, %si
        addw    %ax, %si
        movb    (%si), %bl
        movb    %bl, g_bm
        movb    $0, g_col
dd_col:
        movb    $2, %cl
        subb    g_col, %cl            /* left bit first */
        movb    g_bm, %al
        shrb    %cl, %al
        andb    $1, %al
        movb    $15, g_ccolor         /* glyph cell = bright white */
        testb   %al, %al
        jnz     dd_draw
        movb    g_color, %al
        movb    %al, g_ccolor         /* empty cell = background colour */
dd_draw:
        movw    g_x, %ax
        movb    g_col, %dl
        shlb    $3, %dl
        xorb    %dh, %dh
        addw    %dx, %ax
        movw    %ax, g_cx
        movb    g_row, %dl
        shlb    $3, %dl
        xorb    %dh, %dh
        addw    $80, %dx
        movw    %dx, g_cy
        call    fill_cell
        incb    g_col
        cmpb    $3, g_col
        jb      dd_col
        incb    g_row
        cmpb    $5, g_row
        jb      dd_row
        incw    %bp
        cmpw    $5, %bp
        jb      dd_dig
        ret

/* fill_cell: 8x8 px block of g_ccolor at (g_cx, g_cy) */
fill_cell:
        pushw   %es
        movw    $0xa000, %ax
        movw    %ax, %es
        movw    g_cy, %ax
        movw    $320, %cx
        mulw    %cx
        addw    g_cx, %ax
        movw    %ax, %di
        movb    g_ccolor, %al
        movb    %al, %ah
        movb    $8, %bl
fc_row:
        movw    $4, %cx
        rep     stosw
        addw    $312, %di             /* next row: 320 - 8 */
        decb    %bl
        jnz     fc_row
        popw    %es
        ret

/* ----------------------------- data ------------------------------ */
        .data
g_filename:
        .ascii  "C:\\SAVE.DAT"
        .byte   0
ten:
        .word   10
/* distinct non-black VGA attribute indices, indexed by counter & 15 */
g_palette:
        .byte   1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 3, 7
/* 3x5 block font, one byte per row, bit2=left bit1=middle bit0=right */
g_font:
        .byte   7,5,5,5,7                 /* 0 */
        .byte   2,6,2,2,7                 /* 1 */
        .byte   7,1,7,4,7                 /* 2 */
        .byte   7,1,7,1,7                 /* 3 */
        .byte   5,5,7,1,1                 /* 4 */
        .byte   7,4,7,1,7                 /* 5 */
        .byte   7,4,7,5,7                 /* 6 */
        .byte   7,1,1,1,1                 /* 7 */
        .byte   7,5,7,5,7                 /* 8 */
        .byte   7,5,7,1,7                 /* 9 */
g_counter:
        .word   0
g_len:
        .word   0
g_end:
        .word   0
g_color:
        .byte   0
g_digit:
        .byte   0
g_row:
        .byte   0
g_col:
        .byte   0
g_bm:
        .byte   0
g_cx:
        .word   0
g_cy:
        .word   0
g_ccolor:
        .byte   0
g_x:
        .word   0
g_dig:
        .byte   0, 0, 0, 0, 0
g_buf:
        .byte   0, 0, 0, 0, 0, 0, 0, 0
g_werr:
        .byte   0
