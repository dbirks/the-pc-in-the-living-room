#!/bin/sh
# Build mprobe.com from mprobe.S the way fixtures/dos-mouse/build.sh does.
set -e
cd "$(dirname "$0")"
as --32 -o mprobe.o mprobe.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o mprobe.com mprobe.o
rm -f mprobe.o
ls -l mprobe.com
