# Cross-examination of research/editions.md

Reviewer `xcheck-editions`, 2026-07-09. Range reads of ZIP central dirs + ISO-9660 PVD/root over the cited
Archive items; extracted README/AUTORUN/CUE/BAT/INI members; MS KB mirrors; one independent web source per claim;
nothing installed or run. **~40 CONFIRMED (C), 6 CONTRADICTED, 4 UNVERIFIABLE (U)** — all errors are attribution/generalisation level.
## 1. busytown-1993
- PCGamingWiki: Novotrade / Paramount, "DOS 1993, Mac OS Classic 1993", 1999 remake separated **C**. README.TXT
  v1.3 (read from `Busytown.zip`): "DOS 3.3 or higher… 286 required, 386 recommended… 550k (563200 bytes) of FREE
  conventional memory… mouse driver 8.20a… 10 MB (Floppy version)"; "This product is not designed to work under
  Windows or a Windows DOS box." **C verbatim**
- `BUSYTOWN.CUE` = TRACK 01 MODE1/2352 + TRACK 02–14 AUDIO → 14-track mixed-mode **C**; BUSYTOWN.BIN
  440,891,808 **C**; `dosbox.conf` "Dosbox-ECE r4230 / svga_s3 / memsize=63 / cycles=30000" **C**; `IAFIX.BAT` =
  mount + `imgmount d …BUSYTOWN.CUE` + `call BUSYCD.BAT` **C**
- `BUSYCD/BUSYCD.BAT` = `C:\BUSYCD\BUSYTOWN\BUSYTOWN\BUSYTOWN.EXE /pC:\BUSYCD\BT.PRE` **C**; `BT.PRE` 40 B
  starting `PREF ` **C**; 13 MP3s; `DOSSETUP.EXE` 108,576; `INSTALL.INI` (12,580,000 B; Easy/Advanced/Complex/All
  playgrounds; `C:\BUSYCD`; `BUSYCD.PIF`); 12 `.REC` files **all C**
- DOSBox DB 4329 "noisyparker … runnable – playable – supported … 0.74-3 (supported) … 0.63 (broken)" **C**;
  Archive review re mouse sensitivity / browser dosbox **C**; no save/profile file in 361 entries → no native-save evidence **C** (C5 pending).

## 2. putt-putt-moon
- ScummVM 2026.4.0 `scumm:puttmoon`: "Excellent", 3DO/DOS/Macintosh/Windows **C**; wiki required-file sets per
  platform **C**; official DOS demo HEAD 200 / 1,258,407 B **C**; dates (DOS 1 Oct 1993, Win3.x 1993, Win/Mac
  1995, 3DO 1994) **C** via PCGW; `PUTTMOON.zip` / `puttmoon9395` 185,307,136 / `MOONDEMO.zip` 1,437,810 /
  partial CD ISO 17,301,504 **C**.
- **CONTRADICTED (C2):** `PUTTMOON.zip` also has `PUTTMOON/PUTTMOON.EXE` 142,807 B + `PUTTMOON.BAT`; metadata
  `emulator=dosbox`, `emulator_start=PUTTMOON.BAT`.

## 3–5. Magic School Bus
- Sampler sheet (floogulinc): "Windows 3.1 or later or Windows NT 3.51", 486SX/33+, 6 MB HD, 8 MB (Win95) /
  12 MB (NT), 2× CD, sound, mouse — on all three pages **C**; MobyGames Solar "1994 on Windows 16-bit" **C**
  (curl 403; confirmed via search index + dosboxgames mirror). KB Q140768 (zx.net.nz): "There is no way to save
  a game in Magic School Bus Explores the Solar System."; Human Body "automatically saves your current position",
  "only save one game each time you run MSB Human… Resume Previous Game token… disappears after about 15 seconds";
  Ocean Quit→Save Game→click a box; Earth/Dinos explicit **all C verbatim**. Q147276 `Band.ini` strings,
  Q163427 removable-drive split (Human+Solar yes; Ocean/Earth/Dinos no), Q150414 `bd#####.gvd/.pag/.str`
  triplets, Q151433 vids:msvc, Q146602 Ensoniq hang **C**; betaarchive KB/151732 **U** (403).
