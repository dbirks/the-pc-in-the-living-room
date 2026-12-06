# The CI test game — which Archive.org item e2e/archive-flow.spec.ts installs

Why this file exists: `e2e/archive-flow.spec.ts` is the headline test (search → install → approve → play →
Home → full browser restart → Continue **offline**), so its game is not a detail — it decides whether the test
proves something or merely passes. The bar came straight from the task:

| # | requirement | why |
|---|---|---|
| a | legally redistributable (shareware / freeware / public domain), **evidence** | we ship the download path, not the media, but a test that installs a commercial product is a bad example |
| b | Archive emulation hints `emulator=dosbox`, `emulator_ext`, `emulator_start` | that is exactly what `src/catalog/fromArchive.ts` turns into a Recipe; no manual config |
| c | small (< 10 MB) | the spec re-installs on every run |
| d | an obvious visual change on keyboard/mouse input within seconds of boot | the test asserts pixels, not DOM ("canvas exists" is not "game runs") |
| e | ideally writes a file we can observe after the restart | that is the point of the persistence half of the test |

Everything below was **measured, not assumed**: every candidate was packed into a `.jsdos` bundle with the same
layout and `[autoexec]` semantics `src/runtime/jsdos-builder.ts` produces (entries under `c/`, `mount c c`,
start lines split on `/`), served from our own origin and run in js-dos 8.5.4 (`backend: dosbox`,
`renderBackend: canvas`, `workerThread: true`, `kiosk: true`, `opfsRoot: jsdos`) in headless Chromium. For each
game: `ci.getRunningProgram()` to prove the guest really booted, `ci.screenshot()` before/after each key
(the numbers below are the % of pixels that changed, per-key and vs. the boot frame), and
`props.save()` + `props.getLocalChanges(<bundle url>.changes)` to see **what the guest wrote**. Screenshots were
converted back to PNG and looked at by eye.

## Shortlist

### 1. `msdos_MICEMEN_shareware` — *Mice Men v1.1*, Soleau Software (1992) — **chosen**

* File the installer downloads: `MICEMEN.zip` — 103 743 bytes, `sha1 a0fd76aafd1c005e009b3858c03f0c466dadc596`,
  `md5 6afc88889918d6d9083c6494d09755c3` (the whole item is 2.24 MB; most of it is Archive's own screenshots).
  https://archive.org/metadata/msdos_MICEMEN_shareware
* Hints: `emulator=dosbox`, `emulator_ext=zip`, `emulator_start=MICEMEN/MICEMEN.EXE`, no `dosbox_drive_d`
  → plain DOS, one mount, and the start string exercises the `cd <subfolder>` path of `startLines()`.
* **(a) licence, inside the archive** — `MICEMEN/MICEMEN.DOC`, section "SOLEAU SOFTWARE / REGISTRATION":
  > "This Mice Men game is distributed as Shareware. A registration fee of $12.00 is requested if you find this
  > game is a worthy addition to your game collection."
  Shareware *is* the author's grant to copy and pass on the unmodified package — the same statement appears in
  `SOLSOFT.DOC`/`MICE_REG.DOC`. The item sits in Archive's own `softwarelibrary_msdos_shareware` collection
  (uploader `softwarelibrary@textfiles.com`), and `https://dosgames.com/game/mice-men/` lists it as
  "License: Shareware ($12) … For Kids: Yes".
* **(d) input → picture** (measured at 640×350 EGA inside the app, and the numbers are the reason the test
  asserts what it asserts):

  | what happens | pixels changed | of the 19 column bands, how many lit up |
  |---|---|---|
  | nothing (idle, 1.6–4 s) | 0.00–0.04 % | 0 |
  | a key that flips an intro screen | 38–72 % | 9–19 |
  | one `ArrowRight`+`ArrowDown` push, board at rest | **1.8–3.3 %** | **1** |

  Colourful and obviously alive — and the *middle* row is the trap: the biggest change on this screen is the one
  the game does by itself. A column push is small (2 % of the pixels) but unmistakably **local**: one band of
  nineteen, because that is what the child's move is. `e2e/archive-flow.spec.ts` asserts the band count as well
  as the pixel count, and `docs/testing.md` has the probe that measured this table.
* **(e) it writes** `C:\MICEMEN\MICEMEN.DFT` — the guest's own settings file (difficulty + the two user
  colours, 16 bytes measured at `" 0 \r\n 14 \r\n 8 \r\n"`). It is **not** in `MICEMEN.zip`, so finding it in
  js-dos' changes ZIP is proof that the guest wrote to the emulated disk, and finding it *byte-identical* after
  the browser has been closed and reopened offline is the persistence proof. Measured: the changes ZIP is 332
  bytes and this is its only entry.
