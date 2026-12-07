# busytown-x — does another emulator config make Busytown's /0Ch handler fire?

Question from commit `91c430e`: Busytown installs an INT 33h `/0Ch` user event
handler (mask `FFFFh`) and the emulator supposedly never calls it (`int74=0000`),
so the game never sees the mouse. Would `backend: 'dosboxX'`, or the DOSBox-X
keys that govern the PS/2 aux port and INT 33h, fix that?

**Answer: no, and the premise is wrong.** Measured here, with the same probe and
no TSR in front of it, **this js-dos build does call a `/0Ch` handler — on both
backends, in every config tried** (12 callbacks / 3 presses for 3 host taps). The
earlier `fired=0000` / `int74=0000` readings were taken with our own logging hook
in place, and this spike measures that **the hook is what stops the dispatch**
(below). Busytown on `dosboxX` still shows no cursor and takes no click, so the
recipe does not change and the title stays C3.

## Files

| file | what it is |
| --- | --- |
| `sweep.mjs` | the step-1 driver: for each config it packs a bundle holding nothing but our own `m33tst.com`, patches the conf, opens the harness, sends three moves + three taps, and reads the guest's own `TST done events=… presses=…` line. `--only a,b,c` to re-run rows. |
| `table.mjs` | re-renders the table from `out/sweep.json` (the probe prints hex; the first `sweep.mjs` parsed decimal). |
| `run.mjs`, `player.html`, `serve.mjs` | copied from `spikes/busytown-int33log` and extended: `--backend` goes on the player URL and from there into `Dos()` exactly as `src/runtime/jsdos.ts` does; `--opfs` and `--profile` give every run a fresh OPFS root and a fresh browser profile (js-dos caches a bundle by URL — see that README); `--phase tst` waits for the guest's own `TST wait` line instead of sleeping blind. |
| `set-conf.mjs` | writes `section.key=value` into `.jsdos/dosbox.conf` **inside an already packed bundle**, creating the section if the shipped conf never writes it (`[keyboard]`). Needed because `dosboxConf()` in `src/runtime/jsdos-builder.ts` cannot express these keys and this task's rules forbid editing `src/runtime/**`. Same idea as `spikes/win31-int33/mk-probe-conf.mjs`. |
| `m33tstf.S`, `build.sh` | `m33tst.S` (0BSD, from the int33log spike) with the `/0Ch` mask changed from `003Fh` to `FFFFh`, i.e. the mask Busytown installs. `./build.sh` builds `m33tst.com` (verbatim copy) and `m33tstf.com`; both are gitignored. |
| `autoexec-tst.txt`, `autoexec-tst-logS.txt`, `autoexec-game.txt`, `autoexec-game-logS.txt` | the `[autoexec]` bodies of the four bundle shapes used. |
| `~/.cache/rl-work/busytown-x/out/` | the built bundles (82 MB each, commercial media — never in the repo), the per-run JSON reports and `sweep.json`. |

## Step 1 — the table (`node spikes/busytown-x/sweep.mjs --port 9617`)

