# 0022. Every game session starts in a fresh document, and a save too big to copy still gives "Keep going"

Status: Accepted
Date: 2026-12-08

## Context

ADR 0014 met the black "Keep going" problem: a second js-dos session in the same page sometimes never paints.
The wake/settle work cut it down but did not end it. On 2026-12-08, `e2e/play-dos.spec.ts` measured a black
second session in 1 of 3 runs at HEAD, and 1 of 4 runs on the commit before that day's runtime changes. For a
seven-year-old that means a black screen behind the Home button about a quarter of the time they come back to a
game.

Separately, Math Blaster 6–9's progress lives in a 78.6 MB js-dos changes ZIP. That's over our 16 MB copy limit
(`SAVE_COPY_LIMIT`), so `save()` wrote no save generation at all. The child never got the "Keep going" card,
even though js-dos restored the progress natively.

## Decision

1. **Leave a game with a full page load.** Every exit from the play screen (Home after saving, Home from
   loading, Home from Trouble) goes to `/` with `location.replace`, not through the router
   (`leaveToShelf` in `src/child/PlayScreen.tsx`). The service worker serves the shell from its cache, online or
   offline, so the child sees nothing extra. The next game always starts in a page no emulator has touched.
2. **`native` save generations.** When the changes ZIP is over the copy limit, `save()` records a `native` marker
   generation: thumbnail, empty payload. js-dos keeps the progress in its own OPFS copy. The marker gives the
   child "Keep going". It is never replayed into js-dos, it's left out of exports, and the parent's Saves page
   shows it as "kept by the game (too big for backups)" with Restore disabled.

## Consequences

- `e2e/play-dos` "keep going" went from about 1 in 4 black to 4 of 4 painted (measured right after the change).
  archive-flow, child-resilience, play-scummvm and the mouse spec pass unchanged.
- The shelf re-renders from IndexedDB after every game. Its greeting may play again; that's harmless.
- A parent's backup can't carry the progress of a game whose diff is over 16 MB. The Saves page says so.
- 0014's wake stays. It still covers the first session and any future in-page restart.
