#!/bin/sh
# Build COUNTER.COM from counter.S with GNU binutils (nasm is not installed here).
#   as  -> relocatable object
#   ld -Ttext 0x100 --oformat binary -N -> flat .COM image, org 0x100
# Result is 584 bytes (limit for this spike: 10 KB).
#
# An earlier revision stored the counter as 5 ASCII digits; that variant showed
# a wrong number after a restart (see docs/adr/0001-runtime-jsdos.md "What
# failed"), the binary little-endian format below works deterministically.
set -e
cd "$(dirname "$0")"
mkdir -p build
as --32 -o build/counter.o counter.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o COUNTER.COM build/counter.o
ls -l COUNTER.COM
