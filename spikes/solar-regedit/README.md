# solar-regedit — route (a) finished: REGEDIT.EXE shipped, Setup imported MSPAM.REG itself, the dialog is gone

Task: finish `spikes/solar-regdat/README.md` §6 step 1 — put Windows 3.1's `REGEDIT.EXE` into the guest, install
through the app, and read `C:\WINDOWS\REG.DAT` back to see whether the OLE server registers.

**Answer, all of it measured this round: YES.** The hive gained MSPAM, Kids Setup did the import by itself (no
File → Run needed), and for the first time in fifteen rounds the cold launch answers **no dialog at all** — the
title reaches its own classroom menu and a card press opens an activity. **The recipe change is SHIPPED**
(it gets vastly further than the dialog), and the level moves **C3 → C4**, not C5, for a reason measured below.

## 1. The recipe block (in `src/catalog/recipes.ts`, msb-solar-system only)

* `sources` += `{ identifier: '202507_2025', name: 'win31.zip', size: 13457929, sha1 a98f0f6d…e11,
  md5 fae0035266f1708d32705330e087eb51, role: 'extra' }`
* `build.files` += `{ source: 'win31.zip', path: 'c/WINDOWS/REGEDIT.EXE', member: 'win31/WINDOWS/REGEDIT.EXE' }`

`pnpm exec vite build` **after** the edit → `dist/assets/index-BLzi6eb4.js` contains `REGEDIT.EXE`,
`win31/WINDOWS/REGEDIT.EXE` and `202507_2025` (one line each, `grep -o` counts 1). That was the last round's trap.

Production server: `node server/serve.mjs --port 8764 --dir dist`. Profile `~/.cache/rl-work/solar-regedit/p-solar`
(fresh). Driver: `spikes/win31/app-play.mjs` (phases install / play / restart).

## 2. Install and the bundle's own central directory (the check the last round skipped)

`--phase install`: **done in 125 s**, approved. `bundle-cd.mjs` (this spike, reads only the file's last 1 MB over
OPFS and parses the EOCD/central directory) on `/games/msb-solar-system/bundle/game.jsdos`:

```
== /games/msb-solar-system/bundle/game.jsdos 145351018 bytes, entries: 319
   17164 c/WINDOWS/REG.DAT
   32336 c/WINDOWS/REGEDIT.EXE        <-- the donor member, in the built bundle, before any testing
   10197 d/MSBSOLAR/MSPAM.REG
   24606 d/MSBSOLAR/SYSTEM/OLE2.REG
    1116 d/MSBSOLAR/SYSTEM/MPLAYER.REG
      87 d/MSBSOLAR/SYSTEM/CLEANUP.REG
```

## 3. Kids Setup, crossed by clicks, unchanged by the new file

