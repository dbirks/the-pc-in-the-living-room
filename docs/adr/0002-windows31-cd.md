# 0002. Windows 3.1 CD-ROM games (Magic School Bus 1994–95) in the browser

Status: Proposed (research + headless probes; no Windows guest booted yet)
Date: 2026-12-06
Related: `0001` (js-dos runtime, self-hosting, persistence), `0003`/`0006` (acquisition, serving),
`0005` (v86 as the exact-snapshot runtime), `docs/retro-learning/02-game-catalog-recipes.md`
(`msb-solar-system`, `msb-human-body`, `msb-ocean`), `research/win31-notes.md` (raw evidence dump).

## Context

The three P0 titles (Solar System 1994, Human Body 1994, Ocean 1995) are **Windows 3.1 multimedia
CD-ROM applications**: they install a small set of files onto `C:\MSKIDS\<GAME>` and stream their
67 MB+ media archive from the disc at run time. To play them we need, in one runtime: a bootable or
folder-mounted DOS + Windows 3.1 guest, a read-only CD-ROM drive that is present *before* Windows
starts, 256-colour SVGA, Sound Blaster audio, Video for Windows codecs, and durable state.

Measured/verified constraints:

- js-dos 8.5.4 (npm `js-dos@8.5.4`, `emulators 8.5.3`) **does** ship a DOSBox-X backend
  (`backend: "dosboxX"`, `emulators.dosboxXWorker()`, `wdosbox-x.js` 285,604 B + `wdosbox-x.wasm`
  8,045,941 B; the wasm's own build stamp is `Aug 31, 2026 10:25:34pm` and the pinned submodule's
  `configure.ac` is `AC_INIT(dosbox-x,2026.08.31)` — a current DOSBox-X, not the 2022-era build the
  parked website implies). The DOSBox-X page states it runs OSes "up to Windows 98/ME" and recommends
  virtual drives for large Windows installs: https://js-dos.com/dosbox-x.html ; backend option list:
  https://js-dos.com/player-api.html and
  https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/types/emulators.d.ts
- js-dos' Windows-3.11 authoring preset exists (`Win 3.11`, `backend:"dosboxX"`) at
  https://github.com/caiiiycuk/js-dos/blob/8.xx/src/frame/editor/defaults.ts#L269 and a *live*
  published example is dos.zone's **Windows 3.11 SockDrive Test**:
  https://dos.zone/win311-sockdrive/ → bundle `https://br.cdn.dos.zone/published/br.ydoqmz.win311.jsdos`
  (850 B brotli → 2,606 B ZIP), fetched and decompressed on 2026-12-06; its `.jsdos/dosbox.conf` is
  quoted in the recipe below. Its `sockdrive.metaj` describes a `fat16-256m` disk
  (256 KiB ranges, `range_count` 963 ≈ 240 MB, ranges 59…962 "dropped" = empty → ~15 MB actually
  downloaded, ~10 MB preloaded).
- **Cross-origin isolation is not required** for this path: the DOSBox-X wasm is linked with
  `-sASYNCIFY=1` (or a JSPI variant), `-sMEMORY64=0`, `-sTOTAL_MEMORY=67108864`,
  `-sALLOW_MEMORY_GROWTH=1` and **no** `-sUSE_PTHREADS`/`-sSHARED_MEMORY`
  (https://github.com/js-dos/emulators/blob/8.xx/CMakeLists.txt#L97-L115 and
  `targets/dosbox-x-sdl2.cmake` L742-L807); `SharedArrayBuffer|pthread|Atomics` = 0 matches in the
  shipped `wdosbox-x.js`, `wdosbox.js`, `emulators.js`, `js-dos.js`; and a headless Chromium probe
  booted `dosboxXWorker` to a DOS prompt with `self.crossOriginIsolated === false` and no COOP/COEP
  headers (`research/win31-notes.md` §"Probe", probe4/probe7). RomM's docs claim the opposite
  ("DOSBox-X uses the `SharedArrayBuffer` API") — https://docs.romm.app/5.3.0-alpha/using/in-browser-play/js-dos/
  — treat that as unverified third-party prose; **re-test on the Pi** before we rely on it.
  (v86, by contrast, does have a shared-memory build: ADR 0005.)
- Wasm is 32-bit (`MEMORY64=0`) with growth enabled: the emulator heap tops out at the 4 GiB wasm32
  limit and practically at what the tab can hold. Everything the bundle contains is extracted into
  the emulator's in-memory FS (MEMFS) — so **a 262 MB CD image is ~262 MB of guest-adjacent RAM**.
  The guest RAM itself is small: `memsize` defaults to **4 MB** under `C_EMSCRIPTEN` in the pinned
  fork (`src/dosbox.cpp` L2065-2069), and Solar System only needs 4 MB (KB Q123733).

## Answers to the questions asked

