# 0014. Pointer input into js-dos guests: absolute forwarding from the runtime

Status: Accepted, extended by 0018 and 0022
Date: 2026-12-07
Supersedes: nothing. It narrows `docs/adr/0007-jsdos-integration.md` (which chose the js-dos
player and recorded the save deadline) by saying what we do with the mouse, and it
replaces the "no pointer input reaches a guest" finding of
`research/win31-playtest.md` §4a with a measurement that says where that is true and
where it is not.

## Context

Busytown, every Magic School Bus title and Math Blaster Jr are stuck at C3: the game
boots and paints, and no click does anything (`research/compatibility/busytown-1993.json`:
every click on the town map changed 0–1 % of the picture against a 0.5–0.6 % idle
control). The previous analysis (`research/win31-playtest.md` §4a) blamed js-dos'
`.emulator-mouse-overlay` — a layer that belongs to the *legacy* `emulators.js` UI — and
`mouse_emulation=integration`, and concluded "the app can never deliver a mouse click to
any guest". Both culprits are real but neither is ours: the React player we actually load
never renders that overlay, and our `[sdl]` block never had that key. What was missing was
a guest that answers, so the child-facing half could not be separated from the
emulator half.

So we wrote one: `fixtures/dos-mouse/MOUSE.COM` (ours, 0BSD, 1 KB, source and build
script next to it). It initialises `INT 33h`, shows the cursor, paints a 20x20 block where
`INT 33h/05h` says the left button was pressed, draws a 3x3 dot at the position
`INT 33h/03h` reports, keeps a press tally in yellow ticks, and prints
`MOUSEFIX drv=FFFF ver=0805 btn=0003 max=027F,00C7` on the guest's stdout, which js-dos
forwards to `CommandInterface.events().onStdout`. Every failure mode leaves a different
picture, so "no driver", "driver but no position", "position but no button" and "button at
the wrong place" are distinguishable from the host.

`spikes/jsdos-mouse/` boots that fixture through the *same* `Dos()` options the app uses
(`kiosk: true`, `workerThread: true`, `backendLocked: true`, `setMouseCapture(false)`) in a
page whose letterbox CSS is copied from `src/child/child.css`, and measures four input
routes by clicking at three known guest pixels and reading the guest's own framebuffer
back through `CommandInterface.screenshot()`.

## Options considered

Guest is DOS (`backend: dosbox`), picture 320x200, three clicks at guest pixels
(80,60), (160,100), (240,150); "off" is the distance from the aimed point to the centre of
the painted block, in guest pixels; "idle" is the brightness difference between two
screenshots 1.2 s apart with no input (the control). `spikes/jsdos-mouse/measure.mjs`
prints all of it; the numbers below are from that command.

| route | what it is | presses the guest counted | off | idle | verdict |
| --- | --- | --- | --- | --- | --- |
| `api` | `ci.sendMouseMotion(x,y)` + `sendMouseButton(0,true/false)`, no DOM at all | 3 | 1 px | 0.1 | **works** |
| `dom` | Playwright pointer events on the canvas — js-dos' own non-captured handler | 3 | 4 px | 0.1 | works; 4 px is the driver's own granularity, not a mapping bug |
| `dom-linear` | same, clicking where the *picture* says the point is | 3 | 4 px | — | same |
| `locked` | `setMouseCapture(true)` + pointer lock (`[sdl] autolock=true`) | **6** for 3 taps | 4 px, position frozen at the centre (`col=013E row=0063` on every press) | — | **rejected** |

The guest's stdout is what makes the last row unambiguous:

```
api    MOUSEFIX PRESS col=009E row=003B · col=013E row=0063 · col=01DE row=0095   (3 presses)
locked MOUSEFIX PRESS col=013E row=0063 ×4 + 2 more                               (6 presses)
```

