# Shortlist walk report — round 5, 2026-12-20

## How it was run

- `scripts/walk/shortlist-walk.mjs` drove the app through Playwright. `run.log` records `first-run setup` at `2026-12-20T07:40:07.278Z` and again at `2026-12-20T08:24:39.694Z` in the fresh-profile resume, so this was a fresh-profile run.
- Build: `git archive HEAD` at the walk's start (07:40 UTC = 02:40 local), which was `b7984da`; its app code is that of `7b4d0eb` (only docs changed after it). The `HEAD:` line in the worker's `REPORT.md` (a 64-character value naming `ceef971`) was written at the end of the run and does not describe the build; `ceef971` (Joliet long names on Windows 95 discs) was committed at 03:55 local, after the walk began. `pnpm -s build` completed with `BUILD_EXIT=0`; the build was served with `node server/serve.mjs --port 8862` (server PID 1338603).
- All timestamps below are UTC, copied from `run.log`. The walk ran from `2026-12-20T07:40:07.278Z` to `2026-12-20T09:01:12.558Z`, in segments separated by disk-floor stops and a manual stop during Ocean (see below).
- The table covers the 12 Shortlist rows from the 2026-12-19 report. Titles and compat levels are carried over from that report. The install-button list in `run.log` names 11 games; `dk-my-amazing-human-body` is in the script's `SKIP` set and was not offered.
- Install seconds and sizes come from the `installed <id> <s> <MB>` lines. Each game that installed had one install attempt and zero logged install retries. Kept screenshots are in `~/.cache/rl-work/shortlist-walk/kept-shots/`; a selection is copied to `docs/screenshots/walk-round5/` as JPEGs. Screenshot filenames below are relative to the worker's directory.
- "What the kept shots show" uses the orchestrator's readings of the screenshots, not filename inference.

## Shortlist results

