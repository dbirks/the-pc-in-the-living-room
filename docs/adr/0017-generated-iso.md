# 0017. Write our own ISO 9660 image at install time (`isoFrom`), and what it bought

Status: Accepted (the writer, the wiring and the mount are built, tested and installed; the
Windows 3.1 media check it was aimed at **still fails** — measured below, and that is the
decision's honest headline)
Date: 2026-12-07
Supersedes: nothing. It narrows `docs/adr/0002-windows31-cd.md` (which recorded "mount the
data ISO with `imgmount -t iso`" as the plan for the MSB titles) to: *we cut the ISO ourselves*,
and it replaces the "both published Solar ISOs have corrupt PVDs" premise of
`research/win31-playtest.md` §7c, which was an offset error — see "The premise was wrong".

## Context

`research/win31-playtest.md` §4b/§7c: MSB Solar System installs through the app, the install
survives a full browser restart, and `MSBSOLAR.EXE` then answers *"Problem loading or finding
files. Please run Magic School Bus Setup again."* Round 2 had the disc folder-mounted
(`mount d d -t cdrom -label MSBSOLAR`), which DOSBox answers with
`Mounted subdirectory: limited support` — a folder mount has **no ISO 9660 structures at all**, so
any title that reads a volume descriptor or a directory record, or asks MSCDEX for the volume
label, cannot be satisfied by it. The obvious next shape is a real CD image, which is what a
1994 Scholastic disc is: MSCDEX sits on top of a Mode 1 volume with a PVD at LBA 16, two mirrored
path tables and `;1` file identifiers.

Two things blocked that in round 2: the published Solar ISO dumps were judged corrupt (see below),
and the Math Blaster retail dump is a raw MODE2/2352 track, which is not an ISO file.

Constraints for this round: `df -h ~` showed 5.3 GB free with a 4 GB floor for a whole build
(§"Disk budget"), five workers on 15 GB of RAM, and a 250 MB disc that must not be held in memory.

## Options considered

* **Download a published ISO and mount it.** For Solar System that means the 261,912,576-byte
  `MSBSOLAR.iso` instead of the 140,708,650-byte `SOLARSYS.zip` this recipe pins by sha1 — 86 %
  more to fetch and cache, a second Archive item to keep alive, and `SETUP.EXE` in it is a
  different binary (600,432 vs 600,464 bytes). Rejected on acquisition surface, not on structure.
* **`mount d d -t cdrom -label` (what round 2 shipped).** No volume descriptor, no path table, no
  label from a PVD, and MSCDEX says so. It is also the *smaller* bundle. Kept as a fallback in the
  code (`type: 'cdrom'` still works); abandoned for these three recipes by measurement.
* **Write our own Level 1 volume at install time — chosen.** One new recipe mount option,
  `isoFrom`, that turns a mount's *source files* into a clean image, streamed into the bundle.
  Same source bytes the recipe already pins; the same option re-frames a raw track dump, so Math
  Blaster's `.bin` gets a real CD too.
* **Joliet / Rock Ridge.** Not needed (every file on these three discs is already 8.3) and not
  readable by a 1994 MSCDEX. Rejected.

## The premise was wrong: the published ISOs are not corrupt

Round 2 reported "root lba 1441826 / 6422562, big-endian mirror zero" for both Solar ISO dumps and
for the Math Blaster retail bin. ECMA-119 Table 9/1 puts the *Directory Record for Root Directory*
at **BP 157-190 = offset 156**, and the record's own extent field two bytes in. Reading it at 158
(or reading a four-byte both-byte pair as two bytes) produces exactly the kind of garbage that was
reported. Probed again at the right offsets (`research/win31-playtest.md` §8 has the commands):

| image | PVD | root extent (LE/BE) | root size | path tables | application id |
|---|---|---|---|---|---|
| `MSBSOLAR` › `MSBSOLAR.iso` (261,912,576 B, stride 2048) | CD001 v1, volid `MSBSOLAR`, space 127,587/127,587 | 22 / 22 | 240 / 240 | 102 B at 18 and 20 | `CDIMAGE V2.03 (03/28/95 TM)` |
| `math-blaster-ages-4-6/…(USA).bin` (302,963,472 B, stride **2352**, user data +24) | CD001 v1, volid `MB4_6`, space 128,511/128,511 | 20 / 20 | 4,096 / 4,096 | 92 B at 18 and 19 | `TOAST ISO 9660 BUILDER … 1993-1996 MILES SOFTWARE` |
| `dk-human-body/DKMMMAHB.iso`, `math-blaster-6-9/MEGAMB.iso` (local copies) | valid | 20 / 20 | 2,048 / 2,048 | 462 B, 114 B at 18 and 19 | `TOAST ISO 9660 BUILDER` (sysid `APPLE COMPUTER, INC., TYPE: 0002`) |
| `math-blaster-4-6/MB_46.iso` (local, 90,447,872 B) | valid, space 44,164/44,164 = the file exactly | 33 / 33 | 3,896 / 3,896 | 64 B at 31 and 32 | `EASY CD CREATOR 5.0 … ROXIO` (sysid `CD-RTOS CD-BRIDGE`) — and its root is `ACRO/ ACROBAT/ AUTORUN.INF …`: **this dump is the bundled-software volume, not the game** |

All of them are well-formed volumes whose both-byte mirrors agree. `bsdtar` (libarchive 3.8.11) lists
the DK and Mega-Blaster images; it still refuses `MB_46.iso` (`Invalid location of extent of file`)
even though that dump's descriptors agree with each other *and* with its own file length, so its
fault lies deeper than the volume descriptor — and its root directory is `ACRO/ ACROBAT/ AUTORUN.INF`,
i.e. the bundled software rather than the game, and no recipe of ours points at it.
This round corrected one of its own claims there too: an earlier draft of §8a said that dump was
"truncated by 60 sectors" and named `SOUNDS/SSNPM01.WAV`, which is not an entry in that volume at all —
the product of the same class of offset mistake, from a first draft of the probe that read the
path-table fields at 100/104/112 (correct: 132/136 for the size, 140 for Type L, 148 for Type M) and the
volume id at 27 (correct: 40-71). A truncated image is and a the
most likely cause of round 2's `RuntimeError: unreachable`: the probe file it mounted,
`~/retro-media/_research/probe/msbsolar-head.iso`, is a 4 MB *head* of a 127,587-sector volume, so
every extent in it points past the end. Round 2's "the imgmount-ISO route was tried and rejected by
evidence" therefore has to be re-opened: the ISO route was never actually rejected by evidence.

## What was built

`src/runtime/iso9660.ts` — a Level 1 writer, ~600 lines, no dependencies beyond the platform:

* PVD at LBA 16 with both-byte mirrors everywhere, root directory record at 156, file structure
  version at 881, VD set terminator at 17; system identifier left blank and publisher/data
  preparer/application identifiers space-padded to 128, the way CDIMAGE and Toast do it.
* Path tables Type L and Type M in directory-number order, root first, parent numbers always
  smaller; a zero pad byte after an odd-length identifier (ECMA-119 9.4.6).
* Directory records with `.`/`..`, `BASE.EXT;1` identifiers, and a record that would cross a sector
  boundary moved whole to the next sector with a zero length byte in the gap (9.1).
* One extent per file, each padded to a sector boundary; 8 directory levels max; names sanitised to
  `A-Z0-9_`, extension truncated to 3, and a *reported* mangling list (a recipe whose names get
  rewritten needs to know, because the game looks for the original).
* **Everything streams.** `planIso9660()` derives the whole layout from sizes without reading a
  byte; `iso9660Chunks()` yields one region at a time. A mount's image is written in two streaming
  passes (measure, then write) because the ZIP local header wants the CRC and the size before the
  data and the bundle writer does not use data descriptors — so a 250 MB disc costs chunks, never
  250 MB of RAM, and costs no temp file on disk either.
* `probeRawIso()`/`rawIsoToIsoChunks()` for the dumps Archive.org actually sells: it recognises
  MODE1/2048, MODE2/2352, MODE1/2352 and MODE2/2336 framings (the same list DOSBox-X's
  `LoadIsoFile` probes) and copies the disc's *user data* sector by sector, so the volume
  descriptor, the path tables and the directory records survive byte for byte — which a rebuild
  from a file listing would not give. It returns null for an image whose root extent lies outside
  its own volume, which is what a corrupt or truncated dump looks like from the inside.

`src/runtime/jsdos-builder.ts` — the wiring, one option:

* `mounts[].isoFrom: '<folder>'` → the bundle gets `<folder>/DISC.IMG` (`ISO_IMAGE`) and the
  `[autoexec]` gets `imgmount <drive> <folder>/DISC.IMG -t iso`. No `-label`: the label it must
  present is written into the PVD instead, from the mount's existing `label` key, which is now also
  allowed to carry `_` (`MB4_6` is a real disc's label).
* The loose tree is **replaced** by the image, not duplicated next to it — the same mistake that
  would have made Solar System 500 MB in MEMFS.
* A mount with `isoFrom` never shares its download with another mount, and `patches` do not apply
  inside an image (they address loose files).

`src/catalog/recipes.ts` — `msb-solar-system`, `msb-human-body` (zip of disc files → Level 1
volume, labels `MSBSOLAR`/`MSBHUMAN`) and `math-blaster-4-6` (MODE2/2352 dump → re-framed image,
label `MB4_6`) all switch to `isoFrom`. The DOS/ScummVM recipes and the Busytown
`.cue`-inside-a-zip path are untouched, because a cue sheet is what carries its CD-DA tracks.

## Evidence

Verification (2026-12-07, re-run at the end of the round against the tree as it now stands — note that
another worker's 03:37 commit swept `src/runtime/jsdos-builder.ts` into HEAD, so the builder diff lives
there and `git status` shows only `src/catalog/recipes.ts` among the sources):

```
pnpm vitest run tests/unit/iso9660.test.ts              → 21 passed
pnpm vitest run tests/unit/jsdos-builder.test.ts        → 43 passed (two Win 3.1 recipe-shape cases re-asserted for the new lines)
pnpm vitest run                                       → 400 passed (26 files)
pnpm typecheck                                        → clean
pnpm e2e e2e/play-dos.spec.ts                         → 2 passed (the DOS install→play→save→Keep going path and the mouse fixture, unaffected by the builder change)
pnpm exec eslint src/runtime/iso9660.ts src/runtime/jsdos-builder.ts src/catalog/recipes.ts tests/unit/iso9660.test.ts → clean
node spikes/win31/compare-conf.mjs --spec steps/recipe-msb-solar-system-iso.json
                                                        → builder 1037 bytes, spike 1037 bytes, identical: true
bsdtar -tvf /tmp/iso/mine.iso                           → lists the tree; bsdtar -xf extracts it; the extracted
                                                         SETUP.EXE / BIG.CMF match the source bytes (test + manual run)
isosize -x /tmp/iso/mine.iso                            → sector count: 2376, sector size: 2048  (= the PVD's own claim)
```

The unit tests deliberately do not use the writer's own layout code to judge it: the byte asserts
name the PVD offsets, the padding and mirror rules are re-derived from the raw image, and the
libarchive case reads the image with a parser that shares no code with the writer.

Mounted in the emulator (spike, `spikes/win31/out/iso-probe.jsdos`, `--target spike`):
`docs/screenshots/msb-solar-system/../` — see §8; the DOS screen says

```
Volume in drive D is SPIKEDIS.C          ← our PVD label, through MSCDEX
Directory of D:\
MSBSOLAR        <DIR>     01/01/2024  0:00a      README TXT   25      SETUP EXE  66
Directory of D:\MSBSOLAR
MSBSOLAR CMF         4,099    MSBSOLAR TDF      1,024    README HLP      5
fake disc for fs probing     ← type d:\README.TXT, so file data reads too
```

No `Mounted subdirectory: limited support` anywhere: DOSBox-X accepted an image this writer
produced, as a CD-ROM, with the label we asked for, and read data out of it.

Installed through the app (`--phase install`, port 9417, `--fresh`), and then again from a second clean
profile at the end of the round so this round's own experiments could not bias the headline: download +
verify + build in
**81 s** (round 2's folder mount: 97 s), bundle **264,128,572 B** (round 2: 143,512,458 B), profile
on disk 488 MB, `df -h ~` 4.1 GB at the end of the phase — above the 4 GB floor. The conf inside
that bundle is byte-identical to the spike's (`check-conf.mjs → conf identical to conf.mjs: true`),
and the `d/DISC.IMG` entry inside it is a stored (method 0) 261,324,800-byte image whose PVD reads
volid `MSBSOLAR`, space size 127,600 (matching its own file size exactly), root record at 156
(34 bytes, extent 20 both-endian, size 2,048), path tables at 18/19 — and whose root directory
lists `KIDSCAT/`, `MSBSOLAR/`, `README.TXT`, `SETUP.EXE`: the retail disc's root, four entries, same
names. Nothing was mangled (`SOLARSYS.zip` is already an 8.3-uppercase tree).

Then the thing it was all for, after `--phase play` (Kids Setup completed, Home saved) and
`--phase restart` (new browser process, shelf, *Keep going*):

* At **75 s** after *Keep going* the canvas is still **black** (`20-relaunch.png`,
  `21-relaunch-later.png`, 0 % changed over 45 s): a 261 MB stored image has to be inflated out of the
  bundle before anything paints, so this route boots *later* than the folder mount did. Two
  consequences, both recorded below: a relaunch step file needs ~150 s, and a black canvas must never
  be scored as an error dialog. The app itself is safe here: `BOOT_TIMEOUT_MS` in `src/runtime/jsdos.ts`
  is 5 minutes, so a two-minute first paint is inside its patience.
* At **150 s**, `22-error.png` — *"Problem loading or finding files. Please
  run Magic School Bus Setup again."*: 7,655 bytes, 6 colours, mean 59.1, white 19.7 %. The **same
  dialog as round 2's folder mount**, and byte-identical to the one both patched bundles produced —
  which is the control that says those patches changed nothing about it.
* Pressing `Enter` (the OK button has the focus ring) dismisses it and leaves Program Manager with
  the *Microsoft Kids* group and its three icons, "Magic School Bus - Solar System" selected
  (`23-after-ok.png`, `24-after-ok2.png`, 77.58 % changed) — i.e. the guest is healthy and the
  install is intact; only the title's own check fails.
* The installed state is right this time too (`dump-changes.mjs`): 68 entries / 4,802,390 B, **zero
  swap entries**, `C:\MSKIDS\MSBSOLAR\MSBSOLAR.INI` with `[Media] root1=root2=D:\MSBSOLAR\`,
  `cmf2=D:\MSBSOLAR\MSBSOLAR.CMF`, and `MICROSOF.GRP`'s item pointing at
  `C:\MSKIDS\MSBSOLAR\MSBSOLAR.EXE` — the very file the `[autoexec]` runs.
* Every file the media check can see is on the disc image at the size the retail disc's own
  directory records give (`MSBSOLAR.CMF` 118,043,808 B in both), so this is not a missing-file
  problem either.

## Decision

Keep `isoFrom` as a builder capability. Use it where it buys something: Math Blaster for 1st
Grade (a raw MODE2/2352 track dump becomes a clean CD). Keep the two Magic School Bus recipes on
the folder-mounted CD-ROM (orchestrator review, 2026-12-07): the generated image gave the same
media-check failure while booting ~75 s later and storing 264 MB instead of 143 MB.

* It is the only way to hand MSCDEX a volume descriptor at all, and it is now measured to work in
  the pinned build, through the app, at 260 MB.
* It costs a little disk (the bundle is stored, so Solar goes 143.5 MB → 264.1 MB) and nothing in
  memory, because the image replaces the loose tree rather than doubling it: the same ~260 MB of
  disc content is resident either way.
* It buys the Math Blaster title a real CD out of a raw track dump, dropping the 300 run-out
  sectors the dump carries.
* It does **not** unlock Solar System. The claim "an ISO image will clear the media check" is dead
  as of this round, and the recipes say so in their `compat` blocks.

## Consequences

* The Win 3.1 titles stay at C3. The check now has to be explained by something the emulator's
  *CD layer* is not. Two candidates were tested **this round**, in place, against the installed
  bundle, and both came back negative:
  - **Working directory.** `MICROSOF.GRP` launches the game with working directory
    `C:\MSKIDS\MSBSOLAR\` while our `C:\W31APP.BAT` does `cd \` first, so a title that resolves its
    INI or media relatively would report exactly this sentence. Patched the batch in place
    (`cd \` → `cd%2`, same 113 bytes; `c/W31APP.BAT` CRC `0xe01ab999`) and passed the folder as `%2`
    from the `[autoexec]`. Same dialog, byte-identical screenshot (`/tmp/iso/shots3/`). Caveat of
    honesty: nothing in the harness proves the batch edit reached the guest — the durable changes ZIP
    still carried the pre-patch entry — so this one is *not measured*, only unpromising.
  - **Memory.** `MSBSOLAR.INI` asks `KbMemoryMin=5500`, `KbContiguousMin=3250`, `PcGDIMin=17`,
    `PcUserMin=14`; the guest was `memsize=16` *with* a 16 MB RAM drive, i.e. a machine with less
    free memory than the game demands. Patched to `memsize=64` + `imgmount r -t ram -size 8192`
    (both same-size edits, CRC `0xcd439a4e`, `testzip` clean): the dialog bitmap came back the same
    7,655 bytes, same 6 colours, same 19.7 % white. Then restored to the recipe's values and
    re-verified, so the installed bundle still says `memsize=16`, `-size 16384`.
* So the leading suspect is now that **the repack's binaries differ from the disc's** and the title
  compares what it installed against what it finds: `MSBSOLAR.DLL` 92,496 vs 92,912,
  `MSPAM.DLL` 342,848 vs 342,816, `SETUP.EXE` 600,464 vs 600,432, `README.HLP` 55,717 vs 37,555
  (zip vs the retail ISO's own directory records). The experiment that separates that from anything
  about our mount is to install from the *published* image rather than from the repack:
  `iso: 'd/DISC.IMG'` pointed at a re-framed `MSBSOLAR.iso` (item `MSBSOLAR`, 261,912,576 B,
  sha1 `050ee1ecdde192ca1a638e74b523b38427e5638c`, whose root `SETUP.EXE` is 600,432 B where the
  repack's is 600,464), 262 MB to fetch and about the same bundle size.
* After that, the untried knobs are DOSBox-X's `dpmi`/`emm386`/`win31rates` family, and the
  Program Manager path (launch the game by *clicking* its icon rather than by `win <exe>`, which is
  what the group's working directory implies) — the latter is blocked on the pointer question in
  §4a, not on the disc.
* Patching a bundle in place, if the next worker wants to try the same trick: the `[autoexec]` and
  `c/W31APP.BAT` entries are ZIP members stored with method 0 and a fixed size, so a
  length-preserving rewrite plus a fresh CRC-32 in the local header (offset 14) and in the central
  directory record (offset 16) leaves a valid archive; `zipfile.testzip()` returning `None` is the
  check. Do it to *both* copies the profile holds (the app's bundle and js-dos' own cache copy, two
  ~264 MB files under `Default/File System/`), and note that the conf uses LF line endings, so
  CRLF-vs-LF is what will bite your byte count. An 11-byte slack in the conf is all that is left,
  which is enough for a longer `if exist` line only if you drop the `if not exist` install branch.
* Any recipe that adds `isoFrom` must check the mangling report the builder logs: a Level 1 name
  rewrite is invisible to us and fatal to the game.
* Two spike scripts changed with the builder, because the spike's verdicts only mean something if
  they mirror it: `spikes/win31/conf.mjs` gained the `isoFrom` branch and `ISO_IMAGE` (and
  `compare-conf.mjs` now slices the builder's parameter annotations off generically), and
  `spikes/win31/mk-bundle.mjs` can build a mount's image with the app's own writer.
  `check-conf.mjs`/`dump-changes.mjs` gained `--base`, because OPFS is per-origin and
  `localhost`/`127.0.0.1` are two different storages, and `spikes/win31/probe-pvd.mjs` is the
  volume-descriptor probe whose first job was to correct this round's premise — it takes a URL or a
  path, does range requests for the remote case, prints every field it reads *with its offset*, and
  exits non-zero when a volume disagrees with itself.

## Read / relied on

* ECMA-119 4th ed. (2019), Table 4 + §9.1/9.3/9.4/9.5 — https://www.ecma-international.org/publications-and-standards/standards/ecma-119/
  (2nd ed. scan, same numbering: https://www.ecma-international.org/wp-content/uploads/ECMA-119_2nd_edition_december_1987.pdf)
* https://wiki.osdev.org/ISO_9660 — layout cross-check.
* DOSBox-X, the reader that has to accept this: `LoadIsoFile`, `ISO9660::read_dir_records` and the
  stride list in `cdrom_image.cpp` L1030-1043, in the pinned `js-dos/emulators` fork
  (`native/jsdos/dosbox-x/`).
* libarchive 3.8.11 (`bsdtar`) as the independent reader; `isosize` for the sector claim.
* fflate 0.8.2 `Inflate` (streaming raw-deflate) — `node_modules/fflate/esm/browser.d.ts`.
* Corrected mid-round by measuring: `spikes/win31/probe-pvd.mjs` first read the path-table fields at
  100/104/112 and the volume id at 27, which is wrong — they live at 132/136 (size), 140 (Type L),
  148 (Type M) and 40..71, as two third-party volumes and this writer's own output agree on.
* Four real volumes on this machine and two over HTTP range requests, all listed above.