- **SOLARSYS_WIN really is an installable game:** `SETUP.EXE` 600,464 at root + `README.TXT` (195 entries):
  `MSBSOLAR/MSBSOLAR.EX_` 32,576, `BUSGAME1.EX_/.DLL`, `KIDSCAT.EXE`, `MSPAM.DLL`+`.REG`, `MSBSOLAR.MDF/.TDF`,
  9 planet `*.BIN`+`*.4MB`, `SETUP/SETUP.INF`, `SYSTEM/` WinG+VfW/ACM+`MPLAYER.EXE`+OLE2 **all C**. `README.TXT`
  extracted: Program Manager → Run → `<drive>:\setup`; the "Magic School Bus - Solar System" icon starts it;
  "Kids Catalog" previews other titles **C**. `SYSTEM/MSBSOLAR.INI` extracted:
  `mdf1=c:\mskids\msbsolar\msbsolar.mdf`, `cmf1=d:\msbsolar\msbsolar.cmf`, `root1=d:\msbsolar\`,
  `KbMemoryMin=5500`, `KbContiguousMin=3250`, `PcGDIMin=17`, `PcUserMin=14`, SBPro/SB16/WSS/MultiSound/PAS/
  UltraSound blocks, `[not compatible] Wave driver for PC Speaker=1` **all C**. Review "Installer Only — It
  loads the installer, but then it asks you to restart the computer." **C**.
- `HUMANBODY.zip` 1,971 entries: root `SETUP.EXE` 167,744, `BAND.INI` 148 B (`main = !d:\msbhuman\`,
  `[KidsCat] path=shared\stuff\kidscat.exe`), BANDDLL/MIDIDLL/SCHED, `DRIVERS/` S3-801/924/928+SVGA,
  `MSBHUMAN/MSBHUMAN.EX_` 166,080, root `README.TXT` + `MSBHUMAN/README.HLP` **all C**; the decline-video-test /
  small-screen animation startup note is verbatim in the item description **C**; `MAGICBUSHB.iso` 293,963,776
  (same layout), review "Corrupted ISO :: Uninstallable on Windows 98 and Windows 2000 … failure to copy" **C**;
  2nd dump 294,688,768 `32826419…` **C**.
- Ocean: v1.01 BIN 425,269,824 + CUE (MODE1/2352 + 7 AUDIO) **C**; per-track zip Track 1 = **310,360,512 B** =
  CUE index 29:13:52 × 2352 **C**; `-alt` = v1.0 (Track 1 309,828,960) **C**. ISO root: AUTORUN.INF,
  BAND.INI 28 B (`main=!d:\msbocean\`), BANDDLL/MIDIDLL, KIDSCAT (MMCAT.EXE, VBRUN300.DLL), MSBOCEAN/ numbered
  scenes of `BD*.PAG/.PFL/.GVD/.AVI/.WAV`, `MSBSEA.HLP`, `SETUP.EXE` **196,432**, `SETUP.HLP`, `VFW/`
  (IR32.DL_, ICCVID.DR_, MSVIDC.DR_, MSVIDEO.DL_, MPLAYER.EX_, MCIAVI.DR_) **all C**; `open = MSBOcean\0\bd9.exe
  @\MSBOcean\stpstub.ini` / `icon = MSBOcean\msbsea.ex_` **C**; redump 43587: 8 tracks, v1.0, "0396 Part No.
  90626, Disc Assy. 451-052-012" **C**.
- Mixed-mode critical: reviews verbatim ("ISO format cannot store CD audio. Rip to BIN/CUE, NRG, MDF/MDS or
  CCD/IMG/SUB"; "'Out of Parameter' range"; XP user "the save feature doesn't fully work… licence screen") **C**.

## 6. math-blaster-4-6 (identity)
- Wikipedia: "aimed at … aged 4–8. The game was rebranded as Math Blaster: Ages 4-6 in 1997." **C** → the
  doc's "same product, rebranded" is right. 2nd source: Archive box items
  `…Math_Blaster_Jr._Win31Mac_1996_Eng` and `…Math_Blaster_Ages_4-6_Win31Mac_1997_Eng` **C**.
- `MB_46.iso` root: `SETUP.EXE` 44,928; `AUTORUN.INF` = `open=teaser.exe`/`icon=mbjr.ico`; `MBJR32.EXE` 396,288
  = **PE i386 magic 010b (32-bit Win95)**; `MBA4_6.DLL` 376,112 = **NE 16-bit** (`4E 45 05 3C` at e_lfanew);
  `MBA4_632.DLL` 518,144; `MBJR.RES` 64,671,478; `MBJR.BAP`; `DATA.Z`; ACROBAT/; EREG; MBJRF fonts; Atlas DLLs;
  `RK32.DLL`+`RKEEPER4.DLL`; `SETUP.EXE` e_lfanew 0xE00 with no PE sig = InstallShield self-extractor **all C**.
  README extracted (literally "…Ages 4-6 for **and** Windows® 95/98 Version 1.0.2c"), `D:\setup.exe`,
  unInstallSHIELD, "childproof exit… (Ctrl-Q, Alt-F4 and ESCape)", Acrobat Activity books **all C**.
- Eli's lists **both** Win 3.1 (486-33/8 MB/2×/SVGA 256) and Win 95 for the Ages 4-6 box **C**; Steam guide
  "Davidson Math Blaster Jr = Runs Well" **C**; no Win32s payload on disc, so keep the C3 gate. Item note
  "Version 1.0C CD-ROM for Windows & Macintosh BIN/CUE redump 59589" + sizes **C** (redump page not fetched, U);
  ISBN 0-7849-0933-4 / UPC 0-51581-09334 **U** (Eli's: 51581-08591 / 051581085917, the "another printing").

## 7. math-blaster-6-9
- Fandom: "released September 18, 1996, and re-released as Math Blaster Ages 6-9 on October 30, 1997";
  Wikipedia Blaster Learning System: "Mega Math Blaster (later rebranded Math Blaster: Ages 6–9)… remake of
  Episode I activities" **C** → identity resolution stands. Item says "I don't have the second disc" **C**.
- `MEGAMB.iso`: `SETUP.EXE` 44,064 + `_INST32I.EX_` 312,325 + `_SETUP.LIB`/`_SETUP32.LIB`/`SH30W32.DLL`/
  `UNINST.EXE`/`SETUP.INS/PKG/SAV`; `MEGA.Z` 48,416,918; `DATA.Z`; `DEFAULT.MB1`; `TEASER.EXE` 184,832;
  `MEGAMB/MEGAMB.EXE` **416,768 = PE i386 010b (32-bit)**, `.DLL` 644,608, `.RES` 29,802,594, `.BAP`, `RK32.DLL`,
  `MB1EDIT.EXE` 363,520, MSVCRT/MSVCRT40/MSVCIRT, **exactly 7 AVIs** (incl. TRANS**B**4.AVI 759,292) **all C**.
- **EDITION DECIDED 2026-12-08 (win31-editions):** the shipped recipe for `math-blaster-6-9` is now the 2001 Ages 6-9
  re-master `Math_Blaster_Age6-9_-_Windows95_Eng` / `MB69.bin` (177,888,816 B, sha1 `9ef3be0f…7af1`, re-read live and
  sha1-verified against a local mirror) on the DOSBox-X + Windows 3.1 route — chosen because it is the only dump of this
  title with a 16-bit player (`MATH1/MATHB16.EXE` 519,920 B, NE, expectedWindowsVersion 0x030A) and the Win98/v86 route is
  walled by ADR 0016. Measured through the app: it imports, boots Windows 3.1 and reads the disc, but **does not play** —
  the disc's own setup answers *Setup Initialization Error / Setup requires a different version of Windows … Error 102*
  (the root ships `_INST32I.EX_`/`_SETUP32.LIB` and no `_INST16.EX_`, so `16on16=Y` in SETUP.INI is a leftover), and
  running the payload off the read-only disc opens the Atlas `atMenu` frame at the position its shipped `MATHB16.INI`
  records (left=320 top=272 right=960 bottom=752 on a 640×480 desktop), clipped and blank, 0.00 % idle vs 0.06 % on click.
  Level C2; next step is a copy-install of `D:\MATH1` into `C:\MATH1` with a corrected INI (the recipe already branches on
  `c:\math1\mathb16.exe`). Screenshots `docs/screenshots/math-blaster-6-9/30…60`.
- `mega-math-blaster` Disc1 220,014,291 / Disc2 92,360,674; `math-blaster-ages-6-9-v1.0c-1997-davidson-cd` and
  `mb-79` (2000, Ages 7-9) exist **C**; no Win32s payload on either Davidson disc (C8).

## 8. dk-human-body
- 1994 root: `SETUP.EXE` 16,028 + DKSETUP/DKSTP/DKCODE/COPO/NAV/MISC/EMG1–5/GLB1–9, loose .WAV, no root MOVs
  **C**. 2.0 root: AUTORUN.EXE 36,864, AUTORUN.INF, DKSETUP, README.WRI, BODY2.ICO, QFTE1P1V/2V/3V.MOV **C**,
  raw PVD `DKMMBODY` / `CD-PRODUCER 1.8` / `1996091316110386` (1996 dating) **C**.
  My Amazing root: AUTORUN.EXE, DKSETUP/, WAIMRES/, SUPPORT/, ONLINE/, SAMPLER/, README.WRI, `MAHB.MNG`
  **437,397,634** **C**, but `SETUP.EXE` = **14,968 B (not 11,520)** → CONTRADICTED (C3). "mastering sid:
  IFPI L024" **C** as an item-metadata field (not present in the raw sectors).
- **EDITION DECIDED 2026-12-08 (win31-editions):** `dk-human-body` ships **The Ultimate Human Body v1.0 (1994)**, Archive.org
  `DKMMTUHB` / `DKMMTUHB.ISO` (283,084,800 B, sha1 `14670c50…21cf`, re-read live and sha1-verified against a local mirror),
  on the DOSBox-X + Windows 3.1 route: it is the one edition with a 16-bit player (`DKCODE/BODY.EXE` 750,272 B, NE,
  expects Windows 3.10; its own setup script text says "requires Windows 3.1 or greater") and it imports no
  MSVIDEO/WinG/QuickTime, so the DK player needs nothing the guest does not already carry. Measured through the app: the
  disc's own setup crossed by clicks alone (welcome → Express installation → Install → *Install System Software … Okay to
  install new system software?* → Yes → Setup Complete → Restart Windows), Express installs to `C:\DKMM\BODY` (not the
  `C:\BODY` the Custom branch suggests) and installs its own `MSACM.DRV`, the `DK Multimedia` group appears, and the
  program ran in 256 colours and answered clicks (36–53 % of the picture against 0 % idle). Level C4. Screenshots
  `docs/screenshots/dk-human-body/30…95`.
- Eli's 1994 "Windows 3.1 / 386-33 / 4 MB" **C**; brain-mart 2.0 "Windows 3.1x or Windows 9x, 486DX2/33,
  **16 MB RAM**, MPC-2, 2× CD, NOT COMPATIBLE WITH WINDOWS XP, users ages 10 and up" **C**; brain-mart My Amazing
  "Windows 95+, 486/66, 12 MB, 26 MB, 640×480 256c" **C**; the doc's 2.0 "8 MB (12 MB recommended)" is from the
  univie page (**U** here; conflicts with brain-mart's 16 MB → record both).
- **CONTRADICTED (C4):** `dkmmbodyv20/DKMMBODY.cue` (97 B) declares one `TRACK 01 MODE1/2352` — no audio as
  published, so "mixed-mode dump … implies CD audio too" is unsupported. The "still ambiguous, deliberately"
  verdict itself is honest and supported **C**.

## Corrections for the orchestrator
- **C1** §3 intro vs Ocean disc README: README says **486/25, 4 MB RAM (8 MB recommended)**, the sampler sheet
  486SX/33 + 6 MB/8 MB. Prefer the disc README; cite the sheet as the vendor add.
- **C2** §2: the zip also has `PUTTMOON.EXE` (142,807 B) + `PUTTMOON.BAT`, metadata `emulator_start=PUTTMOON.BAT`;
  change "Executable: none" to "a native PUTTMOON.EXE exists here, unrun".
- **C3** §8: My Amazing `SETUP.EXE` is **14,968 B**, not 11,520 B; root also has `ORDER.WRI`. **C4** §8: soften
  "mixed-mode dump (dkmmbodyv20) implies CD audio too" — published CUE is 1 data track; audio (if any) would be
  in `DKMMBODY_logs.zip`, unchecked.
- **C5** §3 intro: "**mixed-mode CDs**" is wrong as a blanket claim — confirmed only for Busytown (14 trk) and
  Ocean (8 trk); Solar's `MSBSOLAR.bin` CUE is one data track; `HUMANBODY_WIN` is an extracted CD.
- **C6** §msb-solar-system: `MSBSOLAR.iso` 261,912,576 `050ee1ec…` is in item **`MSBSOLAR`**, not
  `magic-school-bus-solar-system`; its root `SETUP.EXE` = **600,432 B** vs 600,464 in the zip. **C7** Mega root
  ships `SH30W32.DLL` **and** `SH31W32.DLL` (80,624); quote the Ages 4-6 README literally ("for **and**
  Windows® 95/98") — it is our version evidence.
- **C8** Both Davidson box scans read "**Win31Mac**" (1996 Jr, 1997 Ages 4-6), better dual-platform support than
  Eli's alone, but there is no Win32s payload on disc — keep the C3 Win 3.1 boot gate. **C9** Ocean: add
  "licence/save slots may fail without working CD audio" (XP review): mixed-mode is a save-path dependency.
