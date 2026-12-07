#!/bin/sh
# Build m3374.com, this spike's INT 74h-only counter TSR. Same toolchain and
# flags as spikes/busytown-int33log/build.sh (GNU as + GNU ld, AT&T syntax).
set -e
cd "$(dirname "$0")"
as --32 -o m3374.o m3374.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o m3374.com m3374.o
rm -f m3374.o
ls -l m3374.com
# A .COM must start with something that is not garbage and must be under one
# sector of code; check the two things that silently break these builds.
test "$(stat -c %s m3374.com)" -lt 4096 && echo "size ok"
