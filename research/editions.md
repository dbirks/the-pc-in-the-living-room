# Edition identification and install/run/save facts (P0 titles)

Worker: `research-editions`, 2026-07-09. Machine-readable companions: `research/compatibility/<gameId>.json`
(level C0/C1 only — **nothing was executed or installed here**; all statements below come from documents, disc
metadata or disc *file listings*).

**Cross-check pass (corrections C1–C9 of `docs/research/editions-review.md`): worker `compat-fixes`, 2026-12-06.**
Every correction and every CONTRADICTED line was re-verified against the live source (Archive `metadata/<id>`,
ZIP central directories over `Range`, ISO-9660 PVD + root directory over `Range`, first-8 KB reads of individual
disc members for MZ/NE/PE classification, published `.cue` files, `*_reviews.xml`, redump.org/disc/59589, and the
reseller/review pages quoted below). Applied: C1–C9, with two refinements — C7's `SH31W32.DLL` sits in the
`MEGAMB\` folder rather than the disc root, and C8 **reverses** the earlier conclusion for the Davidson Ages 4-6
family (the discs really do carry a 16-bit NE game executable; see §6). Nothing here raises any level above C1:
no game was installed, launched or played. Sources relied on:
`https://archive.org/metadata/<id>`, `https://archive.org/download/<id>/<file>` (Range),
`http://redump.org/disc/59589/`, `http://redump.org/disc/43587/`,
`https://www.brain-mart.com/ultimate_body.html`, `https://www.brain-mart.com/amazing_humanbody.html`,
`https://future-media.univie.ac.at/body2.htm`,
`https://raw.githubusercontent.com/…/win31drv/neformat.h` (NE header field offsets, cross-checked against
`PROGMAN.EXE`/`GDI.EXE`/`USER.EXE` from `emularity_win31/win31_nonshell.zip`, all of which decode to
`expectedWindowsVersion = 0x030A` = "3.10", agreeing with `file(1)`).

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
| `PUTTMOON-DOS` | `PUTTMOON.zip` | 11,636,885 | `cfa8a37a11e05b15ed495dbe7cb1c17ee59b545b` | floppy/HD set, `emulator_start=PUTTMOON.BAT`; 8 entries = `PUTTMOON.BAT` (42 B) + `PUTTMOON/`{`BRS` 45,564, `DRV` 197,900, **`EXE` 142,807**, `HE0` 7,863, `HE1` 5,361,724, `INI` 114, `TLK` 11,293,948} |


Metadata: <https://archive.org/metadata/PUTTMOON-DOS>, <https://archive.org/metadata/puttmoon9395>.

There are also dedicated dump items for the CD and floppy boxes (`putt-putt-goes-to-the-moon-1993-ms-dos-cd-rom`
ISO 17,301,504 B — a *demo*/partial ISO, not the full game; `putt-putt-goes-to-the-moon-floppy-cdrom`,
`putt-putt-goes-to-the-moon-ibm-floppy`, `putt-putt-goes-to-the-moon-demo-1993` with `MOONDEMO.zip` 1,437,810 B) —
search <https://archive.org/advancedsearch.php?q=title%3A%28%22Putt-Putt%22%29+AND+mediatype%3Asoftware&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&rows=50&output=json>.

**Install:** none for ScummVM (drop the files in a folder; detection from `.HE0/.HE1`). **Executable:** ScummVM
replaces it, but *a native executable exists in this image*: `PUTTMOON/PUTTMOON.EXE` (142,807 B), which
`PUTTMOON.BAT` launches (`emulator=dosbox`, `emulator_start=PUTTMOON.BAT`) — re-verified from the ZIP central
directory 2026-12-06, **never run** (fixes C2, which corrects the earlier "Executable: none"). **Saves:** ScummVM saves this title in its own save format; the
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
applications on CDs (Ocean **mixed-mode**; see the track note below) with a shared shell ("Kids Catalog",
`KIDSCAT`/`MMCAT.EXE`) and a shared media runtime whose config is `Band.ini`.

**Mixed-mode is *not* a family-wide property (fixes C5).** Re-verified 2026-12-06 from the published cue sheets:
Ocean's `MSEO101__01.CUE` (628 B, item `mseo-101-01`) is `TRACK 01 MODE1/2352` + `TRACK 02…08 AUDIO` = 8 tracks
(redump 43587 agrees); Solar's `MSBSOLAR.cue` (97 B, inside `magic-school-bus-solar-system/MSBSOLAR.zip`) is
`CATALOG 0000000000000 / FILE "MSBSOLAR.bin" BINARY / TRACK 01 MODE1/2352 / INDEX 01 00:00:00` = **one data track,
no audio**, and its alternative image `MSBSOLAR/MSBSOLAR.iso` (261,912,576 B) is MODE1/2048 data-only by
construction; `HUMANBODY_WIN/HUMANBODY.zip` is an **extracted** CD (1,971 entries), not an image, so it carries no
tracks at all. Mixed-mode is confirmed in this product family only for Ocean — and, in the DOS set, for Busytown
(`BUSYTOWN/CD/BUSYTOWN.CUE`, 628 B, `TRACK 01 MODE1/2352` + 13 AUDIO, re-read from the ZIP 2026-12-06).

