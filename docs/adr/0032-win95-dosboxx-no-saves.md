# 32. Windows 95 boots in js-dos' DOSBox-X with no saving at all — and still cannot play a CD game

Status: accepted (2026-12-10). Measures and **narrows** ADR 0009 option B: the
objection that sank it is gone, the route is blocked by something else, and the
decision (v86 for Win9x, ADR 0005) stands. ADR 0009 itself is left untouched.
Supersedes only its **reason** for B ("every save copies the ≥300 MB image"): there
is no save, and the guest boots — see ADR 0009's option B row and ADR 0016.

## Context

The parent hypothesis: ADR 0009 rejected js-dos/DOSBox-X for Win9x partly because
*"the image is written, and every save copies it"*, and partly because *"Boot
unproven"*. If the app never saves, the first objection should vanish: boot a read-only
base image, launch the game from the CD, let the install and every write live in
memory, throw them away at teardown. A browser tab's memory is the perfect disposable
disk. That would move milestone 6's Win9x CD slice (DK My Amazing Human Body) off the
v86 route, which the same worker family keeps hitting walls on (ADR 0016: 16-colour
desktop; ADR 0018: pointer with no integration driver).

Tested in `spikes/win95-dosboxx/` against the app's own vendored js-dos 8.5.4
(`public/vendor/js-dos/`, `backend: 'dosboxX'`), served by `server/serve.mjs`, driven
headless by `spikes/win31/drive.mjs`. Full numbers, both repro command blocks and the
failing spellings: `spikes/win95-dosboxx/README.md`.

## Measured

**Booting is real.** `Dos({ backend:'dosboxX', dosboxConf, initFs, autoStart })` — no
bundle, no `.jsdos` — with the conf mounting the image by *drive number* and `boot -l c`
as the last `[autoexec]` line takes a stock Windows 95 image to its own desktop in
**12,967–17,872 ms (median ~15 s)** over 20+ runs, at 640×480, with the Start button live.
The old claim "the wasm build boots only DOS" is therefore wrong — but note the syntax
is unforgiving and js-dos' own `dosbox-fs` recipe is the broken version of it
(`imgmount C /c.img` → `drive-c.img is not a valid DOS drive specification`; uppercase
`C` is taken as a *folder* and `boot -l C` never reaches the emulator). ADR 0009's
"Boot unproven" is now "boot proven, awkwardly".

