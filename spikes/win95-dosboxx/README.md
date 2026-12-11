# Spike: Windows 95 in js-dos 8.5.4's DOSBox-X backend, with **no** saving

**Verdict: the guest boots (13–18 s to the desktop, 640×480, 16 colours with
256/HighColor/TrueColor selectable) and nothing is ever written back — but the CD
never reaches the Windows guest, so a Windows CD title cannot be installed or run.
`docs/adr/0032` records it; nothing in `src/` was changed.**

## Why this exists

`docs/adr/0009` rejected js-dos/DOSBox-X for Win9x on two grounds: *"Boot unproven"*
and *"Bundle-free boot solves the wrong problem: a Win95 **game** needs an install
into the image, so the image is written and every save copies it"*. The parent
hypothesis was that the second ground dissolves if the app simply never saves:
boot the base image read-only, launch the game from the CD, let the changes live in
memory, discard them at teardown. This spike tests that directly.

## What is measured (all reproducible with the commands below)

| Thing | Result |
|---|---|
| OS image | `win95_in_dosbox` on Archive.org (by ajf): `package.zip` 47,310,594 B, sha1 `a7d2bf01d486658ed7aba2d19aa7cef8c481eb59` → member `drive-c.img` 131,604,992 B, sha1 `ea99600557c9c133a0ffd140c5201760e9cc1d97`. FAT16, OEM `MSWIN4.1`, label `WINDOWS 95`, 32 MB RAM, full desktop. |
| Boot | **12,967–17,872 ms** to the desktop (median ~15 s) over 20+ runs, measured by canvas growth + a teal-desktop pixel census in the page. `Dos()` ready (`ci-ready`) 531–3,111 ms (that is the ISO fetch, not the emulator). |
| Frame | 640×480; the canvas starts 720×400 (DOS text mode) and grows when `win.com` loads. |
| Colours | Display Properties ▸ Settings: `Color palette = 16 Color`, `Desktop area = 640 by 480`. The palette dropdown offers **16 Color / 256 Color / High Color (16 bit) / True Color (32 bit)** — so the depth ADR 0016 needed a Windows 3.1 driver pack for is *offered by this image's own S3 driver*. |
| Pointer | No absolute route: the guest has no integration driver (`/dev/mswint` is a v86 concept), so the pointer is the guest's own relative PS/2 mouse. Measured **1 mickey = 2 guest pixels** (diff-based cursor probe, ±2 px); `sendMouseEvent('relative',(0,0),0,0)` homes the cursor to the top-left, so the homing + walk trick of `docs/adr/0018` applies; `pointerScale 0.5` then tracks the host cursor 1:1. Clicks and keys land (`clickAt`/`keyPress`/`sendKeyEvent` with `KBD_*` codes all work). |
| Memory | `performance.memory.usedJSHeapSize` = **148 MB** with only the 131 MB HDD image mounted, **793 MB** with the 624 MB ISO also mounted (`initFs` keeps images in RAM for the whole session). |
| No saving | There is no bundle: the run uses `dosboxConf` (a conf **string**) + `initFs` (files written into the guest FS before boot), so no `.changes` is ever created and no download/upload event fires. Verified: no `changesUrl`, and the served image is never opened for writing. |
| CD — DOS | Works: `imgmount d DKMMMAHB.iso …` → `Drive D is mounted as DKMMMAHB.iso`, `d:` + `vol` → `Volume in drive D is DKMMMAHB`, `dir` lists `AUTORUN.EXE`, `SETUP.EXE`, `MAHB.EXE` (2,382,848 B), `DKRES32.DLL`, `MAHB.MNG` (437,397,634 B), `DKCODE`, `DKSETUP`, `DIRECTX`, `ONLINE`, `SAMPLER`, `SUPPORT`, `WAIMRES`. |
| CD — Windows | **Never visible.** My Computer holds only `3½ Floppy (A:)`, `Windows95 (C:)`, Printers, Control Panel — and a CD-ROM icon always sorts before Control Panel, so its absence *is* the measurement; My Computer's drive list is the measurement (a CD-ROM icon sorts before Control Panel and there is none). Two non-probes to avoid repeating: Run ▸ `d:\mahb.exe` fails because the executable is at `DKCODE\MAHB.EXE`, not at the root; and a `dir d:` typed into the guest's MS-DOS Prompt loses its `:` in the key sender, so it reads as `dir d/w`. |

