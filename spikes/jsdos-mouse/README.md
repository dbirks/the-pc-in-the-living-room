# jsdos-mouse spike — which pointer route reaches a guest?

The measurement behind `docs/adr/0014-jsdos-mouse.md`. It answers one question with
pixels: when a child taps the picture, does the *guest* notice, and where does the
guest think the tap happened?

The guest is our own fixture, `fixtures/dos-mouse/MOUSE.COM` (see its README): it
reports its mouse driver on stdout, drags a white dot to the position `INT 33h/03h`
reports, paints a red block at the position `INT 33h/05h` reports for every press and
adds a yellow tick per press. So "the emulator got a message" is never confused with
"the guest saw a mouse".

## Run

```sh
sh fixtures/dos-mouse/build.sh                       # MOUSE.COM + out/mouse.jsdos + public/fixtures/dos-mouse.zip
python3 -m http.server 9613 --bind 127.0.0.1         # from the repository root
node spikes/jsdos-mouse/measure.mjs --route api        --port 9613 --capture false
node spikes/jsdos-mouse/measure.mjs --route dom        --port 9613 --capture false
node spikes/jsdos-mouse/measure.mjs --route dom-linear --port 9613 --capture false
node spikes/jsdos-mouse/measure.mjs --route locked     --port 9613 --capture true
node spikes/jsdos-mouse/session2.mjs --wake true     # stop + start again in one document
node spikes/jsdos-mouse/session2.mjs --wake false    # the same, without the wake
node spikes/jsdos-mouse/dump.mjs                     # one screenshot of the guest framebuffer
BASE=http://localhost:4173 node spikes/jsdos-mouse/appblack.mjs   # the same probe inside the app
```

`--bundle` takes any path below the served root (the spike serves the repository, so
`/spikes/jsdos-mouse/out/mouse.jsdos`); `--backend dosboxX`, `--kiosk false` and
`--nocursor true` vary the js-dos options. `dump.mjs` writes
`spikes/jsdos-mouse/out/probe.png` — the guest's own 320x200 picture, not a DOM shot.

## Routes, and what they measured (2026-12-07, js-dos 8.5.4, this machine)

| `--route` | what it does | result |
| --- | --- | --- |
| `api` | `ci.sendMouseMotion(x/w, y/h)` + `sendMouseButton(0,…)`, no DOM at all | 3/3 presses, blocks at (79,59) (159,99) (239,149) for aimed (80,60) (160,100) (240,150) → **1 px off** |
| `dom` | Playwright pointer events over the canvas: js-dos' own non-captured handler | 3/3 presses, **4 px off** (the driver quantises rows to 8) |
| `dom-linear` | same, but clicking where the *picture* says the point is | 3/3, 4 px off |
| `locked` | `setMouseCapture(true)` + pointer lock, walking in ≤30 px deltas | **6 presses for 3 taps**, every press reported at the centre, `pointerLockElement` still null → rejected |

Idle control (two probes 1.2 s apart, no input): brightness mean moves 0.1.

`mk-bundle.mjs` packs the fixture with the `[sdl]` mouse keys varied
(`--autolock true`, `--mouse-emulation integration`); `player.html` boots the bundle
with the options `src/runtime/jsdos.ts` uses and records every
`sendMouseMotion`/`sendMouseButton` call in `window.__mouse.log`, plus the guest's
stdout lines in `window.__stdout`.

## Notes for whoever runs this next

* `ver=0805` in the banner: DOSBox's `INT 33h/24h` says version **8.05**, while
  Busytown's README asks for "mouse driver 8.20a compatible". Absolute pointing is
  proven working here, so that version check is the next suspect for Busytown — see
  the ADR.
* The `.emulator-mouse-overlay` that `research/win31-playtest.md` blames is only in
  js-dos' legacy `Emulators` class (`bc`/`Dc`/`Ic`), not in the React player
  (`window.Dos`), which wires the mouse in `yc → mc → hc` **on the canvas**, in the
  bubble phase, dropping any event whose `target` is not the canvas.
* `out/`, `.p-*/` and `.shots/` are gitignored. Delete `out/` when done; nothing here
  touches `~/retro-media`.
