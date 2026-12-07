#!/usr/bin/env bash
# make-driver-floppy.sh — build the 1.44 MB FAT12 driver floppy for the Win98 guest (ADR 0016).
#
# Why a script: the guest can only be given files through a floppy (v86 set_fda) or an ISO,
# this box has no mtools/mkisofs/sudo, and the floppy has to carry (a) the driver files,
# (b) an INF whose [SourceDisksNames] volume label fits an 11-byte FAT label and whose
# [Mfg.VM] lists the *full* PCI hardware id, because a Win9x compatible-id list is
# VEN/DEV/SUBSYS/REV + VEN/DEV/CC_*, never a bare VEN&DEV (measured: the published INF's
# `%QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111` line is invisible to the wizard).
#
#   MEDIA=~/retro-media/_drivers/vmdisp9x bash spikes/win9x/make-driver-floppy.sh
set -euo pipefail
MEDIA="${MEDIA:-$HOME/retro-media/_drivers/vmdisp9x}"
HERE="$(cd "$(dirname "$0")" && pwd)"
VER="${VER:-v1.2025.0.119}"
BASE="https://github.com/JHRobotics/vmdisp9x/releases/download/$VER"
ZIP="$MEDIA/vmdisp9x-2d.zip"
IMA="$MEDIA/vmdisp9x-2d-mk.ima"
SRC="/tmp/vmdisp9x-src.$$"

mkdir -p "$MEDIA"
# MIT licence; sha256 of the published 2D driver zip and of the published floppy are below.
[ -s "$ZIP" ] || curl -fsSL -o "$ZIP" "$BASE/vmdisp9x-$VER-driver-2d.zip"
echo "zip sha256 $(sha256sum "$ZIP" | cut -c1-64)"
rm -rf "$SRC"; mkdir -p "$SRC"; bsdtar -xf "$ZIP" -C "$SRC"

# two edits to the MIT driver disk, both required on v86
# The hardware ID line below is the string the GUEST enumerates, read out of its own
# registry (regedit /e of HKLM\Enum\PCI, pulled back over the floppy by scenarios/n38):
#   HardwareID = PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_02, ...&SUBSYS_11001AF4,
#                ...&REV_02&CC_0300, ...&CC_030000, ...&CC_0300
# ADR 0016 patched in REV_00, inferred from src/vga.js's revision byte; the guest says
# REV_02, so that patch could never match on this build. All three usable forms are
# listed so the wizard's compatible-ID filter finds the [Qemu] section whatever the
# revision byte turns out to be.
sed -e 's/1="VMDisp9x Display Driver for Win9x Disk",,0/1="VMDISP9X",,0/' \
    -e 's|^\(%QemuStd.DeviceDesc%=Qemu, PCI\\VEN_1234&DEV_1111\)|%QemuStd.DeviceDesc%=Qemu, PCI\\VEN_1234\&DEV_1111\&SUBSYS_11001AF4\&REV_02\r\n%QemuStd.DeviceDesc%=Qemu, PCI\\VEN_1234\&DEV_1111\&SUBSYS_11001AF4\&REV_00\r\n%QemuStd.DeviceDesc%=Qemu, PCI\\VEN_1234\&DEV_1111\&SUBSYS_11001AF4\r\n\1|' \
    "$SRC/vmdisp9x.inf" > "$MEDIA/vmdisp9x.inf"
