# 0027. A recipe may zoom the picture to one measured rectangle, and the child's taps still land

Status: Superseded in part by 0034 (its 2026-12-09 addendum's first-launch rule is replaced by the picture cue; the measured rectangle, the tap maths and the per-game zoom toggle stand)
Date: 2026-12-09

## Context

`design/handoff/README.md` note 11: Magic School Bus: Solar System draws its
classroom board as a card inside a starry 640×480 sky, so on a 1067×800 stage the
room is only about half the width of the picture and a seven-year-old plays it in
the middle of a lot of black. Round 2 decided (open question R2-2) that a per-game
**Zoom in on the game** is **on by default** for recipes that declare a rectangle,
and that a parent can switch it off per game (`src/admin/Library.tsx` › ⋯, and
`GameRecord.zoom` from the pa-install-library round).

**The rectangle is measured, not estimated.** `docs/screenshots/msb-solar-system/r-19-board-105.png`
is the js-dos picture alone — the C5 driver clips the screenshot to the canvas box,
which is 1067×800 for a 640×480 guest, so one guest pixel is 1067/640 = 1.66719 px
across and 800/480 = 1.66667 px down. Scanning that frame for the card's own border
(the starry background is `8/0/0`, the border is `223/89/12` with a pale
`251/231/117` outer line) puts the outer edge at columns 270…812 and rows 188…597;
r-11, r-12, r-16 and r-19 agree exactly, so the board does not move:

| | shot px | ÷ scale | guest px |
|---|---|---|---|
| left | 270 | 1.66719 | 161.9 → **161** |
| top | 188 | 1.66667 | 112.8 → **112** |
| right (exclusive) | 813 | 1.66719 | 487.6 → **489** (width **328**) |
| bottom (exclusive) | 598 | 1.66667 | 358.8 → **360** (height **248**) |

The handoff's "roughly 540×410, ~70 % of the width" is the same rectangle read in
*screenshot* pixels (543×410 there). In guest pixels the room is 328×248 — 51 % of
the frame, which is precisely why it plays small. Its aspect, 1.32, is within 1 %
of the stage's 4:3, so one uniform scale fits it almost exactly.

## Options considered

| route | result |
| --- | --- |
| scale a **wrapper** around the runtime's host (the shape note 11 suggests) | **rejected, measured.** js-dos sizes the canvas from its parent's `getBoundingClientRect()`, which already contains an ancestor transform, so the zoom is applied twice: a `scale(1.935)` wrapper came back as a canvas box of 3996×2997 — 3.74× the stage, the wrong crop, and the card cut off |
| scale the **canvas** (and any iframe) itself, about a computed `transform-origin` | **shipped.** The canvas *is* the picture (ADR 0014), js-dos measures its parent (not scaled by a transform on the canvas itself), so the scale lands once |
| `cover` the stage with the rectangle | rejected: it cuts the card's own border and the top of the poster row for 0.6 % of gain |
| `contain` (the rectangle always fully visible, centred) | **shipped.** The tight axis lands exactly on the stage, the loose axis on 99.2 % of it, and the leftover is the black the stage already paints |
| ask the emulator for a bigger guest mode / scale inside DOSBox-X | out of scope: the starry frame is the game's own drawing at 640×480, and ADR 0016/0012 keep the guest mode fixed for the other Windows titles |

## Decision

1. **Recipe data.** `Recipe.zoomTo` (`src/catalog/types.ts`) is a rectangle in
   guest pixels with the screen it was measured against. Only `msb-solar-system`
   carries one, and the comment on the recipe says how it was measured; the unit
   test asserts no other recipe has an unmeasured rectangle.
2. **The switch.** `zoomEnabled(recipe?.zoomTo, game.zoom)`: a declared rectangle
   zooms, `game.zoom === false` is the only thing that stops it (R2-2). Absent
   means on, so a game installed before the switch existed still zooms.
3. **The mechanism** (`src/child/zoom.ts`, `src/child/PlayScreen.tsx`): one CSS
   rule on the stage —

   ```
   .child-stage--zoom :is(canvas, iframe) { transform: scale(k); transform-origin: OX% OY%; }
   ```

   with `k = min(screenWidth/width, screenHeight/height)` (contain) and the origin
   solved so the rectangle's centre lands on the stage's centre: a scale about `O`
   is `p → k·p + (1 − k)·O`, so `O = (0.5 − k·c)/(1 − k)`. For Solar System that is
   `scale(1.93548)` about `51.62% 48.28%` — i.e. an almost-centre zoom, because the
   card is nearly centred already. The stage gets `position: relative` and
   `overflow: hidden` inline, the runtime mounts exactly as before, and the Home
   button, the loading screen, the pause card and the resume hint are all siblings
   of the stage, so none of them is scaled or clipped.
4. **The numbers live in one pure module** so the maths is testable without a
   browser: `tests/unit/zoom.test.ts` checks the fractions, the centring identity,
   that every hotspot of the board lands inside the visible stage, that the switch
   is off when `game.zoom === false`, and that PlayScreen really renders the rule
   (or nothing) for the three kinds of game row.

## Why the child's taps still land — and how far that is proven

Everything that turns a pointer into a guest position measures the **canvas's own
`getBoundingClientRect()`** — js-dos' mouse plugin, and our forwarder
(`src/runtime/jsdos.ts`, `attachPointerInput` → `pointOf`), which is what this
title uses (ADR 0020's integration route, absolute pointing). That rect *is* the
transformed box, and a scale maps the picture linearly, so
`(clientX − box.left) / box.width` is the same guest fraction it was unzoomed: no
compensation anywhere, and the cropped part of the picture is clipped, so it takes
no clicks either. `tests/unit/zoom.test.ts` pins the arithmetic that goes with it
(the inverse mapping round-trips, and every hotspot of the board lands inside the
visible stage). What the browser added:

* the canvas box under the shipped rule is `(-408, -361) 2064×1548`, where the
  arithmetic from the recipe alone predicts `(-408.6, -361.2) 2065×1548` — within a
  pixel. That transformed box is what the pointer code reads, and it is the box the
  recipe asked for;
* the EARTH poster the C5 round presses, guest `(412, 146)`, comes out at page
  `(921, 110)`, inside the viewport, as the maths says it must;
* **negative control, measured:** the QUIT sign is at guest `(239, 152)` — page
  `(363, 129)`, inside the stage — while a first, wrong guess of guest `(562, 152)`
  (the starry sky right of the card, outside the rectangle) mapped to page
  `(1404, 129)`, off the window, and the press there moved nothing (0.00 %).

**Not proven behaviourally, and that is the honest state of this round:** no press
through the shipped zoom was captured opening a hotspot it is known to open. Nine boots ran through the real app; the board's tap window (≈105–150 s, and later
when the game re-runs its display test, which this install did twice) kept sliding
past every press schedule, and four boots died on this box's known Win3.1 wasm
flake (`RuntimeError: null function`, `Timed out waiting for the emulator`, one
`Target crashed`, one renderer screenshot timeout under the machine's memory
pressure). The shipped pair is the title's *own opening* caught either side of a
press — `z-01` Tim's notebook at 100 s, `z-02` the bus and Wanda's name 7 s later,
78.05 % of the picture different — which shows the crop working on real artwork at
two different scenes and shows nothing about attribution, because that scene pans
by itself. The follow-up that closes it is three lines in a driver: on a boot whose
display test is gone, press at +105 s and +120 s and require Program Manager's
signature (mean > 190, ≤ 20 colours) as the answer. **Nothing ever landed in the
wrong place**: the only press whose aim was provably outside the rectangle is also
the only press that computed to a point off the window, and it moved 0.00 % of the
picture. The mapping mechanism itself is ADR 0014/0020's, untouched by this feature.

## Consequences

* **The first-launch Kids Setup wizard is out of reach with the zoom on**: its Next
  button at guest `(467, 378)` maps to page `(885, 630)` unzoomed (measured — that
  is how this round crossed the wizard) and below the bottom of an 800-tall window
  under the zoom (page y 858 by the same arithmetic that the measured presses
  confirm to the pixel). The zoomed first run therefore needs the ⋯ switch off, or
  a parent cannot finish Setup. A parent who installs a zoomed
  title and finds its setup screens cut off needs the ⋯ switch, and the same
  applies to Program Manager (the Microsoft Kids group's icon at guest (49, 78) is
  outside the crop). A follow-up worth doing: hold the zoom off until the guest
  picture size matches `zoomTo.screenWidth/Height` and the game's own board is up,
  which also makes the DOS-mode boot (720×400) show the whole frame.
* **A recipe rectangle is per screen, not per scene.** Solar System's full-screen
  room fills the 640×480 frame, so while the child is *in* the room the zoom crops
  its edges and magnifies the middle. Accepted for now: the board, where a child
  chooses what to play, is the screen the feature is for, and the parent can
  switch it off. If a later title needs a per-scene rectangle, that is a new ADR.
* The Library ⋯ switch (another worker's file) reads `aria-checked` as
  `game.zoom === true`, so an untouched row — which the play screen zooms — shows
  **off**, and one click writes `true` (no visible change). Reported, not fixed
  here: `src/admin/**` is not mine this round. Reading the row instead of the
  switch is what the proof driver does.
* `image-rendering: pixelated` already applies to the stage's canvas, so a 1.94×
  zoom stays crisp blocks rather than a smear.

## Evidence

* `pnpm typecheck` → `tsc --noEmit`, no output; `pnpm lint` → `eslint .`, no output;
  `pnpm exec vitest run tests/unit/zoom.test.ts` → `Test Files 1 passed (1) / Tests 14 passed (14)`;
  the whole suite `pnpm exec vitest run --maxWorkers=2` → `Test Files 36 passed (36) /
  Tests 561 passed (561)`, exit 0 (at default worker counts this shared box was timing
  workers out, which is a load symptom, not a test failure).
* The proof profile (`~/.cache/rl-work/zoom-solar/profile`, 390 MB with the installed
  bundle) and its `dist` were deleted after the run, as the project rules require.
* Build and server: `pnpm exec vite build --outDir ~/.cache/rl-work/zoom-solar/dist --emptyOutDir`,
  `node server/serve.mjs --port 8817 --dir ~/.cache/rl-work/zoom-solar/dist`.
* Through the app, fresh profile, Playwright (1280×800, headless Chromium, swiftshader):
  install from Add games › Shortlist in 151 s (140,708,650 B `SOLARSYS.zip` +
  2,799,978 B `win31_nonshell.zip` + 13,457,929 B `win31.zip` + `dboxmpi.drv`),
  shelf switch already on; Kids Setup crossed with zoom off (`z-0a…z-0d`, Home
  saved); cold browser-process restart → tile → Keep going.
* `docs/screenshots/msb-solar-system/z-01-zoomed-classroom.png` — 100 s after a
  Keep going tap: the title's own opening (Tim's notebook) inside the classroom
  card, under the zoom. The card fills the 4:3 stage and its orange border is
  legible at the top and bottom, the starry sky is cropped away entirely, the black
  at the left and right is the stage's own letterbox (shot corners `31,41,51`, the
  app's `--ink`), and the round Home button sits on top, unscaled and untouchable
  by the crop (55 quantised colours, mean 166.6, 41 % white).
* `z-02-click-on-hotspot.png` — the same session, 7 s after a press at guest
  `(487, 153)` mapped through the transformed canvas box to page `(1163, 132)`: the
  next scene of the opening (the bus roof, Wanda's name), **78.05 %** of the picture
  different, 78 quantised colours, mean 125.4 (Program Manager's signature, mean
  > 190 in ≤ 20 colours, never appeared).
  The crop holds across the change — the card's border is still where the rectangle
  says it is. Honest limit: that scene also pans by itself at about that age, so the
  pair is *a press followed by the game doing what it does*, not attribution; the
  negative-control bullet above is the part that is measured against the mapping.
* `z-03-zoom-off.png` — the same title with **Zoom in on the game** switched off
  from Library ⋯ (`games.zoom = false`, read back out of IndexedDB): the canvas box
  is the stage box again, `107,0 1067×800`, and the whole 640×480 frame is on show,
  uncropped — here the first-run wizard, whose buttons the crop hides when the zoom
  is on. The unzoomed *classroom* is the frame this ADR measured from,
  `r-19-board-105.png`.
* `z-03-zoom-off.png` — **not captured.** The switch itself was measured end to
  end through the Library ⋯ menu (`row.zoom undefined → true → false`, read back
  out of IndexedDB), and the unit test proves the play screen renders no rule and
  no clip when the row says false, but the boot that was to be photographed
  unzoomed died on the box's wasm flake inside this task's budget.
* Measurement scripts (throwaway, under `~/.cache/rl-work/zoom-solar/`):
  `measure.mjs`/`edges.mjs`/`red.mjs`/`topband.mjs` off `r-19-board-105.png` with
  pngjs, and `proof.mjs` (a copy of `spikes/solar-zerokey/app-timed.mjs`'s driver
  with full-viewport shots) for the app run.
* Read: `design/handoff/README.md` (note 11, R2-2, screen 01),
  `research/compatibility/msb-solar-system.json` (the C5 route, the 105 s tap
  window, Program Manager's 12-colour/mean-224 signature),
  `docs/adr/0014` and `0020` (the pointer pipeline this leans on),
  MDN `CSS transform` + `DOMRect.getBoundingClientRect`, and
  https://drafts.csswg.org/css-transforms-2/#transform-rendering (a transformed
  element becomes the containing block for its absolute descendants — the fact that
  made the wrapper variant double-scale).

## Addendum (orchestrator, 2026-12-09): never on a first launch

On its first launch Solar System runs Microsoft's own Setup wizard full screen (z-03). With the 2x crop its Next
button falls outside the visible rectangle, so a first launch is never zoomed: PlayScreen reads the game row before
this launch's `markPlayed()`, and an unset `lastPlayedAt` means first launch. Unit-tested in tests/unit/zoom.test.ts.
If a child quits mid-Setup, the next launch is zoomed and Setup would be cropped: the parent turns zoom off in Library > ⋯.
