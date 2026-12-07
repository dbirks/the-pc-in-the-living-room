# 0019. Windows 3.1 guests keep taking relative mickeys: VBADOS's INT 33h driver is dead on our wasm, and the driver that replaces it is DOSBox-X's own

Status: Rejected for js-dos 8.5.4, with a measured successor to go and test. Not superseding anything:
0014 stays accepted, 0018 stays accepted and stays what ships. The reason this is not merely "Proposed"
is that the recipe diff in "What would have gone in" cannot work on the runtime we ship, and a Proposed
ADR would invite the next round to apply it.
Date: 2026-12-07

## Context

ADR 0018 points a Windows 3.1 guest by anchoring the cursor against the top-left corner and walking it
in 120-mickey batches, because the guest's stock `MOUSE.DRV` listens to the emulated PS/2 port and
ignores the absolute positions our `CommandInterface.sendMouseMotion` path writes so accurately (0014:
1 px on a DOS guest). Round 13 found 0018's route fragile in the app (`d8f44d8`,
`research/compatibility/msb-human-body.json`): moves past the first chunk get lost, and the px/mickey
ratio measured 1 where ADR 0018 recorded 2. So this round was asked to try a Windows mouse driver that
**reads INT 33h instead** — VBADOS's `VBMOUSE.DRV` (GPL-2.0) — prove it in the framebuffer harness, and
prefer whatever DOSBox-X itself documents if something better exists.

Both were tested on a real Windows 3.1 guest in the real js-dos 8.5.4 runtime. The conclusion is a
cause, not a symptom: **`VBMOUSE.DRV` cannot work on the wasm we ship, for one measured bit**; and the
route DOSBox-X documents first — its own integration driver — measures **0 px** in the same harness and
is what the next round should install.

## What `VBMOUSE.DRV` needs, and what our emulator sends

`mousew16.c`'s callback picks its branch from one bit of the event word:

```c
if (events & INT33_EVENT_MASK_ABSOLUTE) { status |= SF_ABSOLUTE; x = scaleu(x, max_x, 0xFFFF); …  }
else { x = delta_x - prev_delta_x;  y = delta_y - prev_delta_y; }        /* mickeys, nothing else */
```

`INT33_EVENT_MASK_ABSOLUTE` is `1 << 8`, javispedro's extension, which DOSBox-X took as `aec29ce2`
("set int33 event status bit 8 when passing absolute mouse coordinates", `src/ints/mouse.cpp`):

```c
reg_ax = mouse.event_queue[mouse.events].type
       | (!MOUSE_IsLocked() ? MOUSE_ABSOLUTE & mouse.sub_mask : 0);
```

So the question is answerable without booting Windows, and `spikes/win31-int33/probe.S` answers it:
`PROBE.COM` (ours, 0BSD, built by `build.sh` with the same GNU binutils flags `fixtures/dos-mouse` uses)
installs an INT 33h user callback for every event bit, records `AX BX CX DX SI DI` per event, replays
`VBMOUSE.DRV`'s own `Enable()` sequence (`0Fh` speed 1:1, `07h/08h` with `max_x·8`/`max_y·16`, then
`0Ch`), and prints it all to stdout — which js-dos forwards, and `probe-run.mjs` reads. A DOS boot, so
the whole experiment takes about a minute. Measured in **8 runs / 87 callback events**
(`evidence/probe*.json`), with the runtime's exact calls (`sendMouseMotion` normalised 0..1, then
`sendMouseButton`); the last two rows are the dosemu-window test, which is what kills option 1 on its own:

| configuration | callback events | **events with bit 8 set** | what the callback carried |
| --- | --- | --- | --- |
| shipped conf, backend `dosboxX` | 21 | **0** | `ax=0001` · `cx=0140 dx=0060` for `(0.5,0.5)` · `si=0000 di=0000` |
| shipped conf, backend `dosbox` | 9 | **0** | same |
| shipped conf, `[sdl] autolock` + js-dos capture **on** | 9 | **0** | same |
| `mouse_emulation=absolute` | 12 | **0** | same, `si=di=0000` |
| `mouse_emulation=ps2` | 9 | **0** | same |
| wide int33 window (`07h`/`08h` at 5112×3184, read back 5112×3184) | 9 | **0** | accepted, and `cx` still reports the old 639×199 space: `cx=0140` for `(0.5,0.5)` |
| the same wide window under `mouse_emulation=absolute` | 9 | **0** | same |
| `mouse_emulation=integration` + `integration device=true` | 9 | **0** | `cx`/`dx` move, `si=di=0000` — zero mickeys, so this mode is why 0018's stock driver sits still |

