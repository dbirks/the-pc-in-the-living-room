# 0033. Windows 95 games: a drive prepared once at install, the disc as a second hard disk, nothing kept from play

Status: Accepted, amended in part by 0037 (the Sound Blaster is on IRQ 7, not 5; the rest stands)
Date: 2026-12-11
Supersedes: 0032 (its decision "do not take the no-save route up for Win9x CD titles"; 0032's measurements stand)

## Context

ADR 0032 measured that js-dos 8.5.4's DOSBox-X boots Archive.org's `win95_in_dosbox` image to
its desktop in about 15 s with nothing saved. It stopped on three walls:

1. **No CD drive.** This wasm build only ever registers an ISO as emulated MSCDEX, never as an
   ATAPI device, so the Windows guest has no CD.
2. **The game's Setup** would have to run every session, because nothing is saved.
3. **16 colours, and too little room.** The base image runs at 16 colours, and C: has 42.9 MB free.

Its update section showed that wall 1 falls if the disc is handed over as a **second IDE hard
disk** (MBR + FAT16): `spikes/win95-hdd/mkfat.py`, Windows shows `DKMMMAHB (D:)`.

The parent asked for DK My Amazing Human Body playable, and approved the Archive.org image for
this personal tool.

## What was measured, 2026-12-11

All of this ran in `spikes/win95-hdd` with an interactive driver: one tool call per action, with a
screenshot read after each. The screenshots are in `docs/screenshots/dk-win95/`.

- **The colon problem is gone.** The spike's key sender now uses js-dos' own `KBD_leftshift`
  (340), not the PC scan code. `d:\dkcode\mahb.exe` types correctly in the Run dialog.
- **MAHB.EXE without Setup** stops on *"A required .DLL file, WING32.DLL, was not found"*
  (`01-wing32-missing.png`).
- **The disc's own Setup runs to the end from the D: hard disk.** It goes: Welcome, licence, the
  ">256 colors" advice, Typical, Start Copying, Apple QuickTime 2.1.2 for Windows (Agree,
  Install, skip the version check, Install, Success), and DirectX 3. DirectX offers to replace
  the S3 display driver; we said No. Setup then finishes with "Setup Complete — restart?"; we
  answered "later". Wall 3's room worry did not happen: a Typical install fits in the 42.9 MB.
- **Wall 1, the second half: the game checks for a CD drive.** After Setup it says *"Please put
  the My Amazing Human Body CD in a CD drive"* (`02-cd-check.png`). `objdump` shows the check is
  one routine, at 0x47f4e3. It calls `GetDriveTypeA` (the only call site, at 0x47f526) and maps
  the answer. Its callers compare the result against 5 (`DRIVE_CDROM`). The fix is a 9-byte
  patch at file offset 0x7e92c:
  - old bytes: `8b f0 83 fe 01 75 02 33 f6`
  - new bytes: `80 fb 44 75 02 b0 05 8b f0`, meaning `cmp bl,'D'; jne; mov al,5; mov esi,eax`

  Drive D: then answers "CD-ROM" and every other drive is asked as before. The patch is applied
  while the disc image is built, on the parent's machine, to their own download. Nothing of the
  game is in this repository.
- **Colours.** Display Properties offers 16 Color, 256 Color, High Color (16 bit) and True
  Color (32 bit) (`03-colour-choices.png`). We use High Color, because the game itself asks for
  more than 256 colours.
- **Sound.** On the first try the game said *"The sound driver is unable to operate the sound
  hardware"* and quit. Device Manager showed the Sound Blaster 16 PnP with **Code 15**:
  ports 0330–0331 were held by a separate "MPU-401 Compatible" device
  (`04-sb16-mpu401-conflict.png`). Removing that device, and putting the Sound Blaster on IRQ 5
  in the DOSBox-X conf (the printer port has 7), fixed it. After a reboot the game starts with no
  warning.
- **The drive can be read back.** `CommandInterface.fsReadFile('c.img')` returns the guest's C:
  image with every write in it: 131,604,992 bytes, a different sha1 from the master. So Setup
  can run **once**, in a hidden emulator, and the drive it leaves is the one every later session
  boots.
- **Played.** Booted from the prepared drive: the title screen in High Color (`05-title.png`),
  "Click here to start", the skeleton intro, the name prompt, Contents (`06-contents.png`), and
  "Take me apart" with its activities (`07-take-me-apart.png`). No sound warning.
- **The TypeScript disc builder matches the Python one exactly.** `src/runtime/fat16.ts` (a port
  of `mkfat.py`) streamed the DKMMMAHB ISO with the patch into the same image `mkfat.py` +
  patch made: 635,830,272 bytes, **0 differing bytes**, in 1.3 s under Node.

## Measured through the app, 2026-12-19

A fresh profile, Add games → Shortlist → My Amazing Human Body, nothing pre-placed: download, disc build, and the
hidden Windows setup (34 steps, about 4.5 minutes) finished on their own in about 8.5 minutes; the child's shelf tile
then boots straight into the game's title in High Color with no sound warning, and clicks reach Contents. On the way:

- **Click points do not survive a fresh boot.** The first in-app run found the Sound Blaster as new hardware, which
  expanded Device Manager's tree, and the measured click point removed the Gameport Joystick instead of the MPU-401;
  dialogs also opened at different places. Every setup step is now keyboard-only (tree type-ahead `mpu` + Del,
  Alt+F4, Tab/Enter, `n`), each verified on a live guest.
- **`stop()` never returns after the guest has shut itself down.** The prepare now gives it ten seconds, like play.
- **The FAT16 reader looked up the wrong FAT block past cluster 4096** (byte N instead of 2N), so a file far up C:
  (`WING32.DLL`) looked missing and the install failed its last check. Fixed, with a regression test.
- **Pointer scale is 2 guest px per mickey, not 0.5.** With 0.5 every walk overshot. With 2, taps land up to about
  guest x 400; further right they land wrong (450 → 505, 547 → 274, 600 → 87), in the same place every time and with
  any pause between moves. Not fixed yet: being measured on the bare desktop (docs/research/win95-pointer.md). Until
  then the right third of the screen is not reliably clickable, which is one more reason this stays C4, "Worth a try".

## Decision

A Windows 95 recipe uses the `jsdos` runtime with `build.win95`, and no bundle:

- **Install** (`src/runtime/win95.ts` `buildWin95`), in order:
  1. Unpack `drive-c.img` from `win95_in_dosbox/package.zip`.
  2. Build `d.img`, the ISO as MBR + FAT16, with the recipe's byte patches and the app's own
     small files: `LRPC\RUN.REG`, a REGEDIT4 `Run` value that starts the game when Windows
     starts.
  3. Boot both in a hidden js-dos DOSBox-X and walk the recipe's `prepare` script.
     - The steps are data, in `src/catalog/win95Steps.ts`: keys, Run lines, and clicks at
       measured guest pixels. After each step the runner waits for the picture to change and
       then hold still.
     - The script runs the game's Setup, `WIN95_BASE_FIX_STEPS` (High Color and the MPU-401
       removal), and `regedit /s d:\lrpc\run.reg`.
     - Then it shuts Windows down and reads C: back with `fsReadFile`.
  4. Check the files the recipe expects on C: (`WINDOWS/SYSTEM/WING32.DLL`) with a FAT16 reader.
     If they are missing, the install fails with a sentence rather than shelving a game that
     cannot start.
  5. Store `c.img` and `d.img` in OPFS and delete the downloads.
