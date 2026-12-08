# ocean-progress-save — Ocean's SAVE was never locked for lack of progress: the licence form had to be committed (Tab + Enter)

**Answer: the diver's-licence SAVE works, it writes real player records, and they survive a full browser
restart — so `msb-ocean` is C5.** No playing was required first (the task's hypothesis is disproved: it fired on a
fresh install whose only play was one click on the sea). What no earlier round did was **commit the licence form**:
NAME, **Tab**, AGE, **Enter** — and only then SAVE, which opens the slot boxes KB Q140768 documents. Four rounds
pressed SAVE on a form they had typed into but never committed, and every one of those presses moved 0.06–0.10 % of
the picture, which is exactly the 19×19 guest pointer's own pixels: no answer at all.

## 1. The documented save route (read before clicking)

* **KB Q140768** (`https://jeffpar.github.io/kbarchive/kb/140/Q140768`, also
  `https://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC/KB/en-us/140/768.HTM`) — *MSB: Game in Progress Is Not
  Saved*, for Ocean: “In the front of the bus, click **Quit**, and then click **Save Game**, and click on a box to
  save the game into … -or- In the front of the bus, click **Save**, and then click on a box to save the game
  into.” “The front of the bus” is the dashboard, i.e. the diver's-licence screen with LOAD / SAVE / PRINT. So a
  save is a **box pick**, and prior rounds' “EXIT answered 0.07 %” means the first branch was never opened.
* **KB Q150414** (`…/kb/150/Q150414`) — licences are `bd#####.gvd` + `.pag` + `.str` triplets under
  `\MSKids\MSBOcean\System`; `.pag` is the licence picture, `.str` “the combined saved game and saved divers
  license”, `.gvd` the Berkeley-DB header. That is exactly the file set this round produced.
* Disc forensics over HTTP Range only (`spikes/ocean-c5/pull.mjs`): `/README.TXT` (8,590 B) documents install and
  troubleshooting only, no save section; `/MSBSEA.HLP` is compressed (0 matches for `sav`); `MSBOCEAN/MSBSEA.EX_`
  (196,864 B, 429 strings) carries the name builders `%s%d\BD%d.%s`, `%sBD%d.%s`, the free-space warners
  `There is not enough free disk space available on drive %s .`, `Your hard drive is almost full.`, `%ld KB Free`,
  and one save-relevant warning, `You might not be able to save some data when running the program.` No
  “Save Game” label string: the buttons are art.

## 2. The run (shipped recipe, no recipe change)

