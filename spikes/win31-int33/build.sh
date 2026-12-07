#!/bin/sh
# Build PROBE.COM from probe.S with GNU binutils (same toolchain and flags as
# fixtures/dos-mouse/build.sh; nasm is not installed on these machines).
#   ./build.sh            -> out/PROBE.COM
set -e
cd "$(dirname "$0")"
mkdir -p out build
as --32 -o build/probe.o probe.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o out/PROBE.COM build/probe.o
ls -l out/PROBE.COM
