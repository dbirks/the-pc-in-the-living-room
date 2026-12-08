#!/bin/sh
# Build REARM.COM.  Same toolchain and flags as spikes/busytown-irq12/build.sh
# (GNU as + GNU ld, AT&T syntax; nasm is not installed here).
set -e
cd "$(dirname "$0")"
as --32 -o rearm.o rearm.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o rearm.com rearm.o
rm -f rearm.o
ls -l rearm.com
test "$(stat -c %s rearm.com)" -lt 4096 && echo "size ok"
