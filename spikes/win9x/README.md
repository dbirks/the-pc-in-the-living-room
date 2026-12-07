# Win9x spike (milestone 6) — how to run

Everything here is self-contained; media lives **outside** the repo under
`~/retro-media/` (`$MEDIA_ROOT`).

```bash
cd spikes/win9x
bash fetch-v86-win98.sh                 # mirror the v86 Win98 SE guest + its state (300 MB)
curl -fsS -o ~/retro-media/math-blaster-4-6/MB_46.iso \
     https://archive.org/download/mb-46/MB_46.iso          # data-only ISO (90 MB)
node iso-ls.mjs ~/retro-media/math-blaster-4-6/MB_46.iso   # PVD/volume check
node server.mjs &                       # own origin, /vendor/v86, /vendor/js-dos, /media/*
node drive.mjs scenarios/a-boot-cold.mjs --profile .p-v86      # cold boot -> desktop -> snapshot
node drive.mjs scenarios/c-upstream-state.mjs --profile .p-v86 # restore upstream state, hot-plug CD
node drive.mjs scenarios/af-persist.mjs --profile .p-v86       # state size + restart round trip
node drive.mjs scenarios/b-dosboxx-boot.mjs --profile .p-jsdos # js-dos dosboxX, raw Win98 image
node drive.mjs scenarios/ac-install-open.mjs --profile .p-v86  # install attempt (see ADR: blocked)
```

Files:

| file | what |
| --- | --- |
| `fetch-v86-win98.sh` | mirror `https://i.copy.sh/windows98/<off>-<off+262144>.img` (v86 partfile naming) + `windows98_state-v2.bin.zst`; size/sha assertions |
| `server.mjs` | static server with Range/HEAD; maps `/vendor/v86`, `/vendor/js-dos` (from `node_modules/js-dos/dist`), `/media/* -> $MEDIA_ROOT` |
| `boot-v86.html` | v86 harness: `boot()`, `restore()`, `snapshot()`, screen/`cursor()` sampling, `memInfo()` (dirty-block introspection). Two mandatory workarounds documented in-file: `mouse_set_enabled(true)` after a state restore, and no `cdrom`+zstd-`initial_state` in one construction |
| `boot-dosboxx.html` | js-dos 8.5.4 harness (`backend:"dosboxX"`), `save()` parses the changes ZIP central directory and reports per-entry sizes |
| `drive.mjs` | scenario runner: PS/2 set-2 key tables, chords via the v86 bus, park+hop mouse walking with cursor-template closed loop, screenshot helpers, `METRICS` line |
| `make-image-bundle.mjs` | dependency-free STORE-only ZIP writer for a `.jsdos` bundle holding a raw hdd image |
| `iso-ls.mjs` | minimal ISO-9660 root reader (PVD `CD001`, Joliet SVD, entries, sector arithmetic) |
| `scenarios/*.mjs` | one file per experiment; names match the ADR evidence list |
| `shots/` | gitignored except the 6 key screenshots |

`--keep` leaves the browser open; `HEADED=1` runs headed; `CD_URL`/`CD_SIZE`/`CMD`/`STEP`
env vars re-target the install scenarios (e.g. `CD_URL=/media/mega-mb/MEGAMB.iso
CD_SIZE=409544704 CMD=d:\setup.exe`).

## Second shift (2026-12-07, worker `win9x-install`, ADR 0012)

The installer now runs in the browser. What unblocked it, in one line each:
`drive.mjs`'s key table is set-2 while this v86 wants set-1; Win98 doubles mouse
deltas (1 CSS px = ~2 guest px); and the whole-screen cursor template dreams up a
pointer over busy artwork.

```bash
node server.mjs &                                   # PORT=9733 in the second run
node drive.mjs scenarios/n8-install.mjs --port 9733 --profile .p-n9x     # Autoplay -> [Install] -> Enter walk -> snapshot
node drive.mjs scenarios/n26-dk-install.mjs --port 9811 --profile .p-dk \
     CD_URL=/media/dk-human-body/DKMMMAHB.iso CD_SIZE=624304128          # DK disc, QuickTime first
node drive.mjs scenarios/n24-state-size.mjs --port 9733 --profile .p-n9x # save_state() vs eject_cdrom()
node drive.mjs scenarios/n28-script.mjs --port 9733 --profile .p-n9x \
     SLOT=m69 SCRIPT="cdrom;click 180 30 4000;key enter 1 80000;shot game"   # generic click/key driver
node iso-fetch.mjs <iso-or-url> --head DKCODE/MAHB.EXE   # ISO over HTTP Range + MZ/NE/PE verdict
node find-cursor.mjs shots/x.png                          # where is the arrow, offline cross-check
node opfs-prune.mjs [--delete slot ...]                   # OPFS slots are 16 MB..1.5 GB each
```