Banner on every run: `PROBE drv=FFFF ver=0805 btn=0003 max=027F,00C7 caps=574D win=027F,00C7` — a driver
is present, version 8.05, three buttons, the CuteMouse wheel API answering `574D`, and the coordinate
space is **639×199**. Two independent blockers fall out of this table:

1. **`ax` never has bit 8** — 0 of 87 callback events, in every `[sdl] mouse_emulation=` the builder can
   write and with js-dos' own capture both off and on. `VBMOUSE.DRV` therefore always runs its `else`
   branch, so one absolute tap becomes one relative jump sized by `SI`/`DI`. The fork's *current* source
   does contain the `aec29ce2` line (`raw.githubusercontent.com/js-dos/dosbox-x/master/src/ints/mouse.cpp`,
   L2201, gated on `!MOUSE_IsLocked()`), so the artifact we ship either predates it or its SDL shim
   reports the pointer as locked — capture on changed nothing, which points at the shim. Either way the
   fix is in the engine binary, not in this app.
2. **Even with the bit, the arithmetic would be wrong on this build**: the driver scales the position it
   is given by `0xFFFF / (max·8)` in x and `0xFFFF / (max·16)` in y — a dosemu convention, where widening
   the window with `07h`/`08h` refines the reported coordinates. `PROBE.COM` set that window and read it
   back (`PROBE WINDOW asked=13F8,0C70 -> read 13F8,0C70`, i.e. `5112×3184` accepted), and the callback
   *still* reported `cx=0140 dx=0060` for `(0.5,0.5)` — the old `639×199` space. The driver would divide
   320 by 5112 and land the cursor at 1/8 of the aimed x and 1/16 of the aimed y. dosemu scales; this
   build does not.

So the idea is not marginal — it needs two things the runtime does not do.

## What the guest did, with the driver installed anyway

