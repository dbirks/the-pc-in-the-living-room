# Shortlist walk report — 2026-12-19/20

## How it was run

- `scripts/walk/shortlist-walk.mjs` drove the app through Playwright in the on-disk persistent profile `~/.cache/rl-work/shortlist-walk/profile`. `walk-putt.log` records `first-run setup`, so this was a fresh-profile run rather than an already-configured browser profile.
- The production app was built into `~/.cache/rl-work/shortlist-walk/dist` and served at `http://127.0.0.1:8862` (the server log says `serving ... on http://127.0.0.1:8862`). **The supplied logs do not record the source commit used for that build**; `build.log` contains Vite/PWA build output, not a commit identifier. No commit is inferred here.
- All timestamps below are UTC, copied from the logs. The walk began with first-run setup at `2026-12-19T22:03:49.294Z` and the last logged attempt ended at `2026-12-20T00:43:24.985Z`. Log spans: `walk-putt.log` 22:03:49–22:08:02 on 2026-12-19; `walk-main.log` 22:10:09–23:25:16 on 2026-12-19; `walk-cleanup.log` 00:09:27 on 2026-12-20 (`results []`); `walk-retry.log` 00:10:15–00:35:39; `walk-mb69.log` 00:37:33–00:40:20; and `walk-mb69b.log` 00:41:11–00:43:24 on 2026-12-20.
- The table covers the current Shortlist: the 12 non-`testOnly` recipes in `src/catalog/recipes.ts`, which is the list filtered by the add screen (`recipe.testOnly !== true`). Compat levels are from those recipes. The logs contain install/result attempts for 10 of those games; the other two are explicitly marked below.
- Install seconds and sizes come from the `installed <id> <s> <MB>` lines; sizes are the app's displayed values. A row's verdict uses its latest logged attempt, while earlier attempts and notes are retained. Screenshot names are the actual files in `docs/screenshots/shortlist-walk/`; the logs often record only `shot at ...`, so this report does not claim visual contents that were not inspected.

## Shortlist results

Screenshot filenames below are relative to `docs/screenshots/shortlist-walk/`.