**Requirements: prefer the disc's own README over the vendor sheet (fixes C1).** The Microsoft CD-sampler catalogue
sheet for all three says **486SX/33+, Windows 3.1 or later or Windows NT 3.51+, 6 MB hard-disk, 8 MB RAM when running
Windows 95 (12 MB for NT), double-speed CD-ROM, Super VGA for full 256-colour support, sound card + mouse** — that is
the vendor *add*, not the disc. The Ocean disc's own `README.TXT` (8,590 B, read from
`TheMagicSchoolBusExploresTheOcean.iso` on 2026-12-06, verbatim under "MINIMUM SYSTEM REQUIREMENTS") says
**"a 486/25 or higher microprocessor", "4 MB of RAM (8 MB recommended for better performance)", "6 MB of free hard
disk space", double-speed CD-ROM (300 KB/s, < 40 % CPU), MSCDEX 2.2+, Super VGA 256 colours at 640×480, MS-DOS 5.0+,
"Microsoft Windows version 3.1 or later", "Ability to play CD audio through sound card"** — i.e. one notch lower
than the sampler sheet.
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

**C6, re-verified 2026-12-06 and applied.** The 261,912,576 B `MSBSOLAR.iso` (`050ee1ec…`) lives in item
**`MSBSOLAR`** ("The Magic School Bus Explores The Solar System (1994)", whose file list is the ISO plus metadata and
reviews — no ZIP); `magic-school-bus-solar-system` holds only `MSBSOLAR.zip` + `MSBSOLAR_logs.zip`, and several other
items (`TheMagicSchoolBusExploresTheSolarSystemMicrosoftHome1995`, `TheMagicSchoolBusExploresTheSolarSystem1994`,
`msbsolar_202505`, `msbsolar_202605`, the Latin-American dump) reuse the same file name, so "`MSBSOLAR.iso`" alone is
not an identifier. The two `SETUP.EXE` copies are **not the same bytes**: the ISO root carries
`SETUP.EXE` **600,432 B** (with `README.TXT` 3,305 B, `MSBSOLAR/README.HLP`, `MSBSOLAR/SETUP/SETUP.INF`, volume label
`MSBSOLAR`, empty system id, **zero PVD creation date**, volSpace 127,587 sectors) while the `SOLARSYS.zip` tree
carries 600,464 B. Treat the ISO as a *rebuilt data image of an installed/prepared tree* rather than a retail disc
image, and quote the size that belongs to the file you actually name.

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
("ISO format cannot store CD audio. Rip to BIN/CUE, NRG, MDF/MDS or CCD/IMG/SUB"), and **CD audio is a save-path
dependency, not just cosmetics (fixes C9)** — `TheMagicSchoolBusExploresTheOcean_reviews.xml`, reviewer
`ShadowbannedX`, 2023-05-14, verbatim: *"I'm using the REAL CD on an XP Machine and decide to progress thru the game
anyways despite lack of audio after the first track and the save feature doesn't fully work. You can create a profile
on the bus driver's license screen but you can't actually place it anywhere on the slots so thus I have to lower the
rating due to lack of saving."*, and reviewer `Olddantrucker`, 2022-04-24: *"Ocean still doesn't have audio even with
.Bin and Cue … on PCEM I get the audio parameter out of range error using Win 98 SE"*. So a browser recipe must
assume **licence slots may be unusable without working CD audio**. KB Q146602 documents a hang with Ensoniq Soundscape
(<https://jeffpar.github.io/kbarchive/kb/146/Q146602/>). Mixed-mode handling is therefore a hard requirement for this
title, and it is the P0 title where a data-only ISO silently produces a broken game.

---

## 6. math-blaster-4-6 — "Math Blaster Ages 4–6"

**Candidate list (all real, all distinct):**

| candidate | year | platform | evidence |
|---|---|---|---|
| **Math Blaster Jr.** | 1996 | Windows + Macintosh | Wikipedia: Davidson, 1996, "aimed at children aged 4–8… **rebranded as Math Blaster ages 4-6**" — <https://en.wikipedia.org/wiki/Math_Blaster_Jr.> |
| **Math Blaster: Ages 4-6 (v1.0 / 1.0C)** | 1997 (box dated 1998 in one catalogue) | **Windows 3.1 *and* Windows 95** per its own retail `README.TXT` (see below); the `mb-46` dump's README says Win95/98 1.0.2c — that dump is a 2002 rebuild | <https://mathblaster.fandom.com/wiki/Math_Blaster_ages_4-6>, <https://elisoftware.org/wiki/Math_Blaster_Ages_4-6_(PC_and_Mac,_CD-ROM)_Davidson_-_1998_USA,_Canada_Release>, <http://redump.org/disc/59589/> |
| Math Blaster Episode I: In Search of Spot | 1993 DOS / 1994 Windows | DOS, Win, Mac, SNES, Genesis | <https://en.wikipedia.org/wiki/Math_Blaster_Episode_I:_In_Search_of_Spot> — *not* "Ages 4–6" |
| Math Blaster 1st/2nd/3rd/5th Grade | 1999–2002 | Win98/ME era | e.g. `tucows_207801_Math_Blaster_2nd_Grade`, `mb-2nd-gr` — *not* it |

**Resolution: they are the same product, rebranded.** The 1996 box says *Jr.*, the 1997 box says *Ages 4-6*; the disc
inside still carries the `MBJR` file prefix. **Deciding evidence for a specific family disc:** the ISBN/UPC on the box
versus the version string in `README.TXT` — but note the numbers below are **disputed / printing-dependent**:

* the doc previously asserted 1996 Jr. ISBN 0-7849-0933-4 / UPC 0-51581-09334 ("another printing 051581-08591");
* Eli's lists 51581-08591 / 051581085917 for the Ages 4-6 box;
* **redump 59589** (fetched 2026-12-06) for the disc dumped as `math-blaster-ages-4-6` records **ISBN 0-7849-1266-1,
  barcode 0 51581 03625 4**, volume label `MB4_6`, "PC/Mac Hybrid", version 1.0C, 1 track (Data/Mode 2),
  128,811 sectors, 302,963,472 B, MD5 `2ee1b35c…`, SHA-1 `25a5f249…`, mastering `630061 · nimbus IFPI L121 /
  IFPI 4M03, IFPI 4M04`, PVD creation **1997-09-24 19:57:58** — matching my independent Range read of the disc image
  (volume `MB4_6`, same PVD timestamp) and `dson_Math_Blaster_Ages_4-6_Win31Mac_1997_Eng`'s BIN byte-for-byte
  (same sha1).

Neither earlier number was confirmable from the disc itself; keep all three as printing-dependent box marks and
prefer the redump-backed volume label + PVD date when identifying a dump.

Media: `math-blaster-ages-4-6` → `Math Blaster - Ages 4-6 (USA).bin` 302,963,472 B
`25a5f249a1bc88d1117248c238b591cf5c8f78cd` + `.cue` 118 B (item note: "Version 1.0C CD-ROM for Windows & Macintosh,
redump 59589" — **the cue is `TRACK 01 MODE2/2352`, single track, no audio**, re-read 2026-12-06; redump 59589 now
fetched and confirms 1 track / Data-Mode 2 / 302,963,472 B / sha1 `25a5f249…`); `math-blaster-jr` (1996 original,
`Math Blaster Jr. (USA).7z` 210,315,362 B); `mb-46` → `MB_46.iso` 90,447,872 B
`e806878524273ba235ba9df548ae34dcf6ebb61d` (data track only); and the two `cdroms@textfiles.com` box-scan items
`dson_Math_Blaster_Jr._Win31Mac_1996_Eng` (`Davidson-MathBlasterJr-Win31Mac.bin` 534,068,640 B
`cc8cbcde344e93f7744f1069134181a9b68961af`, cue 97 B `TRACK 01 MODE1/2352`) and
`dson_Math_Blaster_Ages_4-6_Win31Mac_1997_Eng` (BIN 302,963,472 B — **the same sha1 as `math-blaster-ages-4-6`**,
cue 102 B `TRACK 01 MODE2/2352`).
 Metadata: <https://archive.org/metadata/math-blaster-ages-4-6>, <https://archive.org/metadata/mb-46>, <https://archive.org/metadata/math-blaster-jr>, <https://archive.org/metadata/dson_Math_Blaster_Jr._Win31Mac_1996_Eng>, <https://archive.org/metadata/dson_Math_Blaster_Ages_4-6_Win31Mac_1997_Eng>, <http://redump.org/disc/59589/>.

Disc contents, **retail v1.0C disc** (ISO-9660 root Range-parsed out of the 302,963,472 B MODE2/2352 BIN at
sector offset 24, volume label `MB4_6`, 2026-12-06): `SETUP.EXE` 44,928 B, `AUTORUN.INF` (`open=teaser.exe`,
`icon=mbjr.ico` — **no `TEASER.EXE` in the root**, so autorun alone does not prove the payload set), **`MBJR.EXE`
316,672 B**, `MBA4_6.DLL` 376,112 B, `MBJR32.EXE` 396,288 B, `MBA4_632.DLL` 518,144 B, `MBJR.RES` 64,671,478 B,
`MBJR.BAP` 1,109,911 B, `MBJR.TXT` 13,025 B, `README.TXT` 13,024 B, `DATA.Z` 45,920 B, `DIB.DRV` 30,544 B, `ACRO/`
(`ACROREAD.EXE` 1,438,059 + `ACTBK.PDF` 2,313,140 + `MBJRPARE.PDF`), `EREG/EREG.EXE` 41,987 B, `PREVIEWS/`,
`LICENSE.TXT` 6,315 B, `MANUAL.PDF` 229,107 B, `MBJRF.TTF/.FON/.FOT`, `.ICO` set, and the Davidson runtime set
`ATLASRES.DLL`, `ATMSG32.DLL`, `ATRES32.DLL`, `ATSND32.DLL`, `ATSND4.DLL`, `ATSPY.DLL`, `ATSPY32.DLL`,
**`RK32.DLL` + `RKEEPER4.DLL`**.

`README.TXT` **on the retail disc** (13,024 B, first line read verbatim 2026-12-06): *"Davidson's Math Blaster Ages
4-6 for **Windows® 3.1 and Windows® 95** Version **1.0c**"*, with separate **Windows 3.1** and **Windows 95** install
and uninstall sections (Windows 3.1: Program Manager → Run → `D:\setup.exe`; uninstall via the program group's
unInstallSHIELD). The 1996 `Jr` disc says the same thing in its own words: `README.TXT` 12,910 B first line *"Davidson's
Math Blaster Junior® for **Windows® 3.1 and Windows® 95** Version **1.01**"*.

**C8 — the Win 3.1 path is real, and the earlier "keep the Win 3.1 gate open, no 16-bit payload" conclusion was
wrong (2026-12-06).** Executable headers were read by Range (first 8–32 KB of each member only; no whole-ISO download;
≈ 1.5 MB transferred; NE field offsets cross-checked against `PROGMAN.EXE`/`GDI.EXE`/`USER.EXE` from
`emularity_win31/win31_nonshell.zip`, which decode to `expectedWindowsVersion = 0x030A` = Windows 3.10):

| disc | file | bytes | format | expected Windows | PE32/NE detail |
|---|---|---|---|---|---|
| `math-blaster-ages-4-6` (= `dson_…_Win31Mac_1997_Eng`) | **`MBJR.EXE`** | 316,672 | **NE (16-bit)** | **3.10** (`0x030A`) | targetOS=2 Windows, otherFlags=0x00, flags=0x030A (EXE, protect-mode only), 20 segments, linker 5.60 |
| same | `MBA4_6.DLL` | 376,112 | NE (16-bit) | 3.10 | 14 segments; non-resident names mention `MBJR.EXE` |
| same | `MBJR32.EXE` | 396,288 | **PE32** i386 | — | 6–8 sections, linker 14.1 (Win95 build) |
| same | `MBA4_632.DLL` | 518,144 | PE32 i386 | — | Win95 companion of `MBA4_6.DLL` |
| same | `SETUP.EXE` | 44,928 | NE (16-bit) | 3.10 | InstallShield 3 16-bit loader stub, 2 segments |
| same | `DIB.DRV` | 30,544 | NE (16-bit) | 3.10 | ships its own Windows 3.x display driver; strings: "Windows 3.0 DIB display driver" |
| `dson_Math_Blaster_Jr._Win31Mac_1996_Eng` (1996) | **`MBJR.EXE`** | 316,672 | **NE (16-bit)** | **3.10** | same size/format as the 1997 file → same engine under both boxes |
| same | `MBJR.DLL` | 376,112 | NE | 3.10 | renamed to `MBA4_6.DLL` in 1997 (identical size) |
| same | `MBJR32.EXE` / `MBJR32.DLL` | 396,288 / 518,144 | PE32 | — | the Win95 pair, renamed in 1997 to `MBJR32.EXE` / `MBA4_632.DLL` |
| same | `SH30W16.DLL` / `SOUND.DLL` | 44,544 / 22,288 | NE | 3.00 | InstallShield Win16 support DLL + Davidson sound DLL — 16-bit installer side is present |
| same | `SH30W32.DLL` / `SETUP.EXE` / `UNINST.EXE` / `WIN95` | 94,720 / 46,080 / 283,648 / 313,344 | PE32 / **NE (3.10)** / PE32 / PE32 | — | the 1996 `SETUP.EXE` is the 16-bit InstallShield loader (2 segments, entry `1:0x5E6E`); `WIN95` is a PE32 file literally named `WIN95` |
| `mb-46` `MB_46.iso` (data track only) | — | — | — | — | **no 16-bit app**: only `SETUP.EXE` (NE 3.10, the installer) + `ATLASRES.DLL`/`ATSND4.DLL`/`ATSPY.DLL`/`DAMESSAG.DLL`/`RKEEPER4.DLL`/`DIB.DRV` (NE) and the PE32 set; `MBJR32.EXE` + `MBA4_632.DLL` carry the game |

The 1997 disc's `PREVIEWS/` folder continues the pattern: `QT16INST.EXE` 2,037,248 and `QT32INST.EXE` 2,058,752
(QuickTime for Windows, 16-bit and 32-bit installers) side by side.

So the 1996 and 1997 retail discs are **dual-target**: a native 16-bit NE `MBJR.EXE` (expecting Windows 3.10) *and* a
PE32 `MBJR32.EXE`. That upgrades the Win 3.1 option from "catalogue hearsay" to "shipped binary on the disc we list as
the acquisition source". Caveats that keep this at C1: (a) no `Win32s`/`W32S`-style 32-bit-subset payload was found in
either disc root, so if the 16-bit exe still needs Win32s it is not on the disc; (b) the discs ship no Windows-3.1
multimedia stack for this title (unlike the Music Pen games); (c) **nothing was booted or run here** — the C3 gate
stands, it just now has a concrete binary to test.

**`mb-46` is a rebuild, not the retail mastering (new, 2026-12-06).** Range-reading `MB_46.iso` gives volume label
`MB_46`, system id `CD-RTOS CD-BRIDGE`, **PVD creation date 2002-02-05 13:44:04**, 44,164 blocks, and
`ACROBAT/AR505ENU.EXE` (Acrobat Reader 5.05 EN, 8,981,440 B) plus `EREG/` — i.e. content from ~2002, a different
README (11,546 B) whose first line reads *"Davidson's Math Blaster Ages 4-6 for **and** Windows® 95/98 Version
**1.0.2c**"* (the garbled "for and" is verbatim, exactly as the cross-check reported), no `MBJR.EXE`, no
`PREVIEWS/`, no `ACRO/ACROREAD.EXE`. Its root also shows `README.TXT` **11,546 B** vs **13,024 B** on the retail
dump — different trees. Use it only for the Win95 path, and never as the evidence line for "what the box required".

Runtime implication: **a 32-bit Win95/98 build exists** (`MBJR32.EXE`, PE32, InstallShield 3) → the DOSBox-X + Windows
3.1 plan does not cover *that* binary; needs the Win9x guest decision (v86 vs js-dos Sockdrive) — superseded by ADR 0033 (js-dos DOSBox-X prepared-drive runtime). But the same disc
carries the native 16-bit `MBJR.EXE` (NE, expects 3.10), so **the Win 3.1 path is now a first-class candidate rather
than a rumour**: the Eli's catalogue Windows 3.1 block (486-33, 8 MB, 2× CD, SVGA 256) and the DOSBox/Win3.1 community
list entry "Davidson Math Blaster Jr = Runs Well" (<https://steamcommunity.com/sharedfiles/filedetails/?id=573312915>)
agree with the shipped binary instead of contradicting it. Decide at C3 by launching `MBJR.EXE` under a Win 3.1 guest
(first) and `MBJR32.EXE` under Win95 (second).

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
`Math_Blaster_Age6-9_-_Windows95_Eng/MB69.bin` 177,888,816 B `9ef3be0ff69e76af28055882456a1907de677af1` + `.cue` 70 B
(`TRACK 01 MODE2/2352`, single track) — re-verified 2026-12-06: this is the 12th-catalogue **2001 re-master**
(PVD 2001-04-27, volume `MB69`), not the 1997 v1.0C; `math-blaster-ages-6-9-v1.0c-1997-davidson-cd` (1997 v1.0C, 7z-only
— contents not Range-readable, so its payload set stays unverified).
 Metadata: <https://archive.org/metadata/MegaMathBlasterDisc1DavidsonAssociatesInc.1996>, <https://archive.org/metadata/mega-math-blaster>, <https://archive.org/metadata/math-blaster-ages-6-9-v1.0c-1997-davidson-cd>.

Disc contents (Range-parsed `MEGAMB.iso`): root `SETUP.EXE` 44,064 B (**NE, 16-bit InstallShield loader, expects
Windows 3.10** — an installer front end, not a 16-bit game build) with InstallShield 3 32-bit payload
(`_INST32I.EX_` 312,325, `_SETUP.LIB`, `_SETUP32.LIB`, `SH30W32.DLL` 94,720 PE32, `UNINST.EXE` 283,648 PE32,
`SETUP.INS/PKG/SAV`), `_ISDEL.EXE` 8,192 (NE 3.10), `_SETUP.DLL` 10,752 (NE 3.00), `MEGA.Z` 48,416,918 B,
`DATA.Z`, `DEFAULT.MB1`, `MB1EDIT.EXE` 363,008 (PE32), `TEASER.EXE` 184,832 (PE32), `README.TXT` 13,127 B; and folder
`MEGAMB/` with **`MEGAMB.EXE` 416,768 B = PE32 i386 (linker 10.1)**, `MEGAMB.DLL` 644,608 PE32,
`MEGAMB.RES` 29,802,594 B, `MEGAMB.BAP`, `RK32.DLL` 50,688 PE32, the Atlas DLLs (**`ATMIDI32/ATMSG32/ATRES32/ATSND32`
all PE32 — no 16-bit twins on this disc**), `MSVCRT.DLL`/`MSVCRT40.DLL`/`MSVCIRT.DLL`, `SH30W32.DLL` 94,720 and
**`SH31W32.DLL` 80,624** (C7 re-verified: both InstallShield support DLLs are on the disc, but `SH31W32.DLL` sits in
the `MEGAMB/` folder, not the root; the root has only `SH30W32.DLL`), MIDI files and 7 AVI clips.

`README.TXT`: *"Davidson's Mega Math Blaster for Windows 95, Version 1.0"*; autorun or `D:\setup.exe`; **"Do not
install directly to the root directory of your local hard drive… this will cause your sound card settings to appear as
your Passport name in the program"**; install options include **"Install AVI files only"** and **"Full Hard Drive
Installation"**; display must be 640×480 / 256 colours; Cave Runner has a Shift+Scroll Lock autoscroll toggle.
Retail requirement sheet for the *Ages 6-9* box: 486-66, 8 MB RAM, 2× CD, SVGA 256 colour, listed under both Windows
3.1 and Windows 95 — the 3.1 line is **not** supported by the 1996 Mega disc (see C8 below).
Mac side: PowerPC 604 / System 7.5 / 8 MB / 256 colours
(<https://macintoshgarden.org/games/mega-math-blaster>).

**C8 for this family (2026-12-06, exe headers read by Range; no download beyond file headers):** the 1996
**Mega** disc has **no 16-bit game payload** — `MEGAMB.EXE`/`MEGAMB.DLL`/`MB1EDIT.EXE`/`TEASER.EXE`/`RK32.DLL` and
every Atlas DLL in `MEGAMB/` are **PE32 i386**; the only NE files on it are the InstallShield front ends
(`SETUP.EXE` 44,064 = NE expecting 3.10, `_ISDEL.EXE`, `_SETUP.DLL`). So *this* disc cannot run on plain
Windows 3.1 and the reseller "Windows 3.1" line stays unsupported for Mega. **But the 1997/2001 Ages 6-9 edition
dumped as `Math_Blaster_Age6-9_-_Windows95_Eng/MB69.bin` (177,888,816 B, sha1 `9ef3be0ff69e76af28055882456a1907de677af1`,
volume `MB69`, hybrid Mac/PC, **PVD creation 2001-04-27 12:07:07** — a *2001* mastering, not the 1997 v1.0C) ships
both**: `MATH1/MATHB16.EXE` 519,920 B = **NE, expectedWindowsVersion 0x030A (3.10)**, flags 0x030A (protect-mode only),
27 segments, with `MATH1/MATHB16.INI` (920 B), next to `MATH1/MATHB32.EXE` 653,312 B = PE32; plus 16-bit Atlas DLLs
(`ATLASRES.DLL` 436,576, `ATMIDI.DLL` 44,912, `ATMSS16.DLL` 58,064, `ATSND4.DLL` 77,488, `DAMESSAG.DLL` 248,260 — all
NE expecting 3.10) beside their PE32 twins, `QTWFILES/QT16.EXE` + `QT32.EXE`, `ATT/` (InstallAnywhere: `WNSETUP.EXE`
NE 3.10 whose strings read *"Please run this installation under Windows 3.1 or higher."*), and `TOOLS/MEGAMB.EXE`
416,768 (PE32 — the 1996 Mega engine carried along as a tool). No `W32S*`/Win32s payload in the root or `TOOLS/`.

Edition consequence: `archive-leads.json` currently picks `Math_Blaster_Age6-9_-_Windows95_Eng` as the best
math-blaster-6-9 source; that pick is a **2001 re-master** whose 16-bit binary opens the DOSBox-X + Win 3.1 route for
the 6-9 family too — but it is *not* the 1997 v1.0C a 1998-era family owned, so the edition question (§7 headline)
and the runtime assignment must be argued per dump, not per title.

**Saves: yes (named players), location unverified.** The README's Passport warning proves a named-player record is
shown in the UI; `RK32.DLL` is the RealKeeper records runtime. Verify at C5 (install dir + registry).

Runtime: **v86 / Win9x guest**, same decision gate as math-blaster-4-6 — superseded by ADR 0033 (js-dos DOSBox-X prepared-drive runtime) — but see the C8 split below. A 32-bit Win95
game also needs working VfW AVI playback, so it doubles as a test of the guest's codec stack.

---

## 8. dk-human-body — which DK body title?

**Candidate list (all three are real and distinct):**

| edition | year | publisher imprint | platform / requirements | media identified |
|---|---|---|---|---|
| **The Ultimate Human Body** (v1.0) | 1994 | DK Multimedia | Windows 3.1, 386SX/25 or 386-33, 4 MB RAM, CD-ROM, sound card, SVGA 256 colour, mouse (<https://elisoftware.org/wiki/Ultimate_Human_Body_(PC,_CD-ROM)_DK_Multimedia_-_1994_USA,_Canada_Release>, <https://camden.spydus.co.uk/cgi-bin/spydus.exe/ENQ/WPAC/BIBENQ?BRN=1947142&SETLVL=>) | `DKMMTUHB/DKMMTUHB.ISO` 283,084,800 B `14670c505eda…`, dupes `dkmmtuhb_202210`, `zeta_multimedia_el_cuerpo_humano_dump` (Spanish), `KFMMBODY` (Chinese) |
| **The Ultimate Human Body 2.0** | 1996 | DK Multimedia | Windows 3.1 **or** 9x, **8 MB** RAM (12 MB recommended for Win95) per the Future-Media review **vs 16 MB RAM** per the DK reseller sheet — **disputed, see below**; 640×480 256 colours, 8-bit sound, 2× CD, 22 MB disk, ages 10+, "NOT COMPATIBLE WITH WINDOWS XP" (<https://future-media.univie.ac.at/body2.htm>, <https://www.brain-mart.com/ultimate_body.html>) | `DKMMBODY/DKMMBODY.ISO` 498,008,064 B `da1478530ea9…`; `dkmmbodyv20/DKMMBODY.bin` 699,190,800 B `6dbd70039d27…` (**one MODE1/2352 data track — no audio in the published dump**, mastering SID `IFPI L024`); `ultimate-human-body-2.0` ISO 495,175,680 B; `the-ultimate-human-body-v2.0-1996-dorling-kindersley-cd` |
| **My Amazing Human Body** | 1997 | DK **Interactive Learning** | Windows 95 only, 486/66, **12 MB RAM**, ~26 MB disk, VGA/640×480 256 colours (<https://www.brain-mart.com/amazing_humanbody.html>) | `DKMMMAHB/DKMMMAHB.iso` 624,304,128 B `7b5cdb440af9…`, dupes `a_varazslatos_emberi_test` (Hungarian, 1998, "Windows 95/98") |

**Disc forensics (ISO roots read over Range):**

* 1994 (`DKMMTUHB.ISO`): `SETUP.EXE` (16,028 B) at the root, `DKSETUP/`, `DKSTP/`, `DKCODE/`, `COPO/`, `NAV/`,
  `MISC/`, `EMG1..EMG5`, `GLB1..GLB9`, `SMBM/SMBO/SMCI/…` body-part folders, loose `.WAV` navigation prompts; no
  QuickTime files at the root.
* 2.0 (`DKMMBODY.ISO`): `AUTORUN.EXE` 36,864 B + `AUTORUN.INF`, `DKSETUP/`, `README.WRI`, `BODY2.ICO`, and
  **QuickTime movies at the root (`QFTE1P1V.MOV`, `QFTE1P2V.MOV`, `QFTE1P3V.MOV`)** → QuickTime for Windows is a
  runtime dependency. **C4 applied (2026-12-06): do *not* infer CD audio from the `dkmmbodyv20` dump.** Its published
  `DKMMBODY.cue` (97 B, sha1 `c72f28af1eaed1fa89bcb63811321f32568207c4`, re-read from the live item) is
  `CATALOG 0000000000000` / `FILE "DKMMBODY.bin" BINARY` / `TRACK 01 MODE1/2352` / `INDEX 01 00:00:00` — **one data
  track, zero audio tracks**. So the 2.0 dumps published here are data-only; if the retail 2.0 disc carried Redbook
  audio it would have to come from another dump (`DKMMBODY_logs.zip` in that item is unchecked), and our recipes should
  assume *no* CD audio for 2.0 until someone proves otherwise.
* My Amazing (`DKMMMAHB.iso`, 624,304,128 B, volume `DKMMMAHB`, hybrid Mac/PC system id, PVD creation
  **1997-09-12 13:29:49**): **C3 applied (2026-12-06)** — root `SETUP.EXE` is **14,968 B, not 11,520 B**; the earlier
  figure was `ORDER.WRI`, which is exactly **11,520 B** (an order form, i.e. a sibling file whose size got attached to
  the wrong name). Full root re-read: `AUTORUN.EXE` 21,504, `AUTORUN.INF` 181, `ORDER.WRI` 11,520, `README.WRI` 51,072,
  `SETUP.EXE` 14,968, `MAHB.MNG` **437,397,634**, dirs `DKCODE/` (with `DKCODE/DKRES32.DLL` 20,992,
  `DKCODE/MAHB.EXE` 2,382,848 and a `DKCODE/DIRECTX/` folder → DirectX-era Win95 build), `DKSETUP/`, `ONLINE/`,
  `SAMPLER/`, `SUPPORT/`, `WAIMRES/`.

  Metadata for all three: <https://archive.org/metadata/DKMMTUHB>, <https://archive.org/metadata/DKMMBODY>, <https://archive.org/metadata/dkmmbodyv20>, <https://archive.org/metadata/ultimate-human-body-2.0>, <https://archive.org/metadata/DKMMMAHB>.

**Disputed, recorded both ways (do not pick silently): Ultimate Human Body 2.0 memory requirement.**
The Future-Media review (`https://future-media.univie.ac.at/body2.htm`, fetched 2026-12-06) says
*"Windows 95, Windows 3.x, **8 MB RAM** (für Windows 95 werden 12 MB empfohlen), Bildschirmauflösung 640x480 bei 256
Farben, 8-bit Soundkarte, 2-fach CD-ROM, benötigter Speicherplatz 22 MB"*; the DK reseller sheet
(`https://www.brain-mart.com/ultimate_body.html`, fetched 2026-12-06) says *"486DX2/33 MHz processor or higher,
Windows 3.1x or Windows 9x [***THIS SOFTWARE IS NOT COMPATIBLE WITH WINDOWS XP***], **16 MB RAM**, 22 MB hard disk
space, VGA color monitor (640 X 480), 256 colors, mouse …"* and *"users ages 10 and up"*. Both are secondary retail
sources; the disc itself carries no machine-readable requirement block. Budget the higher figure (16 MB) for the Win
3.1/9x guest and note the 8 MB claim as a review figure.

**Verdict: still ambiguous, deliberately.** Primary candidate for our library = **The Ultimate Human Body 2.0 (1996)**,
because it is the only edition with a documented Windows 3.1 path (fits the DOSBox-X plan), has a confirmed dump set
(three independent images), and is richer than v1.0. Two facts argue against, and must be weighed by the parent:
2.0 is marketed at **ages 10+** (DK reseller sheet) and needs QuickTime; and a parent who remembers a "cartoonish
kid version with See More Skinless" means **My Amazing Human Body** (1997), which is Win95-only and needs the Windows 95 path — now the ADR 0033 prepared-drive runtime (shipped, C4) — plus a 437 MB single file. **Deciding evidence:** the physical disc's label/copyright year and imprint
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
| math-blaster-4-6 | jsdos-dosboxx **(first)** / jsdos DOSBox-X prepared drive (ADR 0033, fallback) | Win3.1 / Win95 | **C8 (2026-12-06): the retail 1996 and 1997 discs ship a native 16-bit `MBJR.EXE` (NE, `expectedWindowsVersion` 0x030A = 3.10) next to the PE32 `MBJR32.EXE`**, and the discs' own READMEs say "for Windows® 3.1 and Windows® 95" — so try the Win 3.1 guest first; keep the Win95 guest as the fallback for the 32-bit build and for the `mb-46` rebuild (which has no 16-bit app) |
| math-blaster-6-9 | jsdos DOSBox-X prepared drive (ADR 0033) | Win95 | The 1996 Mega disc is PE32-only (`MEGAMB.EXE` 416,768 = PE32; NE files there are only InstallShield stubs) → Win 3.1 is out for that dump. Exception: the 2001 re-master dumped as `Math_Blaster_Age6-9_-_Windows95_Eng/MB69.bin` ships `MATH1/MATHB16.EXE` (NE, expects 3.10) as well as `MATHB32.EXE` (PE32), so *that edition* has a Win 3.1 candidate — but it is not the 1997 v1.0C a 1998-era family owned |
| dk-human-body | jsdos-dosboxx (2.0) / jsdos DOSBox-X prepared drive (ADR 0033, My Amazing — shipped C4) | Win3.1 / Win95 | edition-dependent; 2.0 still unscheduled. Note (C4): the published 2.0 dumps are **data-only** (single MODE1/2352 track), so no CD-audio dependency is evidenced for 2.0; My Amazing's root carries `DKCODE/DIRECTX/` (Win95-era DirectX) |

## Open questions that block C2

1. **Which Math Blaster boxes does the family own** (Jr. vs Ages 4-6; Mega vs Ages 6-9 vs the 2000 Ages 7-9)?
   Decided by ISBN/UPC or `README.TXT` version string.
2. **Which DK body title?** Decided as above.
3. **Does Busytown persist anything at all?** Decided by a C5 diff on authorized media.
4. **Do Putt-Putt DOS saves exist natively, and does the official demo save?** Decided at C3/C5 with the demo fixture.
5. **Is a 16-bit Windows 3.1 path real for the Davidson titles**, or Win9x-only? **Partly settled by disc forensics
   (C8, 2026-12-06):** yes in principle for Math Blaster Jr / Ages 4-6 — both retail discs carry a 16-bit NE
   `MBJR.EXE` declaring Windows 3.10 and their READMEs document a Program Manager install path; no for the 1996 Mega
   disc (PE32 only). Still unproven until someone actually boots it: decide at C3 by launching `MBJR.EXE` under a
   Win 3.1 guest (`MBJR32.EXE` under Win95 as the control — now via the ADR 0033 prepared-drive runtime), and separately test `MATH1/MATHB16.EXE` from the 2001
   Ages 6-9 re-master if that edition is chosen.
6. **Does the Math Blaster 4-6 acquisition source matter?** New, from C8: use `math-blaster-ages-4-6` (= redump 59589,
   sha1 `25a5f249…`, contains `MBJR.EXE`) and/or `dson_Math_Blaster_Jr._Win31Mac_1996_Eng`; treat `mb-46/MB_46.iso`
   (PVD 2002-02-05, Acrobat Reader 5.05, no 16-bit app, README 11,546 B saying "…for and Windows® 95/98 Version
   1.0.2c") as a rebuild of unknown provenance, not the retail mastering.
7. **Ocean v1.0 vs v1.01**: keep both recipes; test the v1.0 cache complaint on v1.01 first
   (`mseo-101-01` / `magic-school-bus-ocean` are the v1.01 dumps).

---

## Evidence for the 2026-12-06 cross-check (worker `compat-fixes`)

Nothing here was installed, launched or played; every statement above is from metadata, a directory record, a cue
sheet, a review file, a text file read off a disc image, or an executable *header* read by HTTP `Range`.

| # | how it was checked (all with `User-Agent: retro-learning-research/0.1`) | result |
|---|---|---|
| C1 | Range-read the ISO-9660 root of `TheMagicSchoolBusExploresTheOcean/The Magic School Bus Explores the Ocean.iso` (MODE1/2048, vol `MSEO101__01`), then read the `README.TXT` extent (8,590 B) | verbatim `486/25`, `4 MB of RAM (8 MB recommended for better performance)`, `6 MB of free hard disk space`, MSCDEX 2.2+, `Microsoft Windows version 3.1 or later`, `Ability to play CD audio through sound card` |
| C2 | ZIP central directory of `PUTTMOON-DOS/PUTTMOON.zip` (11,636,885 B) by EOCD+CD Range reads | 8 entries incl. `PUTTMOON/PUTTMOON.EXE` **142,807 B** and root `PUTTMOON.BAT` (42 B) |
| C3 | ISO root of `DKMMMAHB/DKMMMAHB.iso` | `SETUP.EXE` **14,968 B**; `ORDER.WRI` **11,520 B** (source of the earlier wrong figure); `MAHB.MNG` 437,397,634 B; PVD created 1997-09-12 |
| C4 | `https://archive.org/download/dkmmbodyv20/DKMMBODY.cue` (97 B, sha1 `c72f28af…`) | `TRACK 01 MODE1/2352` only → no audio in the published dump |
| C5 | `MSEO101__01.CUE` (628 B) from item `mseo-101-01`; `Busytown/CD/BUSYTOWN.CUE` (628 B, via `node research/archive-probe.mjs --cat`); `MSBSOLAR.cue` (97 B, via the same `--cat` path); `HUMANBODY.zip` central directory (1,971 entries) | Ocean = 1 data + 7 audio; Busytown = 1 data + 13 audio; Solar = **1 data track only**; Human Body item is an extracted tree, not an image |
| C6 | `https://archive.org/metadata/MSBSOLAR`, `…/magic-school-bus-solar-system`, `…/SOLARSYS_WIN`; ISO root of `MSBSOLAR/MSBSOLAR.iso`; CD of `SOLARSYS_WIN/SOLARSYS.zip` | ISO lives in `MSBSOLAR` (item files = ISO + metadata only); ISO root `SETUP.EXE` **600,432** vs zip `SETUP.EXE` **600,464** |
| C7 | ISO root + `MEGAMB/` listing of `MegaMathBlasterDisc1DavidsonAssociatesInc.1996/MEGAMB.iso`; README first lines of `mb-46/MB_46.iso` vs `math-blaster-ages-4-6` | `SH30W32.DLL` 94,720 at root **and** in `MEGAMB/`; `SH31W32.DLL` **80,624 in `MEGAMB/`** (not the root); mb-46 README literally `…for and Windows® 95/98 Version 1.0.2c` |
| C8 | first 8–32 KB of each executable, read by Range at its ISO `lba` (with sector de-interleave for 2352-byte raw: `lba*2352+16` MODE1, `+24` MODE2), parsed against the NE/PE field tables; decoder validated on `PROGMAN.EXE`/`GDI.EXE`/`USER.EXE` from `emularity_win31/win31_nonshell.zip` (all decode to `0x030A` = 3.10, matching `file(1)`) | `MBJR.EXE` (316,672 B) = **NE 16-bit, expectedWindowsVersion 0x030A (Windows 3.10)**, on both the 1996 Jr disc (`dson_Math_Blaster_Jr._Win31Mac_1996_Eng/Davidson-MathBlasterJr-Win31Mac.bin`, MODE1/2352, vol `MBJR_WIN`, PVD 1996-05-30) and the 1997 retail Ages 4-6 disc (`math-blaster-ages-4-6/…bin`, MODE2/2352, vol `MB4_6`, PVD 1997-09-24 = redump 59589); `MBJR32.EXE`/`MBA4_632.DLL`/`MEGAMB.EXE`/`MEGAMB.DLL`/`MATHB32.EXE` = **PE32**; `MEGAMB/MEGAMB.EXE` 416,768 = PE32; Mega 1996 has **no** 16-bit game exe; the 2001 `MB69.bin` does (`MATH1/MATHB16.EXE`, 519,920 B, NE 0x030A); `mb-46/MB_46.iso` has **no** `MBJR.EXE` at all and a 2002 PVD |
| C9 | `…/TheMagicSchoolBusExploresTheOcean_reviews.xml`, `…/mseo-101-01_reviews.xml` | verbatim XP report: licence created but "can't actually place it anywhere on the slots … lack of saving"; separate PCEM/Win98 SE report of the "audio parameter out of range" error |

Scripts used (scratch, not committed): `Range` fetch + hand-rolled ISO-9660 PVD/root walk + ZIP EOCD/CD parser + MZ/NE/PE
header decoder. Total transfer for this pass ≈ 2 MB; the 2352-byte raw images were only ever read a sector at a time,
no whole ISO/BIN was downloaded. Scratch deleted afterwards.
