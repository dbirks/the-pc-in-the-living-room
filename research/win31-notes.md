# Win 3.1 CD games in the browser — scratch notes (worker log)

Evidence-gathering session 2026-12-06. Nothing here was *executed*: this is source/doc reading plus
Archive.org metadata and small downloads into `~/retro-media/_research/`. See `docs/adr/0002-windows31-cd.md`
for the decision. Line numbers refer to the pinned commits below.

Pinned refs used while reading:

- js-dos player `8.xx` HEAD tree, `emulators` `8.xx` HEAD tree
- js-dos DOSBox-X submodule commit `788fde99d3d451eab3621009186e5abe516f2b9c`
  (`gh api repos/js-dos/emulators/contents/native/dosbox-x`) — that commit's `configure.ac` is
  `AC_INIT(dosbox-x,2026.08.31,…)`, and `dist/emulators/wdosbox-x.wasm` embeds the build stamp
  `Aug 31, 2026 10:25:34pm` (`strings -a wdosbox-x.wasm | grep -m1 'Aug 31, 2026'`)
- shipped runtime probed from CDN: `js-dos@8.5.4` dist (docs say 8.5.4 uses emulators 8.5.3)

## 1. js-dos v8 / DOSBox-X backend

- `backend: "dosboxX"` is a documented `DosOptions` field and `props.setBackend("dosboxX")` exists.
  https://js-dos.com/player-api.html ; `DosOptions`/`DosProps` types:
  https://github.com/caiiiycuk/js-dos/blob/8.xx/src/public/types.ts
- Backend factories: `dosboxXDirect`, `dosboxXJspiDirect`, `dosboxXWorker`, `dosboxXJspiWorker`,
  `dosboxXDebugWorker`, `dosboxXNode`. https://js-dos.com/emulators.html
  Shipped files confirmed in the npm dist listing
  (`https://data.jsdelivr.com/v1/package/npm/js-dos@8.5.4/flat`):
  `dist/emulators/wdosbox-x.js` (285,604 B), `wdosbox-x.wasm` (8,045,941 B), `wdosbox-x-jspi.js`,
  `wdosbox-x-dbg.js`, `sockdrive.js.map`, `emulators.js` (91,065 B).
- Backend is selected by the *integration* (player option / page attribute), not by a field inside the
  bundle: `.jsdos/dosbox.conf` (required) + `.jsdos/jsdos.json` (optional metadata/controls).
  https://js-dos.com/jsdos-bundle.html — and the real dos.zone Win 3.11 bundle's `jsdos.json` is only
  `{"version":"8.3.3 (7ddb3e8e0f7752722bcdfbb92f435489)"}` (see §2 for the dump).
- Studio presets (`backend:"dosboxX"`) incl. **"Win 3.11"**, "Win 95", "Win 98", "DOS 7.1":
  https://github.com/caiiiycuk/js-dos/blob/8.xx/src/frame/editor/defaults.ts (Win 3.11 preset at ~L269).
- DOSBox-X docs page: "capable of running operating systems up to Windows 98/ME … for Windows
  distributions … we recommend using virtual makevm drives. Additionally, we offer prebuilt images of
  fully configured Windows 95/98" (no prebuilt Win 3.1 image offered).
  https://js-dos.com/dosbox-x.html
- Cookbok index lists a `Windows 3.11` entry **without a link** (page not written):
  https://js-dos.com/jsdos-bundle.html
- `Install OS` page: two empty images — FAT16 256 MB and FAT32 2 GB qcow2, "FAT16 256MB … a good choice
  for small installations (MS-DOS, Win 3.11)". Live HEAD on
  `https://br.cdn.dos.zone/js-dos/system/system-fat16-256m.qcow2` → 200, `content-length: 1080`
  (sparse!). `system-fat32-2gb.qcow2` → 2,841 B. https://js-dos.com/install-os.html
- IMGMOUNT in the wasm build is DOSBox-X's real `IMGMOUNT` program (fork `src/dos/dos_programs.cpp`),
  including `-t iso` (`fstype=="iso"` → `MountIso`), `-t cdrom` dir mounts, qcow2
  (`src/ints/qcow2_disk.cpp` is compiled, `targets/dosbox-x-sdl2.cmake` L574) and the js-dos-only
  `sockdrive` transport (`#if defined(JSDOS)` block around L6201 of that file).
