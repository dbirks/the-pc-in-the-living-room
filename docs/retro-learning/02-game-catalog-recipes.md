# Game catalog and installation research

All recipes below are candidates. No title is C2–C7 certified here. Use the compatibility ledger in README. Source identifiers are leads unless explicitly listed as confirmed in previous research; verify live metadata, bytes and authorization before acquisition. Keep editions distinct.

| Priority | Game | Runtime candidate | Source/media evidence and caveats |
|---|---|---|---|
| P0 | MSB Explores the Solar System (1994) | Win 3.1 / DOSBox-X | [SOLARSYS_WIN](https://archive.org/details/SOLARSYS_WIN); reported embedded emulator failure. BIN/CUE preservation reference below. |
| P0 | MSB Explores the Human Body (1994) | Win 3.1 / DOSBox-X | Original media CD; BIN/CUE reference below. |
| P0 | MSB Explores the Ocean (1995) | Win 3.1 / DOSBox-X | English multi-track preservation lead; [French edition](https://archive.org/details/bus-magique-ocean) SALTY_FR.BIN ~401.2 MB, SALTY_FR.CUE 382 bytes from earlier listing. Not interchangeable. |
| P0 | Richard Scarry's Busytown (1993) | DOSBox | [Archive](https://archive.org/details/msdos_Richard_Scarrys_Busytown_1993), listed ZIP Richard_Scarrys_Busytown_1993.zip ~354.2 MB, startup hint Busytown/IAFIX.BAT. Inspect BAT first, not host execution. |
| P0 | Putt-Putt Goes to the Moon (1993) | ScummVM | Official [DOS demo](https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip), target scumm:puttmoon candidate, verify demo detection and data. |
| P0 | Math Blaster Ages 4–6 | Windows, verify edition | Search Math Blaster Jr./Junior aliases, not necessarily identical. |
| P0 | Math Blaster Ages 6–9 | Windows, verify edition | 1998 release lead; version 1.0c MDF/MDS lead. Mega Math Blaster related; distinguish repackaging. |
| P0 | DK human body title | Windows, verify edition | Could be The Ultimate Human Body (1994), 2.0 (1996–97), or My Amazing Human Body (1997); do not assume 1995 is correct. |
| P1 | MSB Lands on Mars (2000) | Win 95/98 candidate | Activity center; inspect requirements/installer/engine. |
| P1 | MSB Volcano Adventure (2001) | Win 95/98 candidate | Same lifecycle caveat as Mars. |
| P1 | MSB Discovers Flight (2001) | Win 95/98 candidate | Same lifecycle caveat. |
| P1 | MSB Whales and Dolphins (2001) | Win 95/98 candidate | Same lifecycle caveat. |
| P1 | MSB Inside the Earth (1996) | Win 3.1 candidate | [MSBEARTH_WIN](https://archive.org/details/MSBEARTH_WIN), [msee-100-01](https://archive.org/details/msee-100-01); manifest pending. |
| P1 | MSB Age of Dinosaurs (1996) | Win 95 | Original Windows 95 minimum reported; native save. |
| P1 | MSB Rainforest (1997) | Win 95 | Original Windows 95 minimum reported. |
| P1 | Richard Scarry's How Things Work in Busytown (1994) | edition-dependent | Verify platform and media. |
| P1 | Putt-Putt Saves the Zoo (1995), Travels Through Time (1997) | ScummVM | Official demos; compatibility list. |
| P2 | MSB In Concert (2000), Explores Bugs (2000), World of Animals (1999) | Win 95/98 candidate | Investigate media and executable. In Concert affected by CD removal issue. |
| P2 | Math Blaster In Search of Spot (1993 DOS / 1994 Windows CD) | DOSBox or Windows | [Windows edition](https://archive.org/details/MathBlasterEpisode1InSearchOfSpot) mathblaster.img ~241.3 MB plus .cue/.ccd/.sub; alternate mbe1isos.rar listed. Prefer DOS edition for simple initial runtime test. |
| P2 | Busytown 1999 remake, Busytown Genesis, MSB Space Exploration Genesis, Freddi Fish, Pajama Sam, Spy Fox, Big Thinkers | edition-dependent / ScummVM / console | Extend only after initial runtime gates. |

## Early MSB details
All paths below are previous research candidates, to be verified against exact disc and actual installation. Use Windows 3.1 (licensed user-provided media) with 640x480/256 colors, SVGA S3, SB16, MCI CD audio, Video for Windows, appropriate codecs/WinG/WaveMix as installed by game. Start with 16 MB guest RAM, tune CPU/audio/display. Mount disc before starting Windows; use fixed writable C: and read-only D:. Native DOSBox-X directory mount is promising for 3.x but verify WASM. Preserve original discs and all tracks.

- Solar System: C:\MSKIDS\MSBSOLAR\MSBSOLAR.EXE; MSBSOLAR.INI; BUSGAME1.EXE. Video codecs Microsoft Video 1, Cinepak, Indeo. No native game save; exact resume requires machine snapshot. Prior TOSEC lead: BIN 300825504 bytes, SHA-1 7084e337d4ed0b0714d7b7b622923e3abb8bb6c6; CUE 156 bytes. Not independently hashed.
- Human Body: C:\MSKIDS\MSBHUMAN\MSBHUMAN.EXE; BAND.INI; CD path D:\MSBHUMAN\ and writable C:\MSKIDS\MSBHUMAN. Graceful exit saves one position; resume token reportedly disappears after ~15 seconds. Check startup animation and smaller-animation workaround. Prior TOSEC lead BIN 338431632 bytes, SHA-1 e5ad4043cebc85cac42ba3ba1dbb6f40f2f1a21f; CUE 154 bytes. Not independently hashed.
- Ocean: D:\SETUP.EXE candidate; C:\MSKIDS\MSBOCEAN\MSBOCEAN.EXE; SYSTEM\MSBSEA.EXE; SYSTEM\BAND.INI. Earlier English preservation lead eight BIN tracks and CUE (~407 MiB); inspect cue for track types and don't convert to data-only ISO. Version 1.01 preferred; MSBSEA.EXE reported sizes 195984 (1.0), 196864 (1.01). Version 1.0 repeated-launch freeze attributed to SYSTEM\FC\BD01.FCS; only apply documented targeted workaround after confirming version and backing up. Save file clues BD#####.GVD/.PAG/.STR; preserve whole writable state. Test CD music and digitized speech independently.
- Earth: Win3.x candidate; similar explicit save/license patterns and Video for Windows dependency; discover installer and actual exe.
- Dinosaurs/Rainforest: verify Windows 95 guest and 8+ MB original requirements; do not use Win3.1 recipe.
- Later activity centers: Q269807 notes crashes when CD ejected while running. Pause, save, safely stop/suspend, flush disk, then release disc. Research installer family, dependency versions, game-specific exit and save semantics; do not assume they share an engine.

## Source reproducibility
Use official Archive CLI with respectful rate limits: install internetarchive (pipx or uv tool), run ia search 'mediatype:software AND title:"Magic School Bus"' --itemlist; ia metadata ITEM > research/archive-metadata/ITEM.json. Respect current Archive automation policy. Verify source license/access and select individual filenames. For missing entries use title variants and alternate release years. Direct link to listing: https://archive.org/download/ITEM. Inspect files without executing host binaries; record exact bytes, hash, media paths and provenance. Source fingerprints above are leads, not trust anchors. Search preservation databases (TOSEC/Redump) and archived publisher docs, but don't treat a matching title as a verified image.

## Recipe schema (proposed)
Use Zod to validate declarative records, not arbitrary imported JS/shell scripts. Each recipe has id, version, edition, gameDefinitionId, runtime id/version/config hash, system template id/hash, authorized source provenance, media file list and hashes, mount mode/drive, install steps, launch path/args, save capability and native exit behavior, test scenario ids, known issues, certification level. An installation has a unique id and writable state separate from recipe. Use explicit manual installer mode if no verified scenario.

Example candidate (JSON):
```json
{"id":"busytown-dos-1993","version":1,"status":"candidate","runtime":"jsdos","guest":"dos","source":{"provider":"internet-archive","identifier":"msdos_Richard_Scarrys_Busytown_1993","files":["Richard_Scarrys_Busytown_1993.zip"]},"launchHint":"Busytown/IAFIX.BAT","install":[{"action":"inspect-archive"},{"action":"prepare-dos-bundle"},{"action":"test-launch"}],"persistence":{"filesystem":true,"snapshot":"unverified"},"certification":"C1"}
```
Do not expose install as automatic until actual imported media and scenario pass. Official demo quick start is preferable to a speculative commercial download. A demo may not support saves; use an original diagnostic fixture for deterministic persistence tests.