* **Absolute works, and it is exact.** `col=0x9E` is 158 in a 0..639 space → pixel 79 for
  an aimed 80; `col=0x1DE` → 239 for an aimed 240. The remaining error is DOSBox's own
  granularity: `ver=0805` reports `max=0x27F,0x00C7` (639x199) with the column quantised to
  even and the row to multiples of 8 — 4 px vertically is the floor, not a bug. A test
  asking for better than that is testing the emulator's mouse driver, not our plumbing.
* **js-dos' own handler does deliver** (row `dom`), which corrects §4a of the win31 log: in
  8.5.4 the React player wires the mouse in `yc → mc → hc` (`public/vendor/js-dos/js-dos.js`,
  the `.emulator-mouse-overlay` code path is only in the old `Emulators` class). It does so
  with `if (event.target !== canvas) return`, attached in the **bubble** phase on the canvas
  — so any element above the canvas, at any later point of this app's life, silently eats
  the click, and a re-layout between the tap and the frame does too. That is a plumbing
  detail we should not depend on for a child's tap.
* **Capture/pointer lock is worse in every way**: the guest counted six presses for three
  taps (js-dos' locked handler taps back when the pointer travelled < 50 px,
  `sendMouseButton(press)` + `setTimeout(release, 60)`), the reported position stayed at the
  centre because the deltas were the mouse's *first* jump, and `document.pointerLockElement`
  was still `null` — the lock never engaged in the run. For the child it is also the worst
  option: the cursor disappears, and while it is gone the round Home button cannot be
  reached at all. Rejected, and kept available only as an explicit recipe opt-in.
* **The second session is a layout stall, not a suspended context.** `--wake false`
  in the spike paints its second session too, and the app's second session stayed
  black for the whole 120 s the e2e allowed even with the constructor resume in
  place — while `CommandInterface.screenshot()` (which reads the emulator's own
  buffer, not the DOM) already had a picture in it. js-dos sizes the canvas from
  its parent (`rc()`) on `onFrameSize`, `ResizeObserver` and `resize`; the second
  session mounts its host while the first one's overlay has only just gone away,
  and nothing re-runs that measurement. So the runtime's wake sends a `resize`
  along with the resumes, and — because a frame in the buffer is not a picture on
  the child's screen — it keeps doing so on a schedule rather than stopping at the
  first frame it can read.
* **Windows guests are a different problem, and it is not the same fix.** Win 3.1's
  `mouse.drv` consumes relative PS/2 mickeys, and in this build the absolute path becomes
  mickeys only while the mouse is *captured* (`native/jsdos/jsdos-mouse.cpp`
  `Mouse_CursorMoved`: with `emulate=false` it writes `mouse.col/row` and accumulates
  `mickeyResidual*`; `server_mouse_moved` in `native/jsdos/dosbox-x/jsdos-x-main.cpp` sends
  zero deltas whenever `mouse_emulation=integration`). So a Windows guest needs the captured
  route, which we just rejected for the child — see *Consequences*.
* **`mouse_emulation` / `sensitivity` do not rescue the DOS case.** With no
  `mouse_emulation` line at all (our default) the absolute events already land within a
  pixel; `sensitivity` only scales mickeys, which an `INT 33h` polling guest does not read.
  They are exposed as recipe keys (`mouseEmulation`, `sensitivity`) so a Windows recipe can
  try them without another code change; unit-tested in
  `tests/unit/jsdos-builder.test.ts › carries the mouse keys of ADR 0014 into [sdl]`.

## Decision

`src/runtime/jsdos.ts` owns the pointer. After `ci-ready` it installs
`attachPointerInput(host, ci)`: capture-phase `pointerdown` / `pointermove` / `pointerup` /
`pointercancel` on **our own host element**, each computing the guest's normalised
coordinates from the canvas' `getBoundingClientRect()` (linear — js-dos sizes that element
to the picture, so its box *is* the picture) and calling `ci.sendMouseMotion(x, y)`
followed by `ci.sendMouseButton(0, true/false)`, with `stopPropagation()` so js-dos' own
handler is not also driven. `pointerdown`/`pointerup` therefore pair, a second finger is
ignored while one is down, and the button is released on `pointercancel`, on blur, and on
`stop()` so a guest never sees a stuck click.

