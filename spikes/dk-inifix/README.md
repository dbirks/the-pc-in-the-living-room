# dk-inifix — DK's Ultimate Human Body survives a restart: its setup's ACM registration now ships in the bundle

Task: a cold-started `BODY.EXE` quit on its own modal *'The sound decompression software has not been
installed properly. Please run Setup and try again. This program will now terminate.'* (`c5-sweep`,
331-dk-cold-40.png). Make the registration the vendor setup writes survive
`c:\W31APP.BAT`'s every-boot `copy c:\iniback\*.* c:\windows\`, by the mechanism
`spikes/solar-zerokey` proved for msb-solar-system, and re-measure.

**Answer: shipped, and the title now opens its own main menu 31 s after `Keep going` with zero keys.
C4 → C5.**

## 1. The lines, measured out of the guest and cross-read off the disc

Stock `c/INIBACK/*` came from the recipe's own `os` source
(`~/retro-media/_research/win31_nonshell.zip`, sha1 `28a5a7af…`, the same bytes the builder packs);
the post-setup copies came out of the js-dos changes ZIP of a session that had crossed the wizard,
range-pulled from OPFS with `--phase member` — no 82 MB base64, no emulator boot.

| file | stock | after the vendor wizard | the whole difference |
| --- | --- | --- | --- |
| `c/WINDOWS/SYSTEM.INI` | 2,228 B | **2,276 B** | `[drivers] WaveMapper=msacm.drv` + a new `[MSACM]` section holding `Install=msadpcm.acm` (the file's own `mouse.drv`/`PagingFile` deltas are our pre-existing patches) |
| `c/WINDOWS/CONTROL.INI` | 3,995 B | **4,070 B** | `[drivers.desc] msacm.drv=MS Audio Compression Manager`, `[Userinstallable.drivers] WaveMapper=msacm.drv`, `[related.desc] WaveMapper=` |
| `c/WINDOWS/WIN.INI` | 4,004 B | 4,004 B | **nothing** — byte-identical, so DK writes no WIN.INI line and the recipe ships none |
| `c/WINDOWS/MSACM.INI` | absent | absent | this title never creates it, unlike math-blaster-6-9 (the sibling clue in the compat JSON does not transfer) |

The install-time check `spikes/dk-inifix/ini.test.ts` runs the builder's own `applyIniPatches` over
those stock members and asserts each line lands in its own section, CRLF:
`pnpm exec vitest run --config spikes/dk-inifix/vitest.config.ts` → **4 passed**.

Cross-read, independently of the guest: the same five lines are what the disc's own Microsoft
Setup API script writes. `DKSETUP/DKSETUP.MST`'s `SIDTHETHIRD` sub (file offset 7,001,516 in the
ISO mirror) and `DKSTP/BODY.MST`'s `CopyADPCMFiles`/`CopyADPCMIni` (7,595,905) are literally

```
CreateIniKeyValue WinDir$ + "system.ini", "drivers", "WaveMapper", "msacm.drv", cmoOverwrite
CreateIniKeyValue WinDir$ + "system.ini", "MSACM",  "Install",     "msadpcm.acm", cmoOverwrite
CreateIniKeyValue WinDir$ + "control.ini", "drivers.desc",           "msacm.drv", "MS Audio Compression Manager", cmoOverwrite
CreateIniKeyValue WinDir$ + "control.ini", "Userinstallable.drivers", "WaveMapper", "msacm.drv", cmoOverwrite
CreateIniKeyValue WinDir$ + "control.ini", "related.desc",            "WaveMapper", "",            cmoOverwrite
```

…which is also why the guest's `SYSTEM.INI` ends with the `[MSACM]` section: that is where
`CreateIniKeyValue` creates a missing section, and where `applyIniPatches` puts it too.

## 2. The fix (`src/catalog/recipes.ts`, the dk-human-body block only)

* `patches`: the two `SYSTEM.INI` keys (alongside the existing `boot`/`PagingFile` pair) and a new
  `c/INIBACK/CONTROL.INI` entry with the three. `patches` apply to the packed bundle, so a key
  written here **is** what the every-boot restore hands out — that, not a post-Setup copy, is the
  only route the boot batch leaves open.