- Cue/bin: `src/dos/cdrom_image.cpp` is compiled (L197 of `targets/dosbox-x-sdl2.cmake`) and the cue
  parser handles `FILE … BINARY` → `BinaryFile` (raw sectors, incl. audio frames) and non-BINARY
  FILE types → `AudioFile`. The shipped wasm symbol map
  (`https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/wdosbox-x.js.symbols`) contains
  `CDROM_Interface_Image::AudioFile::…`, `…BinaryFile…`, `isoDrive::*`, plus
  `drwav_*`, `drflac_*`, `drmp3_*`, `stb_vorbis_*` (99 matches) → the audio decoders ARE in the shipped
  build: the format files are commented out of the CMake list (`targets/dosbox-x-sdl2.cmake` L312-319)
  but `cdrom_image.cpp` `#include`s them directly (`audio_convert.c`, `SDL_sound.c`, `vorbis.c`,
  `flac.c`, `opus.c`, `wav.c`, `mp3_seek_table.cpp` — `src/dos/cdrom_image.cpp` L54-60). Strings inside
  `wdosbox-x.wasm` include `IMGMOUNT D cdaudio.cue`, `CDROM: Loaded %s [%d Hz …]`,
  `MSCDEX: Mounting iso file as cdrom: %s`, `Mounting a directory as CD-ROM gives an limited support`.
- **Open bug**: mounting `.cue` from `dosbox.conf` fails in js-dos 8.xx while `.iso` and dir-CDROM work —
  https://github.com/caiiiycuk/js-dos/issues/433 (open, 2026-06-19, label bug). Reporter: `imgmount d
  ./cd/track.iso -t iso` and `mount d ./cd -t cdrom` OK, `imgmount d ./cd/xxx.cue` →
  `Could not load image file … MSCDEX: Failure`. Commenter `Benman2785` (dos.zone packager): CUE works
  via the DOSBox-X GUI but not via config. Commenter `mwneuendorf` (2026-10-29): worked when written
  `imgmount d CD\mycd.cue -t cd-rom` **after** the `c:` switch line — but `-t cd-rom` is not an
  accepted type in this fork (`cdrom`→`iso` mapping plus `floppy|hdd|iso|ram`,
  `src/dos/dos_programs.cpp` L5921-5928), so read that report cautiously. Related (closed) feature request
  https://github.com/caiiiycuk/js-dos/issues/171 — maintainer: "Should work out of box for dosbox-x in
  js-dos 8.xx".
- SharedArrayBuffer / COOP-COEP: **no evidence required**. Link options
  (`CMakeLists.txt` L97-115 of `js-dos/emulators`, `targets/dosbox-x-sdl2.cmake` L742-807) use
  `-sASYNCIFY=1` or `-sJSPI=1`, `-sMEMORY64=0`, `-sTOTAL_MEMORY=67108864`, `-sALLOW_MEMORY_GROWTH=1`,
  `-sTOTAL_STACK=1MB`, `-sMALLOC=emmalloc`, `-sFORCE_FILESYSTEM=1` — no `-sUSE_PTHREADS`,
  no `-sSHARED_MEMORY`. Grep for `SharedArrayBuffer|pthread|Atomics|crossOriginIsolated` over the shipped
  `wdosbox-x.js`, `wdosbox.js`, `emulators.js`, `js-dos.js` → 0 hits each. Worker transport is
  `postMessage` with transferables (`src/dos/dosbox/ts/worker.ts` L21-45).
  Counter-claim (third party, unverified): RomM states js-dos "requires HTTPS … DOSBox-X uses the
  SharedArrayBuffer API" — https://docs.romm.app/5.3.0-alpha/using/in-browser-play/js-dos/
  dos.zone does send COOP/COEP (`cross-origin-opener-policy: same-origin`,
  `cross-origin-embedder-policy: require-corp`) but that is their choice.
  (A secure context is still needed for OPFS + service worker.)

## 2. Existing browser Win 3.1 deployments

- **dos.zone** genre page "Windows 3.1 (12)": https://dos.zone/genre/windows-31/ (also
  https://dos.zone/msbenter/, https://dos.zone/simtower/, https://dos.zone/warlords/). None CD-ROM.
- **dos.zone "Win 3.11 SockDrive Test"**: https://dos.zone/win311-sockdrive/ → bundle
  `https://br.cdn.dos.zone/published/br.ydoqmz.win311.jsdos` (served `content-encoding: br`, 850 B on the
  wire → 2,606 B zip). Decompressed `.jsdos/dosbox.conf` (verbatim, abridged):

  ```
  [sdl]
  autolock=true
  mouse emulation=integration
  [dosbox]
  title=Win 3.11
  memsize=256
  [dos]
  hard drive data rate limit=0
  floppy drive data rate limit=0
  [cpu]
  cputype=pentium
  core=auto
  integration device=true
  [pci]
  voodoo=false
  [sblaster]
  sbtype=sb16vibra
  [render]
  scaler=none
  [autoexec]
  echo off
  imgmount 2 sockdrive https://br.cdn.dos.zone/sockdrive-qcow2/win311.jsdos-ydoqmz-system-win311-v1
  boot c:
  ```
  Served page sets `backend="dosboxX"`. Its `sockdrive.metaj` (brotli):
  `{"name":"fat16-256m","ahead_read":262144,"range_count":963,"size":246456,"cylinders":489,"heads":16,
  "sectors":63,"sector_size":512,"dropped_ranges":[59…962],"preload_ranges":[41 ranges],"small_ranges":[…]}`
  → 246 MB virtual disk, 256 KiB ranges, only 59 ranges with data, ~10 MB preloaded.
  `1.raw` → 200; `0.raw`/`58.raw`/`59.raw` → 404 (dropped); `preload.raw` → 200.
