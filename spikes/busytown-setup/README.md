# busytown-setup spike — the game's own setup, and what the mouse driver tells a guest

Answers one question with the game's own installer: **is Busytown's missing mouse a
setting we can write?** It is not, and this directory holds the measurement that says so,
plus the numbers a 1993 title reads from the emulated mouse driver.

## Files

| file | what it is |
| --- | --- |
| `mk-bundle.mjs` | packs a directory tree into a `.jsdos` bundle. The `[sdl]`/`[dosbox]`/`[sblaster]` text mirrors `dosboxConf()` in `src/runtime/jsdos-builder.ts` (read 2026-12-07) so a result measured here is a result the app can have. `--autoexec-file`, `--exclude`, `--write bundlepath=./file`, `--memsize`, `--cycles`, `--autolock`. **Bundles go to `~/.cache/rl-work/busytown-setup/out`, never into the repo** — commercial media. |
| `serve.mjs` | the static server for the harness: `/player.html`, `/public/vendor/js-dos/**` from the repo, `/bundles/*.jsdos` from the scratch dir. |
| `player.html` | stand-in for `src/runtime/jsdos.ts`: the same `Dos()` options, plus `__tap`/`__move`/`__rel`/`__walk`/`__key`/`__shot`/`__read`/`__write`/`__size` for the driver. `__tap` sends one `sendMouseMotion` + press + release, which is exactly what `attachPointerInput()` puts on the wire for a child's tap. |
| `run.mjs` | the driver. Phases: `setup` (walk an installer with `--keys`), `play` (map, idle control, cursor probe, aimed taps), `control` (positive control), `rel` (relative walk), `probe` (read MPROBE's stdout), `files`, `watch`. |
| `mprobe.S` + `build.sh` | our own 0BSD DOS `.COM`: prints what the guest's mouse driver reports **in the video mode a game picks**. See its header for the three bugs it was born with, all of which produced plausible numbers. |
| `autoexec-*.txt` | the `[autoexec]` bodies the bundles are built with (setup, game via BUSYCD.BAT, game direct, control, probe). |

## Run

```sh
node spikes/busytown-setup/serve.mjs --port 9183 &            # one server (pick a free port)
node spikes/busytown-setup/run.mjs --port 9183 --phase setup --bundle setup \
     --keys "enter,enter,right,enter,down,down,enter,enter,enter,enter" \
     --read 'c/BUSYCD/BT.PRE'                                 # DOSSETUP, keyboard only
node spikes/busytown-setup/run.mjs --port 9183 --phase play  --bundle game-hd   # cursor + taps
node spikes/busytown-setup/run.mjs --port 9183 --phase control --bundle control # positive control
./spikes/busytown-setup/build.sh && node spikes/busytown-setup/run.mjs --port 9183 \
     --phase probe --bundle probe480                          # driver numbers, in mode 12h

# bundle recipes used above (media lives in ~/retro-media/busytown-1993):
node spikes/busytown-setup/mk-bundle.mjs --name setup     --src ~/retro-media/busytown-1993/busytown-dos --autoexec-file autoexec-setup.txt     --exclude '*.mp3'
node spikes/busytown-setup/mk-bundle.mjs --name game-hd   --src ~/retro-media/busytown-1993/busytown-dos --autoexec-file autoexec-game.txt      --exclude '*.mp3'
node spikes/busytown-setup/mk-bundle.mjs --name game-ece  --src ~/retro-media/busytown-1993/busytown-dos --autoexec-file autoexec-game.txt      --exclude '*.mp3' --memsize 63 --cycles 30000
node spikes/busytown-setup/mk-bundle.mjs --name game-ff   --src ~/retro-media/busytown-1993/busytown-dos --autoexec-file autoexec-game.txt      --exclude '*.mp3' --write c/BUSYCD/BT.PRE=./bt-unconfigured.PRE
node spikes/busytown-setup/mk-bundle.mjs --name control   --src ~/.cache/rl-work/busytown-setup/ctl     --autoexec-file autoexec-control.txt   # ctl/ holds fixtures/dos-mouse/MOUSE.COM
```

Delete the browser profile (`~/.cache/rl-work/busytown-setup/profile`) between runs: js-dos
caches a bundle by URL, so a rebuilt bundle with the same name is silently the old one. Two
"the fix did not work" readings in this session were that cache, not the fix.

## What came out

1. **`BT.PRE` is a sound file.** Magic `PREF ` + a u32 length (`0x20`) + a 32-byte payload.
   Re-running DOSSETUP with the same choices rewrote it byte-identically; choosing `No sound`
   by hand moved three bytes — payload[1] `04→ff`, payload[2] `04→00`, payload[19] `07→05` —
   the Music System, Voice System and card-id fields. There is no mouse byte. The unconfigured
   master (`ff ff … 05 …`) sits in the game folder of both archive images; the archive's
   `C:\BUSYCD\BT.PRE` is already what DOSSETUP writes under DOSBox, mouse included.
2. **DOSSETUP reports `Mouse:  Detected.`** on its own status line, and neither it nor the
   game's first-run `Sound Setup` dialog offers a mouse option. The installer accepts this
   emulator's INT 33h. The hypothesis this task existed to test is false.
3. **Five launch shapes, all flat** (measured on `ci.screenshot()`, the guest's own picture):
   HD tree via `BUSYCD.BAT`; the compat-DB tester's `BUSYTOWN.EXE` from its own folder with no
   `/p`; the unconfigured `BT.PRE` → `Sound Setup` → `No sound` → map; the Archive item's own
   `memsize=63 cycles=30000`; and `cycles=10000`. Idle control 0.31–0.55 %, aimed taps
   0.00–0.55 %, cursor probe 0.00 % in a box around the aim (same box, no move: 0.00 %).
4. **The wire is not the suspect**: the same harness and the same wire, minutes later, gave
   3/3 aimed taps on `fixtures/dos-mouse/MOUSE.COM` (42.5–43.7 % of each aim box,
   `PRESS col=009E row=003B` …). A hand-walked relative route moves that control's dot
   3.3–3.9 % and moves Busytown 0.00–0.52 %.
5. **What the driver tells a 640x480 guest** (`MPROBE.COM 2`, mode 12h):
   `drv=FFFF ver=0805 btn=0003 min=027F,00C7 max=027F,00C7` — version **8.05** against a README
   that demands **8.20a**, and a pointer window of **639x199**, the same in mode 12h as in mode
   13h: the driver never says the pointer can reach row 480. Our tap at picture (0.70,0.62)
   arrives as `pos=01C0,0078` = (448,120) — X one unit per pixel, Y compressed 2.4×. That is the
   "639x199 range" suspect from the last `nextStep`, measured at last — **and rejected**: aiming
   deliberately over-low (y=0.92, so the driver row is the tower's own row 182) did nothing
   (0.31–0.48 % against idle 0.45 %), and a game that scales the range would have been hit by the
   original taps anyway.
6. **Bonus for the recipe owner**: the 81 MB HD-shaped copy boots to the same town map with **no
   CD mounted**, MP3s excluded, in an 82,003,538 B bundle — 1/4.5 the size of today's, seconds
   instead of ~47 s of install. Do not put it on the shelf while C4 fails.

## Next

An **INT 33h logging hook** — see `nextStep` in `research/compatibility/busytown-1993.json`.
MPROBE says what the driver answers; only a chained handler says what `BUSYTOWN.EXE` asks, and
that is the last unknown between "installer says Mouse: Detected" and "game never paints a cursor".

Read: https://www.dosbox.com/comp_list.php?letter=R&showID=4329 (the compat-DB thread whose
`mount c c:\Games` comment the site renders as `cGames` — the "add back slash" note is about the
mount line, not the game), https://archive.org/metadata/BusytownDOS,
https://www.pcgamingwiki.com/wiki/Richard_Scarry%27s_Busytown_(1993) (a stub; no input notes).
