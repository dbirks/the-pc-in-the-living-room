# Completion report: Retro Learning

Branch `feat/retro-learning-app`, 84 commits ahead of `main`. Nothing deployed, and no media committed.
Dated 2026-12-08. Written to the format in `docs/retro-learning/05-coding-agent-runbook.md`.

## What was built

A React 19, Vite 8, TypeScript and pnpm PWA with no backend. A grown-up installs old learning games from
Archive.org, and a 7–8-year-old plays them from a shelf of big cover tiles.

- **Child side** (`src/child/`, design in `docs/design.md`):
  - a shelf of big cover tiles;
  - a "Get Ready" choice between *Keep going* (showing the last picture) and *Start over*;
  - a full-screen game with a round Home button that is always visible;
  - a bold *Stop playing?* card, also opened by Escape;
  - a friendly Trouble screen for a missing bundle, an emulator crash (a worker error) or a stall;
  - an idle nudge ring;
  - every game session starts in a fresh document (ADR 0022).
- **Parent side** (`src/admin/`), behind a password gate:
  - Library;
  - Add games: Recommended recipes, an Archive.org search (software-only, most downloaded first) and a local file;
  - install progress, with an explicit *Show to kids* step;
  - Saves & backups: the last three save points per game, restore, export and import;
  - Storage, Diagnostics and Settings.
- **Runtimes** (`src/runtime/`):
  - js-dos 8.5.4 for DOS and for Windows 3.1 (ADRs 0018–0020: the dboxmpi integration mouse driver gives absolute pointing);
  - ScummVM wasm for SCUMM titles;
  - v86 for Windows 9x, best effort (ADR 0016).
- **Install pipeline** (`src/catalog/`, `src/install/`):
  - recipes with checksummed sources;
  - generated ISOs (ADR 0017);
  - verified single members taken out of zip sources, which is how Microsoft runtime files such as VfW 1.1 and MCICDA are fetched at install time and never vendored (ADR 0021);
  - files kept in OPFS, with records in Dexie.
- **Saves:**
  - the game's changes ZIP, plus a thumbnail;
  - a `native` marker when a save is over 16 MB, so *Keep going* still works (ADR 0022).
- **Offline:**
  - a service worker made with vite-plugin-pwa;
  - a cold boot with the network off works.
- **ADRs:** 0001–0022 in `docs/adr/`. They are append-only; a change of direction adds a new ADR.

## Commands run and their exit codes

Final run, 2026-12-08, on commit `a4fde5a`:

| Command | Exit | Result |
|---|---|---|
| `pnpm typecheck` | 0 | |
| `pnpm lint` | 0 | |
| `pnpm exec vitest run` | 0 | 29 files, 464 tests |
| `pnpm build` | 0 | |
| `pnpm exec playwright test --workers=1` | 0 | 11 passed (5.5 min) |

The first Playwright attempt in this run exited 1 before any test ran: my own walk preview was still holding a port. I stopped it and reran.

The log is in `~/.cache/rl-work/final-checks.log`, a local file outside the repo.

## Tests

- **Unit:** 464 Vitest tests in 29 files.
- **End to end:** 11 Playwright tests in 6 specs.
  - **archive-flow:** first-run setup → search Archive.org → install → approve → child shelf → play, where a keypress changes the picture → Home → *Keep going* after a full browser restart with the network off.
  - **play-dos:** keyboard input, focus, the menu, saving and *Keep going*, plus a mouse test.
  - **play-scummvm**
  - **child-resilience:** engine bytes that never arrive lead to Trouble, and Home works on a slow loading screen. Crash → Trouble is covered by a unit test (`tests/unit/jsdos-crash.test.ts`).
  - **pwa:** installable online; an offline cold boot where the DOS fixture plays and the ScummVM engine boots; a waiting update while a game is open.
  - **smoke**
- **Fixtures:** `fixtures/dos-counter` and `fixtures/dos-mouse` are 0BSD programs we wrote. The DOS demo is freely redistributable.
- **Manual:** I played every P0 title (below) and walked every screen of the production build with `@playwright/cli`. The before/after shots are in `docs/screenshots/walk/{before,after}/` (pairs 01–27).

**Known flakes, honestly stated:**

- **play-dos "Keep going" stays black.** The second session stayed black in 3 of 8 runs earlier today, on a machine with full swap. The 3.5 s settle went in (`eb74240`). Since then: 11/11 single runs, 5 of them under full CPU load, and two full-suite passes. It is not proven gone. A future failure prints the page console and the canvas sizes. Even when the picture stays black, the child still has Home.
- **An unknown unit test.** One `vitest run` out of 7 had a single failure that did not happen again, so I could not name the test.

