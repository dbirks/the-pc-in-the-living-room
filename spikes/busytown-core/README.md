# busytown-core — the town map takes a click after all: mickeys, on backend `dosboxX`

**Step A of the task hit, so step B (a patched wdosbox) was not needed and was not attempted.** The
ADR 0018 relative wire — anchor batch, one poll of pause, chunked mickey walk, one poll of pause, then
a press — aimed at the doctor's surgery at picture (0.5,0.5) on backend `dosboxX` changed **94.76 % of
the picture at 4 s and 94.96 % at 9 s against an idle control of 0.49 %, in all twelve row bands**, and
the picture that came up was a location: the surgery, with the elephant patient, the cat doctor and
the word bubble reading "knee" (`141-after.png`) — the same room `spikes/busytown-native` opened with
one native click at (320,240). Reproduced four times (141, 142, 147, 148: 94.76/94.96, 94.76/95.04,
94.82/94.96, 94.82/94.95), and *aimed* differently once (146, below). The same press through the
shipped absolute wire on the same backend is 0.38 % against 0.24 % idle, and the same relative wire on
the `dosbox` backend is 0.34 % against 0.51 %: the blocker was the payload, not the interrupt.

That falsifies the surviving theory in `spikes/busytown-irq12` §5. `mouse.timer_in_progress` starving
the queue is not why Busytown sat still: the events are delivered (12 callbacks / 3 taps, as
`spikes/busytown-x` measured), they simply arrived with **zero motion in them**, and this title acts
on motion-then-press.

## 1. Positive control first — `fixtures/dos-mouse`, same backend, same wire

Our own fixture's stdout, not pixels (`--phase ctl --bundle ctl --backend dosboxX --px 640,200
--sx 1 --sy 1 --chunk 120`, log `logs/ctl-0018.log`):

```
banner    MOUSEFIX drv=FFFF ver=0805 btn=0003 max=027F,00C7
idle      0.00 %
absolute  3/3   PRESS col=009E row=003B · col=013E row=0063 · col=01DE row=008B
relative  3/3   PRESS col=00A0 row=001E · col=0140 row=0032 · col=01E0 row=0046
          plan  targetPx [160,60] → col 0x0A0=160  ·  [320,100] → 0x140=320  ·  [480,140] → 0x1E0=480
          plan  anchorMoves 17, walkMoves 2/3/4 — the column lands on the aim to 0 px