- **Internet Archive (Emularity)** — Windows 3.1 items use `emulator: dosbox` (em-dosbox, i.e. DOSBox
  0.7.x wasm, not DOSBox-X) and a prebuilt *directory* Win 3.1 package:
  item https://archive.org/details/emularity_win31 with `win31.zip` 2,790,594 B,
  `win31_nonshell.zip` 2,799,978 B, `win31_800x600.zip` 2,790,606 B, `win31-bloat.zip` 9,012,405 B
  ("provides a minimal install of Windows 3.1 for the purposes of executing emulated programs").
  Downloaded and listed `win31.zip` / `win31_nonshell.zip` (83 entries, 5,508,033 B unpacked):
  `WINDOWS/WIN.COM`, `WINDOWS/PROGMAN.EXE`, `WINDOWS/SYSTEM/{KRNL386.EXE,USER.EXE,GDI.EXE,WIN386.EXE,
  SVGA256.DRV,VDDSVGA.386,WING.DLL,WINGDE.DLL,WINGDIB.DRV,MMSYSTEM.DLL,MCIWAVE.DRV,MCISEQ.DRV,
  SB16SND.DRV,SB16FM.DRV,WAVEMIX? ,DOSX.EXE,VBRUN100/200/300.DLL,…}`,
  `iniback/{SYSTEM.INI,WIN.INI,CONTROL.INI,MOUSE.INI,WAVEMIX.INI}`, `runapp.bat`, `SETINI.EXE` (shell
  variant only). `iniback/SYSTEM.INI` → `display.drv=SVGA256.DRV`, `shell=progman.exe`,
  `sound.drv=mmsound.drv`, `drivers=mmsystem.dll msmixmgr.dll`, `[boot.description] display.drv=Super VGA
  640x480 256 colors`. `runapp.bat` (nonshell) = reset INIs from `iniback`, `path=c:\;d:\windows\;d:\;e:\`,
  then `d:\windows\win %1..%9`; shell variant instead does `setini d:\windows\system.ini boot shell %1`.
  Emularity mounts `.zip` drives as *directories* (`mountZip(drive, …)` for each `dosbox_drive_X`):
  https://github.com/db48x/emularity/blob/master/loader.js (function around L325-350),
  README: em-dosbox is the DOS core https://github.com/db48x/emularity/blob/master/README.md
- The Solar System item that uses it — https://archive.org/details/SOLARSYS_WIN — metadata:
  `emulator=dosbox`, `emulator_ext=zip`, `emulator_start=d:\runapp SETUP.exe`,
  `dosbox_drive_d=emularity_win31/win31_nonshell.zip`, and the description literally opens with
  "(Sorry, but this program doesn't work in the emulator)". Matches our catalog note
  (`docs/retro-learning/02-game-catalog-recipes.md` P0 row).
  No CD-ROM in that path at all (dir mount only), which is consistent with the failure.
- **PCjs** ships in-browser Windows 3.10 machines: https://www.pcjs.org/software/pcx86/sys/windows/3.10/
  (not evaluated for CD-ROM/edutainment — unverified).
- **v86** has an official Win 3.1x guest guide: https://github.com/copy/v86/blob/master/docs/windows-31x.md
  — install into a 128 MB DOS 6.22 disk, `WQGHLT.386` CPU idling, `dmabuffersize=64`, optional
  OAK ATAPI CD driver + `MSCDEX.EXE /D:OEMCD001 /L:D`, SB16 driver, `vbesvga.drv` SVGA, absolute mouse
  via VBADOS. Machine-state API verified in
  https://github.com/copy/v86/blob/master/v86.d.ts (`save_state(): Promise<ArrayBuffer>`,
  `restore_state(state)`, `initial_state`, `set_cdrom`, `eject_cdrom`). CD is ATAPI *data only*:
  `src/ide.js` sets `CDROM_SECTOR_SIZE = 2048` and implements READ TOC/PAUSE/START-STOP but no
  PLAY AUDIO (https://github.com/copy/v86/blob/master/src/ide.js).
- RomM uses js-dos specifically for `win3x`/`win9x` platforms (third-party confirmation that this is the
  route of choice): https://docs.romm.app/5.3.0-alpha/using/in-browser-play/js-dos/

## 3. Persistence internals (js-dos 8.5.x)

- Player save = `props.save()` → `apiSave()` → `ci.persist(true)`, then `fsChanges.push(key, bytes)` or
  the built-in OPFS store `putChanges(changesUrl, bytes, opfsRoot)`:
  https://github.com/caiiiycuk/js-dos/blob/8.xx/src/player-api.ts (L11-73),
  `src/host/opfs.ts` (`getChanges`/`putChanges`/`deleteChanges`), key default = `<bundleUrl>.changes`,
  overridable with `fsChanges.urlToKey`.
- Non-zip persist payload ⇒ sockdrive sector changes (`apiSave` warns `sockdrive_save_in_the_middle`).
- `persist(onlyChanges)` over the transport layer first asks the worker for sockdrive deltas
  (`wc-persist-sockdrives`) and only then `wc-pack-fs-to-bundle {onlyChanges}`:
  https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/emulators.js (grep `persist(`) and
  https://github.com/js-dos/emulators/blob/8.xx/src/dos/dosbox/cpp/worker-protocol.cpp (L199-207,
  L407-426, `emsc_pack_fs_to_bundle` L998-1024).
- FS changes are a **file-level ZIP, mtime-filtered, entries STORED (uncompressed)**:
  `zip_recursively()` skips files with `getMTimeMs(...) <= changedAfterMs`, skips `.jsdos`, and calls
  `zip_set_file_compression(..., ZIP_CM_STORE, 0)` —
  https://github.com/js-dos/emulators/blob/8.xx/native/libzip/jsdos-libzip.c L110-200, L216.
  Consequence: a block image (qcow2/raw) that was written to is stored **whole** in every changes blob.
  `publish-sockdrive-bundle.html` says the same in prose: "since the bundle contains a block-level drive
  image … any modification to the drive alters the entire image, making differential updates ineffective".
- Sockdrive local writes: dirty sectors accumulate in a `Map` and are serialised (mini-lz4, sector+data
  chunks) by `drive.persist()`; read ranges are cached per-drive in OPFS
  (`OpfsStore`, `_meta` + `_block` files under `<opfsRoot>/sockdrive/<url-as-dir>`), and on load the
  delta is re-applied over fetched ranges:
  https://github.com/js-dos/emulators/blob/8.xx/src/sockdrive/sockdrive.ts (L57-79 preload/store,
  L214-247 serialise, L405-420 write/persist, L423-448 `traverseSockdriveChanges`) and
  https://github.com/js-dos/emulators/blob/8.xx/src/sockdrive/sockdrive-store.ts (L54-280 OpfsStore,
  L320-333 fallback to in-memory store).
  URL used by the guest is `<url>/<range>.raw` + `sockdrive.metaj` + `preload.raw` +
  `preload_ranges.metaj`; writes are *not* sent to the server, so a static file server is enough.
  CLI to build one: https://github.com/caiiiycuk/sockdrive `./cli sockify <jsdos_bundle> <prefix>
  <out_dir> <url> <out_bundle> [-b|-g]`, needs `guestfs-tools brotli qemu-system-i386 qemu-utils 7zip`.
  https://js-dos.com/publish-sockdrive-bundle.html ; sockdrive intro
  https://js-dos.com/getting-started.html (states "sockdrive is not supported by DOSBox (not -X) backend"
  and that write access to the *hosted* service needs a subscription — the static form does not).
- FS surface for integrations: `ci.fsTree()`, `ci.fsReadFile(p)`, `ci.fsWriteFile(p, bytes|stream)` all
  rooted at `/home/web_user` (`worker-protocol.cpp` L269, L300-320, L336-368 — chunked 4 MiB parts),
  `ci.screenshot()`, `ci.getRunningProgram()`, `ci.sendBackendEvent({type:"wc-trigger-event",
  event:"hand_savestate"|"hand_loadstate"})` (docs:
  https://js-dos.com/command-interface.html ; `hand_*` dispatch:
  https://github.com/js-dos/emulators/blob/8.xx/native/jsdos/jsdos-events.cpp L170-200 →
  `MAPPER_TriggerEventByName` https://github.com/js-dos/dosbox-x/blob/788fde9…/src/gui/sdl_mapper.cpp
  L3838-3849).
- DOSBox-X state files: `SaveState::save/load` write a **zip** to
  `working_dir + "/save/" + (slot+1) + ".sav"` unless `-savedir <path>` / `[dosbox] savefile=`:
  `src/misc/savestates.cpp` L467-480 (save), L608-621 (load); config surface
  `autosave`, `saveslot`, `savefile` in `src/dosbox.cpp` L1827-1844; `working_dir` is only *declared*
  (`= ""`) in the js-dos main (`native/jsdos/dosbox-x/jsdos-x-main.cpp` L199) and set in the SDL main
  (`src/gui/sdlmain.cpp` L9375 `working_dir = Cross::GetCurDir()`), and the worker chdirs to
  `/home/web_user` before start (`worker-protocol.cpp` L937, L1005) — so `hand_savestate` most likely
  drops `/home/web_user/save/1.sav`, which **is** inside the `fsTree/fsReadFile` root. Unverified.
- `props.editor.snapshot()` (8.5.4+) returns a complete `.jsdos` of current files — "A bundle snapshot is
  not an emulator CPU/RAM save state. External sockdrive and qcow2 disk resources are not embedded."
  https://js-dos.com/save-load-game-progress.html , https://js-dos.com/player-editor.html
- Guest RAM: `memsize` default is 4 MB under `C_EMSCRIPTEN` (vs 16 MB native) in the fork's
  `src/dosbox.cpp` L2065-2070; help warns ">15 MB may crash 286-PM programs (Windows 3.0 standard mode)".
  WASM is 32-bit (`MEMORY64=0`), initial heap 64 MiB with growth; MEMFS contents live in the JS heap.

## 4. MSB Solar System (1994) specifics

Sources: Microsoft KB mirror at jeffpar.github.io (articles last modified 08-NOV-2001) and the Archive.org
repack used for Emularity (`SOLARSYS_WIN/SOLARSYS.zip`, 140,708,650 B; member listing read by
range-fetching the zip tail + `https://archive.org/download/<item>/<zip>/<member>`).

- Installer: `SETUP.EXE` at disc root (110,774 B); README.TXT: start Windows, File→Run `<drive>:\setup`.
  IA metadata uses `d:\runapp SETUP.exe`.
- Install target `C:\MSKIDS\MSBSOLAR\` (KB Q151732 "default folder"; Q147861 "Listing of Files Installed
  and Modified" gives `C:\MSKIDS\MSBSOLAR` contents incl. `MSBSOLAR.EXE` 32,576 B, `BUSGAME1.EXE`
  362,240 B, `MSBSOLAR.TDF` 1,024,000 B, `MSBSOLAR.INI` 1,254 B) + `C:\MSKIDS\SHARED\STUFF\KIDSCAT.EXE`.
- Setup layout `MSBSOLAR/SETUP/SETUP.INF` (read from the item, 6,332 B) component sections:
  `[VfW Runtime]` (`AVIFILE.DLL`, `AVICAP.DLL`, `MSVIDEO.DLL`, `MCIAVI.DRV`, `DCISVGA.DRV`, `DISPDIB.DLL`,
  `DVA.386`), `[ACM Drivers]` (`MSACM.DLL/DRV`, `IMAADPCM.ACM`, `MSADPCM.ACM`, `ACMCMPRS.DLL`),
  `[AVI Codecs]` (`ICCVID.DRV` Cinepak 1.6.0.73, `IR21_R.DLL` Indeo 2.17, `IR32.DLL` Indeo 3.22,
  `MSRLE.DRV`, `MSVIDC.DRV` MS Video 1), `[OLE2]`, `[VSHARE]`, `[MediaPlayer]`, `[WaveMixIni]`+
  `[WaveMixSystem]` (`WAVEMIX.INI`, `WAVMIX16.DLL`), `[WinG]` (`WING.DLL 1.0.0.37`, `WINGDE.DLL`,
  `WINGDIB.DRV`, `WINGPAL.WND`, `WING32.DLL`), `[MSPAM]`, `[Kids Catalog]`, empty `[VideoforWindows]`.
  **No QuickTime component** in this disc's layout.
  Corroborated by KB Q151433 (`Video not available, cannot find 'vids:msvc'` … may be `cvid` or `iv32`).
- Runs **from** the CD: `MSBSOLAR/SYSTEM/MSBSOLAR.INI` (512 B, from the repack) has
  `[Media] count=2, mdf1=c:\mskids\msbsolar\msbsolar.mdf, cmf1=d:\msbsolar\msbsolar.cmf,
  root1=d:\msbsolar\, mdf2=c:\mskids\msbsolar\msbamb.mdf, cmf2=c:\mskids\msbsolar\msbamb.cmf,
  root2=d:\msbsolar\` — the 67,680,927-byte `MSBSOLAR.CMF` stays on the disc.
  (Also: `KbMemoryMin=5500`, `KbContiguousMin=3250` memory gates; per-sound-card `[SB16 Wave Out]` etc.)
- Minimum system (KB Q123733): 486 ≥25 MHz, 4 MB RAM (swap file ≥6 MB if <10 MB physical), 5 MB free
  disk, double-speed CD-ROM, MSCDEX 2.2+, SVGA 640×480 **256 colors** minimum, MS-DOS 5.0+, Windows 3.1+,
  MPC sound card that plays .WAV, mouse.
- No native game save: KB Q140768 "There is no way to save a game in Magic School Bus Explores the Solar
  System"; correct exit = Quit bell → Yes (exit hotkey ALT+F4 loses position). (Contrast: Human Body saves
  one position on graceful exit, token vanishes ~15 s; Ocean has explicit save slots.)
- Media/edition leads: item `MSBSOLAR` `MSBSOLAR.iso` 261,912,576 B; item
  `TheMagicSchoolBusExploresTheSolarSystem1994` `MSBSOLAR.iso` 261,943,296 B; our notes' TOSEC lead
  BIN 300,825,504 B / CUE 156 B. Arithmetic: 300,825,504 / 2352 = 127,902 and 127,902 × 2048 =
  261,943,296 → the raw image and the ISO describe the same single data area, i.e. **no Red Book audio
  tracks** on Solar System. (Inference from sizes only; the actual 156-byte CUE was not obtained.)
  Contrast Ocean item `mseo-101-01`: `MSEO101__01.CUE` 628 B fetched → 1 `MODE1/2352` track + 7
  `AUDIO` tracks in one `MSEO101__01.BIN` (425,269,824 B) → mixed mode, keep BIN/CUE.
- Other useful items: `SOLARSYS_WIN` (zip repack incl. `KIDSCAT/` demo catalog + `MSBSOLAR/` media,
  `MSBSOLAR/0/0…Z` animation chunks), `MSBEARTH_WIN`, `HUMANBODY_WIN`, `msee-100-01` (Earth ISO
  346,640,384 B), `msbr-100-01` (Rainforest). Home Kids KB index: https://jeffpar.github.io/kbarchive/id/homekids/

## 5. Dead ends / not verified

- Cannot mount `.cue` reliably via config in 8.xx (open issue #433) — needs an actual run.
- Where quick-save state files land in the wasm FS, and whether `ci.fsReadFile`/`fsWriteFile` can
  round-trip them (needed for "exact resume" on Solar System).
- Whether CD-DA playback (MCI `cdaudio`) is audible in the DOSBox-X wasm build with `sb16vibra`.
- `vm86`-style performance and Pi memory for a booted Win 3.1 guest (never measured).
- PCjs CD-ROM support (not evaluated).
- `dosbox-x.com` itself is now a **parked domain** (Epik) — cite the wiki via Wayback, e.g.
  http://web.archive.org/web/20221207040533/https://dosbox-x.com/wiki/Guide%3AInstalling-Windows-3.x
  (fetched 2026-12-06; "Installing Microsoft Windows 3.x in DOSBox-X", updated 2022-09-01). Key points
  quoted in the ADR: folder-mount install method, CD must be mounted before Windows starts, no folder
  mounts while booting a guest OS, `WIN <game.exe>` / `RUNEXIT` to launch a game directly, recommended
  `machine=svga_s3` (S3 Trio64) for 3.1x, SB16 defaults to IRQ7 while the driver package assumes IRQ5.
- No js-dos Win 3.1 cookbook page exists yet (unlinked bullet in the cookbook).

## Solar System track-count arithmetic (verified with `python3`, 2026-12-06)

```
300,825,504 / 2352 = 127,902        (remainder 0)   # our TOSEC-lead BIN size, raw MODE1/2352
127,902 × 2048    = 261,943,296                     # == MSBSOLAR.iso in TheMagicSchoolBusExploresTheSolarSystem1994
261,912,576 / 2048 = 127,887                        # == MSBSOLAR.iso in the MSBSOLAR item (15 sectors trimmed)
425,269,824 / 2352 = 180,812        (remainder 0)   # Ocean BIN, 8 tracks per its 628-byte CUE
```

So the Solar System raw image is exactly one data track's worth of sectors and the published ISO is
the same data at 2048 B/sector: **no Red Book audio on that disc** (per edition — still verify the
imported disc's CUE before trusting it). Ocean is the opposite: one BIN, `TRACK 01 MODE1/2352` plus
seven `AUDIO` tracks (CUE fetched from `mseo-101-01`).

## Probe harness location

`~/retro-media/_research/probe/` (outside the repo): `drive2.mjs` (Playwright-core launcher for
`~/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`), `probe4/6/7.html` (savestate +
changes probes), `cdprobe2.html` + `probe.iso`/`probe.bin`/`probe.cue` (synthetic CD fixtures,
inconclusive), `empty-fat16-256m.qcow2` (1,080 B from `br.cdn.dos.zone/js-dos/system/`).
Run: `cd ~/retro-media/_research/probe && python3 -m http.server 9331 --bind 127.0.0.1 &` then
`node drive2.mjs "http://127.0.0.1:9331/probe7.html"`. js-dos assets load from jsDelivr, so the probe
needs network; it is **not** committed and nothing here is app code.

## Round 7 (2026-12-08, cd-audio): msb-ocean mounted off a real mixed-mode dump — the gate closes, the game does not survive it

Task: the recipe's data-only ISO was the last thing standing between this title and CD
audio, so find a verified cue/bin dump, switch the CD source, install through the app and
listen. Done, measured through the production build (`node server/serve.mjs --port 8762
--dir dist`, fresh profile under `~/.cache/rl-work/ocean-audio/`). Full record:
`research/compatibility/msb-ocean.json`, the `cd-audio` evidence entry. The short version,
because it is a negative result worth keeping whole:

* **The dump.** `magic-school-bus-ocean/MSEO101__01.zip` (321,422,934 B, sha1
  `a47c60c5c7d40dcbd8ff67cf34770675c0759410` local = the item's sha1). Its redump sheet
  (`MSEO101__01 (Redump Standard, Windows).txt`, 1,694 B): error count 0, `TRACK 01
  MODE1/2352` 131,956 sectors + seven AUDIO tracks, DATA START 150 / DATA END 131,602.
  Track 1 inflated over HTTP Range carries volume `MSEO101__01`, 131,505 sectors of volume
  space, root at LBA 20 — the same table as the shipped ISO, so the disc's own
  `SETUP.EXE`/`MSBOCEAN`/`VFW` folder reads off it.
* **Rejected: `mseo-101-01`, the single 425 MB BIN+CUE this file has listed since July.**
  Self-contradictory: its cue starts TRACK 02 AUDIO at 29:13:52 = LBA 131,377 while its PVD
  declares 131,603 sectors of volume space, so mounting that cue cuts 226 sectors off the
  data track. Bad dump, not bad reader. (The recipe ships that item's `MSEO.IMG` — the
  2,048 B/sec, 131,603-sector image, self-consistent — but never its cue.)
* **The mount needs no builder change.** A cue needs its sibling BINs, so: folder-mount the
  zip (`mount e e`) and imgmount the cue out of that tree on D: (`imgmount d
  e/MSEO101__01.cue -t cdrom`) — the Busytown shape, and `mounts[].iso` already emits it for
  a `.cue` path. Read back out of the bundle the app built: those exact lines, 325,134,339 B,
  119 entries, the nine disc members verbatim (method 8, so the deflate streams were copied
  rather than re-framed) and MCICDA.DRV + the fourteen VfW members still at donor sizes.
  Install 253 s. `pnpm typecheck`/`lint`/`vitest` (462) green before and after.
* **Setup completed off the real disc** (shots 150→177): Kids Setup → copy → the disc's
  Video-For-Windows notice → its bundled VfW Setup still dies at Welcome→Continue → and Kids
  Setup finishes into Program Manager anyway, Microsoft Kids group open.
* **`CD Audio Error 26` is dead.** Zero appearances across six cold launches, where every
  round since 2026-12-07 got the dialog at ~36 s. msbsea now switches to its own 720x400
  mode, i.e. it accepted the disc.
* **And then the run dies inside the wasm VM.** 15-45 s after the game takes the screen:
  `RuntimeError: unreachable` (3 runs) / `RuntimeError: null function` (2), canvas frozen
  black (7 colours, mean 0.6) at 720x400, never repainting for the next 120 s, with **no
  `play-status` banner and no fatal overlay** — the family sees a black canvas and no
  explanation. Reproduced with the untouched `spikes/win31/app-play.mjs`, so it is not the
  instrumentation; and it is not a VfW version regression: the guest's changes ZIP still
  holds this recipe's patched SYSTEM.INI 2,349 B / WIN.INI 4,018 B and no MSVIDEO.DLL, so
  the disc's installer never replaced the 1.40 runtime we pack.
* **Sound was measured, and it proves nothing yet.** `app-play.mjs` has no audio tap, so the
  run used a scratch copy with ScummVM's `prelude.js` installed as an init script (its
  master-output AnalyserNode behind a zeroed gain; the new step kinds are `{"audio":label}`
  and `{"audioMax":true}`). First two post-install cold launches: **peak 0.0908 / rms 0.0160**
  at 45 s and peak 0.0433 / rms 0.0115 at 60 s — the first audio this title has produced in
  the app. But the tap cannot separate the CD-DA channel from the Sound Blaster, and 45 s
  after a cold boot is also when Windows' own startup chord plays. After the trap, 0.0
  throughout. No CD-audio claim in either direction.
* **So the shipped source went back to the ISO**, spec byte-identical to HEAD (verified by
  re-diffing the block and re-installing: 201 s, boots to Kids Setup, no trap). A disc that
  aborts the emulator is a worse promise to a five-year-old than a dialog a parent can click
  past. Level stays C4; no licence screen, no player named, no Band.ini SAVE this round, so
  nothing here supersedes round 5's in-session play.
* **Next experiment, in order:** (1) the same cue bundle with `[mixer] nosound=true` — that
  one line separates "this DOSBox-X build aborts on CD-DA playback" from "msbsea aborts on
  its own launch once the gate passes", and it is cheap; (2) `machine=svga_t8910` / `vga=6` /
  `output=texture` for the 720x400 mode; (3) whichever source survives, the beach → licence →
  SAVE → Home → cold Keep going drive that has now been deferred three rounds.
* Scratch (drivers, steps, the tap, this round's `bundle-conf.txt`) lives in
  `~/.cache/rl-work/ocean-audio/`; the disc is kept at `~/retro-media/msb-ocean/`
  (316 MB) with the probe logs in its `cue-probe/`.

## Round 8 (2026-12-08, ocean-nosound): the `[mixer] nosound=true` discriminator — the sound path is exonerated, and the cue disc does paint gameplay

Task: tell round 7's mid-game wasm abort apart — this DOSBox-X build's CD-DA/sound
path, or msbsea aborting on its own once the Error-26 gate passes? Two configs, three
cold launches each, one production build (`node server/serve.mjs --port 8762 --dir
dist`, profiles under `~/.cache/rl-work/ocean-nosound/`). Full record:
`research/compatibility/msb-ocean.json`, the `nosound-and-cue` evidence entry.

* **`[mixer] nosound=true` is not expressible in a recipe today.** `dosboxConf()`
  (`src/runtime/jsdos-builder.ts:536`) hardcodes `nosound=false`; there is no conf
  escape hatch in `JsdosBuildSpec`, and `src/runtime/**` was off-limits to this task.
  DOSBox-X's own `CONFIG` shell command cannot stand in: the fork this wasm is cut
  from sets `enable_config_as_shell_commands = false` (`src/shell/shell_cmds.cpp:265`,
  dispatch at `:344`). So the same internal state was produced from the host instead:
  `AudioContext` / `webkitAudioContext` / `OfflineAudioContext` deleted in the page
  *and* in every js-dos worker (`Worker.evaluate` on the `worker` event). The wasm's
  SDL shim (`2156741` in `public/vendor/js-dos/emulators/wdosbox-x.js`) then leaves
  `SDL2.audioContext` undefined and returns −1, and `MIXER_Init` takes its own nosound
  branch (`src/hardware/mixer.cpp:1183-1195`) — the same state the conf key selects,
  mixing still on the timer tick, no audio device. Delete, don't throw: a throwing
  constructor traps the wasm and would be counted as an abort. Proof it took: the app's
  own console logged `error creating audio port TypeError: AudioContext is not a
  constructor` (`emulators.js:1:35784`) and the page's Web Audio tap reported **0
  contexts / 0 samples** in the blocked runs against **2 contexts / taps 5** in the
  unblocked ones.
* **Table (aborts / 3 × survival).** Cue disc + audio device removed: **2/3 aborted**,
  at 17 s and 14 s; the survivor painted the game's opening animation, 123 colours /
  mean 90.3 (`306-blocked-game-opening.png`). Cue disc + audio on, same bundle, same
  profile, driver minus the block: **1/3 aborted**, at 14 s; both survivors painted the
  *same* opening animation with real output, peak 0.09419 / rms 0.019514 and peak
  0.08989 / rms 0.020175 (`308`, `309`). Shipped-ISO control: **not run** — a third
  install (270 MB + Kids Setup) did not fit the two hours after the incident below;
  round 7's ISO re-install (201 s, boots to Kids Setup, no trap) stands.
* **Verdict: not the sound path.** Blocking the audio device did not stop the abort
  (2/3 blocked vs 1/3 unblocked — the wrong direction for the theory, and n=3 is
  noise). And the aborts land 14-17 s after the Keep-going click, i.e. in the DOS
  banner / Windows boot, several seconds *before* my steps ever touched the game icon:
  that is the boot-flake family rounds 5-7 already record for this box, not a CD-DA
  death. Level stays C4, the shipped disc stays the ISO.
* **What round 8 kills is round 7's phrasing.** "Aborts the emulator before painting a
  pixel" is dead: with the redump cue mounted, four launches across the two arms got
  through Kids Setup (`300`-`304`, no Error-26 dialog anywhere — the gate is shut,
  reproducing round 7) and three of them reached **gameplay art** — the bus lifting off
  over the school, in both arms, with and without an audio device. Nobody has yet been
  watched past the opening into the beach, a diver's licence or a Band.ini SAVE, which
  is the one thing that would move this title.
* **INCIDENT, and the honest reason the control arm is missing.** The first cue install
  (`p-cue`, 289 s, Kids Setup completed, tree persisted by Home) had its **entire OPFS
  evicted** between two cold launches: profile 1.3 GB → 100 MB,
  `navigator.storage.getDirectory()` empty, `/opfs/games/msb-ocean/bundle/game.jsdos`
  → 404. Six launches then "aborted" at 2 s — which was not the emulator at all: the
  app correctly handed the child to Trouble (`310-trouble-after-opfs-eviction.png`)
  instead of the black canvas, and I nearly scored that as the crash. Measured cause:
  `navigator.storage.persist()` returns **false** in this profile and the app only asks
  for persistence from the parent's Storage screen (`src/admin/Storage.tsx:101`), never
  during an install — so a 325 MB bundle lives in evictable storage on a box at 92 %
  disk. Follow-up belongs in `src/lib/installer.ts` (out of this task's files).
  Re-installed (`p-cue2`, 223 s, 1.08 GB of OPFS in use) before the table above.
* **Also measured:** the disc's Kids Setup completes off the real mixed-mode disc with
  the audio device gone (300-304) — the setup path needs no sound; and the aborted
  runs' death screen is now the app's Trouble card (`311-boot-abort-trouble.png`), the
  `play-status` banner still absent, so a parent still gets no sentence about *why*.
* **Next, in order:** (1) one surviving cue launch watched for 3-5 minutes with clicks
  into the beach → licence → SAVE, and Home → cold Keep going on it; (2) a builder key
  for `[mixer]`/`[sdl]` (e.g. `conf` or a `nosound` flag) so the state tested here is a
  recipe option rather than a Playwright trick; (3) request persistent storage at
  install time, which is the difference between "installed" and "gone next week".
