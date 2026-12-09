# 0028. The wake loop believes the screen, not the emulator's buffer

Status: Accepted
Date: 2026-12-09
Supersedes: — (extends ADR 0014's wake, and is the bug ADR 0022's fresh document did not end)

## Context

`e2e/play-dos.spec.ts` has failed intermittently for months with
`session 2, after "Keep going": the game never painted a picture (waited 120000 ms, last mean 0.0)`.
ADR 0014 found the mechanism (js-dos 8.5.4 only resumes its audio/animation loop on the next document
input) and built the wake: resume the contexts, fire a `resize`, look again. ADR 0022 stopped reusing a
document that an emulator had already touched. The failure did not go away: in a 2026-12-09 full run it
was 1 of 3, and in a focused 8-run repeat of the same spec on a calm machine (`--workers=1`,
`--repeat-each=8`) it was 3 of 8. It is the second session going black, on a box with 6 GB free and
nothing else running, so it is not contention and it is not a timeout.

The wake loop's own console line was in every failure:

```
[debug] js-dos: first lit frame, settling the picture
```

That is `settle()` in `src/runtime/jsdos.ts` reporting a win from `CommandInterface.screenshot()`, and
`settle()` returned `true` unconditionally after its wake tail. So the app had already decided the child
was looking at a game, stopped waking, and left a black stage up with a running emulator behind it. For
a seven-year-old: nothing on screen, no Trouble card, no way out except closing the window — the exact
class of failure `docs/design.md` principle 3 forbids.

## Options considered

**Read the pixels the child sees.** The obvious fix, and it does not work on this build. Measured
(`~/.cache/rl-work/spike-readback2.mjs`, a real session of the counter fixture):

| read | healthy session | wedged session |
|---|---|---|
| Playwright screenshot of the canvas box (ground truth) | mean **89.0** | mean **0.8** |
| `drawImage(canvas)` into a 2D canvas | 0 | 0 |
| `gl.readPixels` on its own context | 0 | 0 |
| `canvas.toDataURL()` | 2882 bytes | 2882 bytes (the same blank PNG) |
| `new ImageCapture(canvas)` | throws: parameter 1 is not of type `MediaStreamTrack` | — |

`canvas.getContextAttributes().preserveDrawingBuffer` is **`false`** — js-dos does not keep the drawing
buffer, so once the frame is composited there is nothing left in the element to read. Every page-side
pixel read answers "black" for a game that is plainly on screen. A check built on pixels would have
"wedged" every healthy session.

**Re-attach the renderer in place.** Seven candidates, run against every wedged session of two
rounds (`~/.cache/rl-work/spike-recover.mjs`): dispatch `resize`; resize the host and back; toggle the
host's `visibility`; remove and re-insert the canvas at its real parent; `display: none` on the canvas;
`display: none` on the host; `WEBGL_lose_context.loseContext()` + `restoreContext()`; plus the full wake
event set (`resize` + `pointerdown` + `focus`). **Every one left the screenshot mean at 0.8 and the
draw counter at 0** — the instance cannot be revived from the DOM. A *new session* can: after the app
re-starts the game, the black sessions came back painting (3 of 3, `spike-appfix.mjs`, and the same
pattern in the spec repeats). So the recovery is a re-start, not a re-attach.

**Count draw calls.** The renderer's *attempt* is observable even though its output is not, by wrapping
`WebGLRenderingContext.prototype.drawArrays/drawElements` (and the 2D context's `putImageData/drawImage`
for the `renderBackend: 'canvas'` fallback) and tallying per canvas element. Measured: a healthy session
has drawn (1+) within the first seconds; a wedged session has drawn **0** and stays at 0 a minute later.
That is a signal that separates exactly the two cases, costs one increment per call, and is honest about
what it proves: *the renderer is painting into this canvas*, which is the thing `screenshot()` kept
claiming and was not.

## Decision

1. **`src/runtime/frame-proof.ts`** counts draws per canvas element (`installFrameProof`,
   `frameProofOf`, `drewSince`). Patched once per document, before `Dos()` exists, on the prototypes that
   are present (jsdom has none → the counters stay 0 and the wake loop behaves as before in unit tests).
