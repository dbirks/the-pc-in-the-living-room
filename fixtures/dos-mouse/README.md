# dos-mouse fixture

Our own 1 KB DOS `.COM` (0BSD / public domain — no third-party code, so it may
ship in the repo). It is the pointer-input test of `docs/adr/0014-jsdos-mouse.md`:
everything the emulator pipeline can get wrong about a mouse leaves a different
mark on its picture, so a host-side pixel test can tell the failure modes apart.

Mode 13h (320x200), solid **blue** background — nothing moves on its own, so an
idle pixel diff is about zero:

| what you see | what it proves |
| --- | --- |
| **green** 8x8 box, top left (red when absent) | `INT 33h/00h` answered `AX=0xFFFF`: a mouse driver exists |
| **white** 3x3 dot that drags a trail | the position `INT 33h/03h` reports — where the *guest* thinks the pointer is |
| **red** 20x20 block | a press: the position `INT 33h/05h` reported for that click, so the block's centre is the coordinate the guest got |
| **yellow** ticks along the bottom (y=182), one per press | how many presses the guest counted, without parsing the picture |

On stdout (which js-dos forwards as `CommandInterface.events().onStdout`) it also prints
the numbers a game would look at, so a spike can read them without pixels — at the cost of
one text row, because DOS paints console output at cursor row 0 even in graphics mode,
which is why the status box sits at y=24 and the tally at the bottom:

```
MOUSEFIX drv=FFFF ver=0805 btn=0003 max=027F,00C7
MOUSEFIX PRESS col=009E row=049B
```

`ESC` restores text mode and exits (`INT 21h/4Ch`).

DOSBox keeps the mouse in a 0..639 x 0..199 space in mode 13h (`ver=0805`, three
buttons, granularity 2 horizontally and 8 vertically), so the fixture paints at
`(column / 2, row)` — which is why a click can land a couple of pixels away from
where it was aimed and still be correct.

## Build

```sh
./build.sh     # GNU as + GNU ld (nasm is not installed here), like fixtures/dos-counter
```

writes `MOUSE.COM` (1 KB), the ready bundle `spikes/jsdos-mouse/out/mouse.jsdos`
and the installer fixture `public/fixtures/dos-mouse.zip` (1.1 KB). The zip holds
`MOUSE.COM` alone, so `/admin/add → From this computer` installs it with no
curated recipe: name `Mouse Fixture`, start command `MOUSE.COM`.
`e2e/play-dos.spec.ts` does exactly that and asserts three painted blocks.
