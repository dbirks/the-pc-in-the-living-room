#!/bin/sh
# Build this spike's probes: m33tst.com is copied from the int33log spike's
# source unchanged; m33tstf.com is the same program with a FFFFh /0Ch mask.
# Same toolchain and flags as spikes/busytown-int33log/build.sh (nasm is not
# installed here, so the sources are AT&T syntax).
set -e
cd "$(dirname "$0")"
cp ../busytown-int33log/m33tst.S m33tst.S
for src in m33tst m33tstf; do
    as --32 -o "$src.o" "$src.S"
    ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o "$src.com" "$src.o"
    rm -f "$src.o"
done
rm -f m33tst.S
ls -l m33tst.com m33tstf.com