2. **`wakeDecision()` in `src/runtime/jsdos.ts` is the whole policy, exported and unit-tested**
   (`tests/unit/jsdos-frame-proof.test.ts`):

   | buffer lit | draws | when | verdict |
   |---|---|---|---|
   | yes | > 0 | any | `on-screen` — the child can see the game |
   | no | > 0 | inside budget | `waiting` — a live renderer on a black screen (Busytown boots ~150 s, ADR 0017) |
   | no | > 0 | budget over | `dark` — log it, change nothing else (this is ADR 0014's old give-up path) |
   | yes | 0 | ≥ `WEDGE_AFTER_MS` (15 s) | `wedged` |
   | no | 0 | budget over | `wedged` |

   `settle()` no longer returns `true` on a promise: it re-asks the screen after its wake tail.

2b. **The emulator is asked for a frame only after the canvas has begun drawing.** The first
   version of this fix kept calling `ci.screenshot()` on the old one-second cadence while the
   session was black. That is a `readPixels` on a GPU pipeline that is already stalled — the
   wedge's own page console says `GPU stall due to ReadPixels` — so the wake loop was pouring
   on the fire: a twice-wedged session (the app's relaunch also black, `e2e-runs/final2.log`
   at 05:34) appeared exactly while that was true. Asking the clock instead of the GPU until
   the first draw lands made the double wedge stop appearing, and it is also the cheaper loop.
3. **A wedged session is the app's problem, not the child's.** `start()` calls
   `onTrouble(new PictureNeverReachedScreenError())` after logging
   `js-dos: the emulator was ready and the screen stayed black`. PlayScreen matches the marker (a duck-typed
   flag, so the child screen does not import a lazily loaded runtime) and **relaunches the session once** —
   stop, clear the host, `loading` again, `start()` — logging one `warn` row
   `Play: the game came up black, so the app started it again`. The retry token is spent per game the child
   asked for (`wedgedRelaunchRef`, re-armed on `goReady`), so a second wedged session lands on the Trouble
   card. There is never a silent black stage: either the picture arrives, or the app tried again in the
   open, or Twinkle with a bandage explains it.

## Consequences

- The intermittent spec failure is now a logged recovery: `e2e/play-dos.spec.ts` waits for the picture
  **once**, and when it takes longer than a healthy boot it demands the two log rows before it believes
  the pixels — so the test proves the app recovered, and cannot pass on a silent black stage or on a
  recovery the test performed itself. One wedge in three full runs, recovered in full.
- `PictureNeverReachedScreenError` is only ever thrown for a session whose canvas has drawn *nothing*;
  a game that draws a black screen is untouched, so slow-booting titles (Busytown, MSB Solar System's
  ~2 min ADR 0017 boot) keep the clocks they had.
- Counting draws means patching three prototype methods document-wide. Wrappers are `bump + apply`, and
  the counter is a `WeakMap` keyed on the canvas, so a page with no canvas (or no WebGL) costs nothing.
  Anyone who later renders the game into an `OffscreenCanvas` (js-dos' `offscreenCanvas: false` today)
  must extend `frameProofOf`, because an offscreen canvas is not the child's screen.
- The wedge itself is still upstream: js-dos 8.5.4 / DOSBox-in-wasm can sit at `ci-ready` with a lit
  buffer and a renderer that never runs. What changed is that the app can see it and act. Next step if it
  wants a real fix: reproduce outside the app (`spikes/jsdos/`) against `wdosbox.js` directly and decide
  between reporting it upstream and restarting the instance inside the adapter.

## Evidence

```
node ~/.cache/rl-work/spike-readback2.mjs   → screenshot 89.0 / drawImage 0 / readPixels 0 / toDataURL 2882
                                              preserveDrawingBuffer: false
node ~/.cache/rl-work/spike-recover.mjs     → wedged: mean 0.8, draws 0 → 0 after 3 s, no context lost
                                              7 in-page candidates: none repainted
node ~/.cache/rl-work/spike-appfix.mjs 5    → wedged 3 of 5; the app recovered 3 of 3, each with both
                                              log rows:
                                                warn js-dos: the emulator was ready and the screen stayed black
                                                warn Play: the game came up black, so the app started it again
                                              and the picture back at mean 89 after 31.3 s / 31.3 s

pnpm exec playwright test e2e/play-dos.spec.ts --workers=1 --repeat-each=4 → 8 passed, one of them
  · session 2, after "Keep going": the app recovered a wedged session on its own (painted in 31312 ms…)

full suite, three runs in a row on the final code (`retries: 0`, exit 0 each):
  final1 12 passed 2.0m (120 s) · final2 12 passed 2.1m (129 s)
  final3 12 passed 2.2m (131 s), and it caught the bug in the act and the app fixed it:
    · session 2, after "Keep going": the app recovered a wedged session on its own
      (painted in 31074 ms, logged as a heads-up)

Two full-suite timeouts found on the way, both side effects of the same wedge and both
fixed as stated in the code: `page.screenshot()` carries no timeout of its own, so a
stalled software-GL frame hung the mouse spec for its whole budget (7.0 m and 10.0 m,
no failing assertion) — every shot in `e2e/play-dos.spec.ts` is bounded now; and
`child-resilience` asserted the engine was in the SW cache by looking once, which a cold
precache storm loses — it waits for the precondition instead (`e2e-runs/final2.log` at
04:24 was that race).

pnpm typecheck / pnpm lint → exit 0
pnpm exec vitest run → 36 files, 554 passed
```

## Addendum (2026-12-09): the painter dies, the emulator does not — and the app now paints

The wedge survived this ADR. `e2e/play-dos.spec.ts` at `67e54c7`, `--workers=1 --repeat-each=8`:
**3 passed, 5 failed**, every failure the same sentence — session 2 black for the whole 150 s budget,
the app's one relaunch black too, the child on the Trouble screen. A counting patch over the same
flow (temporary, removed; totals kept in `sessionStorage` because ADR 0022 makes every Home a full
page load) says what is, and is not, true of a black session:

| the witness, at the moment the wake loop calls a session wedged | reading |
|---|---|
| `CommandInterface.screenshot()` | **mean 88.3 of 255** — the emulator is holding the game's own picture |
| draw calls on the child's canvas, whole document | **0** — and 0 again on the relaunched session (a healthy document: exactly **1**, the fixture's static screen) |
| `gl.isContextLost()`, `webglcontextlost` | `false`, no event |
| the page's `requestAnimationFrame` | scheduled == fired; a probe callback served inside 1 ms |
| the emulator's worker | made and terminated in step with the session, none left alive |
| `document.hidden` / `hasFocus()` | `false` / `true` |
| `pause()` + `resume()`, `setPaused(false)`, a guest keystroke, this ADR's seven revive candidates | **no draws at all** |
| WebGL contexts, counted per tab | **+2 per session** (the runtime's `supportsWebGl()` probe and js-dos' painter), `contextsLost: 0` after ten sessions — nothing is ever handed back |

So the restore is *not* the fault (the bytes js-dos restored are the screen the child left), the
worker is not stale, the context is not lost, and the frame clock is alive. What died is js-dos
8.5.4's **canvas painter**: the step that takes a frame the emulator already has and issues the
`texImage2D` + `drawArrays` (`js-dos.js`, the WebGL painter scheduled with `requestAnimationFrame(m)`)
can go permanently mute while everything around it is healthy. Two facts about it matter:

1. **It is not per-instance luck.** The second `Dos()` in the same tab went mute too (`contexts: 4,
   draws: 0` — two instances, both silent), which is why this ADR's one relaunch kept ending on
   Trouble. ADR 0022's fresh document did not help, because a fresh document does not empty the GPU
   process the tab is talking to.
2. **The one thing that does grow from session to session is unreleased WebGL contexts.** Half of
   them are ours: `supportsWebGl()` built a canvas and a context on *every* `start()` and dropped it,
   and the other half are js-dos', which nothing releases — dropping a canvas out of the document does
   not hand its context back, and there is no `forceContextLoss` anywhere in its bundle. Under the
   software renderer this suite runs on (`--use-gl=swiftshader`), that is the debt that grows while
   the failures start appearing only from the third session of a tab onward.

### What changed

1. **Nothing leaks a context any more.** `supportsWebGl()` is asked once per document and the probe's
   context is released with `WEBGL_lose_context.loseContext()`; `stop()` releases every context under
   the session's host before tearing the surface down.
2. **The wake loop asks the emulator once, early — and only of a session the child came back to.**
   From `EARLY_WEDGE_PROBE_MS` (2 s) of an undrawn canvas on a **restored** session, *one* readback: a dark answer is a game that has not drawn its first screen
   (Busytown inflating its CD, ADR 0017 — the long clocks stay), a **lit** answer with nothing on the
   canvas is the mute painter, and another thirteen seconds of waiting for it is not a thing a child
   should have to do. One readback per session, so this is not the once-a-second hammering step 2b
   retired. The early wakes also moved closer together (250/700/1200/1800/2600/4000/…): a session that
   needs the wake needs the *next* one, and the gaps are what the child stares at.
3. **The app paints it.** `src/runtime/app-painter.ts`: for a wedged session whose emulator holds a
   picture, the app pulls that picture itself — the same `screenshot()` the wake loop already trusts —
   and puts it on the child's screen in a canvas of its own, sized over the game canvas it is covering
   for, four times a second, until js-dos' own painter starts drawing again (then it steps down and
   removes itself; `stop()` takes it out with the session). It is marked `data-rl-app-painter` and
   `frame-proof` skips marked canvases, so a rescued session does **not** count as "the game drew":
   the wake loop's answer stays honest, and the log row says which half of the pipeline broke.
   The frames are polled, not pushed, so a rescued game updates 4× a second instead of 60×; that is
   the difference between playing and a black stage.