* `writes`: `c\W31APP.BAT` gained two guarded copies, `if not exist c:\windows\system\msacm.drv copy
  d:\dkcode\msacm.drv c:\windows\system\` and the same for `msadpcm.acm`, right after the iniback
  restore. The disc carries both (`DKCODE/MSACM.DRV` 25,952 B, `DKCODE/MSADPCM.ACM` 23,808 B, read
  off the ISO's own directory record) and the game needs D: mounted anyway, so the registration can
  never point at a file that is not there — including on the very first boot, before the wizard has
  run. `build.files[].member` could not do this: the DK disc source is a raw ISO and member
  extraction is zip-only (`jsdos-builder.ts:1803`).

Confirmed in the app's **freshly built bundle**, by range-pulling its own members
(`--phase bundle-member`, new in this round's driver — it answers "does the bundle carry it?" with
bytes and no emulator boot): `c/INIBACK/SYSTEM.INI` **2,276 B** carrying `WaveMapper=msacm.drv` and
`[MSACM] Install=msadpcm.acm`, `c/INIBACK/CONTROL.INI` **4,070 B** carrying the three. Both are now
what the vendor setup leaves behind: diffing the shipped member against the guest's post-setup file
came back clean apart from one blank line in `CONTROL.INI`.

## 3. Measured through the app (production build, `node server/serve.mjs --port 8770 --dir dist`,
fresh profile `~/.cache/rl-work/dk-inifix/p-dk2`)

| leg | result |
| --- | --- |
| install | 265 s, bundle 285,893,390 B / 95 entries, three sources digest-checked, approved to the shelf |
| vendor wizard, first boot | crossed by **five `Enter` presses, zero clicks** (unchanged by the fix — the setup still asks, because its own version check compares disc vs guest file, not the INI): 360-dk-welcome → 361-dk-choice 5.77 % → 366-dk-group, Program Manager, 23 colours / mean 187.7 / 15,248 B / 0 % over 30 s |
| **cold launch** (browser *process* closed → reopened → tile → `Keep going`) | ready overlay `keep-going`; the title's own **main menu** (Body Machine / Body Organs / Body Systems) at **31 s with zero keys** — 131 colours / mean 189 / white 55.6 % / 159,871 B, static 0 % from 31 s to 116 s (370…374). Last round, the same instant held the termination modal. |
| input answers on that cold boot | one click at guest (507,300) → the **Body Systems index** (Skeletal … Respiratory, 177 colours / 137,449 B): **27.37 %** of the picture against an idle control of **0.00 %** over 10 s (381/382 → 383-dk-page) |
| **second cold restart** after playing + Home | back on the same title menu at 30 s / 50 s, byte-identical 159,871 B, 0 % drift, **0 keys** (390/391) |
| keys / clicks to reach play from the tile on a cold boot | **0 / 0** (one click, taken deliberately, to prove input answers) |
| does DK write a save? | **No.** The changes ZIP is 21 entries and 1,356,889 B *before* the played session and 21 entries and 1,356,889 B *after* it, every size equal (`guest-tree-*.txt`, both tags kept). Nothing moves, so `saves: 'none'` and the app's Home → OPFS round trip is this game's whole persistence — the standard msb-solar-system and busytown-1993 are certified by. |

Level: **C4 → C5** — installed state *and* registration survive a browser-process restart, and the
launch lands the child in play hands-free. Not claimed: audio (headless Chromium, no output tap),
and a page played through to its end.

## 4. Traps and harness notes worth carrying

* **3 of 7 emulator boots died on this box's known wasm flake** (`RuntimeError: null function`,
  `table index is out of bounds`, `unreachable`) — black canvas, or the app's own *'Uh oh! This game
  needs a grown-up'* card, which at 116 colours / mean 238 / 30,870 B is easy to mistake for a guest
  screen in the shot list: it is the app, not the game, and it is static, so a `changed` step reports
  0 % (that is `watchdog-play.png`, kept as the control). Every retry booted. The rate matches what the last three rounds counted.
* One flake cost a whole 6-min watchdog window, because `openGame` waits up to 300 s for a canvas
  that never arrives. Every phase here ran with `--timeout ≤ 355000`.
* **`--keep-profile` alone does NOT rebuild a bundle from an edited recipe.** The Add screen reads the
  recipe JSON stored in the install row, so the re-pack came out with the *old* two `SYSTEM.INI` keys
  (caught by `--phase bundle-member`). The reliable routes are a fresh profile, or unregistering the
  service worker + deleting the precache first — `phaseInstall` in this round's driver now does the
  latter and logs what it flushed.
* The bundle's own central directory is 95 entries; the two members of interest are read by range, so
  this check costs ~2 s and no download.
* `spikes/dk-inifix/run.mjs` is `spikes/c5-sweep/run.mjs` plus `bundle-member` and the cache flush;
  `steps/dk-wizard.json` (unpatched baseline, shots 350-356), `steps/dk-wizard-patched.json`
  (360-366), `steps/dk-cold-watch.json` (370-374), `steps/dk-cold-click.json` (380-384).

## 5. Repro

```bash
cd ~/dev/the-pc-in-the-living-room
pnpm exec vite build && node server/serve.mjs --port 8770 --dir dist &      # pid: ~/.cache/rl-work/dk-inifix/serve.pid
P=~/.cache/rl-work/dk-inifix/p-dk2; S=docs/screenshots/dk-human-body; B=http://127.0.0.1:8770
node spikes/dk-inifix/run.mjs --game dk-human-body --phase install --timeout 420000 --base $B --profile $P --shots $S
node spikes/dk-inifix/run.mjs --game dk-human-body --phase bundle-member --want c/iniback/system.ini --base $B --profile $P --shots ~/.cache/rl-work/dk-inifix/shots
node spikes/dk-inifix/run.mjs --game dk-human-body --phase play    --steps spikes/dk-inifix/steps/dk-wizard-patched.json --base $B --profile $P --shots $S
node spikes/dk-inifix/run.mjs --game dk-human-body --phase changes --tag post-setup --base $B --profile $P --shots ~/.cache/rl-work/dk-inifix/shots
node spikes/dk-inifix/run.mjs --game dk-human-body --phase restart --steps spikes/dk-inifix/steps/dk-cold-watch.json --base $B --profile $P --shots $S
node spikes/dk-inifix/run.mjs --game dk-human-body --phase play    --steps spikes/dk-inifix/steps/dk-cold-click.json --base $B --profile $P --shots $S
node spikes/dk-inifix/run.mjs --game dk-human-body --phase changes --tag after-play --base $B --profile $P --shots ~/.cache/rl-work/dk-inifix/shots
pnpm exec vitest run --config spikes/dk-inifix/vitest.config.ts
```