`190-setup-page1` (13 colours, mean 110.2, 20,036 B — the byte-shape of the previous round's `170`), Next →
`191-setup-page2`, Next → `192-copy`, Done → `193-after-done` (the MSPAM display test) → `194-after-test`
(**changed 63.03 %** = Program Manager). No merge prompt, no REGEDIT window, no error: Setup called the importer
silently, exactly as `SETUP.EXE`'s four `…reg / regedit.exe / open` triplets said. `Home` at the end of the run.

## 4. THE MEASUREMENT: `C:\WINDOWS\REG.DAT` is now a *written* file and it holds MSPAM

Changes ZIP (`changes.mjs`, this spike) `jsdos/saves/_opfs_games_msb-solar-system_bundle_game.jsdos.changes`:
**3,043,775 B, 56 entries**, and it contains

| entry | bytes | |
| --- | --- | --- |
| `c/WINDOWS/REG.DAT` | **20,951** | the base hive is 17,164 B — it is in the diff for the first time |
| `c/WINDOWS/SYSTEM/MSPAM.REG` | 10,197 | Setup's own copy of the disc file |
| `c/WINDOWS/SYSTEM/OLE2.REG` | 24,606 | |
| `c/WINDOWS/MPLAYER.REG` | 1,116 | |
| `c/WINDOWS/SYSTEM/CLEANUP.REG` | 87 | |

`REG.DAT` parsed (offsets as in `spikes/solar-regdat/README.md` §6 route b, which this round makes unnecessary —
the SHCC3.10 writer is no longer the next step):
magic `SHCC3.10`, nav entries **1,205** (base 999), data offset 0x25C8, data size 0x2C0F, 0x25C8+0x2C0F = 20,951 =
the file size. `strings` of the hive: `'MSPAM'` on **40** lines, `'CLSID'` ×3, and literally
`{CBE57160-031F-1069-9603-08002B36A446}`, `InprocServer`, `MSPAM.dll`, `MSPAMArena`, `MSPAMCanvas`,
`MSPAMSpriteElement`, `MSPAMGenElement`, `MSPAMActMan`, `OLE 2.0 MSPAM Arena` … — the classes MSPAM.REG declares.

So: **regedit + the .REG files is all it took**; task step 3 (drive File → Run by hand, then automate a `run=`
line) is not needed — Setup already shells the importer itself when the file exists.

## 5. Cold restart: the dialog of rounds 1–14 is GONE

Full browser-process restart (`--phase restart`, `Keep going`), no keys pressed:

| shot | when | reading |
| --- | --- | --- |
| `200-relaunch` / `201-relaunch-later` | 80 s / 120 s | 12 colours, mean 194.1, white 0.2 %, **6,595 B**, changed 0 % — Program Manager's desktop. The dialog was 6 colours / mean 59.1 / **7,655 B**; `md5sum` differs from `170-relaunch.png`. No dialog, no error, nothing |
| `202-after-enter` | after Enter | 12 colours, mean 223, white 70.8 % (10,929 B) — Program Manager's window, the Microsoft Kids group open, **Magic School Bus - Solar System** highlighted (with Kids Catalog and Bus Help) |

Second cold restart, timed (`210`–`216`): at **30 s** the guest is running the **MSPAM display test again**
(`210-boot-30`, 19 %, 34,039 B, caption "Your program is testing for optimal display performance…"); at 90 s it is
back at Program Manager (`212`); Enter → PM (`213`), Enter → **the game launches**: `214-game-20` 72 colours /
mean 34.6 / 72,261 B, `215-game-60` the animated **Phoebe intro** (91,485 B, **changed 24.22 %** vs `214`), a centre
press → `216-after-click` = **the classroom main menu** (99 colours, mean 50.3, 118,614 B, changed 24.66 %) with
the QUIT tile and the row Saturn · Jupiter · Mars · Mercury · Moon · Neptune · Uranus · Earth · Solar System · Pluto
· Venus on the board.

Third cold restart (`230`–`236`): the same boot story (display test at 40/70 s, PM at 110 s, changed 90.05 %),
Enter Enter → `234-game-25` (54 colours, 47,371 B), centre press → `235-after-press` the framed classroom
(100 colours, 121,892 B, **changed 24.34 %**), then a press on the **EARTH** card → `236-earth` (121,478 B,
changed 1.01 %) whose visible difference is a **"HOT" sign** held up in the room — Earth is hot, so the press answered.

Fourth cold restart, idle measured against the click (`240`–`245`):
`242-classroom` 100 colours / 121,129 B → **IDLE 15 s, no input** → `243-idle-b` **changed 0.79 %**;
press **SOLAR SYSTEM** → `244-after-solar` a black frame (21 colours, mean 9.7, 23,481 B) **changed 29.94 %**;
25 s later `245-after-solar-later` the **classroom filling the whole screen** (95 colours, mean 159, 186,122 B)
**changed 97.38 %** — Ms. Frizzle now standing in the room.
Fifth (`260`–`264`): same, and the activity then idles at 0.34 % / 0.39 % (a centre press changed nothing visible).
Sixth (`270`–`273`, the EARTH card on a cold-launched menu): `270-menu` 47 colours / mean 56.6 / 45,561 B → 15 s idle
→ `271-menu-idle` 77 colours / 91,244 B (**changed 23.96 %** — the classroom board itself animates), press EARTH
(page 793,243) → `272-earth-20` 99 colours / 120,793 B (**24.75 %**) → `273-earth-60` the full-screen classroom with
Ms Frizzle (95 colours, mean 159, 186,989 B, **96.56 %**), then Home.

## 6. Save / restart

Home was pressed at the end of every play phase and each cold start offered **Keep going** and came back
*installed* (the changes ZIP, 3,043,237 B after the last run, still lists `c/WINDOWS/REG.DAT` **20,951 B** with
the same 40 MSPAM lines) — the hive survives every boot, as §2 of the last round predicted from `c:\iniback`
carrying no REG.DAT. The title has no save game (KB Q140768), so `saves: 'none'` stands.

## 7. Why C4 and not C5 — the one thing still between this and a child playing it

The cold-boot path is not clean yet. `c:\W31APP.BAT` restores `c:\iniback` over `c:\windows` at **every** boot, and
that erases the `[drawdib] SVGA256.DRV 640x480x8(5)=1,0,0,0` line the display test writes, so on every launch
MSBSOLAR.EXE **re-runs its ~90 s display test and then quits back to Program Manager**; the child then has to press
Enter twice (the game's item is pre-highlighted in the Microsoft Kids group, which is why Enter Enter works).
That is a real click-to-play gap, so the level is C4 (input answers, an activity opens) rather than C5.

**Next, and it is the previous round's step 2 with a new reason to expect a different answer:** put Setup's own
WIN.INI writes into `patches` on `c/INIBACK/WIN.INI` — `[drawdib] SVGA256.DRV 640x480x8(5)=1,0,0,0` above all, plus
`[mci extensions] mmm=MMMovie` and `[Microsoft Kids Catalog] CatalogNum=2 / Path=D:\kidscat\ /
ParentCD=Magic School Bus: Lost in the Solar System` (exact block in `spikes/solar-regdat/README.md` §5, which
measured it only *without* MSPAM registered) — then cold-restart and check whether the title comes up in its own
classroom with zero keys. If it does: C5. (The `[Microsoft Kids Catalog]` lines are also what Kids Catalog needs.)

## 8. Instrument notes

* `bundle-cd.mjs` / `changes.mjs` / `opfs-list.mjs` (copied into this directory) are the three readers. The lesson from the
  last round is enforced in code: read the member out of the **built bundle**, not the source zip, before believing
  a negative. Their one gotcha: the central-directory offset in the EOCD is **absolute in the file**, so a window
  read of the last N bytes starts at `N - (size - cdOff)`, and the CD of a 319-entry bundle fits in 1 MB easily.
* First cold boot of this profile died on the box's known `RuntimeError: null function` wasm flake (the app showed
  no canvas); the retry booted. Two occurrences across six boots this round, same as prior rounds.
* Audio unverified (headless Chromium).
