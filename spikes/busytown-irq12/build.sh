#!/bin/sh
# Build PICMASK.COM.  Same toolchain and flags as spikes/busytown-native/build.sh
# (GNU as + GNU ld, AT&T syntax; nasm is not installed here).
set -e
cd "$(dirname "$0")"
as --32 -o picmask.o picmask.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o picmask.com picmask.o
rm -f picmask.o
ls -l picmask.com
test "$(stat -c %s picmask.com)" -lt 4096 && echo "size ok"