| new file | what |
| --- | --- |
| `input.mjs` | correct keyboard (DOM keyCodes, set-1 for held modifiers), over-travel park inside the container, gain-0.5 walk, **diff-based** pointer location (`snap`/`diffBoxes`/`locateByDiff`), right-click, drag, stability waits |
| `iso-fetch.mjs` | ISO-9660 over byte `Range` or disk: list, `--find`, `--ls`, `--out`, `--head` (MZ / NE with targetOS+expectedWindowsVersion / PE32 machine+subsystem) |
| `find-cursor.mjs`, `opfs-prune.mjs` | offline pointer-template cross-check; OPFS slot list/delete |
| `scenarios/n*.mjs` | install (`n8`), DK install (`n26`), calibration (`n5`, `n6-cal2`, `n7-cal3`), state-size experiment (`n24`), play attempts (`n11`…`n25`), generic script driver (`n28`) |

Media for the two titles: `~/retro-media/math-blaster-6-9/MEGAMB.iso` (409,544,704 B,
sha1 `10655a09…38e7`) and `~/retro-media/dk-human-body/DKMMMAHB.iso` (624,304,128 B,
sha1 `7b5cdb44…57a14`), both matching `research/compatibility/`. Always
`eject_cdrom()` before `save_state()`: the mounted disc is copied into the slot byte
for byte (478 MB with, 69 MB without — see `research/win9x-notes.md` §12).

## Third shift (2026-12-07, worker `win9x-display`, ADR 0016): 256 colours

The guest still renders 16 colours (`vga.drv`), so neither title can play. What this shift added is
the machinery to fix it and the two things that actually block it.

```bash
bash make-driver-floppy.sh                    # fetch vmdisp9x (MIT), patch its INF, write the floppy
node fat.mjs ls ~/retro-media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima
node server.mjs &                             # PORT=9733 (the OPFS slots live on that origin)
node drive.mjs scenarios/n32-install.mjs --port 9733 --profile .p-n9x     # the wizard walk
node drive.mjs scenarios/n34-verify.mjs --port 9733 --profile .p-n9x SLOT=drv RESTART=1
node drive.mjs scenarios/n37-reg.mjs --port 9733 --profile .p-n9x         # no-dialog builder route
```

| new file | what |
| --- | --- |
| `fat.mjs` | dependency-free FAT12 **reader and writer** (1.44 MB, 1 sector/cluster, DOS 3.31+ extended BPB, volume label). This box has no mtools/mkisofs/sudo, and the guest can only be fed through a floppy or an ISO. `mk`, `ls`, `cat`. The guest→host direction works too: `regedit /e a:\x.reg` in the guest, `node fat.mjs cat` here |
| `make-driver-floppy.sh` | vmdisp9x zip → patched INF (adds `PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_00`, 11-char volume label, `OEMSETUP.INF`, `INSTALL.BAT`/`INF_SYS.BAT`, `vm.reg`) → `fat.mjs mk`. Verifies its own patches |
| `scenarios/n31-driver.mjs` | first install walk (Device Manager + Display Properties); kept for its screenshots |
| `scenarios/n32-install.mjs` | the walk that reaches the file copy: `Win+R`, tree by keyboard, Properties/Driver tab/Update Driver by Tab+Enter, `Alt+H` Have Disk (leave the field at `A:\`!), Show all devices, `j`/`q` for JHRobotics ▸ QEMU STD VGA PCI Adapter |
| `scenarios/n33-reboot.mjs`, `n34-verify.mjs`, `n36-complete.mjs`, `n37-reg.mjs` | restart + measure (`vgaInfo`/`colorDepth`), the boot-time copy dialogs, and the no-dialog `regedit /s vm.reg` route |
| `boot-v86.html` (extended) | `vgaInfo()` (DISPI truth: enabled/width/height/bpp/vram/PCI ids), `colorDepth()` (distinct colours per canvas — 16 means stock VGA), `fdcInfo()`, `titleBars()` (where is the frontmost dialog; Win98 cascades, so no coordinate is stable between runs), `insertFloppy()/ejectFloppy()`, `fda` boot option |
| `scenarios/n28-script.mjs` (extended) | verbs `fda`, `ejectfda`, `fdc`, `mode`, `bars`, `dbtn dx,dy` (click relative to the detected title bar), `type` (per-key, survives `\ : .`), and `cmd` now uses **Win+R** (the Start menu's `R` accelerator is flaky) |

Two traps, both in ADR 0016: the published INF's bare `VEN&DEV` id is not in a Win98 PCI
compatible-id list, so the QEMU driver only appears after that file is patched; and resetting the
CPU while a driver copy is pending makes Win98 restore its registry backup — restart through
Windows (Ctrl+Esc, Shut Down, Restart), then snapshot.