`mk-spec.mjs --drv VBMOUSE.DRV` put the 2,700-byte driver into the OS image's `iniback/` (so the recipe's
own `copy c:\iniback\*.* c:\windows\` line installs it at every boot) and set `mouse.drv=vbmouse.drv` in
`[boot]` of `iniback/SYSTEM.INI`. Windows boots to Program Manager, no driver-load error, and the cursor
*answers* absolute input, which the stock driver does not. Then:

| aimed guest px | drawn guest px (`abs-vb.json`) | error px | drawn again (`abs-vb2.json`) | error px |
| --- | --- | --- | --- | --- |
| (0,0) | (0,1) | 0, +1 | (0,1) | 0, +1 |
| (0,300) | (0,1) | 0, −299 | (0,1) | 0, −299 |
| (400,0) | (158,0) | −242, 0 | (158,0) | −242, 0 |
| (22,30) | (0,1) | −22, −29 | — | |
| (78,30) | (105,0) | +27, −30 | — | |
| (150,30) | (249,0) | +99, −30 | — | |
| (204,30) | (357,0) | +153, −30 | — | |
| (100,80) | (194,0) — and (276,0) in an earlier session | +94 / +176 | — | |

Three runs (one, three and two motions per aim): 31/21/18 aim trials, 9/8/8 of which moved the picture,
6 located, none exact, worst error 299 px. The four corners clamp where a *relative* device slams
against a wall (`(0,0)→(0,1)`, `(639,0)→(639,1)`, `(0,479)` and `(639,479)` likewise), the interior x
grows at ~1.75–2× the aim, the interior y is pinned to the top edge in every interior trial, the same aim
lands in different places in different sessions, and there is no monotonic window to pre-warp: for
`sweep x` the aims 320 → 384 → 639 drew at 561 → 437 → 437 — the map turns around, so no `pointerScale`
or warp table recovers it. Worst located error 299 px (`abs-vb3.json`); the fit is `null` in all three
runs because too few points survive the clamp filter.

**Clicks: 0.00 % of the picture changed on every one of seven trials** — File, Options, Window, Help and
a double click on the Main group (`abs-vb.json`, `abs-vb3.json`), against an idle control of 0.00 %. The
same harness and the same bundle, driven by ADR 0018's **relative** route (`evidence/calib-relative.log`,
`spikes/win31-pointer/measure.mjs` pointed at `stock.jsdos`), anchors at 0,0 exactly, walks to 60,0 within
6 px and measures the same five hotspots at **1.73 %, 1.63 %, 1.85 %, 2.12 %, 83.09 %**. So the click
instrument reads a real menu at ~1.7–2.1 % (a dropdown is thin on a 640×480 desktop — 0018's own evidence
has the same numbers), and reads *nothing* through `VBMOUSE.DRV` because the cursor is never where the
tap was aimed. The stock-driver control with absolute input (`abs-stock.json`) agrees with 0014/0018:
no cursor located at any aim, 0 % on both click trials.

## The route DOSBox-X documents first, measured in the same harness

`Guide:Installing-Windows-3.1x`, "Mouse support", gives three answers and puts **its own** first: a
Windows 3.1 mouse driver from a **doslib** release — `windrv/dosboxpi/bin/win31/dboxmpi.drv` +
`oemsetup.inf`, "DOSBox-X Mouse Pointer Integration" — plus

```ini
[sdl]
mouse emulation=integration
[cpu]
integration device=true
```

That driver does not read INT 33h at all: it talks to an emulated integration device the host feeds with
an absolute position, so neither of the two blockers above applies to it. doslib is **LGPL-2.1**
(per its GitHub licence field), which is as fetchable-at-install-time as GPL. `mk-spec.mjs --integration`
builds that conf pair through the spike's existing `mouseIntegration` switch; `dboxmpi.drv` went into the
tree the same way `VBMOUSE.DRV` did. Measured, three motions per aim (`evidence/abs-mpi3.json`,
`abs-mpi4.log`):

| aimed guest px | drawn guest px | error px |
| --- | --- | --- |
| (0,0) | (0,1) | 0, +1 |
| (0,300) (96,300) (192,300) (288,300) (384,300) (480,300) (639,300) | each equal to its aim | **0, 0** |
| (400,120) (400,240) (400,360) | equal to the aim | **0, 0** |
| (30,80) | (29,80) | −1, 0 |
| (639,0) | (639,1) | 0, +1 |
| (400,0) | (395,0) | −5, 0 (the arrow clipped against the title bar; the only non-zero residual) |
| (595,5) — the restore box | (596,5) | +1, 0 |

Least squares over the unclamped points: **x = 0.9974·aim + 0.32** (9 points, worst residual 4.3 px),
**y = 1.0000·aim + 0** (10 points, worst residual 0 px). Recomputed tallies from the per-trial records
(`abs-mpi3.json`, 21 aim trials): **19 produced a visible change, 14 located the arrow, and 10 of those 14
sat exactly on the aimed pixel** — `sweep x=0/96/192/288/384/480/639` and `sweep y=120/240/360` all at
`err [0, 0]` — with the worst error 5 px, at `(400,0)`, where the arrow clips against the title bar.
`abs-mpi4.json` repeated it in a second session: 19 aims, 18 changed the picture, 16 located, 10 exact,
worst 5 px. (`aimStats.producedNoChange` in those files is a broken tally — a key rename left it reading
12 where the same file's trials show 19 — so every figure in this ADR comes from the per-trial rows, not
from that field. Worth fixing in the script before the next round.)

Clicks, idle control 0.00 %, same five hotspots:

| hotspot | aimed px | this route | ADR 0018's relative route, same bundle, same session |
| --- | --- | --- | --- |
| File menu | 22,30 | **1.72 %** | 1.73 % |
| Options menu | 78,30 | **1.61 %** | 1.63 % |
| Window menu | 150,30 | **1.84 %** | 1.85 % |
| Help menu | 204,30 | **2.11 %** | 2.12 % |
| Program Manager restore box | 595,5 | **83.04 %** | 83.09 % |

Two things to read carefully. The task's `≥ 3 %` bar is met by the restore-box click (83 %), and the
four menus sit at 1.6–2.1 % for *both* routes — a dropdown over a white client area simply is not 3 % of
a 640×480 picture, and 0018's accepted evidence measured the same hotspots at the same heights, so
"about the same as the route that works today, at pixel-exact aiming" is the honest claim. And **one
motion per aim is not enough in this mode**: `evidence/abs-mpi.json`, same bundle, `--sends 1`, got 9 of
22 aims to move the picture at all (5 located, 2 exact, worst 64 px), where `--sends 3` moved 19 of 21 —
yet all four menu clicks still opened on the single-motion run. `attachPointerInput` already fires on
every `pointermove`, so a child's real tap is a burst rather than one event, but the app round must
confirm the arrival rate on-device and repeat the press position if it does not hold.

`abs-mpi20.log` is empty: the run against the Windows 2.0 build of the driver (the `install.dsk` artifact)
died at the boot step twice on this box and produced no number. Do not read anything into it.

## Options considered

| route | evidence | verdict |
| --- | --- | --- |
| stock `mouse.drv` + absolute | `abs-stock.json`: nothing located at any aim, 0 % on two clicks | dead, as 0014/0018 measured |
| **VBADOS `VBMOUSE.DRV` + absolute** | `probe*.json`: bit 8 in 0 of 78 events; `abs-vb*.json`: errors up to 299 px, non-monotonic, 0 % on seven clicks | **rejected for this runtime**, on two measured engine gaps |
| stock `mouse.drv` + relative anchor-and-walk (0018) | re-measured here: 1.63–2.12 % and 83.09 % on the clicks, but 0018's own round-13 note is "fragile on a loaded box" | what ships; still the fallback for a guest without the integration driver |
| **doslib `dboxmpi.drv` + `mouse_emulation=integration` + absolute** | `abs-mpi3/mpi4`: 10 of 14 located aims exact to the pixel, worst 5 px, fit slope 0.997/1.000; clicks equal to 0018's best | **test this in the app next.** It is the route DOSBox-X documents, and it is the only one measured to point a Windows guest exactly |
| NattyNarwhal `vmwmouse` (the wiki's VMware option) | `wdosbox-x.wasm` contains no `vmmouse` and no `VMXh` string | dead: the backdoor is not in the build |
| `[sdl] mouse_emulation=absolute` (already a builder key) | `probe-emul-absolute.json`: bit 8 still clear, `si=di=0000` | no help — the key exists in the builder and in the emulator, and it is not what gates the flag |

## Decision

None taken for the app. Recorded here: **do not add the VBADOS recipe diff** — it cannot work on js-dos
8.5.4, and the reason is a bit in the emulator's callback, not anything in `src/`. ADR 0018's relative
mode stays what ships for `msb-solar-system`, `msb-human-body` and `math-blaster-4-6`.

## What would have gone in (recipe-only; for the engine round, not this one)

The *driver arrival* is the part worth keeping, because it needs no new builder capability: it is the
same shape as `win31_nonshell.zip` arriving as a mount source. `mk-spec.mjs --drv` (what the measurements
here used) rewrites the OS zip and is proven end to end — Windows boots with the driver and the cursor
answers input. The **recipe-expressible** version mounts the archive and lets the boot batch copy the
file; `mk-probe-spec.mjs --drv <zip>` generates exactly that, and the bundle built from it was checked
structurally (zip entry `f/Downloads/vbados/VBMOUSE.DRV`, conf line `mount f f/Downloads/vbados`, batch
line `if exist f:\vbmouse.drv copy f:\vbmouse.drv c:\windows\`, `[boot] mouse.drv=vbmouse.drv`). What is
**not** verified is reading the file back out of the booted guest: `CommandInterface.fsReadFile` answered
`ErrnoError` for `c/windows/vbmouse.drv` on both bundles and the page then died, so the path form that
API wants is still unknown. Settle that before trusting a recipe copy, because a silently missing `.DRV`
is a Windows guest that boots and never moves:

```ts
// src/catalog/recipes.ts — msb-human-body (and the other two Win3.1 recipes), if a future engine round
// re-enables an absolute route for Windows guests.
sources: [
  …the game and OS sources…,
  {
    // VBADOS 0.67 (GPL-2.0, github.com/javispedro/vbados) — VBMOUSE.DRV, a Windows 3.x mouse driver
    // that reads the DOS INT 33h API. Fetched at install time like any other source; nothing in git.
    // Upstream depot.javispedro.com/vbox/vbados/vbados.zip is 60,246 B and is NOT the file to pin:
    // the app's fetch goes through the Archive.org relay, which only serves manifest files of an item,
    // so the pin is the item's own zip. Its Downloads/vbados/VBMOUSE.DRV is byte-identical to
    // upstream's (sha256 6d55493289a71fc99e99f8f8cce9232b74bdeac9ac85abc4724a2381900f7c72, 2,700 B),
    // which is what the builder would verify after unpack.
    identifier: 'vbados',
    name: 'vbados.zip',
    size: 59883,
    sha1: 'f55d1cf0171152c65fd6855e7f1e947a3143b0dc',
    md5: '5d5dbb105199d2d4da519d2905f572ca',
    role: 'extra',
  },
],
build: {
  mounts: [
    { drive: 'C', source: 'win31_nonshell.zip' },
    { drive: 'F', source: 'vbados.zip', path: 'f/Downloads/vbados' },   // the builder's existing `path`
    { drive: 'D', source: 'HUMANBODY.zip', type: 'cdrom', label: 'MSBHUMAN' },
  ],
  writes: [{ path: 'c/W31APP.BAT', text:
    '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\n'
    + 'if exist f:\\vbmouse.drv copy f:\\vbmouse.drv c:\\windows\\ >nul\r\n'   // NEW line
    + 'copy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\n'
    + 'c:\\windows\\win %1 %2 %3 %4\r\n' }],
  patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [
    { key: 'mouse.drv', value: 'vbmouse.drv' },                            // [boot]; existing line
    { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
  ] }],
  // pointerForward stays 'absolute' (0014's default) and pointerScale is dropped — the two things
  // this whole exercise was supposed to buy. NOT applied: see the two blockers above.
},
```

`patches` replaces the **first** line that matches a key anywhere in the file (`applyIniPatches` does not
honour `section` for an existing key) — in this `SYSTEM.INI` that is `[boot]`'s `mouse.drv=mouse.drv`,
two lines before the `[boot.description]` one that describes it, so it lands in the right section by
luck of file order, not by design. Worth knowing before anyone adds a `[drivers]`-shaped patch here.

For the **doslib** route the diff is the same minus the VBADOS specifics: `dboxmpi.drv` 1,470 B
(sha256 `b14b4a116567e0f780a6548dedd0cb30f8e32e62a056f2ab3594cf27a9f76b18`) and `oemsetup.inf` 331 B
(sha256 `41467f488c88185ac58e22e9a108d290bd418812e9b84bccf1b6b9ed7f1a17e5`) from
`doslib-20250729-…-binary.tar.xz` — **221 MB**, which is the problem: doslib publishes no per-file
asset, and Archive.org has no mirror of it, so a recipe needs either the release tarball streamed and
one entry kept (the relay can do that: it already streams Range-served files, and `isoFrom`'s writer
already proves we can consume a stream and keep one member), or a 1.4 MB stand-in — `install.dsk` in the
git tree (`…/bin/install.dsk`, 1,474,560 B, sha256 `f616cd79…`) — which carries a **Windows 2.0** build
of the driver and needs its own boot before anyone claims it works here (measured: `abs-mpi20.log` is
empty, the run died on this box's memory). Builder-wise this is one new capability: a `driver:` entry
that unpacks one named member of a fetched archive into a drive folder, and `mouseEmulation: 'integration'`
plus the `[cpu]` line `integration device=true`, which the builder does **not** write today
(`dosboxConf` only emits the `[sdl]` one).

## Consequences

- Windows 3.1 recipes keep `pointerForward: 'relative'` and keep 0018's fragility for now. The wizard is
  still the blocker it was.
- We now know *which* bit to ask for. If js-dos ever ships a DOSBox-X wasm with `aec29ce2` **and** an
  int33 window that scales absolute input, VBADOS becomes viable with a recipe-only change; the 60-second
  `probe-run.mjs` settles it before anyone spends a Windows boot. Until then, the doslib integration
  driver is the candidate, and it is measured here as exact.
- The spike leaves a reusable instrument: `PROBE.COM` + `probe-run.mjs` answers "what does this engine
  actually send a guest mouse driver" in about a minute, on any build, without Windows and without a
  recipe. That is worth 10× the framebuffer harness for engine questions, and 0018's `pointerScale`
  disputes would have been settled faster with it.
- Integration mode is *not* free: it zeroes the mickey counters (`probe-integration.json`), so a guest
  fitted with `dboxmpi.drv` can no longer be pointed the 0018 way. A recipe that moves to integration
  must own that mode fully — no half-and-half.
- Disk/heat: this round added ~3.4 MB under `~/retro-media/_drivers/` (two driver archives) and its
  scratch peaked at ~9 MB; the box stayed above its 4 GB floor throughout.

## Next experiment, in order

1. **`mk-spec.mjs --drv dboxmpi.drv --integration` + `measure-abs.mjs --sends 3`** on a bundle whose
   `mouse.drv=dboxmpi.drv` — done here, 0 px; now do the same through **the app**: `pointerForward:
   'absolute'`, `mouseEmulation: 'integration'`, the driver mounted on F: and copied at boot, and click
   Human Body's wizard Next (`spikes/win31/app-play.mjs --game msb-human-body`). If the app's own
   pointer pipeline reproduces 0 px, 0018 can be superseded.
2. Repeat the press position on a tap in `attachPointerInput` if the app round sees the single-motion
   drop rate again (`abs-mpi.json`: 13 of 22).
3. `probe-run.mjs` against any candidate js-dos/DOSBox-X build before adopting an int33-driver route;
   check `si`/`di` too — if a build scales absolute input into the int33 window, VBADOS (1.4 KB of
   driver, GPL, per-file download) beats doslib (221 MB tarball, no per-file asset).
4. Still unmeasured, and cheaper than it looks: `mouse_granularity`. The callback's `POS_X` is
   `mouse.x & mouse.gran_x` (`…/master/src/ints/mouse.cpp` L160), which is where ADR 0014's
   "quantised to even columns" came from; a `[dos]`/`[sdl]` key that widened it could improve 0018's
   y-axis floor. Nothing found for it yet.

## Evidence

```
node spikes/win31-int33/build.sh && node spikes/win31-int33/probe-run.mjs --bundle …/probe.jsdos
  → banner PROBE drv=FFFF ver=0805 btn=0003 max=027F,00C7 caps=574D win=027F,00C7
  → RESULT {"ok":true,"events":21,"absoluteBit":0}
  → 8 runs, 87 callback events, 0 with bit 8 — backend dosbox, --capture 1, --emul absolute|ps2|integration,
    and PROBE WINDOW asked=13F8,0C70 -> read 13F8,0C70 with the callback still at cx=0140 for (0.5,0.5)