| ID | Title | Compat | Install attempts (UTC; seconds / MB) | Verdict and logged note | Screenshot files | What the shots show |
|---|---|---:|---|---|---|---|
| `putt-putt-moon` | Putt-Putt Goes to the Moon | C5 | 2026-12-19 22:03:59 — 3 s / 11 MB | **walked** — JSON verdict `walked`. | `putt-putt-moon-02-cutscene.png`<br>`putt-putt-moon-03-gameplay.png`<br>`putt-putt-moon-04-gameplay.png` | Cutscene, then Putt-Putt driving on the road by the Fireworks Factory sign: in play. |
| `busytown-1993` | Richard Scarry's Busytown | C5 | 2026-12-19 22:11:40 — 89 s / 354 MB | **walked** — JSON verdict `walked`. | `busytown-1993-01-title.png`<br>`busytown-1993-02-map.png`<br>`busytown-1993-03-room.png` | Title, the town map, then the doctor's room with a word label ("head"): in play. |
| `msb-solar-system` | Magic School Bus: Solar System | C5 | 2026-12-19 22:18:30 — 242 s / 150 MB | **walked** — JSON verdict `walked`; its cleanup could not find a library row (see below). | `msb-solar-system-03-display-test.png`<br>`msb-solar-system-04-classroom.png` | The game's display-performance test at 82 %, **zoomed and cropped** (this build zoomed every launch after the first; fixed by ADR 0034's picture cue, commit 4246e15), then Phoebe's intro inside the board frame. |
| `msb-human-body` | Magic School Bus: Human Body | C5 | 2026-12-19 22:29:56 — 285 s / 191 MB | **walked** — JSON verdict `walked`; a page error was also logged (see below). | `msb-human-body-03-classroom.png`<br>`msb-human-body-04-classroom.png` | The red title backdrop with the bus pulling up to school inside the frame: past the title. |
| `msb-ocean` | Magic School Bus: Ocean | C5 | 2026-12-19 22:44:04 — 212 s / 269 MB<br>2026-12-20 00:12:30 — 132 s / 269 MB | **walked** on the latest retry — JSON verdict `walked`, `trouble: false`. The earlier main-run JSON also says `walked`, but that run logged a trouble screen; see below. | `msb-ocean-03-program-manager.png`<br>`msb-ocean-04-cd-audio-error-26.png` | The Windows 3.1 desktop with the MSB Ocean icon, then "CD Audio Error 26" over the game's own picture. Both are known and documented (research/compatibility/msb-ocean.json): OK dismisses it and the game plays without its songs. |
| `math-blaster-6-9` | Math Blaster Ages 6-9 | C5 | 2026-12-19 22:52:11 — 165 s / 181 MB<br>2026-12-20 00:21:17 — 104 s / 181 MB<br>2026-12-20 00:39:59 — 143 s / 181 MB<br>2026-12-20 00:43:03 — 108 s / 181 MB | **failed** — the 22:52, 00:21 and 00:43 attempts note `no game picture (trouble or timeout)`; the 00:39 attempt notes `takeShot is not defined`. | `math-blaster-6-9-01-no-picture.png` | The shelf after the Trouble card. Cause found 2026-12-20: the first launches after an install trap in the emulator during the first-boot copy onto C:; commit 1d9e93d gives them one automatic relaunch, which can trap too; a later launch reaches the player list. |
| `dk-human-body` | The Ultimate Human Body | C5 | 2026-12-19 23:00:45 — 491 s / 273 MB | **walked** — JSON verdict `walked`; page errors were also logged (see below). | `dk-human-body-02-title-menu.png`<br>`dk-human-body-03-body-systems.png` | The Ultimate Human Body's title menu, then the Body Systems page: in play. |
| `math-blaster-4-6` | Math Blaster for 1st Grade | C5 | 2026-12-19 23:13:05 — 357 s / 292 MB<br>2026-12-20 00:26:28 — 288 s / 292 MB | **walked** on the latest retry — JSON verdict `walked`, `trouble: false`. The earlier main run logged a trouble screen; see below. | `math-blaster-4-6-04-setup.png` | The game's own Setup Welcome page, the first-launch setup leg; the retry walked past it. |
| `word-rescue-part-1` | Word Rescue | C4 | 2026-12-19 23:19:44 — 5 s / 0.3 MB | **walked** — JSON verdict `walked`; its cleanup could not find a library row (see below). | `word-rescue-part-1-02-story.png`<br>`word-rescue-part-1-03-play-area.png` | The story, then the main menu (Play game, Instructions, …): past the title, not yet in a level. |
| `cosmo-cosmic-adventure-part-1` | Cosmo's Cosmic Adventure | C4 | 2026-12-19 23:22:33 — 3 s / 0.5 MB | **walked** — JSON verdict `walked`. | `cosmo-cosmic-adventure-part-1-02-gameplay.png`<br>`cosmo-cosmic-adventure-part-1-03-cosmie-hint.png` | Cosmo in the first level with the score bar, then the hint: in play. |
| `dk-my-amazing-human-body` | My Amazing Human Body | C4 | not in the logs | **not reached** — not in the logs; no install or result entry. | — | Not in this walk. Played through the app on 2026-12-19/20: title, Contents, and taps landing on "Take me apart" (docs/screenshots/dk-win95/app-01..07). The name prompt that every activity opens does not close (known issue). |
| `puzzle-bobble-2x` | Puzzle Bobble 2X | C3 | not in the logs | **not reached** — not in the logs; no install or result entry. | — | Not in this walk. Installed and played through the app on 2026-12-19: play instructions, game select, Stage 1 with a shot landed (docs/screenshots/win95-tryit/pb2-03..05). Silent (sound options off). |

**Summary:** 12 Shortlist rows: 9 latest-attempt `walked`, 1 `failed` (`math-blaster-6-9`), and 2 `not reached`. There are 15 logged install attempts across the 10 games that appear in the logs.

## Problems found and evidence

### Math Blaster 6-9

The four attempts are not interchangeable: three ended with no game picture, and one also exposed a driver error. Evidence from `walk-main.log`, `walk-retry.log`, `walk-mb69.log`, and `walk-mb69b.log`:

