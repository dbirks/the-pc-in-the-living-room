# c5-sweep — DK Human Body, MSB Ocean, Math Blaster 6–9 pushed at the save/restart leg

2026-12-08. One job: take the three Windows 3.1 titles that sit at C4 up the C-scale **where the
evidence allows**, through the app on a production build, one title at a time, with the browser
*process* closed and reopened between the legs (that boundary is the whole point of C5).

Result: **Math Blaster 6–9 C4 → C5** (its player record ZOE came back through `Keep going` and the
game answered a click afterwards). **DK holds C4** — the launch chord is finally measured and BODY.EXE
starts by itself, but it quits on its own sound-decompression check. **Ocean holds C4** — its own title
art now paints on a cold launch (one key, 82.66 % of the picture), but the audio-error dialog stays
modal, so no licence and no own SAVE. Details in `research/compatibility/*.json`.

## Driver

`run.mjs` = `spikes/win31-editions2/run.mjs` (biggest-canvas aim, `Stop playing?` dismissal before
every step, OPFS changes-zip reader) plus what this round needed:

| addition | why |
| --- | --- |
| `--timeout` (default 6 min, screenshot + non-zero exit) | an unattended `save-status` phase sat at **0 % CPU for 19 minutes** this morning and the orchestrator had to kill it. Every phase is bounded now. |
| timed shots (`shot 303-mb-zoe@313s`) | from `spikes/solar-zerokey/app-timed.mjs`: seconds since the tile tap is the number a parent waits. |
| `--phase member --want c/windows/system.ini` | range-pulls ONE member of the guest-tree zip out of OPFS (no browser boot, no 82 MB base64). |
| `--phase save-status` | the app's Dexie `saves` rows + `games` statuses + the js-dos save files, read without launching an emulator; both reads race a 25 s timeout (an IndexedDB open can block forever against the app's own connection). |
| `{"box": "shot"}` step | the picture box as the bounding rectangle of the **non-black** pixels, with `guest: [720,400]` for modes that are not 640×480. The blue-gradient guess is fooled by artwork that is itself blue — Kids Setup's page is all blue. |
| `--keep-profile` + resuming `Try again` | an Archive relay 502 interrupted a 283 MB download; the app's own resume keeps the bytes it has, so the phase presses it instead of failing. |
| `grantPermissions(['persistent-storage'])` + `navigator.storage.persist()` logged at install | it does **not** work: Chromium answers `Unknown permission: persistent` and persist() stays false. Recorded because OPFS eviction ate this round's first DK install (profile 646 MB → 102 MB). |

`steps/*.json` are the per-title scripts; screenshot numbers follow the step numbers.

## Run

```bash
pnpm build && node server/serve.mjs --port 8768 --dir dist      # pid in ~/.cache/rl-work/c5-sweep/serve.pid
P=~/.cache/rl-work/c5-sweep
node spikes/c5-sweep/run.mjs --game math-blaster-6-9 --phase install  --timeout 420000 --base http://127.0.0.1:8768 --profile $P/math-blaster-6-9 --shots docs/screenshots/math-blaster-6-9
node spikes/c5-sweep/run.mjs --game math-blaster-6-9 --phase play    --steps spikes/c5-sweep/steps/mb69-zoe.json     …
node spikes/c5-sweep/run.mjs --game math-blaster-6-9 --phase save-status …                                          # Dexie rows, no emulator
node spikes/c5-sweep/run.mjs --game math-blaster-6-9 --phase restart --steps spikes/c5-sweep/steps/mb69-restart.json …
```

Phases are separate processes on purpose: a phase boundary *is* the browser restart.

## The four things worth carrying forward

1. **DK's blocker is the boot's INI restore, not the working directory.** `c:\W31APP.BAT`'s
   `copy c:\iniback\*.* c:\windows\` runs before every Windows boot and erases the ADPCM registration
   the disc's setup wrote, so a cold-started BODY.EXE paints 'The sound decompression software has not
   been installed properly… will now terminate' and quits. The files it wants (MSACM.DRV 25,952 B,
   MSADPCM.ACM 23,808 B) are in the guest tree. The fix has a working precedent — msb-solar-system ships
   Setup's INI writes in `build.patches` (`spikes/solar-zerokey`) — and the lines to ship are readable
   with `--phase member` from the changes ZIP of the session that ran the setup.
2. **DK's vendor wizard crosses with five `Enter` presses and no clicks at all.** Two rounds were lost to
   aiming clicks at it.
3. **Ocean's Kids Setup needs clicks, not keys** — its own page says 'To go on, click Continue'; six
   Enters measured 0.00 %, one click moved 2.05 % and the copy ran. And its cold launch now reaches the
   disc's own title card 90 s after `Keep going` on one Enter (82.66 %), which is the C4 claim re-measured
   rather than inherited.
4. **ADR 0022 works on the title it was written for**: Math Blaster 6–9's 82 MB filesystem diff now
   produces a `native` marker row, the shelf offers `Keep going`, and the player record is there on the
   other side. What is NOT hands-free is the Atlas launcher — 6 keys/6 clicks to open `megamb.bap`.
5. **`--phase changes` answered a question this file has carried since July.** Listing the guest tree before
   and after a created-and-played player (81 entries → 86, nothing removed) shows the record as three plain
   files — `c/MATH1/ZOE4F.DAT` 1,268 B, `c/MATH1/RKEEPER.INI` 53 B, `c/MATH1/INFOAD.DAT` 2 B — plus a rewritten
   `REG.DAT`/`MSACM.INI`. RealKeeper keeps per-child progress next to the payload, not in a hidden hive, so a
   filesystem snapshot is sufficient to carry it; the app's `native` row is only the signpost that makes
   `Keep going` show up. The same phase, pointed at the other title, is how DK's post-setup `SYSTEM.INI`
   should be read before anyone writes its `build.patches`.

## Files

| file | what it does |
| --- | --- |
| `run.mjs` | install / play / restart / home / changes / member / save-status / idle / keys, against `--base http://127.0.0.1:8768` |
| `steps/*.json` | one script per experiment; the shot numbers in `docs/screenshots/<game>/` follow the step numbers |

## The incident that shaped the driver

A `save-status` phase with no bound on it hung for **19 minutes at 0 % CPU** (Playwright's own
`page.evaluate` on an IndexedDB connection the app already holds), and the orchestrator killed it. Every phase
now takes `--timeout` (default 6 min): the watchdog screenshots, writes `WATCHDOG:` into `result-<phase>.json`
and exits non-zero, and the Dexie/OPFS reads race 25 s inside the page. That is also why `changesFromOpfs` now
returns a string on failure instead of throwing — one blocked read must not cost a phase.


* No DK/Ocean `build.patches` fix: a recipe change means re-downloading 270–285 MB and re-driving a
  wizard, and an unmeasured build change is exactly what the rules forbid. The named lines to ship are
  in the compat JSONs.
* No Ocean licence/SAVE: gated by the modal `CD Audio Error 26` (and, per the C9 real-hardware report,
  by the missing Redbook tracks themselves). The redump cue/bin that closes that gate was deleted to hold
  the disk floor and is not to be downloaded twice.
* Audio, everywhere: still unverified (headless Chromium, no output tap).