Probe = `m33tst.com`, our own `.COM`, nothing else in the bundle: it installs
`/0Ch` with mask `003Fh` (a subset of the game's `FFFFh`), waits ~50 s while the
driver sends three moves and three taps at (0.3,0.35) (0.6,0.5) (0.7,0.65), and
prints its own counters. `events>0` therefore means *this emulator, this conf,
called a guest event handler*. One bundle, one OPFS root, one browser profile per
row. `SI` is the mickey counter the callback was handed.

| config | backend | dosbox.conf keys written | /0Ch handler fired? | events | presses | SI of last event |
| --- | --- | --- | --- | --- | --- | --- |
| `dosbox-shipped` | dosbox | — (shipped conf) | **yes** | 12 | 3 | 0 |
| `dosboxX-shipped` | dosboxX | — (shipped conf) | **yes** | 12 | 3 | 128 |
| `dosboxX-int33true` | dosboxX | `dos.int33=true` | **yes** | 12 | 3 | 128 |
| `dosboxX-aux-on` | dosboxX | `keyboard.aux=true` `keyboard.auxdevice=3button` | **yes** | 12 | 3 | 128 |
| `dosboxX-emul-absolute` | dosboxX | `sdl.mouse_emulation=absolute` | **yes** | 12 | 3 | 128 |
| `dosboxX-emul-ps2` | dosboxX | `sdl.mouse_emulation=ps2` | **yes** | 12 | 3 | 128 |
| `dosboxX-emul-dynamic` | dosboxX | `sdl.mouse_emulation=dynamic` | **yes** | 12 | 3 | 128 |
| `dosboxX-all-on` | dosboxX | `dos.int33=true` `keyboard.aux=true` `keyboard.auxdevice=3button` `dos.biosps2=true` `sdl.mouse_emulation=absolute` | **yes** | 12 | 3 | 128 |
| `dosboxX-autolock` | dosboxX | `sdl.autolock=true` | **yes** | 12 | 3 | 128 |
| `dosbox-shipped-2` | dosbox | — (repeat of row 1) | **yes** | 12 | 3 | 0 |
| `dosbox-maskFFFF` | dosbox | mask `FFFFh`, like the game | **yes** | 12 | 3 | 0 |
| `dosboxX-maskFFFF` | dosboxX | mask `FFFFh`, like the game | **yes** | 12 | 3 | 128 |

Every `TST done` line was `events=000C presses=0003 last=0004,0000,01BF,0137,…`:
12 callbacks and 3 presses for 3 taps, the last one at guest pixel (447,311) for
an aim of (0.70,0.65) of 640×480 = (448,312) — the absolute position is right on
both backends. Raw: `~/.cache/rl-work/busytown-x/out/sweep.json`.

What the configs actually change is one field: **`SI`/`DI`, the mickey deltas, are
non-zero only on DOSBox-X** (`0080,0048`). `mouse_emulation`, `aux`,
`auxdevice`, `biosps2`, `int33=true` and `autolock` make no difference to whether
the handler is called or to what it is given. For vanilla DOSBox there is **no
equivalent key to try**: `strings` over the vendored binaries shows `aux`,
`auxdevice`, `int33`, `biosps2` and `mouse_emulation` exist only in
`wdosbox-x.wasm` (8,045,941 B), not in `wdosbox.wasm` (1,459,535 B) — measured on
`public/vendor/js-dos/emulators/`.

## Step 2 — Busytown on the backend that differs (`dosboxX-shipped`)

`node spikes/busytown-x/run.mjs --port 9616 --phase try --bundle game-x --backend dosboxX --shot 70`
on the 82,003,534 B HD bundle (`--src ~/retro-media/busytown-1993/busytown-dos
--exclude '*.mp3'`, launched by its own `BUSYCD.BAT`), measured on the guest's own
`ci.screenshot()` picture:

| thing | number |
| --- | --- |
| town map | reached, fingerprint `mean 141, warm 9.79, green 14.07, blue 34.46` (`docs/screenshots/busytown-1993/70-map.png`) — the same map as on `dosbox` |
| idle control, 3 s | 0.48 % of the picture (the helicopter) |
| cursor, move alone | `moveBox 0.00 %` at both aims (`70-hover.png`) — no pointer is painted |
| tap at Bruno's Deli (0.695,0.635) | 0.10 % at 3 s, 0.50 % at 8 s, idle control 0.49 % (`70-tap.png`) |
| tap at Fire Station (0.765,0.42) | 0.73 % / 0.72 %, idle 0.54 % |
| tap at the tower (0.36,0.38) | 0.71 % / 0.70 %, idle 0.45 % |

Nothing beats its idle control by 3 pp; mean 141 and warm-yellow 9.79 unmoved at
8 s, so it is still the town map. **C4 is not met on `dosboxX`**, and the config
that changes the callback payload (`SI`/`DI`) does not change the game. Sound and
speed were therefore not worth a fresh measurement on a game that takes no input.

## Step 3 — why the old `fired=0000` reading cannot be trusted

One run, the same shape the int33log spike recorded as `autoexec-tst-s`:
`M33LOG.COM S` (which does **not** substitute the handler; it only records the
install and counts the driver's INT 74h dispatches) followed by the *same*
`M33TST.COM`, on `dosboxX`:

```
M33 uir live=0001 mask=003F target=097F:0332 fired=0000        ← recorded, never called
M33 t=4758 n=0010 … int74=0000                                 ← INT 74h never taken
```

and `m33tst.com` — which two runs ago printed `TST done events=000C presses=0003`
on its own — never printed `TST done` at all, with the logger's own counters frozen
at `n=0010`. Same binary, same bundle shape, same taps; the only difference is a
hook on the INT 33h vector. So the tool suppresses the thing it measures, and the
sentence "this emulator never dispatches `/0Ch` handlers" is an artefact of it:
what is true is "it never dispatches while our logger is installed".

`M33LOG.COM S` is also not transparent for the *game* on this backend: with the
logger loaded Busytown's picture went dark (`71-map.png`, `mean 9.7, green 9.38,
blue 0.56`, where the map is `mean 141 / green 14.07 / blue 34.46`) and stayed
dark, so the one Busytown-side callback reading this spike could collect
(`fired=0000`, `int74=0000`, 4 808 calls, install at `0FAD:26B9`, mask `FFFF`) came
from a run whose screen was black — it reproduces the int33log wire exactly and
proves nothing about the callback. The game-side numbers that do count are the
bare-bundle ones above.

## Recipe

**Unchanged.** No config measured here makes Busytown paint a cursor or take a
click, so `src/catalog/recipes.ts` keeps `backend: 'dosbox'` for `busytown-1993`
and no `mouseEmulation`/`aux` line is added. (Had one worked, the diff would have
been `backend: 'dosboxX'` in the `busytown-1993` block plus a builder change for
the `[keyboard]`/`[dos]` keys, which the current `dosboxConf()` cannot write.)
The compat JSON now carries this table and the two next steps.

## Read

* https://dosbox-x.com/wiki/Guide%3AMouse-support-in-DOSBox%E2%80%90X — `aux`
  lives in `[keyboard]` (default `true`) and is what enables the i8042 auxiliary
  port; `auxdevice` values are `none,2button,3button,intellimouse,intellimouse45`.
* https://raw.githubusercontent.com/joncampbell123/dosbox-x/master/dosbox-x.reference.full.conf
  — the authoritative key list and defaults: `[dos] int33=true`, `[dos] biosps2=true`,
  `[dos] int33 hide host cursor if interrupt subroutine=true`, `[sdl] mouse_emulation=locked`
  (`integration,locked,always,never` in current master; the vendored wasm also
  accepts the older `dynamic/absolute/ps2`, `strings` count 28/4/5).
* https://raw.githubusercontent.com/js-dos/dosbox-x/master/src/ints/mouse.cpp — the
  build we ship. `INT74_Handler` is the only caller of `mouse.sub_seg:sub_ofs`
  (L2200, gated on `mouse.sub_mask & event.type`); `Mouse_ResetHardware()` —
  reached by the guest's own `/00h` — *un*masks IRQ12 (`PIC_SetIRQMask(MOUSE_IRQ,false)`,
  L1343) while `Mouse_SetPS2State(false)` masks it (L286); `MOUSE_ABSOLUTE = 256`.
  That is why a `/00h`-calling `.COM` gets its handler called at all.
* https://github.com/joncampbell123/dosbox-x/blob/master/src/hardware/keyboard.cpp
  — `AUX_INT33_Takeover()`: "Program is using INT 33h, disabling direct AUX
  emulation". A candidate mechanism for the suppression above: DOSBox-X changes
  its dispatch path when something replaces the INT 33h vector, which is exactly
  what both `m33log` and `m33pump` do.
* `spikes/busytown-int33log/README.md` — the log this spike contradicts, and the
  harness these files were copied from.