Every imgmount spelling in the DOSBox-X binary was tried: `-t iso`, `-t iso -fs iso`, `-t iso
-fs none`, `-t iso -ide 1m|1s|2m`, `-t cdrom -ide 1s|2m`, each with both
`[ide, primary] enable=true` and `[ide, secondary] enable=true`. All of them end as an
emulated-MSCDEX letter and none as an ATAPI device: for an ISO the console only ever says
`MSCDEX: Mounting iso file as cdrom: <file>` + `MSCDEX installed.`; `-t cdrom -ide 2m` answers
`IMGMOUNT: No available IDE slot found to attach CD-ROM drive, drive will be available only as
MSCDEX drive letter`; and `imgmount`'s own drive-number table — the one with the **IDE position**
column — keeps listing only `2 drive-c.img 1m` even for `-t iso -fs none -ide 2m`
(`shots/probe9/z0-probe.png`). `Z:\BIN` in this build holds only
AUTOTYPE/ADDKEY/LS/VHDMAKE/TITLE/COLOR/SETCOLOR, so there is no `IDEINFO` to ask. `-usecd` is
compiled in (`-usecd [drive #] For direct hardware emulation`) but wants a *host* CD-ROM drive,
which a browser sandbox has no way to hand over. There is no third way.

## Flakiness worth knowing

Twice in about thirty boots the wasm trapped with `RuntimeError: unreachable` (the page's
`onerror`, once right after `boot -l c` with the ISO mounted, once mid-desktop), and the
guest never came back. Heap at the time was 793 MB in both cases, so the memory figure
above is the comfortable case, not the worst one. ADR 0030's wasm trap is the same shape.
Nothing in this spike makes the emulator deterministic enough to depend on.

## Files

| File | What |
|---|---|
| `player.html` / `player.js` | harness: `Dos({ backend:'dosboxX', dosboxConf, initFs, autoStart })`; canvas fit + a palette census + a diff-based cursor tracker. Tuned by query: `os=`, `iso=`, `isoFlags=`, `noBoot=`, `machine=`, `svga=`, `mem=`. |
| `steps/*.json` | named scenarios (the JSON step-DSL of `spikes/win31/drive.mjs`): `palette2.json` (colours), `cd-check3.json` (My Computer after a CD mount), `mycomputer-details.json`, `probe3.json` (`imgmount` listing), `game-cd2.json` (launch attempt), `mem.json`. |
| `drive.mjs` | thin wrapper: starts `server/serve.mjs` on :8831 if needed, then the win31 driver. `--q` passes the harness query, `--profile` isolates a browser profile, `--shots` names the output dir. |
| `mkwww.sh` | builds the served tree (repo copy of `public/vendor/js-dos` + the media, hardlinked not copied) at `~/.cache/rl-work/win95-dosboxx/www`. |

## Reproduce

```sh
cd ~/.cache/rl-work && mkdir -p win95-dosboxx/www && cd win95-dosboxx
bash ~/dev/… /spikes/win95-dosboxx/mkwww.sh   # vendor + media + player.{html,js}
node server/serve.mjs --dir win95-dosboxx/www --port 8831 &      # COOP/COEP/CSP
cd ~/dev/…/spikes/win95-dosboxx
node drive.mjs --steps steps/palette2.json    --q 'cd=none'  --shots shots/pal2
node drive.mjs --steps steps/cd-check3.json   --shots shots/cd      # the CD wall
node drive.mjs --steps steps/probe3.json      --q 'noBoot=1' --shots shots/probe
node drive.mjs --steps steps/game-cd2.json    --shots shots/g2      # the Run-dialog refusal
```

The OS image lives at `~/retro-media/win95-base/drive-c.img` (with a `README.txt`
recording where it came from) and the disc at `~/retro-media/DKMMMAHB/DKMMMAHB.iso`;
`mkwww.sh` hardlinks both, and the `.img`/`.iso` extensions are gitignored.

## What this does *not* prove

- It does not show the game running: with no CD inside Windows, DK My Amazing Human
  Body can neither be installed nor run from the disc, and its installer is a
  Windows InstallShield one (`DKSETUP/_INST32I.EX_`, `SETUP.INS`, `SETUP.PKG`) that
  copies the ActiveMovie/MCI runtime (`AVIFILE.DLL`, `MPLAYER.EXE`, `IR32.DLL`,
  `MSVIDEO.DLL`, …) into `C:\WINDOWS\SYSTEM` — with saving disabled that install
  would have to be re-run at every launch, and the 42,941,696 bytes free on the base
  image is not enough for a CD title anyway.
- It says nothing about a *DOS* CD title, where emulated MSCDEX is enough — which is
  the same point `docs/adr/0009` option A makes.
