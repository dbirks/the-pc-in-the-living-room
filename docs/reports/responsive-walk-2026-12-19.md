# Responsive walk — 2026-12-19

Every grown-up and kids' screen re-walked at **1366×900, 1024×768 and 600×960**
(600 = small tablet in portrait), as a release check for overflow, cropped
controls, overlapping text, unreadable sizes and horizontal scroll.

Re-runnable script: `scripts/walk/responsive-walk.mjs` (Playwright).

## How this walk was run

- Build: `pnpm exec vite build --outDir ~/.cache/rl-work/responsive-walk/dist`
  (fresh build; asset hashes matched the earlier same-day build, so the source
  was current).
- Serve: `node server/serve.mjs --port 8863 --dir ~/.cache/rl-work/responsive-walk/dist`.
- Fresh browser profile per run under `~/.cache/rl-work/responsive-walk/profile`
  (the script wipes it at start). First-run setup completed with the walk's own
  password; one game installed for real: **dos-counter** (fixture, 704 bytes),
  installed, approved on Library and the install page, then played.
- The install-progress screen (14) is captured during a first install
  (`putt-putt-moon-demo`, started from Diagnostics) and that install is then
  cancelled, as the brief asks.
- Archive.org search ran with the real query **"magic school bus"**
  (30 results; the walk opens up to five, twice, until one shows a Try it panel
  — see "Try it panel" below).
- Shots: full-page PNGs in `docs/screenshots/responsive-2026-12-19/<width>/<NN-screen>.png`
  (20 screens × 3 widths = 60), plus `probe.json` with the per-shot metrics.

Per shot the script logs and records:

1. `document.documentElement.scrollWidth > innerWidth` (horizontal overflow),
2. every element whose box leaves the viewport horizontally,
3. text clipped inside its own box (`scrollWidth > clientWidth` under
   `overflow:hidden/clip`) — cropped labels/buttons,
