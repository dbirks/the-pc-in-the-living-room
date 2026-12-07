#!/bin/sh
# Build MOUSE.COM from mouse.S with GNU binutils (nasm is not installed here),
# then pack it into the two shapes the tests use:
#   * public/fixtures/dos-mouse.zip  - what the app installs (see the recipe-free
#     local install in e2e/play-dos.spec.ts)
#   * spikes/jsdos-mouse/out/mouse.jsdos - a ready bundle for the spike driver
# The zip is written by pack.mjs so the bytes are reproducible (stored, no
# timestamps other than a fixed DOS date).
set -e
cd "$(dirname "$0")"
mkdir -p build
as --32 -o build/mouse.o mouse.S
ld -m elf_i386 -N --oformat binary -Ttext 0x100 -e _start -o MOUSE.COM build/mouse.o
ls -l MOUSE.COM
node ../../spikes/jsdos-mouse/mk-bundle.mjs --public-zip public/fixtures/dos-mouse.zip
