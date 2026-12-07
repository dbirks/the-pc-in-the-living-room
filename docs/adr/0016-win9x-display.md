# 0016. 256 colours in the v86 guest: vmdisp9x (MIT) is the driver, and three things the builder must get right

Status: Accepted, **with two measured corrections and one remaining blocker** (see "Update —
2026-12-07, second attempt" at the end): the driver and licence choice stands, the INF hardware-ID
fix in this ADR was wrong (`REV_02`, read from the guest, not `REV_00` inferred from v86's source),
and the install route it prescribes cannot work because the device that owns the desktop is a
root-enumerated legacy ISA VGA, not the PCI device. **256 colours still not achieved in-browser.**
Date: 2026-12-07
Refines: 0012 (decision 5 was "the builder must set 640×480×256 with a real display driver"; this
ADR names the driver, the licence, the media, the exact INF change and the two failure modes). It
does not reverse 0012, and 0012's install/play evidence stands.
Raw log: `research/win9x-notes.md` §13. Code: `spikes/win9x/fat.mjs`,
`spikes/win9x/make-driver-floppy.sh`, `spikes/win9x/scenarios/n31…n37`, and the new probes in
`spikes/win9x/boot-v86.html` (`vgaInfo`, `colorDepth`, `fdcInfo`, `titleBars`).
Screenshots: `docs/screenshots/math-blaster-6-9/09…12`, `docs/screenshots/dk-human-body/09…10`.

## Context

ADR 0012 ended with the installer walk working in the browser and both target titles refusing to
play: Mega Math Blaster's setup warns *"This program requires 256 colors or greater to run"* and the
game itself refuses with *"Microsoft DirectDraw — You must be running in 256 color mode or higher"*.
The guest it used carried only the stock driver. 0012 could not read the palette dropdown, so
"16 colours" was an inference from two guard dialogs plus the device name.

This session closed the inference and attacked the cause.

**The emulator is already capable.** Read from the running device, not from a picture:
`pci_space = 34 12 11 11` (PCI **1234:1111** = QEMU standard VGA / Bochs DISPI), DISPI ports
1CE/1CF implemented with `bpp ∈ {4,8,15,16,24,32}` asserted, `MAX_XRES 2560 × MAX_YRES 1600`,
subsystem `1AF4:1100`, revision `00`, `vga_memory_size` already 8 MB (`VGA_MAX_MEMORY_SIZE` is
256 MB), and `svga_version = 0xB0C5`. Upstream's own `vga.js` carries a comment about a *Windows 9x
VBE driver* (`"hack to make cmd.exe work on Win9x with vbemp driver"`). Baseline before any driver:
`dispi enabled=false`, exactly **16** distinct on-screen colours, and *Driver File Details* saying
`C:\WINDOWS\SYSTEM\vga.drv`, Microsoft, file version 4.10.1998 (`…/09-stock-driver-file-details.png`).
The Device Manager's own words are **"Standard Display Adapter (VGA)"** — correcting 0012's
"Standard PCI Graphics Adapter (VGA)", which is the Windows 2000 name.

**So the fix is a driver, not an emulator option.**

## Options considered

| candidate | licence | fits v86's 1234:1111 + DISPI? | verdict |
| --- | --- | --- | --- |
| **JHRobotics vmdisp9x** (2D, v1.2025.0.119b) | **MIT** (read `licence.txt` inside the release zip, and the header of `vxd_main.c`) | yes: `[Qemu]` section → `qemumini.drv` + `qemumini.vxd`, mini-VDD, DirectDraw through VMHal9x, modes `MODES\8\640,480 … 1920,1200` | **chosen.** Ships a ready 1.44 MB FAT12 floppy (1,474,560 B, sha256 `96eed45b…74a63`) and a 355,886 B zip (sha256 `e0d698a6…1fb23`); DirectDraw is exactly what the titles test |
| JHRobotics SoftGPU | MIT | the bundled installer (vmdisp9x + Mesa3D + VMHal9x) | rejected for now: the 3D payload is irrelevant to a 1996 edutainment title and ~100 MB of ISO |
| **VBEMP 9x** (Yahor / bearwindows) | *not* OSI: "freeware, free for non-commercial use" | generic VBE via INT 10h | rejected as the product path — a non-commercial licence cannot ride along in an installable app the parent downloads. Kept as a *documentation* reference because it is what most QEMU Win9x guides name |
| Windows 98's own "Standard PCI Graphics Adapter" / `supervga.drv` | Microsoft | no | rejected: it is the thing that caps us at 16 colours; we cannot ship Windows binaries we do not own |
| Stay 16-colour, pick different titles | — | — | rejected: milestone 6's titles are the point of the feature |

## What was measured (the parts that change the recipe)

1. **The published INF cannot match this device.** Its `[Mfg.VM]` line is
   `%QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111`, but a Win98 PCI device's *compatible-ID* list
   is `VEN/DEV/SUBSYS/REV`, `VEN/DEV/SUBSYS`, `VEN/DEV/CC_ccccc`, `VEN/DEV/CC_cccc` — never a bare
   `VEN&DEV`. Have Disk against the unpatched disk therefore offered only *"VESA ISA Adapter"* (via
   the class line `PCI\CC_0300`), or *"The specified location does not contain information about your
   hardware"* (`…/10-vmdisp9x-select-device.png`). The fix is one added line (see the recipe).
2. **Have Disk's path field is pre-filled `A:\` and what you type is appended**, so a typed path
   becomes `A:a:\vmdisp9x.inf` and produces the "does not contain information" answer. Press OK with
   the field untouched (or clear it first with End + Backspace).
3. **Every INF file must be on the source disk.** `[Qemu.Copy]`/`[VESA.Copy]` want
   `qemumini.drv`, `qemumini.vxd`, `vmdisp9x.dll`, `vmhal486.dll`, `vmhal9x.dll`; with one missing,
   the copy stops at *"The file 'vmdisp9x.dll' on VMDISP9X cannot be found"* — and note the label
   already matched, because the recipe's 11-character volume label is honoured
   (`…/11-vmdisp9x-copying-files.png`).
4. **Never reset the emulator while a driver copy is pending.** Two attempts to finish the job with
   `emulator.restart()` (CPU reset, the way this spike reboots without a shutdown dialog) came back
   as *"Microsoft Registry Checker — You Have Restored a Good Registry"*, i.e. Win98 rolled the
   registry back to its pre-install backup and the install was gone
   (`…/12-registry-checker-rollback.png`). Restart **through Windows**.
5. **Dialog coordinates cannot be hard-coded.** Win98 cascades, so the same wizard was at guest
   `(124,131)` in one run and `(127,89)` in the next; and the pointer's residual error is vertical and
   up to ~20 px, against a 22 px button. The scenarios now locate the active title bar
   (`titleBars()`, a run of ≥200 navy pixels) and click `bar + measured offset`, and they prefer the
   keyboard (`Enter` on the default button; `Shift+Tab` to move `No → Yes`, because the Update Driver
   Wizard starts with the focus ring on `Cancel`; **Win+R** rather than the Start menu's `R`
   accelerator, which proved flaky).
6. **Getting files in: `fat.mjs`, a dependency-free FAT12 writer, verified in the guest.** This box
   has no `mtools`, no `mkisofs`/`xorriso`/`genisoimage` and no sudo. `node fat.mjs mk` writes a
   1.44 MB FAT12 image (512 B/sector, 1 sector/cluster, 2×9-sector FATs, 224 root entries, DOS 3.31+
   extended BPB with `0x29` at `0x26`, volume-label entry at root slot 0) that Win98 reads and
   `dir`-lists correctly (`…/09-driver-floppy-in-guest.png`: 18 files, 879,589 bytes, serial
   1234-5678). Upstream's published `.ima` reading fine in the same drive was the control. Three
   bugs found the hard way: 12-bit FAT entries need `val & 0xFFF` (a `0xFF` mask truncated chains and
   end-of-chain → *"General failure reading drive A"*); end-of-chain must be ≥ `0xFF8`; the label
   entry occupies root slot 0. The same drive is writable from the guest, so
   `regedit /e a:\x.reg` + `fat.mjs cat` is a **guest→host** channel — the cheap way to learn the
   device's real driver-key index next time. (The 21-file image `make-driver-floppy.sh` now emits was
   verified offline only; re-mount it in the guest before trusting it.)
7. **Audio is present but unverified.** Computer ▸ Properties ▸ IRQ lists *"Sound Blaster 16 or
   AW-E32 or compatible"* at IRQ 05 (`…/10-guest-sb16-irq-map.png`), and v86 implements
   `devices.sb16`; every run here used `--mute-audio`, so **no claim is made that the titles are
   audible.** Tapping the emulated speaker/SB16 output is an open task.

## Decision

1. **The Win9x guest's display driver is JHRobotics vmdisp9x (MIT), 2D build, installed from a
   FAT12 floppy.** The MIT text ships inside the zip and must be copied into the builder's
   third-party notices. `vga_memory_size` stays 8 MB.
2. **The builder injects its own, minimally patched INF** (`make-driver-floppy.sh` does all of this):
   add `%QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_00`; set
   `[SourceDisksNames] 1="VMDISP9X",,0`; write the file as `VMDISP9X.INF` **and** `OEMSETUP.INF`;
   carry all five copied files; label the volume `VMDISP9X`.
3. **Install is a scripted wizard run, and the restart is Windows' own.** Sequence, verified
   step by step in `scenarios/n32-install.mjs`: `Win+R` → `control sysdm.cpl,,1` → `Tab Down Down
   Down Right Down Tab Enter` (Properties) → `Ctrl+Tab` (Driver) → `Tab Enter` (Update Driver) →
   `Enter Down Enter` (list) → `Alt+H Enter` (Have Disk, field left at `A:\`) → `Down Enter` (Show
   all devices) → `j` `Tab` `q` (JHRobotics ▸ QEMU STD VGA PCI Adapter) → `Enter Enter`, answer *Yes*
   with `Shift+Tab Enter`, then **restart through Windows** and snapshot only after a clean boot.
4. **A "256-colour base image" is a build artifact, not a runtime option**, exactly as 0012
   predicted: `state/factory.bin.zst` is captured *after* driver install + Windows restart + palette
   set to 640×480×256 (or 16-bit) + pointer speed pinned, with the disc ejected. `meta.json` gains
   `displayDriver: "vmdisp9x-1.2025.0.119b"` and `displayDriverLicence: "MIT"` alongside the
   `display: "640x480x256"` field 0012 defined.
5. **Milestone 6's play checkboxes stay unlit.** `math-blaster-6-9` = C3, `dk-human-body` = C2. No
   math round, no body part, no native-save round trip was achieved, because no in-browser session
   ever reached 256 colours. 0012's Risk paragraph ("no math round was completed") still holds.

## What a parent does, and what the app must build (the honest answer to 0012's UX question)

We cannot ship Windows 98, so the parent supplies media and the app does the clicking. The recipe the
builder runs **once, offline, on the parent's machine** (this is the same thing the app would replay
in a visible window, per 0012):

1. Parent points the app at their own `WINDOWS.98`/`WIN98.001` install tree (or a finished IMG). The
   app never downloads it and never stores it in the repo.
2. The builder produces the base image: install Win98 SE (400 MB is plenty) into the v86-compatible
   shape (FAT32 hda served as 262,144-byte `.zst` parts or one Range-served file), boot it, then:
   inject the **driver floppy** (`fat.mjs mk …` from `vmdisp9x-2d.zip`, or download the published
   `.ima` — but see the INF note), run the walk in §Decision 3, set Control Panel ▸ Mouse ▸ Motion to
   the first notch with "Enhance pointer precision" off (0012 decision 4), and set the palette to
   256 colours or High colour on the Settings tab.
3. Restart **through Windows** (never by resetting the emulator mid-install), let the desktop come
   up, verify `vgaInfo().enabled === true` and `colorDepth().colors > 32`, then
   `eject_cdrom(); save_state()` → `state/factory.bin.zst` (≈16 MB at zstd-19, per 0012 §Storage).
4. Per title: mount the game ISO, run the recorded install script (0012 proved the InstallShield and
   DK/QuickTime chains are scriptable), eject, snapshot.

Steps 2–4 are ~10 minutes of unattended clicking on a normal laptop; the app shows a progress bar and
the v86 screen, and the parent touches nothing. **Until step 3 verifies, the app must refuse to
advertise a Win9x title as playable** — that gate is the point of this ADR.

## Consequences

* Easier: the driver, its licence, its media format and the exact INF edit are now known, so the next
  attempt is a re-run rather than a search; `fat.mjs` also gives the builder a general
  host→guest (and guest→host) file channel with no external tools.
* Harder: 0012's "the builder owns the display depth" is now a *multi-step* build step with a known
  rollback hazard, and the app needs a `displayDriver` field so a guest built without it can be
  rejected at install time rather than failing in front of a child.
* Risk: the QEMU `[Qemu]` path was proven to *start* installing (the guest asked for `qemumini.vxd`
  from a disk labelled `VMDISP9X`) but never proven to boot in 256 colours. If the next attempt also
  rolls back, try the `[VESA]` section (`vesamini.drv`, matches without any INF edit) and check
  whether its DirectDraw satisfies MMB before assuming the QEMU path is required.
* Risk: this session's runs left the guest's registry in a rolled-back state several times. The
  handoff slot `m69-native` (69,370,756 B raw) is untouched, and the base upstream state still boots,
  so nothing is lost — but any future experiment should snapshot *before* the first restart.

## Evidence

* `research/win9x-notes.md` §13 (numbers, dialog texts, slot sizes, disk floor 4.3 GB).
* v86 display device: <https://github.com/copy/v86/blob/3d290f2f/src/vga.js> (`pci_space`,
  `svga_register_write` bpp assertion, `VGA_MAX_MEMORY_SIZE`, the `vbemp` comment);
  floppy: `src/floppy.js` (`insert_disk`, `find_disk_format`, CMOS drive type), `src/buffer.js`
  (`SyncBuffer`).
* Driver: <https://github.com/JHRobotics/vmdisp9x> (README: supported devices, `[Qemu]` =
  `PCI\VEN_1234&DEV_1111`, DirectDraw note), releases at
  <https://github.com/JHRobotics/vmdisp9x/releases/tag/v1.2025.0.119>, licence blob
  <https://raw.githubusercontent.com/JHRobotics/vmdisp9x/main/licence.txt>; install-UI background:
  <https://github.com/JHRobotics/vmdisp9x/issues/9>.
* Win9x compatible-ID rule and Have Disk behaviour: Microsoft/OSR documentation on PCI enumerator
  compatible IDs, plus the measured dialogs in `docs/screenshots/math-blaster-6-9/10,11`.
* VBEMP 9x (rejected on licence): <https://bearwindows.zcm.com.au/vbe9x.htm>.
* Commands: `bash spikes/win9x/make-driver-floppy.sh`; `node spikes/win9x/drive.mjs
  scenarios/n32-install.mjs --port 9733 --profile .p-n9x`; `scenarios/n34-verify.mjs` (DISPI +
  palette dropdown); `scenarios/n37-reg.mjs` (the no-dialog builder route, rolled back).


## Update — 2026-12-07, second attempt (`win9x-256`)

Append-only: nothing above is rewritten. Full log: `research/win9x-notes.md` §14. This section
corrects two measured claims, kills one, and narrows the blocker to a single test.

**Corrected: the hardware ID.** The guest's own registry (`HKLM\Enum\PCI\VEN_1234&DEV_1111&
SUBSYS_11001AF4&REV_02\BUS_00&DEV_02&FUNC_00`, exported with `regedit /e` and read back over the
floppy) reports

```
HardwareID    = PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_02, …&SUBSYS_11001AF4,
                …&REV_02&CC_0300, …&CC_030000, …&CC_0300
CompatibleIDs = PCI\VEN_1234&DEV_1111&REV_02, PCI\VEN_1234&DEV_1111, …&CC_030000, …&CC_0300
Driver        = DISPLAY\0001     Mfg = Anapa Corp.
```

so the revision is **0x02, not the 0x00 this ADR inferred from `src/vga.js`**, and a bare
`PCI\VEN_1234&DEV_1111` *is* in the compatible list. `make-driver-floppy.sh` now patches all
three forms so the revision byte can never matter again.

**Killed: "the INF matches no compatible-ID".** True of the patched line, irrelevant in practice,
because **the device the wizard edits is not the PCI device.** `HKLM\Enum\Root\*PNP0900\0000`
(`DetFunc=*:DETECTVGA`, `InfName=MSDISP.INF`, `Driver=Display\0000`) is the first/primary display,
and `Class\Display\0000` is `MSDISP.INF [VGA]` / `DEFAULT\drv=vga.drv` /
`DEFAULT\Mode=4,640,480` — the measured 16 colours. The PCI instance (`DISPLAY\0001`, an **Anapa
VBE Miniport already installed in the upstream image**, `DEFAULT\Mode=8,640,480`, 201 MODES
subkeys, `C:\WINDOWS\SYSTEM\VBEMP.DRV` 18,464 B + `VBE.VXD` 5,317 B) is a *second* adapter that
owns no screen. The wizard's own Models list says all of this out loud
(`docs/screenshots/math-blaster-6-9/21-…png`). **So the `%VESAISA.DeviceDesc%=VESA, *PNP0900` line
this ADR dismissed as a class-line accident is the only correct offer in that INF** for the device
in front of us, and `ExtModeSwitch=1` (not `[Qemu]`) is the knob for a VBE miniport that enumerates
no modes.

**Confirmed, and made cheap: the rollback trap is about the reset, not the edit.** Four
`user.exe,ExitWindowsExec` restarts across three driver keys left no Registry Checker screen and
the keys intact. §"What a parent does" step 7 stands.

**New blocker, and the recipe it invalidates.** Four Update Driver walks (Enter-only, Enter on
the warning, `Alt+Y`, click-row-then-`Alt+Y`) left `Class\Display\0000` byte-identical at 42,673
bytes: nothing was installed. The no-dialog route *does* take — writing the Anapa, `[VESA]` and
`[Qemu]` shapes into key `0000` all survived two reboots each, and Display Properties then reads
`Default Monitor on VBE Miniport - Standard PCI Graphics Adapter (VGA)` — yet `svga_enabled` never
went true and the screen kept 16 colours
(`…/20-settings-tab-driver-swapped-still-16-colours.png`, `…/24-desktop-after-two-reboots-16-colours.png`).
Windows rebuilds that key from `C:\WINDOWS\INF\OTHER\*.INF` at boot (`EnumDriverStack=
enumfile.dll,EnumDisplayDriverStack`), so **a class-key edit changes what Windows says, not what
the VDD loads**; and re-binding the device to key `0001`, and ticking *Remove from this hardware
profile* on the ISA adapter (both tried, both verified in the export), did not move the primary
either — Win98 re-creates the legacy device on the next boot.

**Therefore decisions 3 and 4 ("patch the INF, walk the wizard") are not the route as written, and
the milestone-6 gate now rests on one measurement, not on a driver choice:**

> Can v86's Bochs-VBE/DISPI path be programmed from inside this guest at all?
> `a:\vesamode.exe 100` (vmdisp9x's own INT 10h AX=4F02 setter, on `make-fix-floppy.sh`'s image)
> inside a DOS box, then read `__spike.vgaInfo()`. Prepared as `scenarios/n59-vesamode.mjs`, not
> run — budget. If `dispi enabled=true 800x600x8`: the hardware works and the fix is to demote
> `Enum\Root\*PNP0900` **offline**, in the saved state before Windows boots, so the PCI instance
> enumerates first. If it stays `false`: v86 cannot do 256 colours for a Win9x guest, and this ADR
> should be superseded by one that routes milestone 6's titles to DOS/Windows 3.1 editions or a
> different emulator.

Tooling added for the next attempt: `__spike.floppyImage()` (guest→host, the reason this section
is written from the guest's words), `make-fix-floppy.sh` (the four `.reg` shapes, `REG_SZ` types
copied from the export, and the `.bat` that applies one), scenarios `n38, n40, n42, n44…n49,
n52…n59`, `node fat.mjs` usable as an import (its CLI is now main-module-guarded), and
`opfs-prune.mjs` no longer deletes positional arguments when `--delete` is absent.
