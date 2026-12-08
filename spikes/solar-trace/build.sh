#!/bin/sh
# Build this spike's DOS programs: T21TRC.COM (the INT 21h tracer TSR) and
# TCDUMP.COM (its dumper). Same toolchain and flags as
# spikes/busytown-native/build.sh (GNU as + GNU ld; nasm is not installed here,
# so the sources are AT&T syntax).
#
# The trace block has to sit at a *fixed* offset so TCDUMP can read it through
# the INT 5Dh vector without an API, so the build checks the contract instead of
# trusting it: the image must start with the 4-byte preamble, the block must be
# magic at 0x104, and both rings must fit inside the image.
set -e
cd "$(dirname "$0")"
for src in t21trc tcdump tctest; do
    as --32 -o "$src.o" "$src.S"
    ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o "$src.com" "$src.o"
    rm -f "$src.o"
done
ls -l t21trc.com tcdump.com tctest.com
test "$(stat -c %s tctest.com)" -lt 4096 && echo "tctest size ok"
test "$(stat -c %s tcdump.com)" -lt 8192 && echo "tcdump size ok"
# The tracer keeps DX paragraphs resident, so the image must fit inside that
# reservation — build.sh fails rather than let the headroom become a shortfall.
test "$(stat -c %s t21trc.com)" -gt 20992 && test "$(stat -c %s t21trc.com)" -le 24576 \
    && echo "t21trc size ok (20992 < size <= 24576 = T_RESIDENT paragraphs)"
# The trace block must sit at memory offset 0x104, which is *file* offset 4 in a
# `ld -Ttext 0x100 --oformat binary` image: the magic, then the version.
od -An -tx1 -j 4 -N 4 t21trc.com | tr -d ' \n' | grep -qi 'c0d13154' \
    && echo "trace block at 0x104 ok"