## Browser, OS and hardware

- **Browser:** Chromium build 1255 (bundled with Playwright 1.65.2), headless for the test suites and headed for the PWA standalone-window check (`docs/screenshots/pwa/`).
- **System:** Arch Linux, kernel 7.3.6; Node 26.13.1; pnpm 12.23.0.
- **Hardware:** Intel i7-7700 (4 cores, 8 threads), 15 GB RAM.

## Compatibility of each edition

Every title was downloaded through the app, installed and launched. Six of the eight were played past the title
screen, with saving and a restart tried. **Two did not reach gameplay, so requirement 4 is not met for them:**

- **Solar System** stops at its own "Problem loading or finding files" dialog before the title screen.
- **Busytown** reaches its town map, but no click is taken there, so no activity can be entered.

Both have a precise blocker and a next step below, and worker runs on those next steps are in progress. Evidence for
each title is in `research/compatibility/<id>.json` and `docs/screenshots/<id>/`.

| Title (exact edition) | Route | Level | Notes |
|---|---|---|---|
| Putt-Putt Goes to the Moon (DOS, SCUMM HE) | ScummVM | **C5** | Plays with sound. Saves through the game's own screen, and they survive a restart. |
| Magic School Bus: Human Body | Win 3.1 / js-dos | **C5** | Gameplay, saving and persistence verified. |
| Math Blaster Ages 4–6 v1.0.2c | Win 3.1 / js-dos | **C5** | Gameplay, saving and persistence verified. |
| Math Blaster Ages 6–9 (Mega Math Blaster v1.0) | Win 3.1 + VfW 1.1 | **C4** | Intro, menus, and Subtraction L1 takes typed answers. The player name persists. *Keep going* uses the native save marker. |
| Magic School Bus: Ocean | Win 3.1 + VfW + MCICDA | **C4** | Error #300 is fixed and the game is reachable after a restart. A cue/bin redump fixes Error 26, but then the wasm emulator aborts. We ship the ISO. |
| DK The Ultimate Human Body v1.0 (1994) | Win 3.1 | **C4** | Plays; the edition question is settled. |
| Busytown v1.3 (1993) | DOS / js-dos | **C3** | Starts, but the town map ignores the pointer in js-dos only: native DOSBox Staging takes the click. |
| Magic School Bus: Solar System | Win 3.1 | **C3** | "Problem loading or finding files". It fails on the retail disc too. |

## Remaining blockers and next steps

- **Busytown (C3):** the pointer can't be fixed from inside the guest; every guest-side theory has been tested and closed (spikes busytown-x, -native, -irq12, -rearm). Next step: a host-side patched wdosbox build that clears `timer_in_progress` (`jsdos-mouse.cpp:331`).
- **Solar System (C3):** the INT 28h trace shows no failed file lookup. The game reads its INI and TDF files, then refuses before it opens any MDF or CMF media. It is not caused by paths, `[Media]`, MSCDEX or the repack. Next step: the wave-driver sections that setup writes into SYSTEM.INI and WIN.INI.
- **Ocean (C4 → C5):** the mixed-mode redump fixes the CD-audio error, but then the wasm emulator aborts. Sound is ruled out as the cause. Next step: capture the abort under a debug wdosbox.
- **Math Blaster 6–9 and DK (C4 → C5):** a longer play session with repeated save and restart cycles.

## Deferred

- Windows 95/98 titles: best effort, recorded in ADR 0016 and `research/win9x-notes.md`. None is on the P0 list.
- Raspberry Pi performance runs. A Pi was not available, so the timings above are desktop only.
- Better cover art for the fixtures, which show letter tiles.

## Setup

```bash
pnpm install
pnpm build && pnpm preview --port 4173   # production build with the service worker
# open http://localhost:4173, tap Start, set a grown-up password, then use Add games
pnpm exec playwright install chromium     # once, for the e2e suite
pnpm typecheck && pnpm lint && pnpm exec vitest run && pnpm exec playwright test --workers=1
```

To install as an app, open the preview in Chromium and choose *Install app*. Once it has loaded one time, it boots offline.
Game media is downloaded by the app into the browser's OPFS. Local research copies live only in `~/retro-media/<id>/`,
and `.gitignore` blocks media, OS images, profiles and saves.
