#!/bin/sh
# Build the spike's DOS .COMs — the same toolchain and flags as
# fixtures/dos-mouse/build.sh and spikes/busytown-setup/build.sh (nasm is not
# installed here, so the sources are AT&T syntax).
set -e
cd "$(dirname "$0")"
for src in m33log m33tst m33pump; do
    as --32 -o "$src.o" "$src.S"
    ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o "$src.com" "$src.o"
    rm -f "$src.o"
done
ls -l m33log.com m33tst.com m33pump.com