| ID | Title | Compat | Install attempts (UTC; seconds / MB) | Verdict and logged note | Screenshot files | What the kept shots show |
|---|---|---:|---|---|---|---|
| `putt-putt-moon` | Putt-Putt Goes to the Moon | C5 | 2026-12-20 07:40:28 — 14 s / 11 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. No pageerror, trap/relaunch or Trouble lines. | `putt-putt-moon-02-cutscene.png`<br>`putt-putt-moon-03-gameplay.png`<br>`putt-putt-moon-04-gameplay.png` | cutscene, then gameplay on the road to Fireworks Factory: in play. |
| `busytown-1993` | Richard Scarry's Busytown | C5 | 2026-12-20 07:44:07 — 53 s / 354 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. No pageerror, trap/relaunch or Trouble lines. | `busytown-1993-01-title.png`<br>`busytown-1993-02-map.png`<br>`busytown-1993-03-room.png` | title, the town map, then Doctor Diane's room ("cheek"): in play. |
| `msb-solar-system` | Magic School Bus: Solar System | C5 | not started: disk floor at 2026-12-20 07:46:51 (4,080,218,931 bytes free)<br>2026-12-20 07:53:00 — 195 s / 150 MB | No final result object in the log (the run was later terminated during Ocean); removed at 07:59:38. No pageerror, trap/relaunch or Trouble lines. | `msb-solar-system-03-classroom.png`<br>`msb-solar-system-04-classroom.png` | the title, then the classroom: past the title. |
| `msb-human-body` | Magic School Bus: Human Body | C5 | 2026-12-20 08:03:17 — 216 s / 191 MB | No final result object in the log (the run was later terminated during Ocean); removed at 08:13:45. One pageerror (see below); no Trouble line. | `msb-human-body-03-classroom.png`<br>`msb-human-body-04-classroom.png` | the red title frame with the bus, then the classroom: past the title. |
| `msb-ocean` | Magic School Bus: Ocean | C5 | 2026-12-20 08:15:36 — 108 s / 269 MB | No final result and no removal line: the walk was stopped manually during Ocean when the disk fell below the brief's limit. Two pageerrors (see below). A separate cleanup browser subsequently removed the Ocean library row. | `msb-ocean-01-loading.png` | only "Getting your game ready…" (the run was stopped by the disk floor during Ocean): NOT walked by the script this round. Re-tested by hand on `ceef971`: walked (see below). |
| `math-blaster-6-9` | Math Blaster Ages 6-9 | C5 | 2026-12-20 08:26:18 — 92 s / 181 MB | **stuck at trouble screen** — JSON verdict `stuck at trouble screen`, `trouble: true`; removed. Three pageerrors (see below). No relaunch line was logged. | `math-blaster-6-9-01-trouble.png` | Trouble, then the shelf. |
| `dk-human-body` | The Ultimate Human Body | C5 | 2026-12-20 08:33:16 — 311 s / 273 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. One pageerror during setup (see below); no Trouble line. | `dk-human-body-02-title-menu.png`<br>`dk-human-body-03-body-systems.png` | title menu, then the Body Systems page: in play. |
| `math-blaster-4-6` | Math Blaster for 1st Grade | C5 | 2026-12-20 08:44:11 — 272 s / 292 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. One pageerror (see below). The kept shots do not show the game past its title (see below). | `math-blaster-4-6-04-setup.png`<br>`math-blaster-4-6-05-name-screen.png` | both kept shots are the game's own Setup Welcome page — the script's setup clicks did not advance it, so this walk does NOT show it past its title (same as the 2026-12-19 walk's kept shot). Re-tested by hand on `ceef971`: walked (see below). |
| `word-rescue-part-1` | Word Rescue | C4 | not started: disk floor at 2026-12-20 08:53:24 (4,080,218,931 bytes free)<br>2026-12-20 08:55:40 — 2 s / 0.3 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. No pageerror, trap/relaunch or Trouble lines. | `word-rescue-part-1-02-story.png`<br>`word-rescue-part-1-03-play-area.png`<br>`word-rescue-part-1-04-play-area.png` | the story, then the main menu: past the title. |
| `cosmo-cosmic-adventure-part-1` | Cosmo's Cosmic Adventure | C4 | 2026-12-20 08:58:29 — 3 s / 0.5 MB | **walked** — JSON verdict `walked`, `trouble: false`; removed. No pageerror, trap/relaunch or Trouble lines. | `cosmo-cosmic-adventure-part-1-02-gameplay.png`<br>`cosmo-cosmic-adventure-part-1-03-gameplay.png`<br>`cosmo-cosmic-adventure-part-1-04-gameplay.png` | in the first level, then the hint box: in play. |
| `dk-my-amazing-human-body` | My Amazing Human Body | C4 | not offered (in the script's `SKIP` set) | **skipped** — not offered as an install button; no install, launch, Trouble line or screenshot. | — | not walked by the script (skipped). Re-tested by hand on `ceef971`: walked (see below). |
| `puzzle-bobble-2x` | Puzzle Bobble 2X | C3 | offered, but no walk plan | **no walk plan** — the script offered the card but has no per-game plan; no install, launch, Trouble line or screenshot. | — | not walked by the script (no plan). Re-tested by hand on `ceef971`: walked (see below). |

**Summary:** 12 Shortlist rows: 6 with a final JSON verdict of `walked` (`putt-putt-moon`, `busytown-1993`, `dk-human-body`, `math-blaster-4-6`, `word-rescue-part-1`, `cosmo-cosmic-adventure-part-1`), 2 removed with shots but no final result object (`msb-solar-system`, `msb-human-body`), 1 `stuck at trouble screen` (`math-blaster-6-9`), 1 interrupted with no final result (`msb-ocean`), 1 `no walk plan` (`puzzle-bobble-2x`), and 1 skipped (`dk-my-amazing-human-body`). Ten games installed, each once; two of those installs were preceded by a disk-floor `not started` entry.

## Problems found and evidence

### Disk-floor stops and the manual Ocean stop

Two script disk-floor stops, both at the script's 4 GiB floor with `df` reporting 4,080,218,931 bytes free:

> 2026-12-20T07:46:51.779Z disk floor reached; stopping  
> 2026-12-20T08:53:24.231Z disk floor reached; stopping

The first stopped the run before `msb-solar-system`; the second stopped it before `word-rescue-part-1`. Both games were installed on resume. Separately, the run was stopped manually during Ocean (`msb-ocean`) when free space approached/below the brief's limit; Ocean was not reinstalled, avoiding a second media download, and its profile was removed after the app-level cleanup. The worker's `REPORT.md` also records `dos-counter` in the script's `SKIP` set.

### Broken repo `@playwright/test` symlink

A resume attempt failed before launching a browser:

> Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@playwright/test' imported from /home/david/dev/the-pc-in-the-living-room/scripts/walk/shortlist-walk.mjs

The worker did not edit shared source files or repair the shared symlink; it ran an exact copy of the walk script from the worker cache with a local symlink to the intact pnpm package (copied and repo script SHA-256 values matched). The brief records the cause as pnpm re-linking through a scratch copy's symlinked `node_modules`, and the repair as `pnpm install --frozen-lockfile`.

### Page errors per game

From `run.log`, in order:

- `putt-putt-moon`: none.
- `busytown-1993`: none.
- `msb-solar-system`: none.
- `msb-human-body`: `2026-12-20T08:11:18.842Z pageerror RuntimeError: unreachable`.
- `msb-ocean`: `2026-12-20T08:20:08.251Z pageerror RuntimeError: unreachable`, then `2026-12-20T08:20:31.757Z pageerror RuntimeError: null function`. No Trouble line and no later scheduled shot.
- `math-blaster-6-9`: `2026-12-20T08:26:31.188Z pageerror RuntimeError: unreachable`, `2026-12-20T08:26:48.764Z pageerror RuntimeError: unreachable`, `2026-12-20T08:27:10.112Z pageerror RuntimeError: null function`, then `2026-12-20T08:27:59.400Z trouble screen; stopping timeline`. No relaunch line was logged, so this report does not state how many relaunches happened. Known context (ADR 0038): DOSBox-X's own `null function` trap; measured 1 of 10 launches ends on Trouble after two relaunches.
- `dk-human-body`: `2026-12-20T08:33:29.568Z pageerror RuntimeError: unreachable` during setup.
- `math-blaster-4-6`: `2026-12-20T08:49:55.203Z pageerror RuntimeError: null function`.
- `word-rescue-part-1`: none.
- `cosmo-cosmic-adventure-part-1`: none.
- `puzzle-bobble-2x` and `dk-my-amazing-human-body`: none — neither was installed.

### Math Blaster 4-6: `walked` JSON, Setup Welcome shots

`math-blaster-4-6` has a final JSON verdict of `walked` with `trouble: false`, but both kept shots are the game's own Setup Welcome page; the script's setup clicks did not advance it. This walk therefore does not show it past its title, the same as the 2026-12-19 walk's kept shot. The hand re-test below shows the wizard works with real clicks; the script's click positions were wrong.

### Cleanup

Final cleanup, per the worker's `REPORT.md`: stopped only server PID 1338603, deleted the profile and the archived `src` (including `src/dist`), and retained `kept-shots`, `run.log`, and the worker's report. The Ocean library row was removed by a separate cleanup browser after the manual stop.

## Re-tested by hand on `ceef971` (same harness profile, fresh installs, screenshots read)

The four Shortlist rows the script did not carry past their titles were installed through Add games ▸ Shortlist on a
build of `ceef971` (which also gives every Windows 95 disc its Joliet long names on D:, ADR 0039) and played from the shelf.
Shots: `docs/screenshots/walk-round5/`.

| ID | Install | What happened | Shots |
|---|---|---|---|
| `math-blaster-4-6` | 255 s | First launch: the game's InstallShield Welcome; Next, Next (C:\MB4_6), No to registration, No to Acrobat, OK to "Setup is complete … restart Windows" (all by clicks); Windows 3.1 restarted to Program Manager. Home ▸ Back to my games, tap the tile, "Keep going": the Math Blaster title, then the BlasterPal name screen. **Past the title.** | `math-blaster-4-6-01..09.jpg` |
| `msb-ocean` | 259 s | First launch: Microsoft Kids Setup (Liz); Continue, Continue; "install Video For Windows" OK; the bundled Video for Windows Setup answered "Setup Unexpectedly Failed" (known, research/compatibility/msb-ocean.json); Program Manager with the Microsoft Kids group. Relaunch: desktop, the known "CD Audio Error 26", OK, OK: the beach with the class and the bus. **Past the title.** | `msb-ocean-01..08.jpg` |
| `dk-my-amazing-human-body` | 420 s | Title ("Click here to start"), Contents, Take me apart opens the name prompt, OK closes it (IRQ 7, ADR 0037), Take me apart again: the body-parts board with Beat the bomb, Make a picture, Put me together. **Past the title.** | `dk-my-amazing-human-body-01..05.jpg` |
| `puzzle-bobble-2x` | 760 s | Attract mode, the play instructions, the high-score table, then P1 Stage 1 with the arrow keys and Space. **Past the title.** | `puzzle-bobble-2x-01..04.jpg` |

`math-blaster-6-9` is not re-tested here: its Trouble screen is DOSBox-X's own trap, measured on 2026-12-20 at 1 launch in
10 ending on Trouble after ADR 0038's two relaunches (docs/research/mb69-trap-core.md). It stays a known issue.

**Result on the current build:** 11 of 12 Shortlist rows were seen past their titles this round (7 by the script, 4 by
hand). Math Blaster 6-9 ended on Trouble in its one script launch; its measured rate says that happens about one launch
in ten.