1. **js-dos v8 + DOSBox-X?** Yes — `backend: "dosboxX"` (player option, `DosProps.setBackend`, or
   `emulators.dosboxXWorker()` directly). The backend is chosen by the **integration**, not by the
   bundle: `.jsdos/jsdos.json` in the published Win 3.11 bundle carries only `{"version":"8.3.3 …"}`.
   IMGMOUNT in the wasm build is the real DOSBox-X program (`-t iso`, `-t cdrom`→`iso`, qcow2,
   `sockdrive`), and cue parsing + WAV/FLAC/MP3/VORBIS/OPUS audio decoders are compiled into
   `wdosbox-x.wasm` (symbols below) — but `.cue` from `[autoexec]` is an **open bug** (#433).
   Memory: 32-bit wasm (`MEMORY64=0`, initial 64 MiB heap, growth on), guest `memsize` default 4 MB
   in this fork; a mounted image/ISO is held in the emulator's in-memory FS, so image size ≈ RAM.
   No SharedArrayBuffer, so no COOP/COEP requirement (measured).
2. **Who runs Win 3.1 in a browser today?** dos.zone (12 titles tagged Windows 3.1, plus a live
   **Win 3.11 via static sockdrive**), RomM (documents js-dos for `win3x`/`win9x`, incl.
   `WIN GAMEDIR\GAME`), Archive.org Emularity (em-dosbox + a 2.8 MB Windows 3.1 ZIP — and the MSB
   Solar System item that uses it says the game does **not** work), v86 (official Win 3.1x guide,
   data-only ATAPI CD), PCjs (Win 3.10 machines, CD unverified). Nobody found runs Win 3.1 **CD-ROM
   edutainment** in a browser today.
3. **Where does the guest OS come from?** Nothing proprietary ships in this repo; the parent imports
   licensed media. Reference/prebuilt artifacts measured today: `emularity_win31/win31.zip`
   (2,790,594 B → 5,508,033 B, 83 entries, `SVGA256.DRV` + WinG + SB16 drivers already wired in
   `SYSTEM.INI`), floppy sets `win-311-disk` (retail 3.5" 10,323,359 B) and `wfw311-disk`, js-dos'
   empty `system-fat16-256m.qcow2` (1,080 B sparse) and its published Win 3.11 sockdrive
   (~15 MB of populated 256 KiB ranges out of 963). Fastest reproducible route: **start from a
   folder-mounted Windows 3.1 tree of that shape, run the game's `SETUP.EXE` once inside the
   emulator, then keep the resulting folder as the template** (no boot, no image, per-file diffs).
4. **Persistence for a big C:** js-dos' changes blob is a **ZIP of whole changed files**
   (`mtime > fsCreatedAt`, entries STORED) — perfect for a folder-mounted C:, bad for an image:
   probe8 showed a merely *mounted* qcow2 re-appearing in every save. Writable block storage means
   **sockdrive** (256 KiB ranges over HTTP + OPFS read cache + LZ4 sector-delta export) or v86
   async/parts images. DOSBox-X' native `-t overlay` mount is a possible middle ground (untested).
   There is no generic "sockdrive for the guest filesystem".
5. **MSB 1994–95 specifics** — see "MSB install/run facts" above: `SETUP.EXE` at CD root run from
   inside Windows, installs to `C:\MSKIDS\MSBSOLAR`, needs `D:\MSBSOLAR\MSBSOLAR.CMF` mounted at run
   time, wants SVGA 640×480 256 colours, ships its own VfW 1.1 + WinG 1.0 + Cinepak/Indeo/MS-RLE
   codecs and WaveMix, needs **no QuickTime**, and (Solar System) has **no native game save**.
   Solar System's disc is data-only by arithmetic (ISO 261,943,296 B = raw BIN 300,825,504 B /
   2352 × 2048), so ISO mounting is sufficient for it; Ocean is genuinely mixed-mode (8 tracks).
6. **Recommendation** — below ("Decision" + "Worked recipe"), with the six tests in "Test first"
   run before any app code.

## Options considered

| Option | Evidence | Verdict for P0 Win 3.1 CD titles |
| --- | --- | --- |
| **A. js-dos 8.5.4 `backend:"dosboxX"`, folder-mounted C: + CD (recommended)** | DOSBox-X guide "Installing in a mounted folder" ("the easiest" method; only loss is 32-bit disk/file access, which "no software needs"): http://web.archive.org/web/20221207040533/https://dosbox-x.com/wiki/Guide%3AInstalling-Windows-3.x (the live `dosbox-x.com` domain is **parked/Epik** as of 2026-12-06 — cite the Wayback snapshot, not the bare URL). js-dos folder mounts are the normal path (`mount c .`) and are exactly what js-dos' own **changes** mechanism persists (https://js-dos.com/save-load-game-progress.html). | Best fit: small (tens of MB) writable C:, per-file differential saves, no boot image, works with js-dos' save/load API. |
| **B. js-dos `dosboxX` + bootable FAT16 qcow2 (or self-hosted sockdrive) as C:** | Same guide ("Booting from a DOS HDD image"); js-dos ships empty `system-fat16-256m.qcow2` ("a good choice for … MS-DOS, Win 3.11", 1,080 B sparse, `HTTP 200` measured) at https://br.cdn.dos.zone/js-dos/system/system-fat16-256m.qcow2; qcow2 **is** compiled into the wasm (`targets/dosbox-x-sdl2.cmake` L574 `src/ints/qcow2_disk.cpp`); live Win 3.11 sockdrive bundle above; sockdrive spec/CLI https://js-dos.com/publish-sockdrive-bundle.html, https://github.com/caiiiycuk/sockdrive. | Needed for Win 9x and for guests that must boot; **worse persistence** — js-dos' changes archive is *file*-level (`zip_recursively()` keeps files with `mtime > fsCreatedAt` and stores them **uncompressed**, `native/libzip/jsdos-libzip.c` L110-200), so any write dirties the whole image and the whole image is re-archived on save. Worse: a disk image injected as a separate `initFs` entry (i.e. anything the app adds after the base bundle) has an mtime newer than `fsCreatedAt`, so it lands in **every** changes archive even if the guest never writes to it — measured in probe8, where `persist(true)` (1,885 B ZIP) contained the mounted `system-fat16-256m.qcow2`. Sockdrive avoids this (sector deltas), but converting needs native tooling (`qemu-utils`, `guestfs-tools`, `brotli`, `7zip`) and the write path is in-memory + delta file, not OPFS write-through (`src/sockdrive/sockdrive.ts` L405-420). |
| **C. Archive.org Emularity (em-dosbox + Win 3.1 ZIP, no boot)** | Item metadata read for `SOLARSYS_WIN`: `emulator=dosbox`, `emulator_ext=zip`, `emulator_start=d:\runapp SETUP.exe`, `dosbox_drive_d=emularity_win31/win31_nonshell.zip`, description begins *"(Sorry, but this program doesn't work in the emulator)"* (https://archive.org/metadata/SOLARSYS_WIN). The Win 3.1 core is a **2.79 MB ZIP of a minimal Windows 3.1 directory** (`win31.zip` 2,790,594 B; `win31_nonshell.zip` 2,799,978 B; `win31-bloat.zip` 9,012,405 B; 83 entries, 5,508,033 B unpacked) downloaded and listed on 2026-12-06: `WINDOWS/{WIN.COM,PROGMAN.EXE}`, `WINDOWS/SYSTEM/{KRNL386,USER,GDI,WIN386,SVGA256.DRV,VDDSVGA.386,WING.DLL,WINGDE.DLL,WINGDIB.DRV,MMSYSTEM.DLL,MCIWAVE.DRV,SB16SND.DRV,SB16FM.DRV,DOSX.EXE,VBRUN*.DLL}`, `iniback/{SYSTEM.INI,WIN.INI,…}` (`display.drv=SVGA256.DRV`, `[boot.description] Super VGA 640x480 256 colors`), `runapp.bat` (`copy d:\iniback\*.* d:\windows\` then `d:\windows\win %1…`). https://archive.org/details/emularity_win31 ; mounting code `mountZip(drive, url)`: https://github.com/db48x/emularity/blob/master/loader.js | Proves the *shape* (Windows 3.1 as a mounted folder, launched as `WIN <game.exe>`) and gives us a 2.8 MB reference tree — but it is **em-dosbox (DOSBox 0.7), which has no boot, no CD-ROM and no Windows codecs**, which is exactly why the IA item declares this title broken. Not our runtime; useful as a template ancestor + licence-encumbered (do **not** vendor it). |
| **D. v86** | Official guide for a Win 3.1x guest incl. ATAPI CD (OAKCDROM.SYS + MSCDEX `/L:D`), SB16 driver and VBE SVGA driver: https://github.com/copy/v86/blob/master/docs/windows-31x.md ; `cdrom`/`set_cdrom`/`eject_cdrom`/`save_state`/`restore_state`: https://github.com/copy/v86/blob/master/v86.d.ts | Our **exact-resume** runtime (ADR 0005) and the fallback if DOSBox-X's MSCDEX path misbehaves. Costs: full PC boot, `hda` image handling, and v86 CD is **ISO-9660 data only — no CD-DA** (`src/ide.js` `CDROM_SECTOR_SIZE = 2048`, no PLAY AUDIO). |
| **E. PCjs** | Windows 3.10 machines exist: https://www.pcjs.org/software/pcx86/sys/windows/3.10/ | Curated, single-machine, no CD-DA story we verified; no write/persistence story we can reuse. Rejected for P0. |
| **F. EmulatorJS / DOSBox-Pure** | Libretro docs https://docs.libretro.com/library/dosbox_pure/ and EmulatorJS issue #1265 (cited in `docs/retro-learning/01-background-evidence.md`) | DOSBox-Pure has no boot/CD-DA-in-Windows story better than ADR 0001's findings; deferred. |

## CD-rom specifics behind the choice (evidence)

- `IMGMOUNT -t` accepts `floppy|hdd|iso|ram` and maps `cdrom`→`iso` ("Tiny hack for people who
  like to type -t cdrom", `src/dos/dos_programs.cpp` L5921-5928), so `-t iso` and `-t cdrom` are the
  same thing; a `-t cd-rom` spelling is *not* in the accepted list.
- `.cue` mounting through `dosbox.conf`/`[autoexec]` is an **open bug** in js-dos 8.xx while `.iso`
  and directory CD-ROMs work: https://github.com/caiiiycuk/js-dos/issues/433 (open, 2026-06-19;
  the reporter `dreamfox829` states `mount d ./cd -t cdrom` and `imgmount d ./cd/track.iso -t iso`
  "all work successfully" in https://v8.js-dos.com/studio/ and only the `.cue` index fails, with
  `Could not load image file … MSCDEX: Failure: Invalid file or unable to open`; the maintainer
  `caiiiycuk` replies "I am not sure, need to take a look…";
  commenter `mwneuendorf` 2026-10-29 reports `imgmount d CD\mycd.cue -t cd-rom` placed *after* the
  `c:` switch line works — note the `-t` spelling he quotes is not an accepted type, so read that
  report cautiously; `Benman2785` says cue works via the DOSBox-X GUI but not via config).
  Related closed feature request: https://github.com/caiiiycuk/js-dos/issues/171 (maintainer:
  "Should work out of box for dosbox-x in js-dos 8.xx").
  The cue parser **is** compiled into the shipped wasm (`src/dos/cdrom_image.cpp` at
  `targets/dosbox-x-sdl2.cmake` L197; `CDROM_Interface_Image::{BinaryFile,AudioFile}` + `drwav_*`,
  `drflac_*`, `drmp3_*`, `stb_vorbis_*` in
  `https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/wdosbox-x.js.symbols`), and raw
  `FILE "x.bin" BINARY` sheets take the `BinaryFile` path (no decoder needed) —
  `src/dos/cdrom_image.cpp` L1435-1455. A synthetic single-track ISO + matching BIN/CUE pair built
  for this spike did **not** mount in any mode (probe aborted inside the wasm with an uncaught
  `ErrnoError`), so the CD route is *unverified*, not failed. Test it first with a real image.
- **Solar System's disc is data-only.** Our TOSEC lead is BIN 300,825,504 B + CUE 156 B
  (`docs/retro-learning/02-game-catalog-recipes.md:31`); `300,825,504 / 2352 = 127,902` exactly
  (raw MODE1/2352) and `127,902 × 2048 = 261,943,296` — exactly the size of `MSBSOLAR.iso` in
  https://archive.org/details/TheMagicSchoolBusExploresTheSolarSystem1994 (261,943,296 B; sibling
  item `MSBSOLAR` has 261,912,576 B = 127,887 sectors). A data-only conversion of the whole disc is
  therefore enough for this title: **use ISO, not BIN/CUE, for `msb-solar-system`.**
  Contrast Ocean: `https://archive.org/download/mseo-101-01/MSEO101__01.CUE` (628 B, fetched)
  declares `TRACK 01 MODE1/2352` + **seven `AUDIO` tracks** in one `MSEO101__01.BIN`
  (425,269,824 B) → mixed mode, needs cue/bin, and CD-DA must be audible. Human Body: re-check its
  cue the same way before promising audio (previous lead CUE 154 B ⇒ likely data-only, unverified).
