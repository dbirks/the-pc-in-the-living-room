# 32. Windows 95 boots in js-dos' DOSBox-X with no saving at all — and still cannot play a CD game

Status: Superseded by 0033 (accepted 2026-12-10). Measures and **narrows** ADR 0009 option B: the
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

---

## Update (2026-12-11, win95-hdd worker): the disc *does* reach Windows as a second hard disk

This does not reverse the Decision above — nothing here saves state, and the reason
this ADR still rejects the route (a per-launch install) got **worse**, not better,
because the install now demonstrably runs. What changes is the wall: ADR 0032's
"the game never starts because Windows never sees the disc" is replaced by "Windows
sees the disc, the installer runs, and the title screen is still not reached".
Spike: `spikes/win95-hdd/` (harness, `mkfat.py`, `checkfat.py`, steps, repro).
Screenshots `docs/screenshots/dk-my-amazing-human-body/10…18 + 20-*.png`.

**The image.** `~/retro-media/DKMMMAHB/dkdisc.img`, **635,830,272 B**, built in
**0.5 s** by `spikes/win95-hdd/mkfat.py` (stdlib Python: reads the ISO through its
own ISO 9660 reader — same record layout as `src/runtime/iso9660.ts` — and writes
MBR + one FAT16 partition by hand, streaming, no scratch copy of the disc). It holds
**the whole disc: 658 files in 33 subdirectories, 611,816,539 bytes**, label
`DKMMMAHB`, serial `444B-0001`, 16 heads / 63 spt / 1,232 cylinders, partition at
LBA 63, type 0x06, 32 KiB clusters, 19,399 clusters of which **274 free (9.0 MB)**.
`libarchive` (`bsdtar -tvf`) agrees record for record: it prints 671 entries /
612,314,301 B because 13 files are split into an ECMA-130 *extension* record plus a
0-byte twin (the ten `WAIMRES/WAIM*.RSC`, `SAMPLER/SAMPLER`, `SAMPLER/MAHBSAMP.LER`,
`SAMPLER/ENCY/ENCY06V.MOV`); merging those groups the way `mkfat.py` does reproduces
libarchive's totals exactly. `checkfat.py` re-reads the image with an independent
parser and compares every size plus three 2 KiB content windows per file to the ISO:
`RESULT: OK`; the win95-dosboxx spike's own `fat16.py` reads the same image
(`DKCODE/MAHB.EXE` = 2,382,848 B). Disk: /home had 4.7 GB free before, 4.2 GB after.

**The mount and the boot.** `imgmount 3 dkdisc.img -t hdd -fs none` — **no `-size`
is needed**: DOSBox-X probes the MBR/BPB and its own listing prints `3 dkdisc.img
auto` at IDE position `1s`, under `2 drive-c.img 1m`. `-fs auto` is refused
("Format "auto" is unsupported"), `-fs fat` needs a *letter*, and with
`imgmount d dkdisc.img -t hdd -fs fat` DOSBox-X's own FAT driver mounts the
partition: `VOL D:` → `Volume in drive D is DKMMMAHB / Serial 444B-0001`, `DIR
D:\DKCODE` → `DKRES32.DLL  MAHB.EXE  MAHB.IND  MAHB.MNT  MAHB.PNG  UNINST.DLL`,
5 dirs. Boot to the desktop **14,407 / 15,156 / 16,107 / 16,929 / 18,042 ms**
(5 runs, vs ~15,000 median here without the extra disk) at **793 MB**
`usedJSHeapSize` — a 606 MB hard-disk image is no more expensive than the 624 MB
ISO. Size it tight: the first build (`--margin 1.18`, 742 MB) trapped with
`RuntimeError: unreachable` at +1,148 ms with 1,495 MB of heap (the only trap in
nine emulator starts); the 635 MB build booted every time — one run logged
`no desktop before the deadline` only because its step list forgot the `watch` step
that starts the desktop census, and its own screenshots show the installer running.

