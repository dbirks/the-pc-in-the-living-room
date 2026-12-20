# 0034. Zoom follows the picture, not the launch count: a recipe's `zoomTo` may carry a picture cue

Status: Accepted
Date: 2026-12-19
Supersedes: 0027 (in part — the first-launch rule of its 2026-12-09 addendum; the measured rectangle, the tap maths and the per-game zoom toggle stand)

## Context

ADR 0027 zooms the picture to one measured rectangle when a recipe says `zoomTo` and the game
row does not say `zoom: false`. Its 2026-12-09 addendum added one rule: **never on a first
launch**, because Solar System's first launch runs Microsoft's Kids Setup wizard full screen
and the 2x crop would push the wizard's Next button outside the visible rectangle. The rule is
`game.lastPlayedAt === undefined` — unset means first launch — and PlayScreen reads the row
before this launch's `markPlayed()`.

The addendum named its own hole: *"If a child quits mid-Setup, the next launch is zoomed and
Setup would be cropped: the parent turns zoom off in Library > ⋯."* That hole is real and the
escape hatch was broken too. The Library's zoom item read `aria-checked={game.zoom === true}`
and toggled `zoom: game.zoom !== true`. `zoom` is **on** by default (`undefined`), so an
untouched row showed the item *unchecked*, the parent's first click wrote `zoom: true` (a
no-op — it was already on) and only the second click turned it off. Two bugs, one symptom a
child can hit alone: quit during the first-launch Kids Setup, come back, and the *second*
launch is zoomed on the wizard with the Next button cropped — the child cannot finish Setup
and cannot reach Home without a grown-up.

The cue was measured off the shipped frames in `docs/screenshots/msb-solar-system/` (1067×800
stage clips of the 640×480 guest):

- the classroom board, up, is an orange `rgb(223,89,12)` border on a `rgb(8,0,0)` sky: 6,568
  border pixels, bbox (271,190)–(810,596);
- Kids Setup (`r-02`, `r-03`) is 13–14 colours, gray `rgb(195,195,195)` and black dominant,
  **zero** orange;
- the full-screen room with Ms Frizzle (`r-13`, `r-15`) has no orange run over 20 px;
- Program Manager (`r-05`) likewise.

## Options considered

1. **Keep the launch-count rule, fix only the Library checkbox.** Rejected: it is wrong on
   any launch where the child quits before the classroom and the game has launched at least
   once. The wizard can span launches, so "second launch" does not mean "past Setup", and the
   crop risk returns on every such relaunch.
2. **A runtime event for "the game drew its classroom".** No such thing exists: js-dos exposes
   frames (`CommandInterface.screenshot()`), nothing more. The app already treats frames as
   ground truth for its wake loop (ADR 0028's frame proof; `pictureIsLit` in
   `src/runtime/jsdos.ts`), so a picture cue is the same kind of signal, aimed at a different
   question.
3. **Sample the picture and let a measured colour cue decide.** Chosen.

## Decision

- `Recipe.zoomTo` gains an optional `cue?: { rgb: [number, number, number]; tolerance: number;
  minFraction: number }` (`src/catalog/types.ts`). Only `msb-solar-system` carries one:
  `rgb [223, 89, 12]`, `tolerance 40`, `minFraction 0.3` (`src/catalog/recipes.ts`).
- `cueSeen(image, zoomTo)` (`src/child/zoom.ts`) is pure: it scales the rectangle to the
  image's real size, samples three lines 1–3 guest px inside each edge of the rectangle,
  stepped every 8 guest px (≈400 points), counts the points within per-channel `tolerance` of
  `rgb`, and returns `hits/total >= minFraction`. No cue, or a broken rect/image, is `false`.
- PlayScreen (`src/child/PlayScreen.tsx`) samples the session's own `RunningGame.screenshot()`
  (a PNG blob, decoded with `createImageBitmap` + `OffscreenCanvas` → `ImageData`) about once
  a second **while** the phase is `playing`, the recipe carries a cue, and the zoom is not off
  (`game.zoom !== false`). A frame that will not decode counts as neither hit nor miss.
  Hysteresis: **on after 2 consecutive hits, off after 3 consecutive misses**; sampling stops
  with the phase (session end, the pause card, Home).