Carried in the launch config by the builder (`pointerForward`, `mouseCapture`) so a recipe
can say otherwise without a code change:

* `pointerForward: 'absolute'` (default) — our handler, no capture, cursor visible.
* `pointerForward: 'jsdos'` — step aside for js-dos' own plugin (escape hatch).
* `pointerForward: 'captured'` — pointer lock + relative mickeys, which also emits
  `autolock=true` in the bundle (the key js-dos reads). A Windows guest needs it; a child
  with it has to know Escape. Only for a recipe that has been played with it on.

While the pointer is locked our handler stays out of the way entirely (it returns while
`document.pointerLockElement !== null`), so js-dos' own relative path is the only writer —
never two handlers, never double counts.

`start()` then runs `wakeUntilPainted()` after `ci-ready`: unconditional wakes at
250 / 700 / 1500 / 3000 ms, then at 6 / 12 / 30 / 60 s, each one resuming the
tracked contexts, clearing a `paused` flag, and dispatching `resize` plus a
synthetic `pointerdown` on the document (which is also what js-dos' own one-shot
resume listener waits for; our forwarder ignores untrusted events, so the guest
never sees a phantom tap), returning as soon as a frame is on screen and logging a
warning if it never is. Measured: `pnpm e2e e2e/play-dos.spec.ts` → *session 2, after
"Keep going": painted in 767 ms*, and the same test asserts it in 5 s without
input; the same file's first run of the day (before the layout wake) failed with
`last mean 0.0` after 120 s, which is the failure this exists for.

Child-facing rules this keeps: the OS cursor stays visible (`noCursor` is not set), no
pointer lock for a DOS game, and the round Home button remains tappable because it is a
sibling of `.child-stage` and the forwarder only ever listens below the runtime's own host
element — asserted in `e2e/play-dos.spec.ts`: after the three painted blocks, tapping Home
opens the menu and the guest's press tally stays at three.

The sibling bug the fixture run exposed — a second session ("Keep going") sitting on a
black canvas — is fixed by the same `wakeUntilPainted`, with `armAudioContext()` as its
first half: it wraps `window.AudioContext` while a game starts (js-dos builds the context
in an effect and resumes it only from a one-shot `document` listener registered *after* the
tap that started the game, so the context we create is resumed on the spot and again on the
next input). That half alone was **not** enough — see the measurement above — which is why
the wake also fires a `resize` and repeats. `e2e/play-dos.spec.ts` asserts the second
session paints inside 5 s and no longer taps anything to make that happen.

## Consequences

* Busytown's town map, the MSB titles and Math Blaster Jr are no longer blocked on the
  emulator: an `INT 33h` guest now demonstrably receives position *and* button, at the right
  pixel. What remains for those titles is guest-side: Busytown's own README asks for a
  "mouse driver 8.20a compatible" and DOSBox reports `ver=0805`, and the fixture is the
  measurement that says so — a game that checks the version may still ignore this mouse.
  `research/compatibility/busytown-1993.json` should be re-measured with this in place
  before C4 is claimed.
* Windows-in-the-browser (ADR 0002) still needs pointer lock, i.e. a deliberate trade of
  the visible cursor for a working mouse. If a Windows title goes to a child, it needs its
  own UX (a first-tap "the game will take your mouse; press Escape to get it back" prompt) —
  that is an ADR of its own, not a silent default.
* Two pointer handlers can no longer double-fire, because we `stopPropagation()` in the
  capture phase; a future js-dos upgrade that renames `sendMouseMotion` shows up as a dead
  mouse in `e2e/play-dos.spec.ts`, not as a mystery.
* The fixture is cheap enough to run in CI on every commit (1 KB zip, no network).

## Evidence