* Controls (from `MICEMEN.DOC`): `H`/`M`/`E` difficulty, ←/→ pick a column, ↑/↓ push/pull it, `N` new game,
  `S` sound, `C` colours, `L`oad/`S`ave, `Q`uit. **ESC is not "pause"** — so the test never presses ESC inside
  this game (PlayScreen catches ESC before the guest does, but the fixture would quit).
* **Getting to a playable board is the awkward part, and it is worth knowing before choosing this item:**
  - Three screens of intro (Soleau logo → the typing "THE MICE MEN" title → the shareware notice) advance on a
    key *or* on their own timer, and DOSBox buffers keystrokes, so a difficulty key typed early is eaten by a
    screen flip instead of starting the game. The prompt is found by looking for it — a bright, motionless
    picture — not by counting keys.
  - The prompt reads `LEVEL OF DIFFICULTY: <H>ARD <M>EDIUM <E>ASY` with the chosen letter highlighted, and the
    letter *both selects and confirms*: no Enter. Pressing a letter only re-randomises the demo board.
  - **js-dos stops hearing the keyboard when its overlay goes away.** Nine keys in a row changed exactly
    0.00 % of the picture; one click on the canvas and one key started a game. The test taps the canvas before
    every measured key. Whether that focus loss is intended is a runtime question
    (`src/runtime/jsdos.ts` calls `canvas.focus()` when the emulator starts, which is before the overlay is
    gone); for the fixture it is simply a rule the test follows.
  - After a push the red mice answer within a few seconds, which is why the calm screenshots come *before* the
    keys and the pixel comparison is taken ~1.4 s after them.
* For a children's library this is the right kind of game: a turn-based cheese-and-mice puzzle, no violence.

### 2. `msdos_DIGGER_shareware` — *Digger v1.1*, Harald Winkler (1992) — the runner-up

* `DIGGER.zip` — 45 KB, `sha1 3d9b0fc1eade2eb3551bbc205020322fbe6ad198`; hints `dosbox`/`zip`/`DIGGER/DIGGER.EXE`.
* Best licence text of the lot — `DIGGER/INFO.TXT`: *"Das Spiel DIGGER wird nach dem Shareware-Konzept vertrieben …
  Sie dürfen das Programm ausgiebig testen, frei kopieren und an Freunde und Bekannte weitergeben"*
  (you may test it extensively, copy it freely and give it to friends — as long as nothing is modified).
* Great visual response: 640×480 VGA, ~65–67 % of the screen changes when a level starts and arrows dig.
* Rejected on (e): the changes ZIP held only the `DIGGER/` **directory** entry — the demo writes no file, so the
  persistence half of the test would have nothing to assert. Secondary risks: German-only UI, and the docs warn
  the intro/menu can hang on joystick detection unless started with `NoJoystick` (`JOYTEST.EXE` ships with it).

### 3. `msdos_SCORCH15_shareware` — *Scorched Earth 1.5*, Wendell Hicken (1995)

* `SCORCH15.zip` — 648 KB, `sha1 93aadfab7dded83ceab15991caf1b0f0ebcbf23b`; hints `dosbox`/`zip`/`SCORCH.EXE`.
* Licence: `README`/`FILE_ID.DIZ` ("Shareware by Wendell Hicken"), `SCORCH.DOC` lists the files it distributes.
* Boots (720×480), but the first screen is a GUI menu driven with the **mouse** (14.7 % change on ENTER), and it
  only writes `SCORCH.CFG` when you press *Save Changes* (and `SCORCH.MKT` when the market option is on) — so
  both (d) and (e) need scripted mouse clicks on a 1995 GUI. It is also an artillery war game: a poor look for a
  library for 7-year-olds.

Probed and rejected outright: `msdos_LUNARL_shareware` (writes `LUNAR2.INI`, but mouse-centric and only ~2–3 %
pixel change), `msdos__1KROZ_shareware` (100 % change on a key, but no file written and no licence text inside),
`msdos_DDAVEVGA_shareware` (47 % change, no file, no licence text inside the zip),
`msdos_TTREKV10_shareware` (typing tutor, no file), `msdos_HEXXAGON_shareware` (an explicit
"may be freely distributed" `LICENSE.DOC`, but mouse-only).