```

The relative line is the control that matters here: the anchor re-zeroed the cursor, the walk carried
the mickeys, and the guest's own `/05h` reading came back at **exactly the aimed column** for all three
aims. Rows came back at half the aim (0x1E=30 for an aim of 60) because this run passed `--sy 1` and
that fixture's mode 13h space is 200 rows — the same 2:1 the fork applies at
`jsdos-mouse.cpp:582` (`if (useps2callback) dy *= 2`), which is why the game runs below use
`--sx 1 --sy 0.5`. Absolute 3/3 and relative 3/6 cumulative: `controlPasses: true (6 presses)`.

## 2. The game: the tap, the two controls, the aim control

Same bundle every time (`game.jsdos`, 82,003,534 B: the HD tree with mp3s excluded, launched by its own
`BUSYCD.BAT`, no TSR, nothing printing into the picture), map confirmed before every measurement at
`mean 141.1 / warm-yellow 9.79 / green 14.07 / blue 34.46`, every frame the brightest of four grabs
450 ms apart, every diff as twelve horizontal bands (`--shape 0018 --px 640,480 --chunk 120
--flush-ms 150 --hold-ms 450`; ADR 0018's own chunk and flush, and the ~450 ms press
`spikes/busytown-native` says this game needs).

| run | backend | wire | idle | Δ 4 s | Δ 9 s | bands > 3 pp | the picture after |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 141 | dosboxX | relative, sx 1 / sy 0.5, aim (0.5,0.5) | 0.49 | **94.76** | **94.96** | **12/12** | the surgery (mean 124.1 / green 30.51 / warm 8.75) |
| 142 | dosboxX | the same session, second tap set | 0.48 | **94.76** | **95.04** | **12/12** | the surgery (mean 124.1 / green 29.92) |
| 147 | dosboxX | the same, fresh boot | 0.44 | **94.82** | **94.96** | **12/12** | the surgery (mean 124.4 / green 30.77) |
| 148 | dosboxX | the same, fresh boot | 0.35 | **94.82** | **94.95** | **12/12** | the surgery (mean 124.2 / green 30.77) |
| 146 | dosboxX | relative at ADR 0018's **default** sx 2 / sy 2 (9 anchor + 2 walk moves) | 0.35 | **91.58** | **91.61** | **12/12** | **a different location**: mean 173.8 / blue 64.42, `146-after.png` |
| 143 | dosboxX | the shipped **absolute** tap at the same point | 0.24 | 0.51 | 0.38 | 1/12 | still the map (mean 141.0 / green 14.07) |
| 144 | dosboxX | **the button alone**, no motion at all (`__ci.sendMouseButton`) | 0.37 | 0.39 | 0.34 | 1/12 | still the map (mean 141.1 / green 14.07) |
| 145 | **dosbox** | relative, sx 1 / sy 0.5 — the 141 wire on the other core | 0.51 | 0.44 | 0.34 | 1/12 | still the map (mean 141.1 / green 14.07) |

Run 146 is the one that makes this a pointing device rather than a lucky frame: at the shipped default
`scale: 2` the walk carries half the mickeys, so the believed cursor stops at a quarter of the way up
the map — and a *different* location opened (the harbour: mean 173.8, blue 64.42, `146-after.png`). The
room you get is where the mickeys stopped. That is what an aim looks like from the host side, and it is
why 141-148's surgery cannot be a timer or an attract mode.

Run 144 is the attribution control: the mouse button, unaccompanied by any motion, on a settled map,
changed 0.34 % — indistinguishable from its own 0.37 % idle. So this is not "dosboxX answers clicks";
it is "dosboxX delivers mickeys, and Busytown needs them". Run 143 says the same about the wire we ship
today on the backend that works, and run 145 about the wire that works on the backend we ship today.

Inside the location the same wire is quieter and the picture is not still, so small diffs there mean
little: the three follow-up taps measured 6.65 % (142, aimed at the EXIT board), 0.42 % (147, same board
re-aimed), and 0.49 % / 0.44 % (148, at the elephant and then the board). The word bubble reads "knee"
in `141-after.png` and "stomach" in `148-after.png` for the *same* centre tap, and the doctor has moved
between them, so this room animates and names body parts on its own — a 0.49 % diff in there proves
nothing either way. **No follow-up tap ever brought the town map back, so the way out of a location is
unmeasured.** Nothing here claims a child can leave a room, and nothing here claims the room's own game
is winnable.

## 3. The mechanism, in four lines of the source we ship

`js-dos@8.5.4` (npm, license GPL-2.0) vendors emulators **8.5.3 (aeecd448025fcd8fc2843a780660a8f7)** —
read out of `public/vendor/js-dos/emulators/emulators.js`, which is the tag to build any patch against.
In `native/jsdos/jsdos-mouse.cpp` at that tag
([raw](https://raw.githubusercontent.com/js-dos/emulators/v8.5.3/native/jsdos/jsdos-mouse.cpp)):

* `Mouse_CursorMoved` (L570) does `relativeMode = emulate;` (L575) — every message re-latches the mode.
  The absolute wire arrives as `Mouse_CursorMoved(0, 0, x, y, false)`: `xrel` is zero, so it writes
  `mouse.col/row` and adds **nothing** to the motion counters (L598-599 add `dx`, and `dx` is `xrel`
  scaled). The relative wire's Y is doubled at L582 (`if (useps2callback) dy *= 2`) — the 2:1 this
  spike measured on the fixture's rows and `spikes/busytown-native` §2 measured natively.
* `getRelMickey` (L157) answers with the accumulated mickeys in relative mode (L159-166), and in
  absolute mode returns an explicit `{mickey_x: 0, mickey_y: 0}` (L195-196) for the first three calls
  after every `mickeySync()` — its own comment says "Return a *zero* mickey delta" (L186-193) — and the
  residual thereafter. `mickeySync()` is re-armed by the reset paths (L812, L846) and, per the comment
  at L174, by every `wc-mouse-sync` message, i.e. by the shipped app's own pointer plumbing.
* `INT74_Handler` (L1181) is the only caller of the game's `/0Ch` handler, and it hands it
  `reg_si = rel.mickey_x`, `reg_di = rel.mickey_y` (L1194-1195) — the payload `spikes/busytown-x`
  measured as `SI=0000` on `dosbox` and `SI=0080` on `dosboxX`, in the same table whose last column this
  spike now explains.
* `INT33_Handler` `/0Bh` Read Motion Data (L976-980) hands the guest the same two numbers as CX/DX, so
  a polling game sees zero motion too, whichever way it asks. And `/0Ch` itself ends in
  `Mouse_AutoLock(true)` (L988, "Some games don't seem to reset the mouse before using") — the install
  was never the problem.

Why the fork's plain-`dosbox` core keeps SI/DI at zero for a *relative* walk (run 145) while DOSBox-X
does not is not answered here. `spikes/busytown-x` §Read points at `AUX_INT33_Takeover()` ("Program is
using INT 33h, disabling direct AUX emulation") and at `[dos] int33` / `[dos] biosps2` /
`[keyboard] aux` as the machinery that could account for it; the vendored `wdosbox.wasm` has no such
keys at all (1,459,535 B; `strings` finds `aux`, `int33`, `biosps2`, `mouse_emulation` only in the
5.5 MB X build). It does not need answering: the core that works is already vendored.

## 4. What would ship (step C, with numbers) — a recipe, not a build

```
// src/catalog/recipes.ts, the busytown-1993 block:  four keys, no runtime change
backend:             'dosboxX',                    // run 145 vs 141: 0.34 % vs 94.96 %
pointerForward:      'relative',                   // run 143 vs 141: 0.38 % vs 94.96 %
pointerScale:        1,   pointerScaleY: 0.5,       // run 146 vs 141: the wrong ratio opens the wrong room
pointerChunkMickeys: 120, pointerFlushMs: 150,      // ADR 0018's measured ceiling and one guest poll
```

* **Artifacts**: none new. These runs used `public/vendor/js-dos/emulators/wdosbox-x.wasm`,
  **8,045,941 B**, plus its 285,604 B `wdosbox-x.js`, both already vendored and already shipped for the
  win31 recipes. Total emulator payload if this title moves to X: unchanged for the app (X is already in
  the bundle for other games), 9.8 MB if it were the only X title.
* **Patch**: none. Step B's shape (`Mouse_AddEvent` clearing a stale `timer_in_progress`, or
  Staging's three-flag coalescing model replacing the queue) is now unjustified: the guest-side evidence
  (`spikes/busytown-rearm`: 15/15 and 18/18 clears, INT 74h entered zero times, nothing opened) already
  said the limiter was not the only gate, and this spike says the gate was the payload all along.
* **Build**: not run, so nothing to record for reproducibility. For the file: `emcc --version` on this
  box is `command not found`, and there is no `cmake`, no `ninja`, no `clang`; `df -h ~` read
  **9.2 G free** at the start of this spike, and an emsdk install plus a `v8.5.3` checkout plus a build
  directory is comfortably 2-4 GB, i.e. under this task's own 4 GB stop line. Had A failed, that was the
  wall step B would have had to argue with first.
* **License, if anyone does rebuild later**: the tree is GPL-2.0 (`node_modules/js-dos/package.json`:
  `"license": "GPL-2.0"`), so the patch and the build script must be committed as source and the wasm is
  a build artifact. Nothing here changes that, and nothing here adds a dependency.
* **Level: unchanged, C3.** The rule is that the level rises with evidence *of the shipped path*, and
  this path is not shipped: the recipe still says `backend: 'dosbox'` with no `pointerForward`, the
  measurement ran against the vendored player and a hand-packed bundle, and `Home → Keep going` has not
  been walked (this title has no save system at all — `§saves` — so Keep going re-boots to the map by
  design, and ADR 0022 covers what that must look like). The compat JSON's `blocker` now says what is
  actually left: land the four keys, then re-measure through the app and find the way out of a room.

## 6. The eaten first tap, measured at the wire (busytown-firsttap, 2026-12-08)

§5 left one runtime defect open and named a mechanism for it. The mechanism is wrong and
the defect is real but is not the cause. Both are now measured.

**`--phase wire --mode as-is|unpaced|paced|double`.** `player.html` grew `window.__appwire(o)`,
a faithful replay of what `attachPointerInput` puts on the wire for one trusted tap — the
anchor batch, the walk, the press — in four shapes, and `run.mjs` sends it as the FIRST tap
into a freshly settled map and reports the picture diff plus the timed batch list (chunk
sizes, mickey sums, the ms at which the press followed). `__mouse.log` now also records
`sendMouseRelativeMotion`, which it did not before, so the wire is in the report and not in
someone's head.

| mode | what it is | first tap into a fresh map |
| --- | --- | --- |
| `as-is` | the shipped wire: the `pointermove` in front of the tap hands anchor and walk to one poll, then the press's own anchor, flush, walk, flush, press | **94.72 % at 4 s, 94.88 % at 9 s, 12 of 12 bands** against idle 0.00 % (`260-map.png`, `260-after.png`: the surgery) |
| `paced` | anchor, one poll, walk, one poll, press (= `__adr0018`, §2's wire) | opens (§2: 94.76-94.96 %) |
| `unpaced` | anchor and walk in one poll, one poll, press | run started, killed by the time budget before a number |
| `double` | paced twice, the first pass sacrificed to the sync | run not reached |

So the app's own tap wire — the one §5 blamed, unpaced pair included — takes the map on its
first try when the guest is the stand-alone player. The same wire, in the app, on the same
bundle and the same vendored `wdosbox-x.wasm`, is eaten (1.2-4.42 %, `docs/screenshots/busytown-1993/213,220,230,240,300,320`), and the wire recorded *inside the app* is the same
message for message on the eaten tap and on the working one: 18 `wc-mouse-move relative:true`,
three batches, no absolute move, **no `wc-mouse-sync` at all** (js-dos 8.5.4 sends that only
from its on-screen keyboard's reset cell), the press 352-393 ms after the last mickey either
way. The eaten tap is therefore not the wire's content, not its pacing, and not §5's sync: what
differs is when the tap lands relative to the screen — this harness waits for three consecutive
frames under 1.5 % apart before it presses (tens of seconds on a map that animates a helicopter),
and the app presses 8-15 s after the fingerprint first matches, while Busytown is still
introducing the screen. The compat file carries the numbers and the three candidate wire fixes
that were measured and did not help (a sacrificed pass made it *worse*: 0.77 % then 3.05 %).

What did land in `src/runtime/jsdos.ts`: `homePass`, which paces every anchor with one poll
before its walk, whichever event queued the pass. ADR 0018 measured an unpaced anchor+walk 246
px off the aim, and the shipped forwarder sent exactly that for every move-triggered pass while
the belief was untrusted — including the `pointermove` in front of a first tap. Unit-tested in
`tests/unit/jsdos-relative-wire.test.ts`; the absolute wire is untouched and ADR 0019's
three-motion tap is unchanged.

> **Correction (orchestrator, 2026-12-08):** the `homePass` pacing change was **not** shipped.
> It measured the same first-tap result as the unpaced wire (3.02 %), so the runtime stayed as
> in b91a557 and the patch is parked at `~/.cache/rl-work/firsttap-unshipped/runtime.patch`.

## 7. The eaten first tap is the screen's AGE — and the app now replays the first tap
(busytown-aim, 2026-12-08)

§6 left two suspects: the aim the recipe's `pointerScale: 1 / pointerScaleY: 0.5` produces, and
how long the screen has been up. One separating experiment through the app (production build on
8769, one fresh profile at `~/.cache/rl-work/busytown-aim/`, the child's trusted gesture through
`attachPointerInput`, clip = the canvas box, brightest of four grabs, twelve row bands, idle
control 0.58 % over 4 s on the settled map). The map's age is measured from the first 600-ms poll
whose picture matches the map fingerprint, so ages carry ±0.7 s and only overestimate.

| first tap at | centre (0.5,0.5) | (0.914,0.820) | same boot, tap 2 at wake +16.0 s |
| --- | --- | --- | --- |
| age 2 s | eaten 2.93 / 2.99 % (2 bands) | eaten 2.22 / 2.15 % (3 bands) | **94.81 / 94.81 % centre, 97.30 / 97.30 % board, 12/12** |
| age 8 s | eaten 3.03 / 3.03 % | eaten 2.25 / 2.27 % | **94.81 / 97.30 %, 12/12** |
| age 20 s | eaten 2.93 / 3.03 % | eaten 2.32 / 2.26 % | **94.81 / 97.30 %, 12/12** |
| age 45 s | **opened 94.80 %, 12/12** (the surgery) | **opened 97.29 %, 12/12** (Bruno's) | — |

Two boots per cell (rounds 1+2), one per aim at 45 s (round 3); screens
`docs/screenshots/busytown-1993/350-355` (eaten), `410/411` (opened at 45 s), `370-385` (the
tap-2 controls). Cause: **AGE, with a wake-up.** A first tap is eaten at every age up to 20 s
at *both* aims (so not the aim); at 45 s a first tap opens (so not the wire — the shipped tap
shape is the one that works); and in eight of eight boots the child's *own second tap, sixteen
seconds after an eaten one, opened* — even at a map only 18 s old, younger than the age at which
a never-poked first tap failed. An eaten tap wakes the screen; the press sixteen seconds after
the wake is the press that lands. That is the whole of the "tap twice" symptom.

The shipped fix is the child's working second tap sent by the app: `attachPointerInput` replays
the session's first tap gesture exactly once, 16 s after it (re-anchor, walk, press, 450 ms
hold, release — `POINTER_FIRST_TAP`), and cancels the replay if the child taps again or the game
is stopped. It is armed only for a relative wire that declares its own vertical ratio — the DOS
fingerprint, today only this recipe — so the Win 3.1 relative recipes and every absolute title
keep their measured wire byte for byte. Pinned by `tests/unit/jsdos-first-tap-replay.test.ts`;
ship gate met at 5/5: five fresh maps, one child tap at ~2.3 s each, every one opened the
surgery (94.8-94.81 %, 12/12 bands, screens 430-441). Two further boots died before the map on a
wasm `RuntimeError: unreachable` — a boot-crash class unrelated to the pointer, recorded in the
compat file. Detail and the level decision (C4 → C5, the Solar System standard for a title with
no native save: installed state survives a cold restart and the child lands back in play —
re-measured cold this round: shelf → Get ready → Keep going → map in 25.4 s, screens 450-452)
are in ADR 0023's second Update and `research/compatibility/busytown-1993.json`.


## Files

| file | what it is |
| --- | --- |
| `run.mjs` | the driver. `--phase wire` (§6) replays the app's tap shape four ways and reports the timed batches. `--phase ctl` `--phase ctl` (the fixture's stdout control, absolute and relative), `--phase rel` (the wire at `--taps`, then `--then` aims, then the report), `--phase abs` (the shipped absolute tap), `--phase press` (button only, no motion, sent through `window.__ci`). Keys: `--shape 0018\|burst` (`burst` is spikes/busytown-x's single-synchronous-burst `__walkTap`, kept so the older negative stays reproducible), `--px W,H` the guest coordinate space, `--sx/--sy` guest px per mickey, `--chunk`, `--flush-ms`, `--hold-ms`, `--tries`, `--shot N`. |
| `player.html` | `spikes/busytown-x/player.html` plus `window.__adr0018({gx,gy,width,height,scaleX,scaleY,chunk,flushMs,hold})`: anchor batch → flush → chunked walk batch → flush → press, i.e. the batches `planRelativePointer` produces and the forwarder paces. Returns `{anchorMoves, walkMoves, targetPx}` so the plan is in the report, not just the picture. |
| `serve.mjs` | `spikes/busytown-x/serve.mjs`, copied so `--bundles` can point at this spike's scratch dir. |
| `.gitignore` | `build/ emsdk/ *.wasm *.jsdos work/ shots/ *.log` plus this spike's `out/` and `profile/`. |
| `~/.cache/rl-work/busytown-core/` | `out/*.jsdos` (the two bundles — commercial media, never in the repo), `out/*-*.json` (one report per run, every number above), `logs/*.log`, `work/` (the v8.5.3 `jsdos-mouse.cpp` read here), one browser profile under `profile/one`. |

## Re-run

```sh
R=~/.cache/rl-work/busytown-core; mkdir -p $R/{out,logs,ctl}
cp fixtures/dos-mouse/MOUSE.COM $R/ctl/ && printf 'MOUSE.COM\n' > $R/autoexec-ctl.txt
printf 'cd \\BUSYCD\nBUSYCD.BAT\necho GAME-EXITED\n' > $R/autoexec-game.txt
node spikes/busytown-setup/mk-bundle.mjs --out $R/out --name ctl  --src $R/ctl  --autoexec-file $R/autoexec-ctl.txt
node spikes/busytown-setup/mk-bundle.mjs --out $R/out --name game --src ~/retro-media/busytown-1993/busytown-dos \
  --exclude '*.mp3' --autoexec-file $R/autoexec-game.txt
node spikes/busytown-core/serve.mjs --port 8763 --bundles $R/out &
# positive control first: 6/6 PRESS lines, columns on target
node spikes/busytown-core/run.mjs --port 8763 --phase ctl --bundle ctl --backend dosboxX \
  --px 640,200 --sx 1 --sy 1 --chunk 120 --shot 140 --boot-ms 12000 --taps '0.25:0.3;0.5:0.5;0.75:0.7'
# the result
node spikes/busytown-core/run.mjs --port 8763 --phase rel --bundle game --backend dosboxX \
  --px 640,480 --sx 1 --sy 0.5 --chunk 120 --shot 141 --taps 0.5:0.5 --then '0.45:0.62;0.86:0.90'
# the three controls: 0.38 %, 0.34 %, 0.34 %
node spikes/busytown-core/run.mjs --port 8763 --phase abs   --bundle game --backend dosboxX --shot 143
node spikes/busytown-core/run.mjs --port 8763 --phase press --bundle game --backend dosboxX --shot 144
node spikes/busytown-core/run.mjs --port 8763 --phase rel   --bundle game --backend dosbox  --px 640,480 --sx 1 --sy 0.5 --shot 145
```

## 5. Shipped and measured through the app (busytown-ship, 2026-12-08) — §2's two open questions

The four keys in §4 are on the recipe and were measured through the app (production build,
`node server/serve.mjs --port 8765 --dir dist`, one fresh profile, trusted Playwright taps
move → press → 450 ms → release through the runtime's own `attachPointerInput`, clip = the canvas box,
brightest of four grabs, twelve row bands). The map settled through the app on the CD mount at
mean 140.7 / warm 9.79 / green 14.12 / blue 34.46, idle 0.42-0.62 %; one tap at (0.5,0.5) opened the
doctor's surgery at 94.91 % / 12 bands (screen 172); a tap inside it at (0.3,0.62) moved 12.04 % / 7
bands; install to approved took 40.2 s. ADR 0023 carries the table. The two things §2 left open:

* **The board is at picture (0.914, 0.820)**, measured off the guest's own 640×480 picture
  (`141-after.png`: white sign box x 550-611, y 384-403) and re-measured off the app's canvas clip
  (`172-round-place-0.5-0.5.png`: box x 1041-1122, y 640-672 of a 1066×800 canvas). §2's follow-up
  taps (`--then 0.45:0.62;0.86:0.90`) and the compat file's "roughly (0.856,0.879)" both land on the
  sign's post and the ground, 30-40 px left and below it. Through the app, tapping the measured centre
  put the town map back: 97.28-97.29 % of the picture, 12/12 row bands, fingerprint
  mean 140.9 / warm 9.79 / green 14.12 / blue 34.62 (`docs/screenshots/busytown-1993/190`, `192`).
* **The scale is not the problem near the edges, and `/1Ah` is not the mickey law on our path.**
  Busytown sets a `/1Ah` sensitivity of BX=CX=30 (`spikes/busytown-int33log`), and
  `Mouse_SetSensitivity:723` makes that `(29²)/3600 + 1/3 = 0.5669`, which `Mouse_CursorMoved:579`
  ought to multiply every relative delta by — which would make one mickey ~0.57 px and would predict
  a right-edge tap stopping mid-picture. One boot, one session, the same anchor+walk+press wire:
  `--sx 0.567 --sy 1.133` → **0.49 %** changed, nothing opened (idle 0.24 %); `--sx 1 --sy 0.5` in the
  same session → **94.82 %**, the surgery. So §4's ratio is the calibration that ships (ADR 0023), and
  the sensitivity scalar is not on the path `sendMouseRelativeMotion` drives.
* **Why the app's first tap does nothing and this player's first tap opens a room**: the app's pointer
  plumbing sends `wc-mouse-sync`, which re-arms `mickeySync()`, and `getRelMickey` then returns an
  explicit *zero* mickey delta for the next three calls (L186-201). Measured: the first tap into a
  fresh screen moved 1.41-4.42 % and a later tap at the same point moved 92.28-97.29 %. Whoever fixes
  this fixes it in `src/runtime/jsdos.ts` (warm or double the first anchor+walk), not in the recipe.
