# Edition identification and install/run/save facts (P0 titles)

Worker: `research-editions`, 2026-07-09. Machine-readable companions: `research/compatibility/<gameId>.json`
(level C0/C1 only — **nothing was executed or installed here**; all statements below come from documents, disc
metadata or disc *file listings*).

How the disc contents were read without downloading commercial media: Archive.org `metadata/<id>` for identifiers,
sizes and SHA-1; HTTP `Range` requests + `python zipfile` to read ZIP central directories and individual members;
HTTP `Range` of the first 4 MB of an ISO plus a hand-rolled ISO-9660 root-directory walk (and targeted reads of a
README/AUTORUN.INF extent). Only ~10 MB total was transferred for all the listings below. Every claim carries a URL;
where two editions remain ambiguous the deciding evidence is named.

Certification vocabulary (docs/retro-learning/README.md): C0 title identified, C1 source edition/media identified.
All eight titles are at **C1**; none has C2+ evidence.

---

## 1. busytown-1993 — Richard Scarry's Busytown

**What a parent means:** the 1993 CD-ROM playground game, developed by Novotrade International, published by
Paramount Interactive (Viacom New Media tech support in the README) — *not* Mindscape, and *not* the 1999 Simon &
Schuster remake, the 1994 sequel *How Things Work in Busytown*, the 1996/97/98 "Best Reading/Math/Activity Program
Ever" repackagings, or the Genesis port. MobyGames/PCGamingWiki/Wikipedia all date it 1993, DOS + Classic Mac,
with the 1999 remake explicitly separated:
<https://www.pcgamingwiki.com/wiki/Richard_Scarry%27s_Busytown_(1993)>,
<https://en.wikipedia.org/wiki/Richard_Scarry%27s_Busytown>.

**Platform minimums (README.TXT v1.3 shipped on the disc, read from the `BusytownDOS` ZIP):** DOS 3.3+, 286 required /
386 recommended, 550 KB (563,200 B) free conventional memory, 800 KB free XMS recommended, VGA, sound optional but
"lack of sound greatly limits the playability" (Adlib, Aztech, SB 1.5→AWE, MSS, PAS16, Adlib Gold), MPC/SCSI CD-ROM
at ≥1× (150 KB/s), Microsoft mouse driver 8.20a+, 10 MB disk for the floppy version. Explicit warning: *"This product
is not designed to work under Windows or a Windows DOS box."*

**CD layout / install / run.** Two Archive images, same product, different shapes:

| item | file | bytes | sha1 |
|---|---|---|---|
| `msdos_Richard_Scarrys_Busytown_1993` | `Richard_Scarrys_Busytown_1993.zip` | 371,423,676 | `4997dc98017326cd8bfc298450461bc26d9beaaf` |
| `BusytownDOS` | `Busytown.zip` | 81,569,867 | `0306555d7b6c9a767c3da3be12f857c36eef307d` |

* The first is a **mixed-mode CD image** (`Busytown/CD/BUSYTOWN.BIN` = 440,891,808 B; `BUSYTOWN.CUE` = 14 tracks:
  MODE1/2352 + 13 audio) plus the Archive's own launcher `Busytown/IAFIX.BAT` and a `dosbox.conf`
  (DOSBox-ECE r4230, `machine=svga_s3`, `memsize=63`, `cycles=30000`). <https://archive.org/metadata/msdos_Richard_Scarrys_Busytown_1993>
* The second is a hard-drive-shaped copy whose `BUSYCD/BUSYCD.BAT` runs
  `C:\BUSYCD\BUSYTOWN\BUSYTOWN\BUSYTOWN.EXE /pC:\BUSYCD\BT.PRE`; the CD copy runs `D:\BUSYTOWN\BUSYTOWN.EXE /pC:\BUSYCD\BT.PRE`.
  It also contains the retail installer `DOSSETUP.EXE` (108,576 B), `INSTALL.INI` (full game 12,580,000 B; install
  groups *Easy / Advanced / Complex / All playgrounds*; target dir `C:\BUSYCD`; `BUSYCD.PIF` for Windows users),
  `TESTCARD.EXE`, `README.TXT`, and the CD audio re-ripped as 13 MP3s. <https://archive.org/metadata/BusytownDOS>