- **IMGMOUNT, MSCDEX and ATAPI attachment are real in the pinned fork**: `MountIso` is
  `src/dos/dos_programs.cpp` L7519, reached from `-t iso` at L6154-6165 and from the GUI at L7875;
  `-t` is lower-cased and `cdrom` is normalised to `iso` ("Tiny hack for people who like to type
  -t cdrom", L5921-5926) before the accepted set `floppy|hdd|iso|ram` is checked. Error/help
  strings `MSCDEX: Mounting iso file as cdrom`, `Mounting a directory as CD-ROM gives an limited
  support`, `cd-rom insertion delay` are present in `wdosbox-x.wasm`. The DOSBox-X guide's
  known-limitations section says a CD must be mounted **before** starting Windows 3.x or the drive
  is simply missing.

## MSB 1994–95 install/run facts (Microsoft KB + the disc itself)

- Installer is `SETUP.EXE` **at the CD root**; you run `<drive>:\setup` *from inside Windows*
  (Program Manager → Run): `https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip/README.TXT`
  (3,305 B, read 2026-12-06) and `https://archive.org/metadata/SOLARSYS_WIN`
  (`emulator_start=d:\runapp SETUP.exe`).
- Install layout + file list: KB Q147861 "MSB Solar: Listing of Files Installed and Modified"
  (https://jeffpar.github.io/kbarchive/kb/147/Q147861/) → `C:\MSKIDS\MSBSOLAR\` with
  `MSBSOLAR.EXE` 32,576 B, `BUSGAME1.EXE` 362,240 B, `MSBSOLAR.TDF` 1,024,000 B, `MSBSOLAR.INI`;
  folder choice is fixed at install time but movable if `Msbsolar.ini` is edited (KB Q151732:
  https://jeffpar.github.io/kbarchive/kb/151/Q151732/).
- The disc's own setup layout `MSBSOLAR/SETUP/SETUP.INF` (6,332 B, read from the same item) lists
  the components the installer copies: `[VfW Runtime]` (AVIFILE/MSVIDEO/MCIAVI/AVICAP/DCISVGA/
  DISPDIB/DVA.386), `[ACM Drivers]` (MSACM, IMA_ADPCM, MS_ADPCM), `[AVI Codecs]` (**ICCVID**
  Cinepak 1.6.0.73, **IR21_R** Indeo 2.17, **IR32** Indeo 3.22, MSRLE, **MSVIDC** MS Video 1),
  `[OLE2]`, `[VSHARE]`, `[MediaPlayer]`, `[WaveMixIni]`/`[WaveMixSystem]` (WAVEMIX.INI,
  WAVMIX16.DLL), `[WinG]` (WING.DLL 1.0.0.37, WINGDE.DLL, WINGDIB.DRV, WINGPAL.WND, WING32.DLL),
  `[MSPAM]`, `[Kids Catalog]`, and an **empty `[VideoforWindows]`** section. **No QuickTime** in
  this layout; a missing codec produces *"Video not available, cannot find 'vids:msvc'"* (may say
  `cvid` or `iv32`) — KB Q151433 https://jeffpar.github.io/kbarchive/kb/151/Q151433/.
  So: Video for Windows 1.x + WinG 1.0 + Cinepak/Indeo/MS-VGA codecs, all supplied by the disc.
- Minimum system (KB Q123733 https://jeffpar.github.io/kbarchive/kb/123/Q123733/): 486 ≥25 MHz,
  **4 MB RAM** (swap ≥6 MB if <10 MB), 5 MB disk, double-speed CD with **MSCDEX ≥2.2**, SVGA
  640×480 **256 colours** ("requires a minimum of 256 colors"), MS-DOS ≥5.0, Windows ≥3.1, MPC sound
  card playing .WAV, mouse. (Ocean: same shape, 8 MB recommended, "sound card able to play CD audio
  through the sound card" — KB Q139079.)
- **No native progress save in Solar System**: KB Q140768
  https://jeffpar.github.io/kbarchive/kb/140/Q140768/ — *"There is no way to save a game in Magic
  School Bus Explores the Solar System"*; the correct exit is the Quit bell → Yes (ALT+F4 loses
  position). Human Body saves one position on graceful exit (token gone in ~15 s); Ocean has
  explicit slots. ⇒ `msb-solar-system` gets `ResumeMode = restart` unless a machine snapshot is
  proven (ADR 0005 is the planned proof).
- The media stream lives on the disc at run time: `MSBSOLAR/SYSTEM/MSBSOLAR.INI` (512 B, read from
  the item) has `[Media] count=2 … cmf1=d:\msbsolar\msbsolar.cmf root1=d:\msbsolar\` while the
  installed MDF sits on `c:\mskids\msbsolar\` — i.e. **D: must stay mounted during play**, which
  matches the later "stop before ejecting" issue (KB Q269807).

## The overlay/writable-image question the handoff asks about

There is no js-dos "sockdrive overlay" for *filesystem* writes, but DOSBox-X itself has a native
**overlay drive**: `MOUNT D <dir> -t overlay` stacks a writable overlay onto an already-mounted
read-only drive (`progs.cpp` L1387/L1474-1482/L1756-1810, `PROGRAM_MOUNT_OVERLAY_NO_BASE/_REPLACE/_ERROR`
messages, no stacking allowed), and the overlay lives in `.DBOVERLAY*` files in that directory
(`src/dos/drive_overlay.cpp` L46 `prefix_overlay = ".DBOVERLAY"`, L501). In js-dos that is still
inside MEMFS (so the *base* stays in RAM), but the writes become small per-file overlay artefacts
that the changes ZIP will pick up individually — worth a spike line, unverified.
The block-level answer is sockdrive (sector deltas + OPFS range cache, `src/sockdrive/*.ts`), and
js-dos' own per-file changes archive is the filesystem-level answer.

## Decision

For `msb-solar-system` (and the 1994–95 Win 3.1 MSB family generally):

1. **Runtime: js-dos `8.5.4` pinned, `backend: "dosboxX"`, `workerThread: true`, self-hosted
   assets** (ADR 0001's asset manifest already lists `wdosbox-x.js`/`.wasm`; add both to the
   precache list). No COOP/COEP requirement in the first spike; re-measure on the Pi.
2. **Guest: Windows 3.1 in a *folder* mounted as C:** — not a disk image. Import a
   parent-provided/licensed Windows 3.1 (or WfW 3.11) tree + the *installed* game layout under
   `MSKIDS\MSBSOLAR`, exactly the shape the 2.8 MB Emularity reference package proves workable
   (our template is built from authorised media; the Emularity ZIP itself is proprietary and is
   **not** vendored). Folder mounts are the only thing js-dos' differential save understands
   cheaply (Option B's whole-image re-archival is measured above).
3. **CD: read-only, mounted before Windows.** `msb-solar-system` ships as **one data-only ISO**
   (`imgmount d … -t iso`) because the disc has no audio tracks (arithmetic above); mixed-mode
   titles (`msb-ocean`) stay **BIN/CUE** and are blocked behind the cue test in "Test first".
4. **Direct-to-game launch** via `[autoexec]`, using the documented
   `WIN <path>\game.exe` mechanism (no splash, no Program Manager) —
   `http://web.archive.org/web/20221207040533/https://dosbox-x.com/wiki/Guide%3AInstalling-Windows-3.x`
   §"Starting a Windows game from DOS" (optionally wrapped in `RUNEXIT` to return to DOS on exit).
5. **Save = filesystem changes only** (per-file ZIP, `props.save()` / `ci.persist(true)`) through
   our own `fsChanges.push/pull` into OPFS with a stable key (ADR 0001's rule: key on
   installation id + edition hash + engine version, never on a blob URL). Exact resume stays
   `restart` for Solar System until a snapshot is proven (v86, ADR 0005; the js-dos
   `[dosbox] savefile=` route is *promising but unverified* — see Persistence).
6. Never put a writable disk image or a runtime-injected CD alongside the base bundle if the save
   must stay small: the changes archive stores whole modified files, and anything injected after the
   base bundle counts as modified. Keep the CD read-only **inside** the bundle and C: as a folder.

## Worked recipe (target state; every option traced)

Bundle layout (`.jsdos` = ZIP; `.jsdos/dosbox.conf` is mandatory — https://js-dos.com/jsdos-bundle.html):

```
games/msb-solar-system/bundle/game.jsdos
├── .jsdos/dosbox.conf
├── .jsdos/jsdos.json                  {"version":"8"}
├── WINDOWS/…                          licensed Windows 3.1 tree (folder-mounted as C:)
├── MSKIDS/MSBSOLAR/…                  installed game (2.6 MB per KB Q147861)
├── MSKIDS/SHARED/STUFF/KIDSCAT.EXE    (optional; the disc's catalog launcher)
└── cd/MSBSOLAR.ISO                    data-only image, 261,943,296 B (read-only)
```

`.jsdos/dosbox.conf` — DOSBox-X sections/options taken from the js-dos Win 3.11 preset
(`defaults.ts` L269-300), the live dos.zone Win 3.11 bundle, and the DOSBox-X guide:

```ini
[sdl]
autolock=false
mouse_emulation=integration

[dosbox]
title=Magic School Bus - Solar System
memsize=16            ; fork default is 4 MB under C_EMSCRIPTEN; KB minimum is 4 MB
machine=svga_s3       ; guide: "for Windows 3.1x the recommended display adapter is the S3 Trio64"
savefile=state.sav    ; [dosbox] savefile/saveslot exist (dosbox.cpp L1837-1843); see Persistence

[dos]
ver=6.22
hard drive data rate limit=0
floppy drive data rate limit=0

[cpu]
cputype=pentium
core=auto
integration device=true
cycles=auto

[pci]
voodoo=false

[sblaster]
sbtype=sb16vibra      ; the Win 3.11 preset uses sb16vibra; guide warns SB16 defaults to IRQ7
sbbase=240
irq=7
dma=1
hdma=5

[midi]
mpu401=intelligent
mididevice=default

[ide, primary]
int13fakeio=true
int13fakev86io=true

[ide, secondary]
int13fakeio=true
int13fakev86io=true
cd-rom insertion delay=4000   ; string present in wdosbox-x.wasm; used by js-dos' Win9x preset

[render]
scaler=none

[autoexec]
echo off
mount c .
imgmount d cd/MSBSOLAR.ISO -t iso
c:
set path=c:\windows;%path%
set temp=c:\windows\temp
win C:\MSKIDS\MSBSOLAR\MSBSOLAR.EXE
```

Notes on the six non-obvious lines:

* `mount c .` (bundle root = C:) is js-dos' default convention
  (`src/dos/bundle/dos-bundle.ts` `defaultConfig`/`autoexec()`) and the only shape its changes
  archive diffs per file.
* The CD *must* be mounted before `win` — DOSBox-X guide, "Known limitations".
* `imgmount d … -t iso` rather than a `.cue`: js-dos issue #433 (open). `-t cdrom` is identical to
  `-t iso` in this fork; one reporter claims a cue mounts when the line comes *after* the `c:`
  switch. Treat as untested.
* `win <game.exe>` is documented as the silent-launch route (guide, "Starting a Windows game from
  DOS"); `RUNEXIT` (3rd party) exits Windows with the game so the tab can close cleanly. Use the
  absolute form `C:\WINDOWS\WIN.COM C:\MSKIDS\MSBSOLAR\MSBSOLAR.EXE` and **check the working
  directory** in the spike — the Emularity precedent (`runapp.bat`) `cd`s to `C:\` first.
* `savefile=` is what makes the DOSBox-X state file land inside the js-dos FS at all (Persistence
  table); leave it out and quick-save is unreachable.
* `memsize`/`vmemsize` stay small (16 MB) deliberately: guest RAM is wasm heap, and the KB minimum
  is 4 MB.

JS options (exact keys verified against
https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/types/emulators.d.ts and ADR 0001):

```ts
const props = Dos(el, {
  url: `/opfs/games/msb-solar-system/bundle/game.jsdos`, // stable key for changes
  pathPrefix: "/vendor/js-dos/emulators/",
  backend: "dosboxX", backendLocked: true, workerThread: true,
  autoStart: true, kiosk: true, volume: 0,
  opfsRoot: `retro-learning/${installationId}`,   // isolates saves per installation
  quickSave: false,                              // hide F6/F7 until snapshot is proven
  fsChanges: { local: true, urlToKey: async () => saveKey, pull, push, delete: del },
  onEvent: (name, ci) => { if (name === "ci-ready") runtime.attach(ci); },
});
```

Authoring an equivalent bundle offline (what the parent's "install" run should reproduce):
Emularity-style folder mount + `win` (`https://archive.org/download/emularity_win31/win31.zip`
`runapp.bat` is the precedent), or with js-dos Game Studio https://v8.js-dos.com/studio using the
**Win 3.11** preset, then `mount c .` + `imgmount d` + `<CD>:\setup`.

## Persistence plan

| Layer | Mechanism | Verified how | Cost |
| --- | --- | --- | --- |
| Native game save | Solar System: **none** (KB Q140768). Ocean: explicit slots (`BD*.GVD/.PAG/.STR`). Human Body: one resume slot on graceful exit. | KB text only | n/a |
| Installed state + Windows INI churn | js-dos changes: `props.save()` → `ci.persist(true)` → **ZIP of files whose mtime > bundle-extract time, entries STORED (uncompressed)** → our `fsChanges.push(key, bytes)` → OPFS. On boot we pass the stored bytes back as an extra InitFs entry (js-dos does this itself for the local store; `urlToKey/pull/push/delete` documented at https://js-dos.com/save-load-game-progress.html). | `src/player-api.ts` L11-52, `src/host/opfs.ts` `putChanges`, `worker-protocol.cpp` L998-1024 + `jsdos-libzip.c` L110-200; measured in headless probe7/probe8 (`persist(true)` → 1,885 B ZIP containing `PROBE.TXT`, `.jsdos/dosbox.conf`, and the mounted qcow2) | proportional to *changed files*; Win 3.1 churn is KB-scale ⇒ ideal |
| Writable disk **image** | Same ZIP but the whole image file re-appears in every changes bundle; js-dos itself says save/load "does not work properly" for block-image bundles (https://js-dos.com/publish-sockdrive-bundle.html) and the hosted sockdrive writes need a subscription (https://js-dos.com/getting-started.html) | measured (probe8: an injected qcow2 shows up in `persist(true)` even untouched) + source | avoid for P0 |
| Guest-FS overlay (DOSBox-X native) | `MOUNT X <dir> -t overlay` over a read-only base; writes land in `.DBOVERLAY*` files, so only those small files enter the changes ZIP. Not in any js-dos doc; unverified in the wasm build | `src/dos/drive_overlay.cpp` L46, L501; `src/dos/dos_programs.cpp` L1387, L1474, L1756-1810 | candidate if per-file churn turns out too big |
| Sockdrive (if we must boot) | Reads streamed as `…/<range>.raw` (256 KiB), read cache in OPFS (`OpfsStore`, `<opfsRoot>/sockdrive/<url-dir>/_meta|_block`), writes kept in memory and exported by `ci.persist(true)` as a url+LZ4-sector-delta blob (`traverseSockdriveChanges` re-reads it on load) | `src/sockdrive/sockdrive.ts` L57-79, L405-420, L423-448; `sockdrive-store.ts` L54-280; dos.zone Win 3.11 `metaj` | build-time `sockify` needs native qemu/guestfs |
| Exact machine state | (a) **v86** `save_state()`/`restore_state()` — ADR 0005. (b) **js-dos/DOSBox-X quick state**: `ci.sendBackendEvent({type:"wc-trigger-event",event:"hand_savestate"})` writes a ZIP **into the emulator FS** when `[dosbox] savefile=` is set; probe4/probe7 measured `state.sav` = 66,810 B then 77,034 B with `PK` magic, listed by `ci.fsTree()`, readable by `ci.fsReadFile`, re-injected by `ci.fsWriteFile` and accepted by a following `hand_loadstate` **without error** — and it then rides along inside `persist(true)` (77,628 B ZIP containing `state.sav`), so one save artefact can carry files *and* machine state. Without `[dosbox] savefile=` no file appears anywhere in `fsTree()` and the wasm throws an uncaught `ErrnoError` (probe2/probe3) — consistent with `savestates.cpp` L467-471 trying `Cross::CreateDir("/save")` at the FS root while `working_dir` is never assigned in the js-dos main (`jsdos-x-main.cpp` L199). Guest-level fidelity (does the screen come back identical?) was **not** shown: the input-diff test never moved the guest (h1 == h2). | `savestates.cpp` L467-480/L608-621, `dosbox.cpp` L1837-1843 (`saveslot`, `savefile` in `[dosbox]`), probe4/probe5/probe7 in `research/win31-notes.md` | state grows with used RAM (~70 KB at 4 MB DOS; expect a few MB under Windows) ⇒ **candidate** for Solar System "Continue"; must be proven before we advertise it |

Rules carried over from ADR 0001 and the handoff: pause the guest before capturing, publish one
generation pointer after a successful flush, keep 3 generations, hold the
`retro-learning:active-emulator` Web Lock, and stop the guest before unmounting the CD (KB Q269807).
Treat `restart` as the honest label until (b) above is proven.

## Test first (ordered, before any app code)

1. **CD mount + read**: build one bundle with a *real* data ISO of Solar System on `D:`; assert
   `dir d:` lists `MSBSOLAR`, and that the game starts. (Synthetic ISO/BIN/CUE probes failed inside
   the wasm with an uncaught `ErrnoError` — unknown whether our fixture or js-dos is at fault.)
2. **`.cue` mount** with Ocean's real `MSEO101__01.{BIN,CUE}` (425 MB, ~8 tracks), trying
   `imgmount d … -t cdrom` (what upstream's `-t` accepts; `cd-rom` is rejected) before and after the
   `c:` switch — then whether CD-DA is audible (`ci.events().onSoundPush` tap + a human ear).
3. **Windows 3.1 in a folder mount** under `dosboxX`: does Program Manager paint 640×480×256 with
   `SVGA256.DRV`/`machine=svga_s3`, and does the SB16/WaveMix path produce sound?
4. **Installer run**: capture `SETUP.EXE` screen transitions and the resulting file tree; diff it
   against KB Q147861's list (a scenario, not a hardcoded sleep).
5. **Snapshot fidelity**: `[dosbox] savefile=state.sav` + `hand_savestate` → `fsReadFile` →
   `fsWriteFile` → `hand_loadstate`, asserting a *pixel* or *guest-file* difference is restored.
6. **Memory/quota on the Pi**: peak tab RSS with the 262 MB ISO mounted (MEMFS), `memsize=16`,
   audio+video playing; and `navigator.storage.estimate()` before/after.
7. Re-check **COOP/COEP**: ADR 0006 assumes `require-corp` may be needed for DOSBox-X/v86; DOSBox-X
   in js-dos does not need it (measured). Decide the header policy per runtime once (6) is known.

## Consequences / risks

* **RAM**: the CD is in-tab memory; ~262 MB (Solar System) on top of the 8 MB runtime + Windows.
  On a Pi this is the first thing that will hurt; a trimmed ISO (only `MSBSOLAR/*` + `README.HLP`)
  is legitimate but changes the artefact we hash.
* **Cue/mixed-mode** is the biggest open technical risk (open upstream issue + our failed synthetic
  probe). Mitigations: ISO-only titles first; ask upstream for `imgmount -t cd-rom file.cue` parity
  with the GUI path; or move mixed-mode titles to v86 (no CD-DA there either) / drop CD audio.
* **Proprietary OS**: nothing Windows/game-related goes in the repo (README rule); the template is
  built from the parent's own media and stored per installation; the public `emularity_win31` ZIP is
  research reference only.
* **Codec/version drift**: `dosbox-x.com` is parked; the authoritative wiki text is only reachable
  via Wayback. Pin the fork commit we audited (`788fde99d3d451eab3621009186e5abe516f2b9c`, recorded
  from `gh api repos/js-dos/emulators/contents/native/dosbox-x` at tag `v8.5.3`; that commit's
  `configure.ac` says `AC_INIT(dosbox-x,2026.08.31,…)` and the shipped `wdosbox-x.wasm` embeds the
  build stamp `Aug 31, 2026 10:25:34pm`, so the wasm is current — but the *wiki* it documents is
  only on Wayback). Re-audit on every js-dos bump.
* **No native save in Solar System** means "Continue" is only honest with a proven snapshot; ship it
  as Play-again until then.
* Sockdrive writes need native `sockify` tooling at build time — acceptable for a shipped system
  template, unacceptable for a parent-side import; hence folder mounts for P0.

## Could not verify

`ci.fsWriteFile`-based CD injection at run time (never attempted; and probe8 shows anything
injected after the base bundle is re-archived into every changes blob, so it would balloon the
save); `.cue` mounting in any form; CD-DA audibility; Windows 3.1 actually painting under
`dosboxX`; `RUNEXIT`; quick-save *fidelity* (file export/import only); `memsize` ceiling effects
under `-sMEMORY64=0`; Human Body track layout; PCjs CD-ROM; EmulatorJS/DOSBox-Pure for this use;
`dosbox-x.com` live site (domain parked — Wayback only); RomM's SharedArrayBuffer claim; Pi memory
and thermals; `mount d <dir> -t cdrom` (the reporter of #433 says it works in Studio — we did not
reproduce it), and the ISO that `TheMagicSchoolBusExploresTheSolarSystem1994` serves (only its first
4 MiB and its PVD were fetched, not the whole 262 MB).

## Evidence (commands and URLs)

Commands run here (read-only or into `~/retro-media/_research/`):

```
gh api repos/js-dos/emulators/contents/native/dosbox-x            # submodule pin 788fde99…
gh api repos/js-dos/emulators/git/trees/8.xx?recursive=1           # wasm source list
curl -sS …/dosbox-x/788fde99…/src/{dos/cdrom_image.cpp,dos/dos_programs.cpp,shell/shell_cmds.cpp,
       misc/savestates.cpp,dosbox.cpp,gui/sdl_mapper.cpp}
curl -sSI https://br.cdn.dos.zone/published/br.ydoqmz.win311.jsdos # content-encoding: br, 850 B
node -e '…brotliDecompressSync…' + python3 zipfile                # .jsdos/dosbox.conf, jsdos.json
curl -sS …/sockdrive-qcow2/win311.jsdos-ydoqmz-system-win311-v1/sockdrive.metaj | brotli -d
curl -sS https://archive.org/metadata/{SOLARSYS_WIN,emularity_win31,MSBSOLAR,
       TheMagicSchoolBusExploresTheSolarSystem1994,mseo-101-01,win-311-disk,wfw311-disk}
curl -sSL https://archive.org/download/emularity_win31/win31.zip   # 2,790,594 B, listed
curl -sSL …/mseo-101-01/MSEO101__01.CUE                            # 628 B, 8 tracks
curl -sSL …/SOLARSYS_WIN/SOLARSYS.zip/{README.TXT,MSBSOLAR%2FSETUP%2FSETUP.INF,
       MSBSOLAR%2FSYSTEM%2FMSBSOLAR.INI,MSBSOLAR%2FSETUP%2FSETUP.LAY}   # ranged member fetch
curl -sSL -r 0-4194303 https://archive.org/download/MSBSOLAR/MSBSOLAR.iso   # PVD magic "CD001" at 32768
curl -sS https://archive.org/advancedsearch.php?q=title%3A("magic school bus") AND mediatype:software…
jeffpar KB: /kb/140/Q140768/ /147/Q147861/ /151/Q151433/ /151/Q151732/ /123/Q123733/ /139/Q139079/
curl -sSL "https://web.archive.org/web/20221207040533/https://dosbox-x.com/wiki/Guide%3AInstalling-Windows-3.x"
curl -sS  https://raw.githubusercontent.com/copy/v86/master/docs/windows-31x.md   # + v86.d.ts, src/ide.js
node drive2.mjs "http://127.0.0.1:93xx/probe{4,5,6,7,8}.html"      # chromium-1255 + js-dos 8.5.4 CDN
```

Headline probe output (full log in `research/win31-notes.md` §"Probe"):

```
PROBE ready coi=false
PROBE tree= … {"name":"state.sav","nodes":null,"size":66810} …
PROBE READ OK state.sav bytes=66810 magic=PK
PROBE persist(true)=77628B head=PK containsState=true containsConf=true
PROBE mode=iso ready / PAGEERROR ErrnoError          # CD mount: inconclusive
```

Source/doc URLs used: every URL cited inline above, plus
https://js-dos.com/dosbox-x.html · https://js-dos.com/emulators.html ·
https://js-dos.com/player-api.html · https://js-dos.com/command-interface.html ·
https://js-dos.com/player-editor.html · https://js-dos.com/jsdos-bundle.html ·
https://js-dos.com/install-os.html · https://js-dos.com/run-without-bundle.html ·
https://js-dos.com/save-load-game-progress.html · https://js-dos.com/getting-started.html ·
https://js-dos.com/publish-sockdrive-bundle.html · https://js-dos.com/releases.html ·
https://github.com/caiiiycuk/js-dos/issues/433 · https://github.com/caiiiycuk/js-dos/issues/171 ·
https://dos.zone/genre/windows-31/ · https://dos.zone/win311-sockdrive/ ·
https://github.com/db48x/emularity · https://github.com/copy/v86 ·
https://data.jsdelivr.com/v1/package/npm/js-dos@8.5.4/flat ·
https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/wdosbox-x.js.symbols