- **Play**:
  - `launch.disks` + `launch.dosboxConf`. `src/runtime/jsdos.ts` reads both images from OPFS
    into `initFs` and boots `imgmount 2 c.img … / imgmount 3 d.img … / boot -l c`.
  - Windows starts the game by itself. The pointer is relative at scale 0.5 (ADR 0018's wire,
    measured 1 mickey = 2 guest pixels).
  - `save()` returns null: **nothing is kept from a session**, as ADR 0032 wanted. The game
    starts fresh each time.
- **Honesty.**
  - DK My Amazing Human Body is **C4**: picture, input and sound were checked; it has no saves.
    It sits under the Shortlist's "Worth a try", never "Tested here".
  - Try it's Windows 95 class uses the same machinery with a generic script: base fixes, Enter
    through the disc's installer, then start the program the grown-up names. It installs at
    **C1**.

## Consequences

- Windows itself is fetched at install from Archive.org on the parent's own machine, and never
  enters this repository (the parent approved the image for this personal tool).
- An install is long: 671 MB to download, then a guest Setup walk of several minutes. A play
  session reads 131 + 636 MB into memory (ADR 0032 measured ~793 MB of heap at the desktop).
- The `prepare` script depends on this exact base image and on dialog positions. A different
  Windows image means measuring the clicks again.
  - **Mitigation:** the install checks its result on C: and fails loudly.
- When the child quits the game they see the Windows desktop, not our "all done" card. The round
  Home button still works.
- Each Windows 95 game gets its own prepared C: (131 MB). They are not shared.

## Evidence

- `docs/screenshots/dk-win95/01…07`.
- `spikes/win95-hdd/` (`player.js` with `sbirq`/`sbtype`, `mkfat.py`, `checkfat.py`).
- Disassembly: `objdump -d -M intel DKCODE/MAHB.EXE`, around 0x47f4e3–0x47f557 and its callers
  at 0x47f381/0x47f42b/0x47f745/0x47f816.
- The byte-for-byte comparison: `fat16DiskChunks` against `mkfat.py`'s image, 0 differences.