```
node fixtures/dos-mouse/build.sh                                   → MOUSE.COM 1028 B,
  public/fixtures/dos-mouse.zip 1144 B, spikes/jsdos-mouse/out/mouse.jsdos 2100 B
python3 -m http.server 9613 --bind 127.0.0.1                       (repo root)
node spikes/jsdos-mouse/measure.mjs --route api    --capture false  → driver true, presses 3,
  hits [(80,60)→(79,59) off 1, (160,100)→(159,99) off 1, (240,150)→(239,149) off 1], idle 0.1,
  stdout MOUSEFIX drv=FFFF ver=0805 btn=0003 max=027F,00C7
node spikes/jsdos-mouse/measure.mjs --route dom    --capture false  → presses 3, off 4 px
node spikes/jsdos-mouse/measure.mjs --route dom-linear              → presses 3, off 4 px
node spikes/jsdos-mouse/measure.mjs --route locked --capture true   → presses 6 for 3 taps,
  every PRESS line col=013E row=0063, document.pointerLockElement null → rejected
pnpm typecheck / eslint / vitest / build                            → exit 0 / 0 / 400 passed / 0
pnpm e2e e2e/play-dos.spec.ts        (run 1) → · session 2, after "Keep going": painted in
  767 ms, mean 179.3 · mouse fixture, first picture: painted in 783 ms → 2 passed (22.5s),
  exit 0
pnpm e2e e2e/play-dos.spec.ts        (run 2) → painted in 768 ms / 804 ms → 2 passed (23.8s),
  exit 0
before the layout wake, the same command:        Error: session 2, after "Keep going": the
  game never painted a picture (waited 120000 ms, last mean 0.0)
```

Not measured here: Busytown itself. The download would have taken `df -h ~` from 4.4 GB to
under the 4 GB floor this project holds to while four other workers are running, so
`research/compatibility/busytown-1993.json` stays at C3 with this ADR as the reason its
blocker is gone; the re-run is `spikes/jsdos/busytown-input.mjs`, which now also has the
`ver=0805` number to check itself against. Windows 3.1 was left to the win31-builder worker
for the same reason as ADR 0002's retest: it needs the captured route this ADR rejects for
children, and the recipe keys for it (`pointerForward: 'captured'`, `mouseEmulation`) are
in place and unit-tested but unplayed.

Read (js-dos 8.5.4, vendored copy `public/vendor/js-dos/`): the React player's mouse plugin
`yc(mouseCapture, sensitivity, defaultButton, canvas, ci)` and its absolute branch
`mc()`/`hc()`/`dc()` (listeners attached to the canvas in the bubble phase, dropped unless
`event.target === canvas`); `rc()`, which sizes the canvas element to the frame's aspect;
`Vl → gl(canvas, ci)`, which is where the plugin is installed; and the audio effect whose
`document.addEventListener('pointerdown'…{once:true})` is the black-screen bug.
`https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/js-dos.js` is the same file unminified-in-place.

Wake measurements (`node spikes/jsdos-mouse/session2.mjs [--wake true|false]`,
`pnpm e2e e2e/play-dos.spec.ts`):

```
spike, one document, stop + start again          session 2 painted in 1 s, wake on AND off
app, e2e, constructor resume only                black at 120 s (mean 0.0) — 2 of 3 runs
app, e2e, resume + resize, unconditional first wakes
                                                 2 passed; session 2 painted in 767 ms
```

Read (js-dos/emulators 8.xx, the pinned backend source):
`https://raw.githubusercontent.com/js-dos/emulators/8.xx/native/jsdos/dosbox/jsdos-main.cpp`
(`server_mouse_moved`: absolute → `Mouse_CursorMoved((x-mouseX)*surfaceWidth, …, x, y, false)`)
and `.../native/jsdos/jsdos-mouse.cpp` (`Mouse_CursorMoved`, `getRelMickey`, `Mouse_AddEvent`
— no `locked` gating in this fork, granularity 2 x 8, `INT 33h/24h` → version 8.05).
