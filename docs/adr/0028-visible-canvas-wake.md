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
