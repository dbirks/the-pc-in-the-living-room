# busytown-int33log — what Busytown asks the mouse driver, and what it never gets

Answers the question commit 40f76ab left open: `MPROBE` said what the emulated
driver **answers to a probe**; only a chained handler says what `BUSYTOWN.EXE`
**asks**. It asks six functions, one of them an event handler, and this emulator
never calls that handler back — which is the C4 mechanism, and the reason the
installer can say `Mouse: Detected.` to a game that then takes no input at all.

What is **not** claimed here: no cursor and no successful click have been
measured on Busytown. The callback shim (`m33pump.com`) demonstrably delivers
events to a handler we wrote, but every run of it on this title has ended with a
black guest picture, so the title is still C3 and stays off the shelf.

## Files

| file | what it is |
| --- | --- |
| `m33log.S` + `m33log.com` | our own 0BSD chained INT 33h logging TSR (4 380 B on disk, 274 paragraphs resident — the table is 2 KB of it). Per-function records, a busy/reentrancy guard, throttled dumps on stdout, options `V` (answer `/24h` as 8.20), `R` (re-apply the 0..639 x 0..479 window after a driver reset), `S` (record the `/0Ch` install but do **not** substitute, and count the driver's own INT 74h dispatches instead). `M33 t=… n=…` is the header line, `M33 f=… n=… in=… out=… @CS:IP` one line per function called. |
| `m33tst.S` + `m33tst.com` | the logger's self-test and control: a `.COM` that calls a known list of functions with its own numbers stamped into the arguments and prints the answer itself, then waits for the harness to move and click and reports what its handler was handed. Without it every `f=` reading below would be taken on trust. |
| `m33pump.S` + `m33pump.com` | the shim: hooks INT 33h, chains, notes the game's handler, and calls it itself from polled state. Works on our own handler; **not** yet working on Busytown (see "The shim"). |
| `run.mjs` | driver. `--phase tst` (self-test), `--phase ctl` (dos-mouse fixture behind the hook), `--phase watch` (no input: frames + log, so "the game left the map" cannot be confused with "the logger made it leave"), `--phase try` (map, idle control, cursor probe, aimed taps). `--shot NN` writes `docs/screenshots/busytown-1993/NN-<label>.png`. |
| `serve.mjs`, `player.html` | copied from `spikes/busytown-setup` with a separate `opfsRoot`; bundles are served from the scratch dir, never from the repo. |
| `autoexec-*.txt` | the `[autoexec]` bodies the bundles were built with (`-game` is the logger alone, `-game-pump*` the shim variants, `-tst*` the self-test, `-ctl` the dos-mouse fixture). |
| `log/busytown-1993.txt` | the measured log, verbatim. |

Build the DOS programs with `./build.sh` (GNU as + GNU ld, the flags
`fixtures/dos-mouse/build.sh` uses). Bundles go to `~/.cache/rl-work/busytown-int33log/out`
(commercial media); the scratch dir also holds the browser profile — **delete the
profile between runs**, js-dos caches a bundle by URL and a rebuilt bundle with an
old name is silently the old one (three readings in this session were that cache).

```sh
node spikes/busytown-int33log/serve.mjs --port 9502 &                     # a free port
node spikes/busytown-int33log/run.mjs --port 9502 --phase watch --bundle game-m33 --frames 8 --every-ms 6000
./spikes/busytown-int33log/build.sh
node spikes/busytown-setup/mk-bundle.mjs --out ~/.cache/rl-work/busytown-int33log/out --name game-m33 \
     --src ~/retro-media/busytown-1993/busytown-dos --exclude '*.mp3' \
     --autoexec-file spikes/busytown-int33log/autoexec-game.txt \
     --write c/M33LOG.COM=$PWD/spikes/busytown-int33log/m33log.com
```

## The log (Busytown HD copy, no CD, mode 12h, sitting on the town map, no input)

From `game-m33` (`M33LOG.COM` + `BUSYCD.BAT`), the last full dump after 4 808 calls:

```
M33 install opts=0000 vec=C7FF:0010 ver=0805 min=0000,0000 max=027F,00C7
M33 t=E172 n=12C8 u=0000 opts=0000 dumps=001D seen=000B rec=09B8 from=08E4:275B frax=000B nest=0000
M33 f=0000 n=0002 in=0000,0008,0003 out=FFFF,0003,0008,0003 @03BA:0EAC
M33 f=0003 n=0641 in=2AF5,0000,0000 out=0003,0000,0140,0064 @08E4:2713
M33 f=000B n=0C82 in=2AD8,0000,0000 out=000B,2AD8,0000,0000 @08E4:2AED
M33 f=000C n=0001 in=0003,FFFF,26B9 out=000C,0003,FFFF,03C7 @08E4:29FD
M33 f=001A n=0001 in=001E,001E,0032 out=001A,001E,001E,0032 @03BA:0EFB
M33 f=001B n=0001 in=24A6,0000,3355 out=001B,0032,0032,0032 @03BA:0EC7
M33 uir live=0001 mask=FFFF target=08E4:26B9 fired=0000 last=0000,0000,0000,0000,0000,0000
```

So, in answer to the task's list: it calls `/00h` (twice, at load), `/0Ch` **once
with call mask FFFFh** — every event — and then polls `/03h` 1 601 times and `/0Bh`
3 202 times, from two different call sites in `08E4h` (`2713h` and `2AEDh`), plus one `/1Ah` (set
sensitivity 30,30,threshold 50) and one `/1Bh`. DOSBox answers every one of them
correctly (`/00h` → `FFFF,0003`; `/03h` → `CX=0140,DX=0064`, the driver's own
pointer; `/1Ah` echoes its arguments back unchanged, and `/1Bh` returns
`0032,0032,0032`). Because the records are per function, the excerpt reads in
function order, not in time order: the game's own sequence, from the dumps as they
printed, is `/00h`, `/00h`, `/1Bh`, `/1Ah`, `/0Ch`, then the `/03h` + `/0Bh` poll
loop.

It does **not** call `/24h` (version), so the "README wants 8.20a" theory is dead:
the game never asks. It does not call `/07h`, `/08h`, `/26h` or `/31h` either, so
the range theories are dead as theories about the game — and `m33tst.com` shows the
driver answers `0..639 x 0..479` in mode 12h anyway (`/26h` and `/31h` both
`027F,01DF`), so the `639x199` reading in the last report was an artefact of
probing before a driver reset. It never calls `/01h` or `/02h` (show/hide): the
game is not asking the driver to draw a pointer, it intends to draw its own. It
never calls `/05h` or `/06h`: it is not a polling-click game.

The arithmetic checks out, which is the reason to trust the records: the per-function
counts sum to exactly the total in the header (1601 + 3202 + 2 + 1 + 1 + 1 = 4808 =
`n=12C8`).

Positive control for the tool itself, run last with the final build (`final-ctl`:
`fixtures/dos-mouse/MOUSE.COM` behind the hook, three aimed taps): the logger records
`f=0000 → FFFF,0003`, `f=0001`, `f=0024 → 0805`, `f=0031 → 027F,00C7`, `f=0005` and
the poll as `f=0300`, and the fixture paints all three taps (`atAim` 5.74 %, 6.36 %,
5.95 %). So the records below are records of what really happened on the wire.

## The finding: the callback that is never called

`M33 uir live=0001 mask=FFFF target=08E4:26B9 fired=0000`. The game hands the
driver a handler for every event and the driver never calls it. Three separate
measurements say this is the emulator and not the game:

1. `m33tst.com`, our own code, installs `/0Ch` with mask `003F` in the same
   harness. Behind the logger's substituted stub: `fired=0000`.
2. With the logger in `S` mode — no substitution at all, just an INT 74h hook that
   counts the driver's dispatches — after three taps and three moves:
   `int74=0000` (`log/m33tst-int74-zero.txt`). The interrupt a driver would call a
   handler from is never taken at all, and the answer for the game's own handler
   must therefore be the same: nothing ever comes.
3. `m33pump.com`, which exists only to call handlers, gets 12 events and exactly
   3 presses for 3 taps, at the pixel the tap was aimed at.

The reading: **this js-dos/DOSBox build delivers mouse state to pollers and never
dispatches `/0Ch` handlers** (`mouse.cpp`: `Mouse_SetPS2State(false)` masks IRQ12,
and `INT74_Handler` — the only thing that calls `mouse.sub_seg:mouse.sub_ofs` —
therefore never runs). A game that paints its pointer and reads its clicks inside
that callback shows no cursor and ignores every tap, while `DOSSETUP` cheerfully
reports `Mouse: Detected.`: it only ever calls `/00h`. This is why the wire proved
alive against `fixtures/dos-mouse` (which polls `/05h`) and dead against Busytown.

Two secondary readings from the same logs. The **logger** in its default mode is
not transparent for this title either: it substitutes the game's handler, and with
it loaded the town map comes up and the game returns to the DOS prompt inside about
six seconds (`67-logger-substitutes-game-quits.png` is that prompt, still covered
in M33 lines). Log this title with `M33LOG.COM S`, which records the install and
counts the driver's INT 74h dispatches without touching anything.

A finding about our own fixture, from the same logs: `fixtures/dos-mouse/mouse.S`
issues its position poll as `movb $0x03,%ah` with a stale `AL`, i.e. as `AX=0300h`,
which DOSBox dispatches on the full `AX` and so treats as an unknown function — the
logger records `f=0300 ... out=0300,0000,0000,0000`, an echo, and a fixture that
paints its white dot from that call's `CX/DX` has been painting (0,0). Its press
blocks do work, because that call is written `movw $0x0005,%ax` — which is what
ADR 0014 measured. Worth `xorw %ax,%ax` before the `movb`, and a re-read of what
the dot has ever shown.

## The shim, and where it stands

`m33pump.com` is a shim driver: it chains INT 33h untouched, remembers the handler
the game installs, reads the driver once with `/03h` (non-destructive — it never
touches `/05h`, `/06h` or `/0Bh`, which would steal presses or mickeys from a
polling game), edge-detects position and button transitions, and calls the game's
handler itself with the documented registers, with the game's own `DS:ES`.

* **Works on a handler we control** — measured against `m33tst.com`: `TST done
  events=000C presses=0003 last=0004,0000,01BF,0137` for three aimed taps — 12
  callbacks, 3 presses, the last at (447,311) for a tap aimed at (0.70,0.65) of
  640x480 = (448,312) — and the test program still runs its whole probe list and
  exits normally, so the shim is quiet enough to leave a guest alone.
* **Does not work on Busytown yet.** Every pump run on this title ended with a
  black guest picture: `mean 0.0` at the first frame and at every frame after it
  (`68-pump-fires-inside-the-game-dies.png`), where the town map measures
  `mean 140.9, green 14.07, blue 34.47`. The game does not even reach its own
  first painted screen with the shim loaded, so **no cursor reading and no click
  percentage has been measured on Busytown against any shim**: cursor `moveBox
  0.00 %` and taps `0.00 %` against a `0.00 %` idle control, on a black frame.
* **Not localised yet.** The two candidate causes are the firing itself (a
  callback-driven game may call `/03h` or `/0Bh` from inside its own handler, and
  the game now sits a shim frame deeper inside its own poll than it expects) and
  the second INT 33h hook itself (a 1993 game that re-installs or verifies the
  vector will notice). The run that would have split them — `M33PUMP.COM X`, look
  but never fire — was one of the builds that failed to link, so which of the two
  it is has **not** been measured. `M33PUMP.COM N` (hook and note, never read the
  driver) then `M33PUMP.COM X`, in that order, is the next two runs; the first
  answer decides which half of the shim to fix. A third variant fires from the
  `INT 1Ch` tick, where a hardware driver would fire from, and needs an "am I
  inside the game's own mouse call" latch — the tick build that lacked one hung
  `m33tst.com` at its `/04h` probe. The title stays C3 and off the shelf.

## Recipe change (no builder change needed)

`build.files` already packs a small same-origin binary into a bundle (ADR 0020 uses
it for `dboxmpi.drv`), and `build.autoexec` already puts lines before the start
command, so shipping the shim is a recipe edit plus one file in `public/fixtures/`:

```diff
--- a/src/catalog/recipes.ts
+++ b/src/catalog/recipes.ts
@@ busytown-1993: sources
       {
         name: 'Busytown.zip',
         size: 81569867,
         sha1: '0306555d7b6c9a767c3da3be12f857c36eef307d',
         role: 'cd',
       },
+      {
+        // Our own INT 33h callback shim (0BSD): this build of DOSBox never
+        // dispatches /0Ch handlers, and Busytown's pointer lives in one
+        // (spikes/busytown-int33log). Fetched at install, packed, never re-fetched.
+        relayPath: '/fixtures/dos-int33-pump/M33PUMP.COM',
+        name: 'M33PUMP.COM',
+        size: 916,
+        sha1: '59fc4ca6c52ef0bbb59bff1a401abff0a6cd627b',
+        role: 'extra',
+      },
@@ busytown-1993: build
-      autoexec: ['cd \\BUSYCD'],
+      // The shim must be loaded before the game, and it stays resident (~1 KB).
+      files: [{ source: 'M33PUMP.COM', path: 'c/M33PUMP.COM' }],
+      autoexec: ['M33PUMP.COM', 'cd \\BUSYCD'],
       start: 'BUSYCD.BAT',
```

plus `public/fixtures/dos-int33-pump/M33PUMP.COM` (916 B, built by
`spikes/busytown-int33log/build.sh`) and a `tests/unit/jsdos-builder.test.ts` case
asserting the entry is packed there. `public/fixtures/**` is already inside the
binary allowance `tests/security/hygiene.test.ts` gives this repo (capped at 1 MB,
and the shim is 916 B), so no test edit is needed to land it. Do **not** land it
while the game dies on firing: the recipe is the easy half.

The built `.com` files in this directory are gitignored (as they are in
`spikes/busytown-setup`), so `./build.sh` is part of every recipe here; the sha1
above pins the build these measurements were taken with.

## Read

* http://svn.code.sf.net/p/dosbox/code-0/dosbox/branches/0_74_3/src/ints/mouse.cpp
  — `INT74_Handler` is the only caller of `mouse.sub_seg:mouse.sub_ofs`;
  `Mouse_SetPS2State` masks `MOUSE_IRQ`; `/24h` answers `0x805`; `Mouse_Reset`
  recomputes the window from the BIOS mode byte (that is where `479` comes from).
* http://svn.code.sf.net/p/dosbox/code-0/dosbox/branches/0_74_3/src/cpu/callback.cpp
  — the `CB_MOUSE` stub is `jmp i33hd; <callback>; iret`, which is why the shim can
  chain with `pushfw; lcall` and why a game's handler must be entered with a
  far-call frame.
* https://raw.githubusercontent.com/FDOS/mouse/master/int33.lst — the INT 33h
  contract (call-mask bits, handler registers, `/31h` returning min in `AX:BX` and
  max in `CX:DX`). Used to check what `MPROBE` had been reading wrong.
