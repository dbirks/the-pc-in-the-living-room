# ocean-c5 — Ocean from its title to a diver's licence and a saved game

Task: take the shipped `msb-ocean` recipe from "title art behind a modal audio dialog" to a
diver's licence that survives a browser restart, or record precisely where it stops.

**Result: it stops at the game's own SAVE button. C4 held.** The cold launch is now a measured
two-Enter path into the beach hub and one click onto the diver's licence, the licence was filled
in completely (name `zoe`, age `8`, a new face — `505-oc-saved.png`), and pressing its SAVE
changed 0.07 % of the picture, left the LOAD padlock drawn, and wrote nothing that looks like a
player record. No new bundle was shipped, so the recipe line is unchanged.

## 1. The run (production build, `node server/serve.mjs --port 8772 --dir dist`)

Fresh profile `~/.cache/rl-work/ocean-c5/p-ocean`, driver `spikes/ocean-c5/run.mjs` (a copy of
`spikes/c5-sweep/run.mjs`), every phase bounded by `--timeout`, `df /home` 6.4 GB free before the
install. Screens `docs/screenshots/msb-ocean/400…506`.

| leg | result |
| --- | --- |
| install | 203 s, the data-only ISO digest-checked, approved to the shelf, 0 traps |
| Kids Setup, first boot | crossed with **two page-pixel clicks** at (893,631) — `400→401` moved 2.07 %, the copy ran (`402`, 114,981 B, 122 colours), the bundled Video-for-Windows installer died as ever, Kids Setup finished into Program Manager (`406`, changed 68.72 %). 4 Enters, 2 clicks. Home persisted it: changes ZIP 6,231,146 B / 128 entries |
| **cold launch** (process closed → reopened → tile → `Keep going`) | 100 s later the desktop holds the disc's own `CD Audio Error 26 — The specified parameter is out of range for the specified command` dialog over the game's program icon (`450-oc-cold`); **Enter 1** dismisses it (13.52 %) and the game is left minimised; **Enter 2** — Program Manager's default action on the still-selected desktop icon — turns **83.03 %** of the picture and the **beach hub** is on screen (`481-oc-hub`, 186 colours / mean 141 / 264,678 B). Idle over the 180 s before that second Enter: 0.00 % |
| into the licence | one click at guest (269,225) → page (555,375), the bus on the dunes: **82.99 %** turned and the diver's licence screen is up (`482-oc-licence`, 125 colours / 137,491 B) |
| filling it in | the NAME box took the keystrokes (`474`: `zoe` painted in the box, changed 2.22 %); `Tab` then `8` put the age in its own box (`505`: NAME `zoe`, AGE `8`); the Face button changed the portrait |
| **the game's own SAVE** | clicked at page (833,617): **0.07 %** of the picture moved, the LOAD button keeps its padlock, and the changes ZIP after Home is 6,250,041 B / 130 entries whose only news is `c/WINDOWS/REG.DAT` + `c/WINDOWS/MSACM.INI` — no `bd#####.PAG` anywhere, and the six `BD323xx` files the disc installs are still 500 B + 10 B, byte-for-byte the sizes they had before the licence was touched |
| LOAD / Quit | LOAD at (720,617) answered 0.1 %; the pink EXIT at (290,88) answered 0.07 % — with nothing saved there is no Quit → Save Game card to reach, so the save never got a slot to refuse in the first place |
| traps | 1 in 6 sessions (`RuntimeError: null function` once, at the boot of the first restart attempt); the five phases that booted Windows all reached the desktop |

So the C9 real-hardware report reproduces exactly: a diver can be *created* and cannot be
*placed*, and the padlock on LOAD is the game saying the same thing.

## 2. The CD-audio question, measured and not

* Strings, read off the disc over HTTP Range only (`probe-disc.mjs`, `pull.mjs`): MSBSEA.EXE
  carries `CD Audio Error %ld`, `CD Audio MCI driver not installed or there is no CD present in
  your CD-ROM drive.`, `No CD Audio device found.`, and — new this round —
  `BAND.INI`, `syscaps` and `minimize`; SETUP.EXE carries the writers `syscaps=%d`, `pid=%s`,
  `minimize=1`, `minimize` and `C:\MSKids\MSBOcean\System\band.ini`. So the capability flags and
  the start-minimised flag are band.ini keys that **Setup owns**, and `minimize=1` is why a cold
  launch leaves the game as a desktop icon.
* The installed `c/MSKIDS/MSBOCEAN/SYSTEM/BAND.INI` (read out of the changes ZIP with
  `--phase member`, 176 B) is `[init] main=… user=… syscaps=2 minimize=1` +
  `[info] pid=36506-442-0025052`; the disc's own `MSBOCEAN/BAND.IN_` (178 B) says the same with
  `pid=36506-442-1234567`, so Setup copied the template and rewrote only the product id.
  **`syscaps` was not recomputed to reflect a drive with no audio tracks** — the value that says
  "this machine has CD audio" is the one the disc shipped, and it is the strongest remaining
  lever: a `writes` template plus `copy /y` in `c\W31GO.BAT` before the game starts is the cheap
  next experiment (`syscaps=0`), and unlike the cue disc it costs no bytes.
* `Does removing CDAudio=mcicda.drv from [mci] make it fall back silently` — **not measured**:
  it needs a rebuilt bundle, and one rebuild + re-crossed wizard + cold launch would not fit in
  the time left after the licence legs. Recorded as the second thing to try, in this order after
  `syscaps`.
* What the dialog costs is now bounded: it is NOT what stops play (two Enters and one click get a
  child to the licence), it is what stops *saving*.

## 3. Why nothing shipped

The recipe change would have to buy a save. The licence was completed and the SAVE button did
nothing, so no `syscaps`/`[mci]` guess could be *proved* to help inside this budget, and shipping
an unmeasured build change is what the rules forbid. The shipped disc stays the data-only ISO;
`compat.level` stays C4; the summary line changed only to say the second Enter is needed.

## 4. Files

`run.mjs` (driver copy), `steps/setup.json`, `steps/cold-into-game.json`, `steps/cold2…cold5.json`,
`steps/hub1.json`, `steps/licence.json`, `steps/licence2.json`, `steps/licence3.json`,
`steps/utility.json`, `probe-disc.mjs`, `pull.mjs`, `box.mjs` (a shot's picture box + aspect → the
guest mode, which is how the 640×320-art-on-a-640×480-desktop mapping was pinned down).