**Colours are not the wall any more.** Display Properties ▸ Settings on this image reads
`16 Color` / `640 by 480`, and its palette dropdown offers **16 Color, 256 Color, High
Color (16 bit), True Color (32 bit)** — the S3 driver the image ships with does it. What
ADR 0016 needed a Windows 3.1 driver pack for is here already present and merely unset;
with saving disabled the setting cannot be kept, so the recipe would have to press the
dialog every launch (ADR 0025's `launchSteps` shape) or ship a base image whose registry
says 256. Either is a recipe problem, not an emulator one.

**The pointer is ADR 0018's problem again.** There is no absolute route — `/dev/mswint`
is a v86 concept, so the guest sees only its own relative PS/2 mouse. Measured
**1 mickey = 2 guest pixels** (diff-based cursor probe, ±2 px) and homing to the top-left
corner works, which makes the app's existing `pointerForward:'relative'` +
`pointerScale:0.5` recipe data correct and 1:1. Clicks and keys land (`KBD_*` codes,
Start menu, Run dialog, My Computer double-click).

**The CD is the wall.** In DOS everything works — `imgmount d DKMMMAHB.iso …` mounts,
`dir` lists `AUTORUN.EXE`, `SETUP.EXE`, `MAHB.EXE` (2,382,848 B), `DKRES32.DLL`,
`MAHB.MNG` (437,397,634 B), `DKCODE`, `DKSETUP`, `DIRECTX`, `ONLINE`, `SAMPLER`,
`SUPPORT`, `WAIMRES`, and `vol` returns the `DKMMMAHB` label.
**Windows never sees it.** The evidence is My Computer: it holds only `3½ Floppy (A:)`,
`Windows95 (C:)`, Printers and Control Panel, and in Windows 95 a CD-ROM icon sorts
between the hard disks and Control Panel, so its absence is the measurement
(`docs/screenshots/dk-my-amazing-human-body/04-my-computer-no-cd-drive.png`). Two probes
that *looked* like evidence and are not: Run ▸ `d:\mahb.exe` answered *"Cannot find the
file"* (`…/05-run-dialog-cannot-find-mahb.png`) but the executable is at
`DKCODE\MAHB.EXE` on this disc, so that path was simply wrong; and a `dir d:` inside the
guest's MS-DOS Prompt printed what looks like a `C:` listing, but the `:` never arrives
through the key sender, so the screenshot is a plain `dir d/w` (driver artefact, recorded
in `spikes/win95-dosboxx/README.md`). The disc is nevertheless unreadable from Windows for
the reason below, and the game never starts. The reason is visible in DOSBox-X's own
listing: the ISO is registered as `D isoDrive DKMMMAHB.iso` under *FAT/ISO drives* while
the *drive number* table holds only `2 drive-c.img 1m` — **no IDE position**, i.e. an
emulated MSCDEX TSR and no ATAPI device. Windows 95 boots without a real-mode CD driver
in `CONFIG.SYS`, so it takes its drive from an ATAPI device it can enumerate, and
emulated MSCDEX is not one: it is exactly the mechanism ADR 0005 avoided v86 for. Every
spelling in this binary was tried — `-t iso`, `-t iso -fs iso`, `-t iso -fs none`,
`-t iso -ide 1m|1s|2m`, `-t cdrom -ide 1s|2m`, with both `[ide, primary] enable=true` and
`[ide, secondary] enable=true` — and the console output is always
`MSCDEX: Mounting iso file as cdrom: <file>` + `MSCDEX installed.`; the `-t cdrom -ide 2m` variants
answer `IMGMOUNT: No available IDE slot found to attach CD-ROM drive, drive will be
available only as MSCDEX drive letter`, and there is no escape through the host:
`-usecd` is compiled in (`-usecd [drive #] For direct hardware emulation`) but wants a
*host* CD-ROM drive, which a browser sandbox has no way to hand over.

**And the disposable-disk premise has a second cost.** DKMMMAHB is a Windows
InstallShield title (`DKSETUP/_INST32I.EX_`, `SETUP.INS`, `SETUP.PKG`) whose package
list copies the ActiveMovie/MCI runtime into `C:\WINDOWS\SYSTEM` (`AVIFILE.DLL`,
`MSVIDEO.DLL`, `MPLAYER.EXE`, `IR32.DLL`, `ICCVID.DRV`, the ACM codecs) before it will
run. With no persistence that install is a **per-launch** cost — an installer walk plus a
reboot a seven-year-old cannot do and `launchSteps` should not paper over — and the base
image's 42,941,696 free bytes would not hold a 1997 CD title anyway. The image itself
costs 148 MB of JS heap; with the 624 MB disc resident too, **793 MB** (`usedJSHeapSize`
at the desktop). A browser tab holding that is a session, never a server-rendered page.

## Decision

**Do not take the no-save route up for Win9x CD titles.** ADR 0009's B2 *reason* is
corrected (the image boots; nothing need be saved), but the option stays rejected for a
reason that has nothing to do with persistence: js-dos' imgmount gives a Windows guest no
CD device, and a CD title without its disc is not a CD title. Win9x stays on v86
(ADR 0005, ADR 0009) and the pointer/display answers stay ADR 0016/0018's.

Two positives are worth keeping, both recipe-level and neither needing a new runtime:

- The **no-bundle, no-persistence boot shape** (`dosboxConf` string + `initFs`, mount by
  drive number, `boot -l c`) works on `dosboxX` and is the cheapest way to run a *DOS*
  image + DOS CD title without ever touching storage — a `persistence:false` flag on the
  builder is worth having the next time a recipe wants it, not now.
- A **`launchSteps` palette ritual** is the measured way to raise a Win95 guest to 256
  colours per launch if a future route ever gets the disc visible.

## Consequences

- `docs/screenshots/dk-my-amazing-human-body/` carries the five honest pictures: desktop,
  disc readable in the DOSBox-X shell, the palette dropdown, My Computer without a CD,
  and the Run-dialog refusal.
- Nothing in `src/`, `recipes/`, `public/` or the service worker changed; the catalogue is
  unchanged; ADR 0005/0009/0016/0018 keep their status.
- The OS base lives at `~/retro-media/win95-base/drive-c.img` with a `README.txt`
  (download source, sizes, sha1s, guest contents, the mount syntax that works) for the
  v86 worker; the ISO is hardlinked, and nothing over ~1 GB was added to disk.
- ADR 0009 is **not edited** (its option-B row keeps its wording, and its decision still
  holds): the correction lives here, indexed from `docs/adr/README.md`, and 0009's own
  "if you will emulate Windows 95 … at minimum boot one" line is what this file answers.

## Re-open this if

- A DOSBox-X build (newer wasm than js-dos' `jsdos (SDL2)` fork, or dOS-x' integration
  driver injected into the guest) makes `imgmount -t iso -ide 2m` show up in My Computer.
  Then re-measure boot, heap, and a per-launch install before believing it.
- A DOS-era CD title appears in the catalogue — then the no-bundle boot shape above is
  the way, MSCDEX being sufficient for a DOS game.
- The parent wants Windows 95 as a *desktop* rather than as a game loader (a "first
  computer" browsing session): at 15 s, 16 colours and 148–793 MB it is usable, needs no
  save, and ADR 0009's B can be revisited on its own merits.