**`D:\DKCODE\MAHB.EXE` was never run directly**, and that is worth saying plainly:
every route that types a path loses the colon in this harness (`d;\dkcode\mahb.exe`
is what arrives, in the DOS box *and* in the Run dialog), so the game's executable
was never invoked by name. The disc was opened with the mouse instead, and that is
what follows.

**No direct `MAHB.EXE` run.** The task asked to launch `D:\DKCODE\MAHB.EXE`
first, and I never got a clean command line to it: typed paths lose the colon in
this harness (`dir d;\dkcode /w` is what reaches the DOS box, and the same trick
was already known to bite the Run dialog), and every time I opened D: with the
mouse its autorun came up before I could arrow down into `DKCODE`. So what is
measured here is the installer the disc starts by itself — the executable's own
behaviour (does it demand a CD by path or volume label?) is still unmeasured.

**Windows sees it.** My Computer holds six objects and one of them is
**`Dkmmmahb (D:)`** (`12-my-computer-dkmmmahb-d.png`) — the disc, as an IDE hard
disk, with its label. The guest's own MS-DOS Prompt still cannot be *typed* at
(`vol d:` → "Incorrect number of drive arguments", `dir d;\dkcode /w` → "Too many
parameters — \dkcode", `20-dos-box-colon-artifact.png`: the key sender drops the
colon, the same artifact recorded above), so the answer came from the shell instead.

**How far the game got.** Opening D: in My Computer put up, inside ~20 s, the
window **"DK Multimedia Presents My Amazing Human Body — Welcome to the My Amazing
Human Body Setup program. This program will install My Amazing Human Body on your
computer"** with `Next >`/`Cancel` (the disc's `AUTORUN.INF` is the likely trigger;
unverified). `Next` → **Software License Agreement** (full text). `Yes` → **"To
improve video quality in this product we recomend that you set your display to use
more than 256 colors"** — the game asks for >256 colours while this guest runs 16,
so the `launchSteps` palette ritual is now on the critical path. `OK` → **Setup
Type** (Typical, `C:\Program Files\DK Multimedia\My Amazing Human Body`) → **Start
Copying Files** ("Installing: Program Files, QuickTime, DirectX") → after the last
`Next` the **Apple QuickTime Install** licence was up (guest clock 00:32 against 00:17
on the Setup Type page). So the installer really is copying off the image, exactly the ActiveMovie/QuickTime walk this ADR
feared. **The title screen was not reached**, and it would not have fitted: C: has
42.9 MB free on this master.

**What a parent's install would cost, estimated.** The app can build this disk
itself — `src/runtime/iso9660.ts` already reads the file records, the FAT side is
~250 lines (BPB, two FATs, 8.3 entries, one contiguous run per file), 0.5 s of
Python for 606 MB means seconds in a browser, and it needs 606 MB of OPFS where the
ISO already sits: the acquisition flow becomes "fetch the ISO once, keep the ISO,
write the HDD image at install time, mount the image" and ADR 0032's CD objection
disappears from the recipe. The per-launch cost is what remains: QuickTime 32 and
DirectX reinstalled **every session** (15 s of guest clock from the Setup Type page
to the QuickTime licence, and unbounded after it), 16 colours unless pressed to 256 each boot, and a 43 MB C:
that cannot hold the game. A pre-installed master (game + QuickTime + DirectX + the
256-colour registry) is the shape that could work, and it does not fit in this heap
next to a 606 MB disc image — measured, not guessed.

**Next step, one sentence.** Trim the disc image to what the game reads (DKCODE +
`MAHB.MNG` + the installers, ~460 MB, dropping SAMPLER/ONLINE/WAIMRES/README),
spend the freed heap on a bigger C:, and finish the QuickTime/DirectX walk once so
the installer's own disk-space answer and the title screen are measured; if the copy
still dies for room, stop here and keep this ADR's decision, with the note that its
CD reason is now superseded by a storage reason.
