#!/usr/bin/env bash
# make-fix-floppy.sh — the *no-dialog* driver floppy for the Win98 guest (ADR 0016 update).
#
# Why this exists: four Update Driver Wizard walks (scenarios/n41, n44, n45, n46) never once
# changed Services\Class\Display\0000 — the exported key came back byte-identical (42,673 B)
# after every one of them. ADR 0016 §13.4's own advice was "export the key from the guest
# first, then retry the no-dialog route", and the export is now available (n38/n47 read it
# back over the floppy). This script writes the three .reg files that mirror that export and
# the .bat that applies one of them, on a 1.44 MB FAT12 image the guest can be given with
# set_fda() — see scenarios/n47-dosfix.mjs for the runner.
#
# What the exports proved, and therefore what these files contain:
#   Class\Display\0000           the FIRST/primary display key, MatchingDeviceId=*PNP0900,
#                                MSDISP.INF [VGA], DEFAULT\drv=vga.drv, DEFAULT\Mode=
#                                "4,640,480" -> the 16 colours that were measured.
#   Enum\Root\*PNP0900\0000      Driver="Display\0000", InfName=MSDISP.INF,
#                                DetFunc=*:DETECTVGA -> the device behind the first key is
#                                the *root-enumerated legacy VGA*, not the PCI device. This
#                                is why ADR 0016's [Qemu] plan cannot light the desktop: the
#                                PCI instance (Enum\PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&
#                                REV_02\BUS_00&DEV_02&FUNC_00, Driver=Display\0001, Anapa VBE
#                                Miniport, DEFAULT\Mode="8,640,480") owns no screen.
#   Class\Display\0001,0002      Anapa Corp. VBE Miniport, InfPath=ANAPAC~1.INF, section
#                                PCIVID, DEFAULT\Mode="8,640,480", 201 MODES subkeys, and
#                                the files are in the image already (C:\WINDOWS\SYSTEM:
#                                VBEMP.DRV 18,464 B dated 02-14-14, VBE.VXD 5,317 B).
#
# Every REG_SZ value type below is copied from the export ("RefreshRate"="-1" and "DDC"="1"
# are *strings* in the guest, not dwords) — a type mismatch is exactly the kind of thing the
# last round's hand-written vm.reg may have got wrong.
#
#   bash spikes/win9x/make-fix-floppy.sh        # MEDIA=~/retro-media/_drivers/vmdisp9x
set -euo pipefail
MEDIA="${MEDIA:-$HOME/retro-media/_drivers/vmdisp9x}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="${SRC:-/tmp/vmdisp9x-src-fix}"
IMA="$MEDIA/fixdisp.ima"

[ -s "$MEDIA/vmdisp9x-2d.zip" ] || bash "$HERE/make-driver-floppy.sh"
rm -rf "$SRC"; mkdir -p "$SRC"; bsdtar -xf "$MEDIA/vmdisp9x-2d.zip" -C "$SRC"

python3 - "$MEDIA" <<'PY'
import sys, os
M = sys.argv[1]
BASE = r"HKEY_LOCAL_MACHINE\System\CurrentControlSet\Services\Class\Display\0000"
def build(drv, minivdd, infpath, infsec, provider, desc, date, extra):
    out = ["REGEDIT4", ""]
    def sec(path, vals):
        out.append("[" + path + "]")
        for k, v in vals: out.append("%s=%s" % (k, v))
        out.append("")
    sec(BASE, [('"InfPath"', '"%s"' % infpath), ('"InfSection"', '"%s"' % infsec),
               ('"ProviderName"', '"%s"' % provider), ('"DriverDesc"', '"%s"' % desc),
               ('"MatchingDeviceId"', '"*PNP0900"'), ('"Ver"', '"4.0"'),
               ('"DevLoader"', '"*vdd"'), ('"DriverDate"', '"%s"' % date)])
    # value types mirror the guest's own regedit /e export: all REG_SZ
    sec(BASE + r"\DEFAULT", [('"Mode"', '"8,640,480"'), ('"drv"', '"%s"' % drv),
                             ('"vdd"', '"*vdd,*vflatd"'), ('"minivdd"', '"%s"' % minivdd),
                             ('"RefreshRate"', '"-1"'), ('"DDC"', '"1"'),
                             ('"ExtModeSwitch"', '"0"')])
    for bpp, res in [("8","640,480"),("8","800,600"),("16","640,480"),("16","800,600"),
                     ("24","640,480"),("32","640,480")]:
        sec(BASE + r"\MODES\%s\%s" % (bpp, res), [('@', '""')])
    if extra:
        sec(r"HKEY_LOCAL_MACHINE\Software\vmdisp9x\driver", [('"FORCE_QEMU3DFX"','dword:0'),
            ('"FORCE_SOFTWARE"','dword:0'), ('"GAMMA_QUIRK"','dword:2')])
        sec(r"HKEY_LOCAL_MACHINE\Software\vmdisp9x\svga", [('"RGB565bug"','dword:0'),
            ('"CommandBuffers"','dword:1'), ('"VRAMLimit"','dword:128'), ('"PreferFIFO"','dword:1')])
    return "\r\n".join(out)
