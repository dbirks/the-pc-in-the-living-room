# Responsive re-walk, round 5 — 2026-12-20

Build `b7984da` (fresh `git archive HEAD`, `pnpm -s build`), fresh profile, `scripts/walk/responsive-walk.mjs`
(run by a Qwen4 worker; screenshots read by the orchestrator). 20 screens × 1366, 1024 and 600 px wide = 60 full-page shots.

## Automatic checks

All 60 shots: no horizontal overflow, nothing leaving the viewport, no clipped text, no text under 11 px, no control
under 8 px, no overlapping controls. This script has no 40 px target check, so the sub-40 px controls listed in
`docs/reports/rewalk-2026-12-20.md` (Diagnostics filters 36 px tall, the admin "← Back" link 22 px) were not re-measured
and are assumed unchanged.

## Read by eye (contact sheets in `docs/screenshots/rewalk-round5/`)

- Kids' screens (setup, empty and filled shelf, loading, playing, the grown-ups lock): laid out at every width; the
  Home button stays in the corner over the game.
- Grown-up screens: at 1366 and 1024 the side menu sits left; at 600 it wraps into a two-row menu above the page, and
  every page (Library, Add games, Shortlist, search, detail, Try it, From this computer, install progress, Diagnostics,
  Settings, Saves & backups, Storage) stacks into one column with nothing cut off.
- The Try it panel at 600 px (`600-add-tryit-panel.png`, a real Archive.org item): full-width selects, the program list
  read off the disc, the size line and the install button all fit.

No new problems found. The earlier "Try it overlap at 1366" finding did not reproduce.