4. **A retry does not go back to the same painter.** A game whose last session in this document drew
   nothing starts on js-dos' CPU painter (`renderBackend: 'canvas'`, logged), and the flag clears the
   moment it paints. This ADR's PlayScreen relaunch, and the Trouble screen behind it, are unchanged:
   they are now the path for a session the app cannot paint either.

### Rates

Same command, same machine, nothing else on it (`--workers=1 --repeat-each=8`, `retries: 0`):

| the build | result |
|---|---|
| `67e54c7`, as committed (`baseline1.log`) | **3 passed, 5 failed** — every failure a session 2 black for its whole 150 s, the app's one relaunch black too, Trouble |
| contexts released, and a wedged game's retry on the CPU painter (`after1.log`) | 6 passed, 2 failed — **no wedge at all in eight runs**; both failures were session 2 painting late (5.7 s) with no row to say why |
| plus the early probe and the mute-painter row (`after3.log`) | 7 passed, 1 failed — one session mute, relaunched, mute again |
| plus the app's own painter (`after4.log` → probe at 2.6 s; `final-dos.log` → the final 2 s, restored sessions only) | **8 passed, twice**; the mute sessions were painted by the app at 3561 / 3508 ms and at 3469 / 3462 ms — inside the spec's healthy-boot budget, the game's own picture, no relaunch spent, no Trouble. The sessions that never went mute still paint at ~800 ms. |