node spikes/win31-int33/measure-abs.mjs --bundle …/vb.jsdos  --label vb  → fit null, idle 0 %, clicks 0 %
node spikes/win31-int33/measure-abs.mjs --bundle …/vb.jsdos  --label vb3 --sends 3
  → 10/18 no change, 2 located, worst error 299 px, clicks 0 %
node spikes/win31-int33/measure-abs.mjs --bundle …/stock.jsdos --label stock → fit null, clicks 0 %
node spikes/win31-pointer/measure.mjs --bundle …/stock.jsdos --out …/calib-relative.json
  → clicks file 1.73 %, options 1.63 %, window 1.85 %, help 2.12 %, restore box 83.09 %, idle 0 %
node spikes/win31-int33/measure-abs.mjs --bundle …/mpi.jsdos --label mpi3 --sends 3
  → fit x a=0.9974 b=0.32 maxResid 4.3 px; fit y a=1 b=0 maxResid 0 px
  → 21 aims: 19 changed the picture, 14 located, 10 exact to the pixel, worst 5 px
  → clicks file 1.72 %, options 1.61 %, window 1.84 %, help 2.11 %, idle 0 %
node spikes/win31-int33/measure-abs.mjs --bundle …/mpi.jsdos --label mpi4 --sends 3   (second session)
  → 19 aims: 18 changed, 16 located, 10 exact, worst 5 px; restore box click 83.04 %
```

Read before writing this: `spikes/win31-pointer/README.md` (0018's harness; its `NOT FOUND` rows are the
same white-background blindness `frame.mjs` was written to get round); DOSBox-X's wiki
`Guide:Installing-Windows-3.1x` (three mouse routes) and `Guide:Mouse-support-in-DOSBox-X` (relative vs
absolute); VBADOS's README (the absolute API bit, `VBMOUSE.DRV` needing "at least any other DOS mouse
driver", the Windows Setup profile `vbmouse = "VBMouse int33 absolute mouse driver"`) and its
`mousew16.c`/`int33.h`; DOSBox-X `aec29ce2` and the shipped fork's `src/ints/mouse.cpp` L2201/L160;
doslib's release list (`doslib-20250729`, one 221 MB binary tarball, no per-file asset) and
`windrv/dosboxpi/bin/win31/oemsetup.inf` (`x:*vmd`, which the guest's `SYSTEM.INI` already loads as
`mouse=*vmd`); dosbox-staging issue 1996 (the same extension, and the warning that the VMware driver is
less stable). No driver binary is in git: `~/retro-media/_drivers/vbados/` and
`~/retro-media/_drivers/doslib/`, scratch in `~/.cache/rl-work/win31-int33/`.