> 2026-12-19T22:52:17.449Z pageerror RuntimeError: unreachable  
> 2026-12-19T22:52:27.944Z game failed math-blaster-6-9 no game picture (trouble or timeout)

> 2026-12-20T00:40:06.914Z pageerror RuntimeError: unreachable  
> 2026-12-20T00:40:17.314Z game failed math-blaster-6-9 takeShot is not defined

> 2026-12-20T00:43:09.482Z pageerror RuntimeError: unreachable  
> 2026-12-20T00:43:20.112Z shot /home/david/dev/the-pc-in-the-living-room/docs/screenshots/shortlist-walk/math-blaster-6-9-01-no-picture.png  
> 2026-12-20T00:43:20.112Z game failed math-blaster-6-9 no game picture (trouble or timeout)

The `takeShot` line is a walk-driver failure, not evidence of a different game compatibility result. The script now defines and uses `takeShot` for the no-picture path; this was checked with lint and syntax checking only, not by rerunning the walk.

Math Blaster 6-9's failure is explained already: its first launches after an install trap in the emulator during the first-boot copy onto C: (commit 1d9e93d gives it one automatic relaunch; the relaunch can trap too; a later launch plays — verified 2026-12-20).

### Ocean, Math Blaster 4-6, and other errors despite `walked` JSON

- **Ocean:** the first run logged two emulator errors and then stopped its timeline on the trouble screen:
  > 2026-12-19T22:48:38.164Z pageerror RuntimeError: unreachable  
  > 2026-12-19T22:49:01.454Z pageerror RuntimeError: unreachable  
  > 2026-12-19T22:49:19.348Z trouble screen; stopping timeline

  The retry instead recorded `shot at 150s` at `2026-12-20T00:19:28.124Z` and JSON `walked` with `trouble: false`. The retained shot is literally named `msb-ocean-04-cd-audio-error-26.png`; that filename is a CD-audio-error-26 signal to inspect, not a visual claim made by this text-only report. Thus the retry's JSON verdict and the earlier trouble-screen evidence must both remain visible.
- **Math Blaster 4-6:** the first run logged `2026-12-19T23:13:19.017Z pageerror RuntimeError: unreachable`, `2026-12-19T23:14:03.697Z pageerror RuntimeError: unreachable`, and `2026-12-19T23:14:46.855Z math-blaster-4-6 trouble screen; stopping moves`. The retry's JSON says `walked` with `trouble: false`; the earlier trouble is not erased by that later result.
- **Other page errors:** `msb-human-body` logged `2026-12-19T22:38:06.089Z pageerror RuntimeError: unreachable`; `dk-human-body` logged `2026-12-19T23:01:03.451Z pageerror RuntimeError: null function` and `2026-12-19T23:04:37.842Z pageerror RuntimeError: unreachable`. Their JSON verdicts nevertheless say `walked`, so these errors are recorded here rather than hidden.

### Cleanup and coverage gaps

- Cleanup did not always find the installed game's library row:
  > 2026-12-19T22:08:02.063Z remove: no row for putt-putt-moon  
  > 2026-12-19T22:25:08.431Z remove: no row for msb-solar-system  
  > 2026-12-19T23:22:27.853Z remove: no row for word-rescue-part-1

  This is a cleanup/coverage problem to investigate; the logs do not establish whether each game remained installed. `walk-cleanup.log` itself contains only `2026-12-20T00:09:27.433Z results []` after listing the buttons.
- The current Shortlist contains `dk-my-amazing-human-body` and `puzzle-bobble-2x`, but neither occurs in any install, failure, result, or screenshot entry in the supplied logs. For example, the first button list names only the other ten games:
  > 2026-12-19T22:03:53.330Z shortlist install buttons: putt-putt-moon, busytown-1993, msb-solar-system, msb-human-body, msb-ocean, math-blaster-6-9, dk-human-body, math-blaster-4-6, word-rescue-part-1, cosmo-cosmic-adventure-part-1

  They are therefore reported as **not reached / not in the logs**, not as passed or failed games.