`pnpm build` not re-run: `dist/` (Dec 8 16:22) is HEAD's src (HEAD changed research/docs only), served by
`node server/serve.mjs --port 8783 --dir dist`, profile `~/.cache/rl-work/ocean-progress-save/p1`, driver
`spikes/ocean-progress-save/drive.mjs` (copied from ocean-cue-save's inbox runner) + `run.mjs --phase install`,
`df /home` 6.3 GB before the install, `ulimit -c 0`, one profile, every leg under `timeout`.

Install 311 s (the data-only ISO, digest-checked, approved). Kids Setup crossed by two page-pixel clicks on
Continue (800→801 2.07 % with the pointer only, 802→803 **34.27 %** and the copy ran: 114,962 B / 122 colours),
the VfW notice OK'd, the disc's `Microsoft Video for Windows Setup` died as ever (805→806 11.74 %), Enter closed
it into Program Manager (807, 70.45 %). Product ID read off the wizard: **36506-442-0515901** (a fourth distinct
per-install pid). Home → changes ZIP 6,231,146 B / 128 entries, `BAND.INI` 176 B, six `BD323xx` at 500 B + 10 B,
zero `.PAG` (`guest-tree-post-setup.txt`).

## 3. Attempt table (the licence screen is 640x480 art at page left=108 top=0 scale=1.664)

| press | picture moved | files |
| --- | --- | --- |
| boot to the beach hub (leg 1: Enter at the selected icon, Error 26 over the title art, Enter) | 83.15 %, 191 colours / 267,125 B | — |
| bus → the diver's licence | 83.00 %, 125 colours / 136,488 B | — |
| NAME box click + `zoe` + Tab + `8` | 2.31 % | — |
| blue `DIVER'S LICENSE` card, once and twice | 0.07 / 0.06 % = the pointer only | — |
| SAVE, then SAVE again | 0.10 / 0.00 % | — |
| pink EXIT, Escape | 0.06 / 0 % | — |
| Face ×2 (guest and raw page pixel) | 0.08 / 0.08 % | — |
| **leg 2** bus → licence → `zoe` → Tab → `8` → **Enter** | **2.18 %** (AGE box came back empty) | — |
| click the AGE box + `8` | 0.08 % (did not paint — age is optional) | — |
| **SAVE at guest (437,372)** | **8.86 %** → three green boxes + `Click on a box to save into`, the SAVE art now an open carton, **no padlock anywhere** (`844-save-after-enter.png`) | — |
| **click box 1** | **8.98 %** → the licence form, `zoe` in NAME, LOAD and SAVE both padlock-free (`845-box1-clicked.png`) | **+5** |
| Home | — | changes ZIP **6,260,557 B / 135 entries** |
| **leg 4, fresh browser process** (Keep going → three Enters → hub 81.8 % → bus → licence 82.99 %) | licence NAME empty, **LOAD not padlocked** | — |
| **LOAD** | **9.48 %** → `Select a game to load`, box 1 = the saved face + `zoe` (`864-load.png`) | — |
| **click box 1** | **13.09 %** → the licence restored: the same bald head with pink goggles, `zoe` (`865-loaded.png`) | tree unchanged |

The five new files, exactly KB Q150414's shape:
`c/MSKIDS/MSBOCEAN/SYSTEM/BD32101.GVD` 194 · `BD32101.PAG` **9,368** · `BD32101.STR` 200 ·
`BD32201.GVD` 2 · `BD32221.GVD` 12. The six disc-shipped `BD323xx` pairs never moved; nothing under
`c/WINDOWS` moved between the post-save and post-restart dumps. Dumps in this directory.

## 4. The child path as first measured (corrected by §6 below), and what is still unproven

Child path measured that leg, later corrected in §6 to name + **Tab** + age + **Enter**: **beach → click the bus → type a name → press Enter → click SAVE → click a box**; later,
**bus → LOAD → click the box** gets the diver back, and LOAD carries no padlock from the first launch after it
exists once. Age is optional (the `8` typed after Enter never painted and the save completed).

Still not claimed: **in-game progress**. No round has entered an ocean location or completed an activity — the
beach's own hotspots answered as animation (sea click 1.21 % = a splash at the rock, plane 1.19 %), and the blue
`DIVER'S LICENSE` card and the pink `EXIT` stayed inert (0.06–0.07 %) in every press, including after the save,
so the game was never taken below the surface and `Quit → Save Game` (the KB's first branch) was never reached.
Since `.str` is “the combined saved game and saved divers license”, the next lever is a *played* save: find the
dive (the card press after LOAD? a hub hotspot with a diver loaded?) and diff the tree again — if a `.STR` grows
while playing, C5 is worth more than a name on a card. Second lever: pin down why SAVE needs the Enter (a
`TEXTEDITPROC` commit?) so the recipe can script it as `launchSteps` rather than depend on a child pressing
Enter; and re-test whether SAVE ever answers without it. Traps this round: 1 wasm abort in 5 browser launches
(`RuntimeError: null function` 9 s after the tile tap, the app's own Trouble card, retry booted).

## 5. Files

`drive.mjs` (ocean-cue-save's inbox runner, unchanged but run with `--base http://127.0.0.1:8783
--timeout 2700000 --life 2400000`), `run.mjs` (install + phases), `inbox.sh` (append commands),
`guest-tree-post-setup.txt` · `guest-tree-post-save-box1.txt` · `guest-tree-post-restart-load.txt`
(the three js-dos changes-ZIP listings this round read out of OPFS), and this README. Screens:
`docs/screenshots/msb-ocean/810…865` (first pass; its `864`/`865` were lost with the scratch dir) and
`870…874` / `880…890` / `900…907` (the confirmation run, §6 — all copied out of scratch by `keep.sh` after every
leg and listed with `ls` before reporting). The load-bearing four that are IN the repo: `889-save-try4.png`
(the box row), `890-box1-saved.png` (padlock gone), `903-load-picker.png` (zoe offered after the browser process
was closed and reopened), `904-loaded.png` (the licence restored) — plus `906-exit-after-load.png` for the cockpit.
`guest-tree-874-post-setup.txt` · `guest-tree-890-post-save.txt` · `guest-tree-907-post-restart-load.txt`
are the three changes-ZIP listings this run read out of OPFS.

## 6. The confirmation run (2026-12-08, hours later) — the C5 pictures are in the repo now

The orchestrator's gap: the first pass wrote its shots into the scratch dir and deleted them with it, so `864`/`865`
survived only as log lines. Redone end to end on a **fresh profile** (`p2`), same shipped recipe, same
`node server/serve.mjs --port 8783 --dir dist`, every shot copied into `docs/screenshots/msb-ocean/` by
`spikes/ocean-progress-save/keep.sh` after each leg (verified with `ls` before reporting):

| shot | what it is | diff |
| --- | --- | --- |
| `870-setup1` / `871-pointer` / `872-copy` | Kids Setup page 1, the first Continue press (pointer only, 2.07 %), the copy running (114,969 B / 122 colours) | 34.27 % |
| `873-vfw` / `874-program-manager` | the disc's Video-for-Windows installer, then Program Manager; Home → changes ZIP 6,745,133 B / 148 entries | 61.62 / 70 % |
| `880-boot` / `881-title` | cold launch 120 s after `Keep going` (desktop, icon selected) → the beach hub, 181 colours / 262,858 B — **two** Enters this leg | — |
| `882-licence` / `883-name` | the licence, LOAD padlocked; NAME `zoe` typed | 83.00 / 2.22 % |
| `884-enter` → `885-save-boxes` | Enter alone, then SAVE: **0.08 %** — nothing | — |
| `886-save-try2` / `887-save-try3` | click the AGE box + SAVE, and type `8` + SAVE: **0 %** / **0.05 %** — nothing | — |
| `888-tab-age-enter` → **`889-save-try4`** | **Tab**, `8`, **Enter** (2.16 %), then SAVE → **8.82 %** and the three green boxes with `Click on a box to save into` | — |
| **`890-box1-saved`** | box 1 clicked: the licence with `zoe` and **no padlock on LOAD**; Home → changes ZIP 6,774,544 B / **155** entries, the delta over the post-Setup dump being exactly `BD32101.GVD` 194 + `BD32101.PAG` 9,368 + `BD32101.STR` 200 + `BD32201.GVD` 2 + `BD32221.GVD` 12 | — |
| **`903-load-picker`** | **the browser process closed and reopened**: hub (190 colours / 264,533 B) → bus → licence → LOAD → `Select a game to load`, box 1 painted as the saved head with `zoe` under it | 9.39 % |
| **`904-loaded`** | box 1 clicked, the licence form back | 13.51 % |
| `905-card-after-load` | the blue DIVER'S LICENSE card with a diver loaded: **0.07 %** — still inert | — |
| **`906-exit-after-load`** | **the pink EXIT with a diver loaded: 82.39 % → INSIDE THE BUS** — the cockpit (“the front of the bus”), QUIT/SAVE sign top right, a diver in the starboard porthole, sonar, periscope, and a monitor reading `The Sandy Beach` | — |
| `907-bus-after-load` | a second bus-coordinate press in the cockpit: 0.6 % — nothing | — |

So the gate is **Tab *and* Enter**, not Enter alone: `zoe` + Tab + `8` + Enter + SAVE opens the box row (this leg and
the leg above), while `zoe` + Enter + SAVE, and a click or a typed digit in AGE instead of the Tab, all move only the
pointer. The child path is therefore **bus → type a name → Tab → type an age → Enter → SAVE → click a box**, and later
**bus → LOAD → click the box → EXIT** to get to the cockpit. Nothing under `c/MSKIDS/MSBOCEAN/SYSTEM` grew during the
load leg except the game's own `SYSTEM/FC/` media cache (8 new `.WAV`/`.PAG` entries, +385 kB — the cockpit was
playing sound), which is cache, not progress; the player triplet stayed at 194 / 9,368 / 200 B.

What `906` adds for the next round: the KB's first branch (`Quit` → `Save Game` → a box) lives on that cockpit screen,
and it is reachable with a loaded diver. The three buttons under the monitor (red `?`, green key, blue globe) and the
`The Sandy Beach` monitor are the obvious dive hotspots, never yet pressed.