## Decision

**`msdos_MICEMEN_shareware` / `MICEMEN.zip`** in `e2e/archive-flow.spec.ts`. It is the only candidate that
satisfies (a)–(e) at once: in-archive licence text, a 104 KB download, an input response that is *localised*
enough to be distinguishable from the game's own animation (one column band of nineteen), and a guest file
(`MICEMEN.DFT`) that js-dos records in its changes ZIP.

### Honest limit of (e), and how the test compensates

`MICEMEN.DFT` holds the difficulty and two colour indices, and Mice Men rewrites it with the same content on
every boot; `MICEMEN.DOC` also states *"Each game board will be different, so no two games will ever be the
same"*. So **no screenshot of a game screen can prove the save came back** for this title — the board is random
by design. The test therefore proves persistence in the two ways that *are* observable, and says so in its names:

1. **Byte-for-byte**: read js-dos' own OPFS changes file (`jsdos/saves/_opfs_games_…_game.jsdos.changes`) in the
   offline session *before* anything is played, and require it to be identical to the blob captured after Home
   in session 1 — and to contain the entry `c/MICEMEN/MICEMEN.DFT`. Nothing can rewrite that file before that
   read, so it survived the full browser restart with the network cut.
2. **Our own pipeline**: the Dexie `saves` row exists after the restart and `/opfs/saves/<gameId>/<createdAt>.bin`
   is served by the service worker from OPFS (this also asserts the SW's OPFS route works offline).

Plus the behaviour the child actually sees: the shelf still lists the game, the tile offers **"Keep going"**
(which needs a real save record), the guest boots offline and still answers the keyboard the same way — 1.8–3.3 %
of the pixels, in one of the 19 column bands, from a picture that was measured at rest.

## Reproducing the probe

```sh
# candidate metadata + the licence text inside the game zip
curl -s https://archive.org/metadata/msdos_MICEMEN_shareware | jq '.metadata | {emulator,emulator_ext,emulator_start}'
curl -sL -o /tmp/MICEMEN.zip https://archive.org/download/msdos_MICEMEN_shareware/MICEMEN.zip
sha1sum /tmp/MICEMEN.zip        # a0fd76aafd1c005e009b3858c03f0c466dadc596
unzip -p /tmp/MICEMEN.zip MICEMEN/MICEMEN.DOC | grep -A2 Shareware
# search the way the app does (raw Archive query, sorted by downloads)
curl -s --get 'https://archive.org/advancedsearch.php' --data-urlencode \
  'q=msdos_MICEMEN_shareware AND "Mice Men"' --data-urlencode 'fl[]=identifier' --data-urlencode 'fl[]=title' \
  --data-urlencode 'rows=10' --data-urlencode 'output=json'
```

The numbers in this file were re-measured through the running app; `docs/testing.md` carries the probe that
reproduces them against a profile the test left behind. An earlier round of triage used a throwaway raw-js-dos
harness (bundle built to the jsdos-builder layout, js-dos
served from `public/vendor/js-dos`, trusted `page.keyboard` presses, `ci.screenshot()` diffed, `props.save()` +
`props.getLocalChanges()` dumped). It is not committed: `e2e/archive-flow.spec.ts` runs the same checks through
the real app, which is the thing we want to keep working.

## Sources read

* https://archive.org/metadata/msdos_MICEMEN_shareware , `…/advancedsearch.php` (raw-query behaviour)
* https://archive.org/download/msdos_MICEMEN_shareware/MICEMEN.zip → `MICEMEN/MICEMEN.DOC`, `SOLSOFT.DOC`,
  `MICE_REG.DOC`, `FILE_ID.DIZ` (licence + controls)
* https://archive.org/details/msdos_DIGGER_shareware (`INFO.TXT`), https://archive.org/details/msdos_SCORCH15_shareware
  (`README`, `SCORCH.DOC`), https://archive.org/details/msdos_HEXXAGON_shareware (`LICENSE.DOC`)
* https://dosgames.com/game/mice-men/ (license line, "For Kids: Yes", 640×350)
* `docs/adr/0001-runtime-jsdos.md` for the verified js-dos API used in the probe.