4. visible text under 11 px — unreadable sizes,
5. interactive elements rendered under 8 px in either axis — cropped controls
   (the visually-hidden `clip-path: inset(50%)` idiom is excluded: e.g. the real
   file input behind Saves' "Restore from a file…" button is meant to be invisible),
6. pairs of interactive elements that partially overlap by more than 30 % of the
   smaller box (containment = nesting, not overlap).

**Review method — read this before trusting the table.** The worker running this
walk could not view images (its model does not support image input), so "read
every PNG" was carried out as far as it honestly can be: all 60 PNGs were
verified programmatically (exact viewport width, full-page height 900–7831 px,
non-blank pixel sampling against the corner colour — all pass), and the visual
judgement of overflow/clipping/overlap/readability comes from the DOM metrics
above, measured in the live page at each width. No pixel-level visual review was
possible; if a human wants one, the shots are all in the folder named above.

## Screen × width

All 60 shots: no horizontal overflow, no element leaving the viewport, no
clipped text, no text under 11 px, no cropped/zero-size controls, no unexpected
interactive overlaps. (`ok` = all six checks clean.)

| # | Screen | 1366 | 1024 | 600 |
|---|--------|------|------|-----|
| 01 | First-run setup, step 1 (welcome) | ok | ok | ok |
| 02 | First-run setup, step 2 (password) | ok | ok | ok |
| 03 | Kids' shelf, empty | ok | ok | ok |
| 04 | Kids' shelf, one game (dos-counter) | ok | ok | ok |
| 05 | Play screen, loading | ok | ok | ok |
| 06 | Play screen, running (emulator up, canvas visible) | ok | ok | ok |
| 07 | Grown-up login | ok | ok | ok |
| 08 | Admin home (= Library) | ok | ok | ok |
| 09 | Add games — Shortlist | ok | ok | ok |
| 10 | Add games — Archive.org search ("magic school bus") | ok | ok | ok |
| 11 | Add games — item detail | ok | ok | ok |
| 12 | Add games — Try it panel | ok | ok | ok |
| 13 | Add games — From this computer | ok | ok | ok |
| 14 | Install progress (then cancelled) | ok | ok | ok |
| 15 | Library | ok | ok | ok |
| 16 | Library with the ⋯ menu open | ok | ok | ok |
| 17 | Diagnostics | ok | ok | ok |
| 18 | Settings | ok | ok | ok |
| 19 | Saves & backups | ok | ok | ok |
| 20 | Storage | ok | ok | ok |

Notes on specific screens:

- **Admin layout at 600 px**: the side menu stacks above the content
  (`src/admin/admin.css` `@media (max-width: 900px)`); nav links wrap, nothing
  overflows. The 700 px blocks in `library.css`, `diagnostics.css`, `saves.css`
  and `storage.css` (h1 shrink, row reflow, the Storage ⓘ bubble re-anchoring)
  all hold at 600 px.
- **12-add-tryit**: the panel was captured from search result #4,
  `TheMagicSchoolBusExploresInTheAgeOfDinosaurs`, at all three widths. The first
  results of "magic school bus" are curated items, which never show a Try it
  panel; the panel only renders for items the classifier gives templates
  (`try-dos` / `try-win31-cd` / `try-win95`, `src/admin/AddGames.tsx`
  `renderDetail`).
- **06-play-running**: dos-counter reached the playing phase (Home button testid
  `play-home` present, `.child-stage canvas` visible) before the shot, at every
  width — the shot is not just a spinner.
- **19-saves**: the 1 px-wide `saves-import` file input is the intentional
  visually-hidden input behind the "Restore from a file…" button
  (`src/admin/saves.css` `.sav-file`, `clip-path: inset(50%)`); not a defect.

## Fixes made

**No CSS fixes were needed.** Every check came back clean at every width, in
every file this walk is allowed to edit (`src/child/*.css`, `src/admin/*.css`
except `install.css`, `src/styles/*.css`), so there are no before/after shot
pairs: the shots in the folder are the final state (each walk run overwrites the
same filenames; the shipped set is from the final run).

Changes that were made, all in this walk's own tooling:

- `scripts/walk/responsive-walk.mjs` — extended from the partial previous
  version: added the clipped-text / small-text / tiny-control / overlap checks
  (1, 2 above were already there), fixed the Try it capture (the previous
  version waited for "any detail panel", which raced the stale panel and
  mis-attributed results — measured: it missed the panel at 1366 on one run),
  added the two-pass scan and identifier memory, and made the file lint-clean
  (`/* global */` header for node/browser globals, as `server/serve.mjs` does;
  removed an unused variable).

## Problems left open

1. **Try it panel availability is network-sensitive (app behaviour, not layout).**
   An item's Try it panel depends on the classifier peering into the item's
   biggest file through the relay range reader (`AddGames.tsx`,
   `classifyArchiveItem`); when that read fails transiently the item classifies
   as unknown and shows no panel. Observed as a per-run lottery across four walk
   runs (missed at 1366 once, at 600 once, captured at all widths on the final
   run). The walk now retries (two passes) and remembers the winning item by
   identifier. If a release check ever finds no Try it panel anywhere, retry
   before treating it as a regression.
2. **Lint failures outside this task's files** (reported, not fixed — other
   workers'/orchestrator's live edits):
   - `scripts/walk/shortlist-walk.mjs` — `no-undef` on `process`/`console`/
     `document`/`setTimeout` and unused vars (same class of issue this walk's
     script had; a `/* global … */` header fixes it).
   - `src/child/PlayScreen.tsx:1042` — `no-useless-assignment` on `image`
     (orchestrator's file).
   - `pnpm typecheck` passed at the time of writing (exit 0); it transiently
     failed mid-edit on `tests/unit/zoom.test.ts` (another worker) and resolved.
3. **No pixel-level visual review was performed** (see "Review method"). The
   shots are committed for a human pass; the six DOM checks above are the
   evidence for the table.

## Re-running

```sh
pnpm exec vite build --outDir ~/.cache/rl-work/responsive-walk/dist
node server/serve.mjs --port 8863 --dir ~/.cache/rl-work/responsive-walk/dist &
node scripts/walk/responsive-walk.mjs   # shots + probe.json; Ctrl-C safe, re-runnable
```

Env overrides: `RL_BASE`, `RL_PROFILE`, `RL_SHOTS`.