def flip(src, dst, **kw):
    t = open(src, encoding="latin1").read()
    for a, b in kw.items(): t = t.replace(a, b)
    open(dst, "wb").write(t.encode("latin1"))

open(M+"/vesa0.reg","wb").write(build("vesamini.drv","vesamini.vxd","VMDISP9X","VESA",
    "JHRobotics","VESA ISA Adapter"," 8-03-2025",True).encode("latin1"))
flip(M+"/vesa0.reg", M+"/qemu0.reg", **{'"vesamini.drv"':'"qemumini.drv"',
    '"vesamini.vxd"':'"qemumini.vxd"', '"InfSection"="VESA"':'"InfSection"="Qemu"',
    '"VESA ISA Adapter"':'"QEMU STD VGA PCI Adapter"'})
open(M+"/vbemp0.reg","wb").write(build("vbemp.drv","vbe.vxd","ANAPAC~1.INF","PCIVID",
    "Anapa Corp.","VBE Miniport - Standard PCI Graphics Adapter (VGA)"," 2-14-2014",
    False).encode("latin1"))
flip(M+"/vbemp0.reg", M+"/vbemp1.reg", **{'"ExtModeSwitch"="0"':'"ExtModeSwitch"="1"'})
# Re-bind the *PNP0900 device to the other driver key instead of rewriting the one it owns
# (tried: n52). Harmless single value.
for name, idx in (("bind0.reg","0000"),("bind1.reg","0001")):
    open(M+"/"+name,"wb").write(("REGEDIT4\r\n\r\n[HKEY_LOCAL_MACHINE\\Enum\\Root\\*PNP0900"
        "\\0000]\r\n\"Driver\"=\"Display\\\\" + idx + "\"\r\n").encode("latin1"))
BATS = {
 "FIXVESA.BAT":  ("vesamini", "[VESA] miniport (MIT): copy the four DLLs and the two miniport "
    "files into C:\\WINDOWS\\SYSTEM, then import VESA0.REG + BIND0.REG"),
 "FIXQEMU.BAT":  ("qemumini", "[Qemu] miniport (MIT), which drives the Bochs DISPI ports 1CE/1CF "
    "directly instead of enumerating VBE through the BIOS: import QEMU0.REG + BIND0.REG"),
 "FIXVBEMP.BAT": (None,       "import VBEMP0.REG only — the Anapa driver is already in the image"),
 "VBEMP1.BAT":(None,       "import VBEMP1.REG only — same, but ExtModeSwitch=1 (let the driver "
    "switch modes itself rather than through the VBIOS), the documented answer when a VBE driver "
    "loads but enumerates no modes"),
 "FIXBIND.BAT":  (None,       "import BIND1.REG: re-bind the primary device to the *other* driver "
    "key rather than rewriting the key it owns"),
}
for bat,(drv,blurb) in BATS.items():
    lines = ["@echo off", "rem " + bat + " - " + blurb + " (ADR 0016 update)"]
    if drv:
        for f in (drv + ".drv", drv + ".vxd", "vmdisp9x.dll", "vmhal486.dll", "vmhal9x.dll"):
            lines.append("copy a:\\%s c:\\windows\\system\\%s >nul" % (f, f))
        lines.append("dir c:\\windows\\system\\%s.*" % drv)
    else:
        lines.append("dir c:\\windows\\system\\vbemp.drv" if "VBEMP" in bat else "ver")
    reg = {"FIXVESA.BAT":"vesa0.reg","FIXQEMU.BAT":"qemu0.reg","FIXVBEMP.BAT":"vbemp0.reg",
           "VBEMP1.BAT":"vbemp1.reg","FIXBIND.BAT":"bind1.reg"}[bat]
    lines.append("regedit /s a:\\" + reg)
    if bat in ("FIXVESA.BAT","FIXQEMU.BAT"): lines.append("regedit /s a:\\bind0.reg")
    lines.append("echo " + bat + " DONE")
    open(M+"/"+bat,"w",newline="").write("\r\n".join(lines) + "\r\n")
PY

# vesamode.exe is vmdisp9x's own mode-setter: it calls INT 10h AX=4F02 from inside the guest,
# which is what scenarios/n59-vesamode.mjs uses to separate "Windows never asked the driver
# to switch" from "v86 cannot be driven to 8 bpp from Win9x at all".
FILES=(vesamini.drv vesamini.vxd qemumini.drv qemumini.vxd vmdisp9x.dll vmhal486.dll vmhal9x.dll
       vesamode.exe)
ARGS=(); for f in "${FILES[@]}"; do ARGS+=("$SRC/$f"); done
for f in vesa0.reg qemu0.reg vbemp0.reg vbemp1.reg bind0.reg bind1.reg \
         FIXVESA.BAT FIXQEMU.BAT FIXVBEMP.BAT VBEMP1.BAT FIXBIND.BAT; do ARGS+=("$MEDIA/$f"); done
node "$HERE/fat.mjs" mk "$IMA" --label FIXDISP "${ARGS[@]}"
node "$HERE/fat.mjs" ls "$IMA"
sha256sum "$IMA" | sed 's/^/  fixdisp.ima /'
rm -rf "$SRC"
echo "next: SLOT=m69-native FIX=qemu node $HERE/drive.mjs scenarios/n47-dosfix.mjs --port 9733 --profile .p-n9x"