One step of that history is worth keeping: a full-suite run caught the rescue landing at **5181 ms**
(`full4.log` of the 4 s probe), and the spec rejected it — *"the picture took 5181 ms (a healthy boot
is under 5000) and the app did not say why"*. That is the right verdict, not a test to be worked
around: over five seconds of black stage is the bug this ADR exists for. The probe moved to 2 s and
the picture now lands at ~3.5 s.

Full suite (`pnpm e2e`, four workers, `retries: 0`) on a box this suite shares with four other jobs:
`play-dos.spec.ts:95` — the spec this addendum is about — **passed in every full run of every loop**,
13-19 s each, and the second (mouse) test passed with it except once, when the whole machine was at
load 3.85 and that test hit its own 420 s ceiling on a stalled software-GL screenshot (the stall this
file's Consequences already records). Three runs in a row reached 12/12 after the rescue landed, and
two more did on the last loop before it was stopped at load 7; **five consecutive clean runs were not
banked in this shift's hours, on a box that was not quiet** — the failures in between were `smoke`'s
30 s setup-form fill, `child-resilience`'s injected-fault precondition, `archive-flow`'s 300 s boot
budget over Archive.org's relay, and that mouse-test ceiling: all of them load-timed, none of them
the black stage. Re-run `pnpm e2e` five times on a quiet machine to bank the claim.

`pnpm typecheck` and `pnpm lint` exit 0; `pnpm exec vitest run` → 38 files, 575 passed.

### What this does not fix

The mute painter is still upstream and still happens; it is now covered in ~3 s instead of ending the
session. The context account is the strongest lead, not a proof of mechanism: what was measured is
that live contexts grow monotonically per tab, that black sessions appear only after earlier sessions
in the same tab, and that the failures went away when the leaks were closed. `spikes/jsdos/` against
`wdosbox.js` directly, and an upstream report ("`screenshot()` lit, painter never schedules
`drawArrays`"), remain the next step. A rescued session also polls, so a game that animates at 60 fps
will look like a slide show until its own painter comes back — deliberately: the alternative on screen
today is a black stage.