* Retail flow: run `DOSSETUP.EXE` **from the CD** (it auto-detects the sound card — the README warns this "may cause
  your computer to hang, crash, halt or fail", and Compaq owners should decline auto-detect), then play via
  `BUSYCD.BAT`.

**Saves.** No saved-game or player-profile file exists anywhere in either image (361-entry listing reviewed; only
`BT.PRE`, a 40-byte file starting with the magic string `PREF`, is mutable). README.TXT documents no save/load
screen. So: *restart-only*, preferences only → **native save = unknown, leaning no**; the 14-track CD and the
`.REC` demo-recording assets suggest the engine records input rather than player state. Decide at C5 with authorized
media by making a change, exiting, and diffing the tree.

**Emulator evidence.** DOSBox compatibility DB: "Richard Scarry's Busytown – Novotrade (1993), tested by noisyparker,
runnable/playable/supported, DOSBox 0.74-3 (supported); DOSBox 0.63 (broken)" —
<https://www.dosbox.com/comp_list.php?letter=R&showID=4329>. A commenter reports "I can only get music to work, no
voice or sound effects". An Archive reviewer: "Plays well on dosbox on the browser… mouse sensitivity was an issue" —
<https://archive.org/details/BusytownDOS> (reviews). Runtime candidate therefore stays **jsdos-dosbox (DOS guest)**,
not the Windows-3.1 machinery.

---

## 2. putt-putt-moon — Putt-Putt Goes to the Moon (1993)

Humongous Entertainment, SCUMM (HE v2) engine; released DOS 1 Oct 1993, Windows 3.x 1993, Windows 1995, Mac 1995,
3DO 1994 (later GOG/Steam re-release is repackaged with ScummVM) —
<https://www.pcgamingwiki.com/wiki/Putt-Putt_Goes_to_the_Moon>.

**ScummVM id: `scumm:puttmoon`, support level "Excellent"** on the 2026.4.0 chart (platforms 3DO/DOS/Macintosh/Windows;
supported since ScummVM 0.7.0) — <https://www.scummvm.org/compatibility/2026.4.0/scumm:puttmoon/>.

**Required data files differ per platform** (<https://wiki.scummvm.org/index.php?title=Putt-Putt_Goes_to_the_Moon>):

* DOS: `PUTTMOON.BRS .DRV .HE0 .HE1 .TLK`
* Windows: `PUTTMOON.BRS .HE0 .HE1 .HE2 .HE3 .HE4` (no `.DRV`/`.TLK`)
* 3DO: `*.DMU` + `PUTTMOON.BRS .HE0 .HE1 .TLK`
* DOS demo: `moondemo.drv .he0 .he1 .tlk` — official demo, 1,258,407 B:
  <https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip> (verified by HEAD, `HTTP/2 200`)

**Archive media.**

| item | file | bytes | sha1 | shape |
|---|---|---|---|---|
| `PUTTMOON-DOS` | `PUTTMOON.zip` | 11,636,885 | `cfa8a37a11e05b15ed495dbe7cb1c17ee59b545b` | floppy/HD set, `emulator_start=PUTTMOON.BAT`, exactly the 5 DOS data files + `PUTTMOON.INI` |


Metadata: <https://archive.org/metadata/PUTTMOON-DOS>, <https://archive.org/metadata/puttmoon9395>.

There are also dedicated dump items for the CD and floppy boxes (`putt-putt-goes-to-the-moon-1993-ms-dos-cd-rom`
ISO 17,301,504 B — a *demo*/partial ISO, not the full game; `putt-putt-goes-to-the-moon-floppy-cdrom`,
`putt-putt-goes-to-the-moon-ibm-floppy`, `putt-putt-goes-to-the-moon-demo-1993` with `MOONDEMO.zip` 1,437,810 B) —
search <https://archive.org/advancedsearch.php?q=title%3A%28%22Putt-Putt%22%29+AND+mediatype%3Asoftware&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&rows=50&output=json>.

**Install:** none for ScummVM (drop the files in a folder; detection from `.HE0/.HE1`). **Executable:** none — ScummVM
replaces it; the DOSBox path uses `PUTTMOON.BAT`. **Saves:** ScummVM saves this title in its own save format; the
engine source carries the note "We (deliberately) broke HE savegame compatibility at some point", which documents that
Humongous native save games are/ were handled (`engines/scumm/saveload.cpp`,
<https://github.com/scummvm/scummvm/blob/master/engines/scumm/saveload.cpp>). PCGamingWiki lists **no** save-game data
location for this title. Whether the unmodified 1993 DOS executable offered in-game slots: **unknown**, test at C5;
note the demo likely cannot save (docs/retro-learning/05-coding-agent-runbook.md step 4 already flags this).

**Ambiguity for the recipe:** DOS 5-file set vs Windows 6-file set must be discriminated by the scanner; a `HE2..HE4`
file appearing means the Windows release.

---

## 3–5. Magic School Bus — Solar System, Human Body, Ocean

All three are Microsoft Home Kids / Scholastic titles developed by **Music Pen**, shipped as 16-bit Windows
applications on mixed-mode CDs with a shared shell ("Kids Catalog", `KIDSCAT`/`MMCAT.EXE`) and a shared media runtime
whose config is `Band.ini`. Official requirement sheet (Microsoft's own CD sampler catalogue) for all three:
**486SX/33+, Windows 3.1 or later or Windows NT 3.51+, 6 MB hard-disk, 8 MB RAM when running Windows 95 (12 MB for
NT), double-speed CD-ROM, Super VGA for full 256-colour support, sound card + mouse.**
<https://floogulinc.com/ms-cd-sampler-catalog/catalog/products/msbsolar/default.htm>,
<https://floogulinc.com/ms-cd-sampler-catalog/catalog/products/msbhuman/default.htm>,
<https://floogulinc.com/ms-cd-sampler-catalog/catalog/products/msbocean/default.htm>

MobyGames classifies Solar System as **Windows 16-bit, 1994** — <https://www.mobygames.com/game/81741/scholastics-the-magic-school-bus-explores-the-solar-system/>.
The disc dumps are labelled variously 1994/1995/1996 (NFR pack, "Microsoft Home" relabel, Latin-American release);
they are the same v1.0 product family — keep the editions separate in the catalog, do not merge.

**Save semantics, from Microsoft KB Q140768 "MSB: Game in Progress Is Not Saved"**
(<http://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC1/DESKAPPS/HOMEAPPS/KB/Q140/7/68.TXT>, mirror
<https://jeffpar.github.io/kbarchive/kb/140/Q140768/>):

* **Human Body** — exiting via the Quit bell, the bus back-door Exit, or the driver's-seat Exit "automatically saves
  your current position"; **only one game can be saved per run**, restored by the *Resume Previous Game* token in the
  Classroom, which **vanishes ~15 seconds** after entering the classroom (quit and restart to bring it back).
  Alt+F4 / shortcut exits lose it. → native save **yes**, single-slot, UI-hostile for a 7-year-old.
* **Solar System** — same quit instructions, but: *"There is no way to save a game in Magic School Bus Explores the
  Solar System."* → native save **no**; Resume must be an exact machine snapshot, not a file copy.
* **Ocean** — Quit → **Save Game** → click one of the boxes; then Quit. Explicit slots. → native save **yes**.
* (Earth and Dinosaurs also have explicit saves — same article.)

**File locations** — KB Q147276 "How to Run Programs Via Multiple CD Changer"
(<http://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC1/DESKAPPS/HOMEAPPS/KB/Q147/2/76.TXT>):

* Human Body: `C:\MSKids\MSBHuman\Band.ini` → `[init] main=!D:\msbhuman\  second=&c:\mskids\msbhuman  user=&c:\mskids\msbhuman`
* Ocean: `C:\MSKids\MSBOcean\System\Band.ini` → `main=>C:\MSKids\MSBOcean\System\FC\;!C:\MSKids\MSBOcean\System\;!D:\MSBOcean\;` and `user=>C:\MSKids\MSBOcean\System\`
* Earth (Win95) keeps the same keys in `HKLM\Software\Microsoft\Microsoft Kids\MSB Earth\Init`.
* KB Q163427: **Human Body and Solar System will launch from a removable-drive install; Ocean, Earth and Dinosaurs will
  not** — "Program must reside on your hard drive". Relevant to any RAM-disk/overlay trickery in a browser guest.
* KB Q150414 "How to Remove Divers' Licenses": the Ocean per-player records are the file triplets
  `bd#####.gvd` + `bd#####.pag` + `bd#####.str` inside the install folder (Berkeley-DB style) —
  <http://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC1/DESKAPPS/HOMEAPPS/KB/Q150/4/14.TXT>. That is the "named
  players" mechanism: divers' licences, and deleting the triplet deletes the player.

### msb-solar-system

Media: `SOLARSYS_WIN/SOLARSYS.zip` 140,708,650 B `6d517524ce73ed52dc4bb07ad92c048107c3f7a4` — an **installed** tree
(195 entries) which settles the layout questions: `SETUP.EXE` (600,464 B) at the root, `README.TXT`, and
`MSBSOLAR/` holding `MSBSOLAR.EX_` (32,576 B → `MSBSOLAR.EXE`), `BUSGAME1.EX_/.DLL`, `KIDSCAT.EXE`, `MSPAM.DLL` +
`MSPAM.REG`, `MSBSOLAR.MDF/.TDF`, planet data (`MARS.BIN/.4MB` … 9 planets), `SETUP/SETUP.INF`, `SYSTEM/MSBSOLAR.INI`
and a bundled multimedia runtime in `SYSTEM/`: `WING.DLL`, `WING32.DLL`, `WINGDE.DLL` (WinG), `MSVIDEO.DLL`,
`AVIFILE.DLL`, `AVICAP.DLL`, `IR32.DLL`, `IR21_R.DLL`, `ACMCMPRS.DLL`, `MSACM.DLL`, `MPLAYER.EXE`, `OLE2.DLL` family.
Disc images for real acquisition: `magic-school-bus-solar-system/MSBSOLAR.zip` 182,682,819 B
`58851f4b92f9eaa67ad426cfd1e09ce0ca6023e4` (contains `MSBSOLAR.bin` 300,825,504 B + `.cue`) and `MSBSOLAR/MSBSOLAR.iso`
261,912,576 B `050ee1ecdde192ca1a638e74b523b38427e5638c`.

Install/run: README.TXT — Program Manager → Run → `<drive>:\setup`; installs to `C:\Mskids\Msbsolar`; the icon
"Magic School Bus – Solar System" starts it, "Kids Catalog" previews other titles
(<https://www.betaarchive.com/wiki/index.php?title=Microsoft_KB_Archive%2F151732> for the folder rules).
`MSBSOLAR/SYSTEM/MSBSOLAR.INI` proves the disc must stay in the drive: `[Media] cmf1=d:\msbsolar\msbsolar.cmf`,
`root1=d:\msbsolar\` while `mdf1=c:\mskids\msbsolar\msbsolar.mdf`; the same file also states its own resource floor
(`KbMemoryMin=5500`, `KbContiguousMin=3250`, `PcGDIMin=17`, `PcUserMin=14`) and per-sound-driver blocks
(SBPro/SB16/WSS/MultiSound/PAS/UltraSound, `Wave driver for PC Speaker=1` marked "not compatible").
Known failure: KB Q151433 "Video not available, cannot find 'vids:msvc' decompressor" (msvc / cvid / iv32 codecs).
The Archive item's own review reads "Installer Only: it loads the installer, but then it asks you to restart the
computer" — the naive DOSBox path stops at setup.

### msb-human-body

Media: `HUMANBODY_WIN/HUMANBODY.zip` 197,822,152 B `82333fa6dcb50bb86582381de57da9417a54e5cd` is the **extracted CD**
(1,971 entries): root `SETUP.EXE` 167,744 B, `BAND.INI` (`main = !d:\msbhuman\`, `[KidsCat] path=shared\stuff\kidscat.exe`),
`BANDDLL.DLL`, `MIDIDLL.DLL`, `SCHED.DLL`, `README.TXT` (v1.0), `README.HLP`, `DRIVERS/` (S3-801/924/928, SVGA —
Windows 3.1 video drivers shipped on the disc), `KIDSCAT/`, and `MSBHUMAN/` with `MSBHUMAN.EX_` (166,080 B →
`MSBHUMAN.EXE` in `C:\MSKIDS\MSBHUMAN\`, matching the earlier catalog note) plus numbered scene folders
(`.pfl`/`.pag`/`.msf`/`.wav`). Disc dumps: `magicschoolbusexploreshumanbody/MAGICBUSHB.iso` 293,963,776 B
`77508d8927b8637d8cf1547120703d3e7ec60bfd` — whose reviews say "Corrupted ISO: Uninstallable on Windows 98 and Windows
2000 — main .exe will show as a failure to copy" — and
`the-magic-school-bus-explores-the-human-body/…(1994)(Microsoft Kids).iso` 294,688,768 B `328264193585af10fa1a2020b38c47eff803263e`,
described as "Educational CD-ROM game for children. For Windows 3.1. Developed by Music Pen. Released 1994."

Operational note from the item itself (<https://archive.org/metadata/HUMANBODY_WIN>): after the MIDI test **decline**
the video test or the emulator state is lost, then set the Bus Stop Utility animation to the *small-screen* option.
That is a real, reproducible startup path, not an emulator bug.

### msb-ocean

Media, four dumps, and the version split matters:

| item | file | bytes | sha1 | version |
|---|---|---|---|---|
| `mseo-101-01` | `MSEO101__01.BIN` / `.CUE` | 425,269,824 / 628 | `97a8343b4615…` / `ea2e5a13c3aa…` | v1.01, BIN/CUE |
| `magic-school-bus-ocean` | `MSEO101__01.zip` | 321,422,934 | `a47c60c5c7d4…` | v1.01, per-track BINs (Track 1 data 310,360,512 B + 7 audio) |
| `magic-school-bus-ocean-alt` | `MSEO100__01.zip` | 321,398,099 | `c8b342b5bb9c…` | **v1.0** |


Metadata: <https://archive.org/metadata/mseo-101-01>, <https://archive.org/metadata/magic-school-bus-ocean>, <https://archive.org/metadata/magic-school-bus-ocean-alt>, <https://archive.org/metadata/TheMagicSchoolBusExploresTheOcean>.

Disc layout (ISO-9660 root read over Range from the last item): `AUTORUN.INF`, `BAND.INI` (28 B), `BANDDLL.DLL`,
`MIDIDLL.DLL`, `KIDSCAT/` (`MMCAT.EXE`, `VBRUN300.DLL`, `MMDC*.DAT`), `MSBOCEAN/` with numbered scene folders full of
`BD*.PAG`, `.PFL`, `.GVD`, `.CWV`, `.AVI`, `.WAV`, `MSBSEA.HLP`, `README.TXT`, `SETUP.EXE` (196,432 B),
`SETUP.HLP`, and a **`VFW/` folder** — Video for Windows 1.1 as `.DL_`/`.EX_` cabinets (`IR32.DL_`, `ICCVID.DR_`,
`MSVIDC.DR_`, `MSVIDEO.DL_`, `MPLAYER.EX_`, `MCIAVI.DR_` …), i.e. the disc installs its own VfW stack.
`AUTORUN.INF` gives the launch commands: `open = MSBOcean\0\bd9.exe @\MSBOcean\stpstub.ini`,
`icon = MSBOcean\msbsea.ex_` → **the program is `MSBOCEAN`/`MSBSEA.EXE` launched through the `bd9.exe` Band stub**.

README.TXT (same ISO, extent 120962): install from Windows 3.1 via Program Manager → Run → `D:\setup`, or under
Windows 95 by autorun; minimum **486/25, 4 MB RAM (8 MB recommended), 6 MB free disk, double-speed CD-ROM,
MSCDEX 2.2+, SVGA 256 colours at 640×480, MS-DOS 5.0+, Windows 3.1+, CD audio through the sound card**; troubleshooting
sections cover "Need 256-color video", sound-driver errors, and S3 video driver problems. Redump lists the disc as
8 tracks, version 1.0, serial `0396 Part No. 90626, Disc Assy. 451-052-012` — <http://redump.org/disc/43587/>.

Known issues: many Archive reviews report **no CD audio / "Out of parameter" errors when mounted as an ISO**
("ISO format cannot store CD audio. Rip to BIN/CUE, NRG, MDF/MDS or CCD/IMG/SUB"), one real-hardware XP user reports
the licence slots unusable without working CD audio, and KB Q146602 documents a hang with Ensoniq Soundscape
(<https://jeffpar.github.io/kbarchive/kb/146/Q146602/>). Mixed-mode handling is therefore a hard requirement for this
title, and it is the P0 title where a data-only ISO silently produces a broken game.

---

## 6. math-blaster-4-6 — "Math Blaster Ages 4–6"

**Candidate list (all real, all distinct):**

| candidate | year | platform | evidence |
|---|---|---|---|
| **Math Blaster Jr.** | 1996 | Windows + Macintosh | Wikipedia: Davidson, 1996, "aimed at children aged 4–8… **rebranded as Math Blaster ages 4-6**" — <https://en.wikipedia.org/wiki/Math_Blaster_Jr.> |
| **Math Blaster: Ages 4-6 (v1.0 / 1.0C / 1.0.2c)** | 1997 (box dated 1998 in one catalogue) | Windows 95/98 per its own README; a retail catalogue also lists Windows 3.1 | <https://mathblaster.fandom.com/wiki/Math_Blaster_ages_4-6>, <https://elisoftware.org/wiki/Math_Blaster_Ages_4-6_(PC_and_Mac,_CD-ROM)_Davidson_-_1998_USA,_Canada_Release> |
| Math Blaster Episode I: In Search of Spot | 1993 DOS / 1994 Windows | DOS, Win, Mac, SNES, Genesis | <https://en.wikipedia.org/wiki/Math_Blaster_Episode_I:_In_Search_of_Spot> — *not* "Ages 4–6" |
| Math Blaster 1st/2nd/3rd/5th Grade | 1999–2002 | Win98/ME era | e.g. `tucows_207801_Math_Blaster_2nd_Grade`, `mb-2nd-gr` — *not* it |

**Resolution: they are the same product, rebranded.** The 1996 box says *Jr.*, the 1997 box says *Ages 4-6*; the disc
inside still carries the `MBJR` file prefix. **Deciding evidence for a specific family disc:** the ISBN/UPC on the box
(1996 Jr.: ISBN 0-7849-0933-4 / UPC 0-51581-09334, another printing 051581-08591) versus the 1997 Ages line
(9-12 sibling carries ISBN 0-7849-1268-8), or the version string in `README.TXT`.

Media: `math-blaster-ages-4-6` → `Math Blaster - Ages 4-6 (USA).bin` 302,963,472 B
`25a5f249a1bc88d1117248c238b591cf5c8f78cd` + `.cue` 118 B (item note: "Version 1.0C CD-ROM for Windows & Macintosh,
redump 59589"); `mb-46` → `MB_46.iso` 90,447,872 B `e806878524273ba235ba9df548ae34dcf6ebb61d` (data track only);
 Metadata: <https://archive.org/metadata/math-blaster-ages-4-6>, <https://archive.org/metadata/mb-46>, <https://archive.org/metadata/math-blaster-jr>.

Disc contents (ISO root of `MB_46.iso`, Range-parsed): `SETUP.EXE` 44,928 B, `AUTORUN.INF` (`open=teaser.exe`,
`icon=mbjr.ico`), `MBJR32.EXE` 396,288 B, `MBA4_6.DLL` 376,112 B (16-bit), `MBA4_632.DLL`, `MBJR.RES` 64,671,478 B,
`MBJR.BAP`, `DATA.Z`, `README.TXT`, `MANUAL.PDF`, `LICENSE.TXT`, `ACROBAT/`, `EREG*` (electronic registration),
`MBJRF.TTF/.FON/.FOT` fonts and the Davidson runtime set `ATLASRES.DLL`, `ATMSG32.DLL`, `ATRES32.DLL`, `ATSND32.DLL`,
`ATSND4.DLL`, `ATSPY.DLL`, `ATSPY32.DLL`, **`RK32.DLL` + `RKEEPER4.DLL`**.

`README.TXT` (read from the ISO): *"Davidson's Math Blaster Ages 4-6 for Windows 95/98, Version 1.0.2c"*; install by
autorun or `D:\setup.exe`; uninstall via **unInstallSHIELD**; Acrobat Reader installed from `D:\acrobat\setup.exe` for
the printable Activity Books; **childproof exit — no in-game menus, press Ctrl-Q, Alt-F4 or Esc**.

Runtime implication: a 32-bit Win95/98 app → the DOSBox-X + Windows 3.1 plan does **not** cover it; needs the
Win9x guest decision (v86 vs js-dos Sockdrive). Counter-evidence worth testing, not trusting: the Eli's catalogue page
lists a Windows 3.1 requirement block (486-33, 8 MB, 2× CD, SVGA 256) and a DOSBox/Win3.1 community list says
"Davidson Math Blaster Jr = Runs Well" under Windows 3.1 on DOSBox
(<https://steamcommunity.com/sharedfiles/filedetails/?id=573312915>) — decide at C3 by launching under Win 3.1.

**Saves: unknown.** The shipped `RKEEPER4.DLL`/`RK32.DLL` is Davidson's *RealKeeper* child-profile/progress system and
the product includes printable award certificates, so per-child records exist as a feature; no file path or format was
verified. C5 test: create a child, exit, diff the install tree + `HKCU\Software\Davidson`.

---

## 7. math-blaster-6-9 — "Math Blaster Ages 6–9"

**Candidate list:**

* **Mega Math Blaster** (1996, 2 CD) — "also known as Math Blaster ages 6-9… loosely a remake of Episode I but a
  separate game"; released 18 Sep 1996, **re-released as *Math Blaster Ages 6-9* on 30 Oct 1997**
  (<https://mathblaster.fandom.com/wiki/Mega_Math_Blaster>, <https://www.mobygames.com/game/217961/mega-math-blaster/> —
  Windows + Macintosh, Davidson).
* Math Blaster Episode I: In Search of Spot (1993/94) — the game it loosely remakes; archive item
  `MathBlasterEpisode1InSearchOfSpot` (`mathblaster.img`/`.cue`/`.ccd`/`.sub`) — **different product**.
* `mb-79` "Math Blaster, Ages 7-9" (2000, Win95/98 or Power Mac) — **yet another rebrand**
  (<https://archive.org/metadata/mb-79>).
* Grade-series (2nd/3rd/5th, 1999+) — different line.

**Resolution for a 1997–98 family box: Mega Math Blaster = Math Blaster Ages 6-9.** Deciding evidence: two discs in the
box + "Mega" on the disc art (1996) vs single "Ages 6-9" disc (1997), and the ISBN (Mega: 0-7849-1018-9 / UPC
0-51581-10189).

Media: `MegaMathBlasterDisc1DavidsonAssociatesInc.1996/MEGAMB.iso` 409,544,704 B `10655a095d611e9c2a63342aa40f7a58e48238e7`;
`mega-math-blaster` (complete 2-disc BIN/CUE in 7z: 220,014,291 B + 92,360,674 B, ISBN 0-7849-1018-9);
 Metadata: <https://archive.org/metadata/MegaMathBlasterDisc1DavidsonAssociatesInc.1996>, <https://archive.org/metadata/mega-math-blaster>, <https://archive.org/metadata/math-blaster-ages-6-9-v1.0c-1997-davidson-cd>.

Disc contents (Range-parsed `MEGAMB.iso`): root `SETUP.EXE` 44,064 B with InstallShield 3 32-bit payload
(`_INST32I.EX_`, `_SETUP.LIB`, `_SETUP32.LIB`, `SH30W32.DLL`, `UNINST.EXE`, `SETUP.INS/PKG/SAV`), `MEGA.Z` 48,416,918 B,
`DATA.Z`, `DEFAULT.MB1`, `MB1EDIT.EXE` (level/editor tool), `TEASER.EXE`, `README.TXT`; and folder `MEGAMB/` with
**`MEGAMB.EXE` 416,768 B**, `MEGAMB.DLL`, `MEGAMB.RES` 29,802,594 B, `MEGAMB.BAP`, `RK32.DLL`, the Atlas DLLs,
`MSVCRT.DLL`/`MSVCRT40.DLL`/`MSVCIRT.DLL`, MIDI files and 7 AVI clips (`MEGA6INT.AVI` 13.5 MB, `HIGHNOON.AVI` 8.3 MB,
`PARENT4.AVI`, `SPLATER4.AVI`, `TRANS*A4.AVI`, `DLOGO4.AVI`).

`README.TXT`: *"Davidson's Mega Math Blaster for Windows 95, Version 1.0"*; autorun or `D:\setup.exe`; **"Do not
install directly to the root directory of your local hard drive… this will cause your sound card settings to appear as
your Passport name in the program"**; install options include **"Install AVI files only"** and **"Full Hard Drive
Installation"**; display must be 640×480 / 256 colours; Cave Runner has a Shift+Scroll Lock autoscroll toggle.
Retail requirement sheet for the *Ages 6-9* box: 486-66, 8 MB RAM, 2× CD, SVGA 256 colour, listed under both Windows
3.1 and Windows 95 — treat the 3.1 line as unverified (the shipped binaries are Win32s/Win95 32-bit).
Mac side: PowerPC 604 / System 7.5 / 8 MB / 256 colours
(<https://macintoshgarden.org/games/mega-math-blaster>).

**Saves: yes (named players), location unverified.** The README's Passport warning proves a named-player record is
shown in the UI; `RK32.DLL` is the RealKeeper records runtime. Verify at C5 (install dir + registry).

Runtime: **v86 / Win9x guest**, same decision gate as math-blaster-4-6. A 32-bit Win95 game also needs working VfW
AVI playback, so it doubles as a test of the guest's codec stack.

---

## 8. dk-human-body — which DK body title?

**Candidate list (all three are real and distinct):**

| edition | year | publisher imprint | platform / requirements | media identified |
|---|---|---|---|---|
| **The Ultimate Human Body** (v1.0) | 1994 | DK Multimedia | Windows 3.1, 386SX/25 or 386-33, 4 MB RAM, CD-ROM, sound card, SVGA 256 colour, mouse (<https://elisoftware.org/wiki/Ultimate_Human_Body_(PC,_CD-ROM)_DK_Multimedia_-_1994_USA,_Canada_Release>, <https://camden.spydus.co.uk/cgi-bin/spydus.exe/ENQ/WPAC/BIBENQ?BRN=1947142&SETLVL=>) | `DKMMTUHB/DKMMTUHB.ISO` 283,084,800 B `14670c505eda…`, dupes `dkmmtuhb_202210`, `zeta_multimedia_el_cuerpo_humano_dump` (Spanish), `KFMMBODY` (Chinese) |
| **The Ultimate Human Body 2.0** | 1996 | DK Multimedia | Windows 3.1 **or** 9x, 8 MB RAM (12 MB recommended for Win95), 640×480 256 colours, 8-bit sound, 2× CD, 22 MB disk (<https://future-media.univie.ac.at/body2.htm>, <https://www.brain-mart.com/ultimate_body.html>) | `DKMMBODY/DKMMBODY.ISO` 498,008,064 B `da1478530ea9…`; `dkmmbodyv20/DKMMBODY.bin` 699,190,800 B `6dbd70039d27…` (mixed-mode, mastering SID `IFPI L024`); `ultimate-human-body-2.0` ISO 495,175,680 B; `the-ultimate-human-body-v2.0-1996-dorling-kindersley-cd` |
| **My Amazing Human Body** | 1997 | DK **Interactive Learning** | Windows 95 only, 486/66, **12 MB RAM**, ~26 MB disk, VGA/640×480 256 colours (<https://www.brain-mart.com/amazing_humanbody.html>) | `DKMMMAHB/DKMMMAHB.iso` 624,304,128 B `7b5cdb440af9…`, dupes `a_varazslatos_emberi_test` (Hungarian, 1998, "Windows 95/98") |

**Disc forensics (ISO roots read over Range):**

* 1994 (`DKMMTUHB.ISO`): `SETUP.EXE` (16,028 B) at the root, `DKSETUP/`, `DKSTP/`, `DKCODE/`, `COPO/`, `NAV/`,
  `MISC/`, `EMG1..EMG5`, `GLB1..GLB9`, `SMBM/SMBO/SMCI/…` body-part folders, loose `.WAV` navigation prompts; no
  QuickTime files at the root.
* 2.0 (`DKMMBODY.ISO`): `AUTORUN.EXE` 36,864 B + `AUTORUN.INF`, `DKSETUP/`, `README.WRI`, `BODY2.ICO`, and
  **QuickTime movies at the root (`QFTE1P1V.MOV`, `QFTE1P2V.MOV`, `QFTE1P3V.MOV`)** → QuickTime for Windows is a
  runtime dependency; the mixed-mode dump (`dkmmbodyv20`, 699 MB with cue) implies CD audio too.
* My Amazing (`DKMMMAHB.iso`): `SETUP.EXE` 11,520 B, `AUTORUN.EXE`, `DKSETUP/`, `WAIMRES/`, `SUPPORT/`, `ONLINE/`,
  `SAMPLER/`, `README.WRI`, and a single **`MAHB.MNG` = 437,397,634 B** media archive.

  Metadata for all three: <https://archive.org/metadata/DKMMTUHB>, <https://archive.org/metadata/DKMMBODY>, <https://archive.org/metadata/dkmmbodyv20>, <https://archive.org/metadata/ultimate-human-body-2.0>, <https://archive.org/metadata/DKMMMAHB>.

**Verdict: still ambiguous, deliberately.** Primary candidate for our library = **The Ultimate Human Body 2.0 (1996)**,
because it is the only edition with a documented Windows 3.1 path (fits the DOSBox-X plan), has a confirmed dump set
(three independent images), and is richer than v1.0. Two facts argue against, and must be weighed by the parent:
2.0 is marketed at **ages 10+** (DK reseller sheet) and needs QuickTime; and a parent who remembers a "cartoonish
kid version with See More Skinless" means **My Amazing Human Body** (1997), which is Win95-only and needs the v86/
Win9x path plus a 437 MB single file. **Deciding evidence:** the physical disc's label/copyright year and imprint
(DK Multimedia vs DK Interactive Learning), its ISBN/UPC, or the mastering SID; in software terms, one giant
`MAHB.MNG` → 1997; root `*.MOV` + `BODY2.ICO` → 2.0; `SETUP.EXE` + `GLB*/SMB*` folders → 1994.

**Saves: unknown for all three.** No save-game feature appears in any consulted source (these are browse/reference
products with a quiz, not progress games), and no user-profile files show in the disc roots. Confirm at C5 that a
"last page/bookmark" is not being mistaken for a save.

---

## Runtime assignment (unchanged gate structure, now per edition)

| gameId | runtime candidate | guest | why |
|---|---|---|---|
| busytown-1993 | jsdos-dosbox | DOS | README forbids running under Windows/DOS box; DOSBox DB says supported on 0.74-3 |
| putt-putt-moon | scummvm | – | `scumm:puttmoon`, support Excellent; official demo available |
| msb-solar-system | jsdos-dosboxx | Win3.1 | 16-bit Windows app, needs VfW codecs + WinG + CD mounted (`dosbox-x` Win 3.1 guides: <https://github.com/joncampbell123/dosbox-x/wiki/Guide:Installing-Windows-3.1x>, <https://github.com/joncampbell123/dosbox-x/blob/master/NOTES/Microsoft%20Windows%203.11>) |
| msb-human-body | jsdos-dosboxx | Win3.1 | same engine family; single native save + snapshot fallback |
| msb-ocean | jsdos-dosboxx | Win3.1 | Win 3.1+ app but **mixed-mode CD is mandatory**; native licence slots |
| math-blaster-4-6 | v86 | Win95 | README says Windows 95/98, `MBJR32.EXE`, InstallShield 32-bit |
| math-blaster-6-9 | v86 | Win95 | README says Windows 95, `MEGAMB.EXE`, MSVCRT40 |
| dk-human-body | jsdos-dosboxx (2.0) / v86 (My Amazing) | Win3.1 / Win95 | edition-dependent; do not schedule until the edition is fixed |

## Open questions that block C2

1. **Which Math Blaster boxes does the family own** (Jr. vs Ages 4-6; Mega vs Ages 6-9 vs the 2000 Ages 7-9)?
   Decided by ISBN/UPC or `README.TXT` version string.
2. **Which DK body title?** Decided as above.
3. **Does Busytown persist anything at all?** Decided by a C5 diff on authorized media.
4. **Do Putt-Putt DOS saves exist natively, and does the official demo save?** Decided at C3/C5 with the demo fixture.
5. **Is a 16-bit Windows 3.1 path real for the Davidson titles**, or Win9x-only? Decided by an actual C3 boot under a
   Win 3.1 guest (the catalogue/DOSBox-community claims contradict the shipped READMEs).
6. **Ocean v1.0 vs v1.01**: keep both recipes; test the v1.0 cache complaint on v1.01 first
   (`mseo-101-01` / `magic-school-bus-ocean` are the v1.01 dumps).