- The `lastPlayedAt` rule is dropped for cue recipes — the cue decides, on every launch.
  Non-cue recipes keep the 0027 rule untouched.
- Library (`src/admin/Library.tsx`): the zoom item's `aria-checked` and its toggle both use
  `game.zoom !== false`, so an untouched row shows checked (zoom is on by default) and one
  click turns it off.

## Consequences

- Zoom is right on every launch, including relaunches mid-Setup; the addendum's hole is closed
  and the Library escape hatch works when a parent wants it.
- Cost: one screenshot + decode per second, only while a cue recipe is playing with the zoom
  not off. Nothing is sampled when the zoom is off — there is no zoom for it to switch.
- Risk: a cue colour that occurs elsewhere in the frame. The measured margins are wide: the
  board frames read 49.3–49.5 % of the sampled band inside tolerance (at tolerance 30–40),
  the full-screen room reads 1.4–2.8 %, Kids Setup and Program Manager read 0 %, against a
  threshold of 0.3. Scale-invariant by construction: `r-19` resampled to 640×480 and to
  1280×960 still reads 49.5 %.
- A future game gets a cue only if its worth-zooming screen has a measurable colour signature;
  otherwise the 0027 rules stand for it.

## Evidence

- Unit (`tests/unit/zoom.test.ts`, 24 tests): `cueSeen` on synthetic frames (border drawn →
  true at 640×480, 1280×960 and 320×240; gray/setup-like and sky frames → false; a half-covered
  border measures 50.7 % of the samples, so `minFraction` 0.4 says true and 0.6 says false;
  no cue / broken input → false) and on the real frames the cue was measured off (`r-11`,
  `r-12`, `r-16`, `r-19` true; `r-02`, `r-03`, `r-05`, `r-13`, `r-14`, `r-21` false). The
  PlayScreen sampler is unit-tested with a fake clock: two hits turn the stage's `data-zoom`
  on, three misses turn it off, a row with `zoom: false` is never sampled, and pausing stops
  the sampling until play resumes. `tests/unit/admin.test.tsx` covers the Library item: an
  untouched row is checked, one click writes `zoom: false`, a second writes `zoom: true`.
- Full suite: `pnpm exec vitest run --maxWorkers=2` — 47 files, 708 tests, 0 failures;
  `pnpm typecheck` and `pnpm lint` clean for the touched files.
- Browser (2026-12-19/20, headless Chromium + swiftshader, a fresh persistent profile, the
  built app served on :8861, installed through Add games → Shortlist, walked with the
  orchestrator's measured timings from `scripts/walk/shortlist-walk.mjs`): `zc-01` — first
  launch, Kids Setup on the guest screen, stage `data-zoom` absent and `data-zoom-cue="off"`
  (`docs/screenshots/msb-solar-system/zc-01-kids-setup-not-zoomed.png`); the child quits
  there, so `lastPlayedAt` is set. `zc-03` — the relaunch, 25–40 s in, before any classroom:
  still `data-zoom` absent, `data-zoom-cue="off"` — under the old rule this launch would have
  been zoomed on a non-classroom picture (`zc-03-relaunch-before-classroom-not-zoomed.png`).
  `zc-02` — 93 s into that launch the classroom board is up: two consecutive cue hits turn the
  stage on — `data-zoom="on"`, `data-zoom-cue="on"`, class `child-stage child-stage--zoom` —
  and the shot shows the zoomed classroom (`zc-02-classroom-zoomed.png`; the same scene
  unzoomed, from the orchestrator's walk of the same day, measures 7.08 % orange where this
  one measures 3.97 % — the zoom crop moves the border pixels). `zc-04` — the Library menu on
  the untouched row: the zoom item reads `aria-checked="true"`, one click now turns it off
  (`zc-04-library-menu.png`).
- The walk also measured the trap-prone road honestly: this guest traps at ≈19 % of launches
  (ADR 0030), and under the machine load of that night far more; the run above is the one
  clean setup+play pair after the earlier rounds were thrown away. Unit tests carry the
  hysteresis and stop-when-paused proofs; the browser run carries the real-frame proof.