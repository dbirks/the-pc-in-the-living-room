# Windows 3.1, pointed absolutely: VBADOS's INT 33h driver, and the one that works

Task: *can a Windows 3.1 guest take `sendMouseMotion` directly — with absolute coordinates, no scaling,
no wizard — if we swap its stock PS/2 mouse driver for one that reads INT 33h?* Answered, on a real guest,
in the real js-dos 8.5.4 runtime, with numbers: **no, and the cause is one bit the emulator never sets**;
and **yes, via the route DOSBox-X documents first** — its own integration driver, measured at 0 px.

Full write-up: [ADR 0019](../../docs/adr/0019-win31-int33-pointer.md). This file is the run book.

## The sixty-second question: what does this engine tell a guest mouse driver?

`PROBE.COM` (ours, 0BSD, `probe.S`) is a DOS `.COM` with an INT 33h user callback that records every
event's `AX BX CX DX SI DI`, replays `VBMOUSE.DRV`'s own `Enable()` sequence (report rate 60, `07h`/`08h`
with the driver's `max_x·8`/`max_y·16` window, `0Ch` with mask `0xFFFF`), then moves and clicks through
`CommandInterface.sendMouseMotion` and prints to stdout, which js-dos forwards to `console.log`
(`dosbox-x/main.cpp` calls `emscripten_run_script("jsdos::StdOut(...)")` — no `Module` override needed).

```sh
node spikes/win31-int33/build.sh                                    # i686-unknown-freebsd → PROBE.COM
node spikes/win31-int33/mk-probe-spec.mjs spikes/win31-int33/out/probe.json
node spikes/win31/mk-bundle.mjs spikes/win31-int33/out/probe.jsdos spikes/win31-int33/out/probe.json
node spikes/win31-int33/mk-probe-conf.mjs spikes/win31-int33/out/probe.jsdos --emul integration --integration-device true
python3 -m http.server 9681 --bind 127.0.0.1 &                      # or node server/serve.mjs
node spikes/win31-int33/probe-run.mjs --bundle spikes/win31-int33/out/probe.jsdos
```

Last run here (backend `dosboxX`, shipped `[sdl]` pair): `RESULT {"ok":true,"events":21,"absoluteBit":0}`.
Every configuration tried — `dosbox`, `dosboxX`, `capture=1`, `--emul absolute|ps2|integration` —
**bit 8 clear in all of them — 0 events with it set out of 87**, banner `ver=0805 max=027F,00C7`, and `si=di=0000` in
integration mode. That single line is why `VBMOUSE.DRV` cannot work here: its Windows driver takes the
absolute branch only on bit 8, and otherwise converts mickey deltas (`mousew16.c`:
`x = delta_x - prev_delta_x`). `fixtures/dos-mouse/README.md` said this in prose; the probe measures it.

## Pointing a real Windows 3.1 guest

`measure-abs.mjs` is `spikes/win31-pointer/measure.mjs` with the mouse part replaced by
`sendMouseMotion` and with the cursor located by **the black pixels the arrow gains** rather than by
white blobs: on Program Manager's white desktop, erasing the cursor *creates* white, so a
white-new-pixels finder returns the whole desktop (`NOT FOUND`) — which is exactly what the old harness
reported for `top-left` and `home`. The gain-of-black finder locates the arrow on white, grey and the
black menu bar (`frame.mjs`, port of `spikes/win31/everywhere.mjs`).

```sh
node spikes/win31-int33/mk-spec.mjs spikes/win31-int33/out/spec-mpi.json --drv ~/retro-media/_drivers/doslib/dboxmpi.drv --integration
node spikes/win31/mk-bundle.mjs spikes/win31-int33/out/mpi.jsdos spikes/win31-int33/out/spec-mpi.json
node spikes/win31-int33/measure-abs.mjs --bundle spikes/win31-int33/out/mpi.jsdos --label mpi3 --sends 3
```

`mk-spec.mjs` rewrites the OS zip that `~/retro-media/_research/win31_nonshell.zip` was built from, which
is what makes the alternate `.DRV` testable at all: the driver goes in as `c/iniback/<drv>` so the recipe's
own `copy c:\iniback\*.* c:\windows\` installs it at every boot, and `[boot] mouse.drv=` is rewritten in
the same entry. Measured:

| bundle | mouse | aimed positions that located the cursor | click evidence (idle = 0.00 %) |
| --- | --- | --- | --- |
| `stock.jsdos` | `mouse.drv` (PS/2), absolute | 5 located of 13 aims, none within 385 px of its aim | 0 % on two clicks |
| `vb.jsdos` | `vbmouse.drv`, absolute | corners clamp; interior off by 27–299 px, non-monotonic, `fit: null` (7 located of 31 aims, none exact) | **0 %** on five clicks |
| `mpi.jsdos` | `dboxmpi.drv` + integration, absolute, `--sends 3` | 14 located of 21 aims, **10 exact to the pixel**, worst 5 px; `fit x: a=0.9974 b=0.32`, `fit y: a=1 b=0` | File 1.72 %, Options 1.61 %, Window 1.84 %, Help 2.11 %, restore box **83.04 %** |
| `stock.jsdos` | 0018's relative anchor-and-walk | anchors at 0,0; 60,0 within 6 px | File 1.73 %, Options 1.63 %, Window 1.85 %, Help 2.12 %, restore box **83.09 %** |

Those last two rows are the same five hotspots on the same guest, side by side: the integration route
points exactly and clicks as well as the route that ships today. A dropdown over a white client area is
~1.7–2.1 % of a 640×480 picture on *both* routes (0018's own evidence has the same values), so the
restore box — 83 % — is the unambiguous proof a tap landed where it was aimed. One motion per aim was not
enough on this runtime (`abs-mpi.json`: 9 of 22 aims moved the picture at all, though every menu click
still opened); three motions 140 ms apart moved 19 of 21, and that is what the app round must reproduce.

## Files

- `probe.S` — the INT 33h inspector. GNU `.macro`, `.code32`, `lcall`, `int $0x33`, `.string`, aligned
  512-byte stack like `fixtures/dos-mouse/bootpw.s`; built to `i686-unknown-freebsd` (no ELF headers, so
  it is a valid `.COM`), `ld -N`, objcopy, then `mk.com` pads it with `int 0x20` and caps it at the 65,280-byte
  ceiling the builder's `writeFile` refuses above.
- `build.sh` — the above, and the `FIXTURE` fallback if you want the known-good one instead.
- `mk-probe-spec.mjs` / `mk-probe-conf.mjs` — the DOS bundle (`--drv <zip>` additionally mounts the driver
  archive flat on F: and copies it into `C:\WINDOWS` from autoexec, i.e. the arrival route a recipe can
  write today), and the conf patcher for the one switch the probe needs (`--emul`,
  `--integration-device`, `--force` to create the `[cpu]` block the builder never writes).
- `probe.html` / `probe-run.mjs` — host page (stdout + `onMessageBox` records) and driver. A `MessageBox`
  handler is not optional here: the guest's `MOUSECLIP.DRV` is absent, and a driver it cannot load blocks
  Program Manager's boot behind a modal dialog.
- `frame.mjs` — cursor instruments: `grab` (canvas → RGB buffer + a bitmap of "is this pixel dark"),
  `locateMovedCursor` (largest gain-of-black blob, its top-left minus the arrow's hotspot), `diff`.
- `measure-abs.mjs` — the absolute-tap measurement: clamped-corner aims, `sweep x`/`sweep y`, menu-bar
  hotspots, a restore-box click, an idle control, a keyboard control (`0x1d,0x38,0x2a,0x1e` = Ctrl-Esc-Esc
  to pull focus off Program Manager's group window first, without which the first click is spent on focus
  and reads 0.00 %), and a least-squares fit per axis. `--sends 1|3` is the round's key dial.
- `mk-spec.mjs` — the Windows tree builder: `--drv <path>` (any `.DRV`, hashed and printed),
  `--integration`, `--mouse-emul`, `--sends-note`.
- `out/` — gitignored: bundles (3–6 MB each), spec JSONs, screenshots, logs. `evidence/` — what the ADR
  quotes: `probe*.json` (6 configurations), `abs-{stock,vb,vb2,vb3,mpi,mpi3,mpi4}.json` + logs, screenshots,
  `calib-relative.*`.

## How to run it

```sh
python3 -m http.server 9681 --bind 127.0.0.1 &                     # from the repo root, or server/serve.mjs
node spikes/win31-int33/measure-abs.mjs --bundle spikes/win31-int33/out/vb.jsdos --label vb3 --sends 3
```

Windows takes ~70 s to Program Manager and the run takes ~3 min; the DOS probe takes ~30 s.
`--shots-dir out/shots-mpi` drops a PNG per trial (`NN-mpi3-<name>.png`); the ones in `evidence/` are
labelled with the trial name. Scratch profiles under `~/.cache/rl-work/win31-int33/` are reuses, not
state — delete them freely. On this shared box, drop a stale profile before a Windows run if Chromium
dies (the run against the Windows 2.0 build of the driver died at that step twice and never produced a number).

## For the next round

The recipe diff, the builder diff (`integration device=true` under `[cpu]` is *not* written by
`dosboxConf()` today — one line in `src/builder/conf.ts`), and the fetch routes with their licences are in
[ADR 0019](../../docs/adr/0019-win31-int33-pointer.md) — *What would have gone in* and *Next experiment*.
Two caveats it states and this file repeats: integration mode zeroes the mickey counters, so a guest
fitted with the integration driver can no longer be pointed the 0018 way; and `dboxmpi.drv` for Windows 3.1
ships only inside doslib's 221 MB release tarball, which needs a relay-side extractor (or a mirrored copy)
before a recipe can point at it. `install.dsk` in git carries a Windows 2.0 build — do not assume it is
the same artifact.
