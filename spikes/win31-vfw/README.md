# win31-vfw — what MSB Ocean and MSB Solar System actually ask for

Task: Ocean dies on a cold launch with `MSBOcean: Internal error #300 — Use Video for
Windows 1.1 or greater` (`docs/screenshots/msb-ocean/65-restart-game.png`); Solar
launches and then answers `Problem loading or finding files. Please run Magic School
Bus Setup again.` (`docs/screenshots/msb-solar-system/39`). Both compat JSONs blame
"Video for Windows" without naming a single module. This spike names them: it reads
the **NE module reference tables** of the games' own binaries and compares them with
the guest tree we boot (`win31_nonshell.zip`, 83 entries), then says where each
missing module can come from.

Tools here (all read-only, no whole-archive download):

| file | what it does |
| --- | --- |
| `lib.mjs` | byte-range reader (HTTP `Range:` or a local file), zip central-directory index + single-member reader, ISO 9660 directory reader, Win 3.1 **EXPAND/SZDD** decoder, NE import-table parser, string scan |
| `diagnose.mjs` | the same table this README prints, for `--target ocean \| solar \| donor` |

Format references read while writing the parser (offsets verified against real files):
`https://fileformats.org/code/program/exe/ne/header/`, `.../ne/module-references/`,
`.../ne/entry-table/`, `.../ne/segments/`, `.../ne/relocations/`; the runtime-install
question is answered by Microsoft KB **Q108362** ("Changes Made by Video for Windows
1.1 Run-Time Installation", the file list and the exact WIN.INI/SYSTEM.INI edits) and
**Q128231** ("WIN 3.1x: VIDC Entries in SYSTEM.INI and Descriptions", which names
Magic School Bus Solar System's own codec set). Both are quoted below.

## 1. The import tables (measured, not assumed)

`KERNEL`/`GDI`/`USER` are listed once as "the Windows kernel/GDI/user modules — the
tree has them as `KRNL386.EXE`/`GDI.EXE`/`USER.EXE`", because that is how the loader
finds them. Everything else is a file name.

### Ocean — `mseo` ISO `TheMagicSchoolBusExploresTheOcean.iso` (270,077,952 B, read over HTTP Range)

| binary (disc path, size) | modules it names | verdict |
| --- | --- | --- |
| `/SETUP.EXE` 196,432 | KERNEL, GDI, USER, WIN87EM, COMMDLG, MMSYSTEM, VER, TOOLHELP, **MIDIDLL**, **BANDDLL** | all present except the two Music Pen DLLs the disc itself ships at its root (`/BANDDLL.DLL` 3,488 B, `/MIDIDLL.DLL` 4,144 B) |
| `/MSBOCEAN/MSBSEA.EX_` 196,864 (a plain NE, `.EX_` here is only a name — its first bytes are `MZ`, not `SZDD`) | KERNEL, USER, GDI, WIN87EM, MMSYSTEM, VER, TOOLHELP, **MIDIDLL**, **BANDDLL** | same: **no static import of MSVIDEO/AVIFILE at all** |
| `/MSBOCEAN/MSBOCEAN.EX_` 4,832 | KERNEL, USER | the autorun stub |
| `/BANDDLL.DLL` 3,488 | KERNEL, USER | the Band loader the game statically imports; small because the real engine is loaded from the media paths in `BAND.INI` |
| `/MIDIDLL.DLL` 4,144 | KERNEL, MMSYSTEM | ditto for MIDI |

The strings `Use Video for Windows 1.1 or greater, not %s` and `Internal error #%d`
sit **inside `MSBSEA.EXE`**, and `/SETUP.EXE` names `ir32.dll`. So error #300 is the
Band engine's own *runtime* probe (there is no import-table entry to blame): it wants
a working Video-for-Windows installed in `\WINDOWS\SYSTEM`, which
`win31_nonshell.zip` does not have. The disc's AVI payload confirms the codec: of the
30 `.AVI` files on the disc, **29 are `vids:iv32`** (Intel Indeo Video R3.2) and one is
uncompressed — so Indeo 3.2 is the codec that must decompress, not just any VfW.

### Solar System — `SOLARSYS_WIN/SOLARSYS.zip` (140,708,650 B, sha1 `6d517524…`, re-verified locally; 195 entries)

| binary (zip member, size) | modules it names | verdict |
| --- | --- | --- |
| `SETUP.EXE` 600,464 | KERNEL, GDI, USER, KEYBOARD, LZEXPAND, TOOLHELP, SHELL, MMSYSTEM | all present |
| `MSBSOLAR/MSBSOLAR.EX_` 32,576 | COMPOBJ, **STORAGE**, **OLE2**, KERNEL, GDI, USER, MSPAM | `MSPAM` is the game's own DLL; **COMPOBJ/STORAGE/OLE2 are the OLE 2.01 runtime, absent from our tree** |
| `MSBSOLAR/MSBSOLAR.DLL` 92,496 | COMPOBJ, OLE2, KERNEL, GDI, USER, WIN87EM, MSPAM | same |
| `MSBSOLAR/MSPAM.DLL` 342,848 | COMPOBJ, OLE2, KERNEL, GDI, USER, MMSYSTEM | the media player engine: **needs COMPOBJ + OLE2 to load at all** |
| `MSBSOLAR/BUSGAME1.EX_` 362,240 | WAVMIX16, BUSGAME2, WIN87EM, KERNEL, GDI, USER | its own DLLs |
| `MSBSOLAR/KIDSCAT.EXE` 11,264 | VER, KERNEL, GDI, USER | present |

So the two titles are in different situations, and the compat JSONs conflated them:

* **Ocean** has no static gap. Its blocker is the missing VfW *installation*:
  no `MSVIDEO.DLL`/`AVIFILE.DLL`/`MCIAVI.DRV`/codecs in `\WINDOWS\SYSTEM`, no
  `[drivers] VIDC.*`, no `[mci] AVIVideo`. The disc's answer is `D:\VFW\SETUP.EXE`, and
  that installer dies here (shot 46), so the runtime has to arrive another way.
* **Solar** has a static gap (COMPOBJ/STORAGE/OLE2) — but its own
  `MSBSOLAR/SETUP/SETUP.INF` asks its Setup to install them, and the 2026-12-06
  changes-ZIP dump found the payload under `\WINDOWS\SYSTEM` after Setup ran
  (`ICCVID.DRV`, `IR21_R.DLL`, `IR32.DLL`, `MSVIDEO.DLL`, `AVIFILE.DLL`, …). Its
  `[VfW Runtime]`, `[ACM Drivers]`, `[AVI Codecs]`, `[WinG]` and `[OLE2]` sections
  (read verbatim this round, 6,332 B) are the recipe for what a Solar install needs:
  msvideo 1.10.0.196, avifile 1.10.0.179, mciavi 1.10.0.181, iccvid 1.6.0.73,
  msvidc 1.10.0.176, msrle 1.10.0.176, ir32 3.22.1.43, ir21_r 2.17.0.3,
  indeov 3.22, wing 1.0.0.37, wingde 4.0.0.167, wingdib 1.0.0.37, compobj 2.1.100.14,
  ole2 2.1.100.14, storage 2.1.100.15 + mplayer 3.15 + ole2disp/nls/prox +
  msacm 2.1.0.175. That is why the media check that bites Solar is *not* the VfW
  story this task was written around — see RESULT in the worker report.

### The guest tree we boot (for the "present?" column)

`win31_nonshell.zip` (83 entries) carries **WinG 1.0** already — `WING.DLL` 92,208,
`WINGDE.DLL` 188,960, `WINGDIB.DRV` 6,736, `WINGPAL.WND`, `WINGDING.TTF` — and its
`iniback/WIN.INI` already has the matching `[WinG] SVGA256.DRV640x480x8(0,12)
v4.0.0.58-483E-1.0.0.37=…` registration line. It carries `MMSYSTEM.DLL`, `MCISEQ.DRV`,
`MCIWAVE.DRV`, `LZEXPAND.DLL`, `VER.DLL`, `TOOLHELP.DLL`, `WIN87EM.DLL`, `CTL3D.DLL`,
`DVA.386`. It carries **no Video for Windows at all**: no `MSVIDEO.DLL`, no
`AVIFILE.DLL`, no `MCIAVI.DRV`, no `COMPOBJ/OLE2/STORAGE/TYPELIB`, no
`ICCVID/MSVIDC/MSRLE/IR32`, and `WING32.DLL` is missing too. Its `SYSTEM.INI`'s `[mci]`
is `WaveAudio/Sequencer/CDAudio` only.

## 2. Where the missing pieces come from

| module | present? | source we can use |
| --- | --- | --- |
| `MSVIDEO.DLL` (VfW 1.1, 121,936 B, v1.10.0.200) | no | `emularity_win31` / `win31-bloat.zip` — **already a verified source of the Ocean recipe** (9,012,405 B, sha1 `a67828d9637b342ab751e8b7175cd2c763f82440`) |
| `AVIFILE.DLL` 96,944, v1.10.0.179 | no | same zip, `WINDOWS/SYSTEM/AVIFILE.DLL` |
| `COMPOBJ.DLL` 109,056, v2.1.100.14 (AVIFILE + the OLE2 set import it) | no | same zip |
| `MSACM.DLL` 49,616 + `MSACM.DRV` 22,816 (AVIFILE imports MSACM; `[drivers] WaveMapper`) | no | same zip |
| `MCIAVI.DRV` 72,192, v1.10.0.181 (`[mci] AVIVideo`) | no | same zip |
| `IR32.DLL` 151,552 (Indeo R3.2, the codec 29/30 Ocean AVIs use) | no | same zip |
| `IYVU9.DLL` 50,096 (Intel Indeo YVU9 raw), `ICCVID.DRV` 65,408 (Cinepak), `MSVIDC.DRV` 43,520 (MS Video 1), `MSRLE.DRV` 11,776, `ACMCMPRS.DLL` 12,800, `DISPDIB.DLL` 7,168, `AVICAP.DLL` 72,704, `DCIMAN.DLL` 7,840, `WING32.DLL` 12,800 | no | same zip |
| the same media runtime as **Solar shipped it** (msvideo 118,752 = 1.10.0.196, ir32 151,040, plus `IR21_R.DLL`, `INDEOV.DRV` 10,496 which the bloat tree lacks) | no | `SOLARSYS.zip` itself — it is already a recipe source, mounted as the CD, so its `MSBSOLAR/SYSTEM/*` members cost **zero extra bytes** |

Rejected sources, recorded honestly:

* **The Ocean disc's own `D:\VFW\` folder** carries all of it (56 files:
  `MSVIDEO.DL_`, `AVIFILE.DL_`, `MCIAVI.DR_`, `ICCVID.DR_`, `MSVIDC.DR_`, `IR32.DL_`,
  `IR21_R.DL_`, `MPLAYER.EX_`, the OLE2 set …) — as `.DL_` cabinets, but **not** in the
  Win 3.1 EXPAND format: every one of them starts with `4B 57 41 4A` = **`KWAJ`**, the
  Microsoft Setup-API container this VfW installer uses (`SETUP.LST` names
  `_mstest setup.mst /C "/S %s %s"`, i.e. MSITEST/DSHELL, with the compressed
  `SETUP.IN_`/`SETUPAPI.IN_`/`MPLAYER.RE_` all KWAJ too). So "decode the disc's own
  cabinets at install time" would mean writing a KWAJ reader for one title, and
  `SETUP.EXE` from that folder is the installer that already fails on this tree
  (shot 46). Not chosen. (The SZDD/EXPAND codec *is* implemented here —
  `lib.mjs:szddDecode` — because the task asked whether it decodes at install time;
  this disc simply isn't in that format, so the answer for *these* files is no.)
* `MSBSOLAR/SYSTEM/*` (Solar's own copy) *is* used, and is a better match for Solar
  than the bloat tree: same versions its `SETUP.INF` declares, already downloaded,
  and it adds `IR21_R.DLL` + `INDEOV.DRV` (the umbrella driver its own
  `MSBSOLAR/SYSTEM/INDEO.INI` points at: `DRIVERS=IV31,RT21,YVU9`).

## 3. What the runtime's own installer writes (so the patches copy that, not guesswork)

KB **Q108362**, verbatim, for the VfW 1.1 *run-time* install:

```
[386Enh]      device=dva.386                  (DVA.386 is already in our tree)
[drivers]     VIDC.CVID=iccvid.drv
              VIDC.MSVC=msvidc.drv
              VIDC.MRLE=MSRLE.drv
              WaveMapper=msacm.drv
              MSACM.msadpcm=msadpcm.acm
              MSACM.imaadpcm=imaadpcm.acm
[mci]         AVIVideo=mciavi.drv
WIN.INI       [mci extensions] avi=AVIVideo
              [embedding] MPlayer=Media Clip,Media Clip,mplayer.exe,picture
```

Q108362's Indeo lines name `INDEOV.DRV` (`VIDC.IV31/RT21/YVU9=indeov.drv`) because that
is the umbrella driver; the bloat donor has no `INDEOV.DRV`, only `IR32.DLL` +
`IYVU9.DLL`, and KB **Q128231** gives the equivalent direct registration for the
release this disc's media actually uses (`VIDC.IV32 = IR32.DLL`, "Intel Indeo Video
R3.2", listed for Magic School Bus Solar System itself). So Ocean gets
`VIDC.IV32=ir32.dll` + `VIDC.YVU9=iyvu9.dll`; Solar gets the umbrella form
(`VIDC.IV31/RT21/YVU9=indeov.drv` + `VIDC.IV32=ir32.dll` + its own `INDEO.INI`),
because its donor has the umbrella.

## 4. How it is wired into the app

`build.files[].member` (ADR 0021) with **UPPERCASE** guest paths (ADR 0020 §2), plus
section-aware `patches` into `c/INIBACK/SYSTEM.INI` + `c/INIBACK/WIN.INI` (the boot
batch re-copies `c\iniback\*.*` into `c:\windows\` every start, so the INI state cannot
drift). Ocean's donor is the zip it already downloads; Solar's donor is its own disc
zip, so its install downloads nothing new. No builder change was needed, so none was
made; the existing `member` unit tests in `tests/unit/jsdos-builder.test.ts` cover the
mechanism.

## 5. Measured through the app (production build, `node server/serve.mjs --port 8757 --dir dist`)

Both titles were installed from Recommended into fresh profiles under
`~/.cache/rl-work/win31-vfw/`, played by trusted clicks, saved through Home and
re-opened after the browser *process* was closed and restarted. Profiles deleted
afterwards; `df -h ~` never went under 8 GB.

**msb-ocean — the #300 is gone.** Install 249 s; bundle 273,789,422 B, and its own
central directory lists every member at its donor size (`C/WINDOWS/SYSTEM/MSVIDEO.DLL`
121,936, `AVIFILE.DLL` 96,944, `MCIAVI.DRV` 72,192, `COMPOBJ.DLL` 109,056, `MSACM.DLL`
49,616, `MSACM.DRV` 22,816, `ICCVID.DRV` 65,408, `MSVIDC.DRV` 43,520, `MSRLE.DRV`
11,776, `IR32.DLL` 151,552, `IYVU9.DLL` 50,096, `DISPDIB.DLL` 7,168, `MCICDA.DRV`
13,824, `C/WINDOWS/DBOXMPI.DRV` 1,470), with `C/INIBACK/SYSTEM.INI` grown 2,228 →
2,349 B and `C/INIBACK/WIN.INI` 4,004 → 4,018 B by the patches. Kids Setup crossed
(70 → 73, 2.51 % → 74, 40.96 %), the disc's 'about to install Video For Windows' notice
appeared (75) and its own Setup **still** dies 'Setup Unexpectedly Failed' (78/79) —
irrelevant now, the files are already placed. Home saved (`saves` row kind=fs). Full
browser restart → tile → Keep going → `120-restart-coldlaunch.png`: the game's own
**'CD Audio Error 26 — The specified parameter is out of range for the specified
command'** with its program icon on the desktop. Where the same path printed
`MSBOcean: Internal error #300 — Use Video for Windows 1.1 or greater`
(`65-restart-game.png`) on 2026-12-08, it now reaches the game: the remaining wall is
the data-only ISO's missing Redbook tracks, not Video for Windows. Not reached this
round: past Error 26 (the OK/restore clicks left the game iconised, and Program
Manager's group item picked up stray keystrokes, 'Magic Sxhool Bus - 0c&an', shot 100 —
a driver artefact, not a product one), so the licence slot and the in-game SAVE were
not re-measured and the level stays C4 on the previous round's in-session play.

**msb-solar-system — the theory is dead.** Install 139 s; bundle 145,318,564 B / 318
entries, all 22 runtime members plus `C/WINDOWS/INDEO.INI` present at the disc's own
sizes (msvideo 118,752 = the 1.10.0.196 its SETUP.INF names, OLE2.DLL 313,344,
IR32.DLL 151,040, INDEOV.DRV 10,496 …). Kids Setup crossed again (55 2.67 %, 56 29.01 %,
57 29.6 %), Home saved. Full browser restart → Keep going → the installed branch runs
and the game answers **the same 'Problem loading or finding files. Please run Magic
School Bus Setup again.'** as ever (`59-cold-relaunch-game.png`, 6 colours, idle
0.00 %). With its OLE 2.01 imports, VfW 1.1, the codecs and WinG all installed and
registered, the media check is unmoved — so the missing runtime was never Solar's
blocker, and round 5's repack-content suspect is the one left.
