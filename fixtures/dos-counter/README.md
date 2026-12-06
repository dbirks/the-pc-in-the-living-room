# dos-counter fixture

Original 584-byte DOS `.COM` used by the js-dos persistence spike
(`spikes/jsdos/`, decision recorded in `docs/adr/0001-runtime-jsdos.md`).
It is not game content and carries no third-party code: **0BSD / public domain**.

Behaviour: reads `C:\SAVE.DAT` (2-byte little-endian counter, missing = 0), switches to VGA
mode 13h, fills the screen with a palette colour derived from the counter, draws the counter
as five big block digits, writes `C:\SAVE.DAT` immediately on every SPACE, exits on ESC.
The colour + digit pattern lets a host-side test verify the counter by reading pixels from
`CommandInterface.screenshot()` instead of trusting the DOM.

## Build

```sh
./build.sh        # GNU as + GNU ld, no nasm needed; writes COUNTER.COM (584 bytes)
```

`nasm` is unavailable on the dev machines and cannot be installed without root, so the source
uses GNU assembler syntax (`.code16`, AT&T) and `ld -Ttext 0x100 --oformat binary -N` to get a
flat COM image. The committed `COUNTER.COM` is reproducible from `counter.S` with that script.

Pack it into a bundle with `node spikes/jsdos/make-bundle.mjs`.