grep -q 'SUBSYS_11001AF4&REV_02' "$MEDIA/vmdisp9x.inf" || { echo "hardware-id patch failed (REV_02)"; exit 1; }
grep -q 'SUBSYS_11001AF4&REV_00' "$MEDIA/vmdisp9x.inf" || { echo "hardware-id patch failed (REV_00)"; exit 1; }
grep -q '1="VMDISP9X"' "$MEDIA/vmdisp9x.inf" || { echo "volume-label patch failed"; exit 1; }
cp "$MEDIA/vmdisp9x.inf" "$MEDIA/oemsetup.inf"       # the name Have Disk looks for on a disk root
printf '@echo off\r\nrem copies the driver to the hard disk (ADR 0016 builder step)\r\nif not exist c:\\vmx md c:\\vmx\r\ncopy a:\\*.* c:\\vmx\\ >nul\r\necho vmdisp9x copied to c:\\vmx\r\n' > "$MEDIA/INSTALL.BAT"
# the no-dialog route: copy the driver into C:\WINDOWS\SYSTEM and import the class keys.
# NOTE (ADR 0016): this currently rolls back under the Registry Checker - kept because it is the
# shortest thing to retry once the real driver-key index is exported from the guest.
printf '@echo off\r\nrem INF_SYS.BAT - vmdisp9x into the guest, no dialogs (MIT driver)\r\nif not exist c:\\vmx md c:\\vmx\r\ncopy a:\\*.* c:\\vmx\\ >nul\r\ncopy c:\\vmx\\*.d* c:\\windows\\system\\ >nul\r\ncopy c:\\vmx\\*.vxd c:\\windows\\system\\ >nul\r\nregedit /s c:\\vmx\\vm.reg\r\necho INF_SYS DONE\r\n' > "$MEDIA/INF_SYS.BAT"
python3 - "$MEDIA/vm.reg" <<'PYREG'
import sys
cls = r"HKEY_LOCAL_MACHINE\System\CurrentControlSet\Services\Class\Display\0000"
out = ["REGEDIT4", ""]
def sec(path, vals):
    out.append("[" + path + "]")
    out.extend("%s=%s" % kv for kv in vals)
    out.append("")
sec(cls, [('"DriverDesc"', '"QEMU STD VGA PCI Adapter"'), ('"InfSection"', '"Qemu"'),
          ('"InstalledDisplayDrivers"', '"qemumini.drv"'), ('"ProviderName"', '"JHRobotics"'),
          ('"Class"', '"Display"'), ('"ClassGUID"', '"{4D36E968-E325-11CE-BFC1-08002BE10318}"'),
          ('"Driver"', '"{4D36E968-E325-11CE-BFC1-08002BE10318}\\\\0000"'),
          ('"DevLoader"', '"*vdd"'), ('"Ver"', '"4.0"')])
sec(cls + r"\DEFAULT", [('"drv"', '"qemumini.drv"'), ('"minivdd"', '"qemumini.vxd"'), ('"vdd"', '"*vdd"'),
                        ('"RefreshRate"', "dword:ffffffff"), ('"DDC"', "dword:00000001"),
                        ('"LOGPIXELSX"', "dword:00000060"), ('"LOGPIXELSY"', "dword:00000060")])
for bpp, res, extra in [("4", "640,480", [('"drv"', '"vga.drv"'), ('"vdd"', '"*vdd"')]),
                        ("8", "640,480", []), ("8", "800,600", []), ("16", "640,480", []),
                        ("16", "800,600", []), ("24", "640,480", []), ("32", "640,480", []),
                        ("32", "800,600", [])]:
    sec(cls + r"\MODES\%s\%s" % (bpp, res), extra)
sec(r"HKEY_LOCAL_MACHINE\Software\vmdisp9x\driver", [('"FORCE_QEMU3DFX"', "dword:0"),
    ('"FORCE_SOFTWARE"', "dword:0"), ('"GAMMA_QUIRK"', "dword:2")])
sec(r"HKEY_LOCAL_MACHINE\Software\vmdisp9x\svga", [('"RGB565bug"', "dword:0"),
    ('"CommandBuffers"', "dword:1"), ('"VRAMLimit"', "dword:128"), ('"PreferFIFO"', "dword:1")])
open(sys.argv[1], "wb").write("\r\n".join(out).encode("latin1"))
PYREG

node "$HERE/fat.mjs" mk "$IMA" --label VMDISP9X \
  "$SRC"/*.drv "$SRC"/*.vxd "$SRC"/*.dll "$SRC"/*.exe "$SRC"/*.txt \
  "$MEDIA/vmdisp9x.inf" "$MEDIA/oemsetup.inf" "$MEDIA/INSTALL.BAT" "$MEDIA/INF_SYS.BAT" "$MEDIA/vm.reg"
node "$HERE/fat.mjs" ls "$IMA"
# upstream's own floppy, for cross-checking that the guest can read a foreign FAT12 image
[ -s "$MEDIA/vmdisp9x-2d.ima" ] || curl -fsSL -o "$MEDIA/vmdisp9x-2d.ima" "$BASE/vmdisp9x-$VER-driver-2d.ima"
sha256sum "$IMA" "$MEDIA/vmdisp9x-2d.ima" | sed 's/^/  /'
rm -rf "$SRC"
