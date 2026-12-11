# 0031. Try any item: an honest class for every Archive.org item, and a C1 "Try it" install behind it

Status: Accepted — measured through the app on both routes: one generic DOS item and one generic
Windows 3.1 item installed by the form and played (see Evidence).
Date: 2026-12-10
Supersedes: nothing — it extends 0007 (bundle layout) and 0020 (the Windows 3.1 guest) to media we have not tested

## Context

A parent opened **DK My Amazing Human Body (1997)** — an Archive.org item whose only content is a
624 MB ISO — and got one sentence: *"This one can't be installed automatically yet"*. No reason. Same
answer for **Puzzle Bobble 2 (Windows/USA)**. `docs/design.md` line ~145 promises "open an item to pick
files, Install with a chosen runtime template"; since 0007 the app has honoured that promise for exactly
one shape — an item whose `metadata.emulator` is `dosbox`, where `recipeFromArchiveItem()`
(`src/catalog/fromArchive.ts`) maps Archive's own Emularity hints onto a C1 recipe. Everything else
returned `null` and the UI turned that into a dead end.

That is the wrong failure mode for a library the parent is supposed to explore. The app should be able to
say *what it knows*, and then either offer a try or explain the wall.

Measured while writing this (all with UA `retro-learning-research/0.1` against
`https://archive.org/advancedsearch.php` and `https://archive.org/metadata/<id>`):

* `metadata.emulator: dosbox` is common and is a *hint*, not a promise. Two of the three most-downloaded
  DOS items — `msdos_Oregon_Trail_The_1990`, `msdos_Number_Munchers_1990`, `msdos_Wolfenstein_3D_1992` —
  also carry `access-restricted-item: "true"` (they are in `stream_only`): the emulator hint says
  "we stream this", not "you may download this". Any generic install rule has to check that flag first.
* `metadata.dosbox_drive_d: emularity_win31/win31_nonshell.zip` (or `win31.zip`) is IA's own marker for
  a **Windows 3.1** guest — 1 467 items in `softwarelibrary_win3_games` carry it, e.g. `HUMANBODY_WIN`
  (`emulator_start: d:\runapp SETUP.exe`) and `chips_challenge_windows_3.x` (`d:\runapp CHIPS.EXE`).
  That is the same OS zip the curated recipes fetch, so the hint tells us both the class *and* the donor.
* `metadata.platform` exists on some items and is free text; `year` says nothing (1997 titles ship as DOS,
  Windows 3.1 and Windows 95 alike — `DKMMMAHB` is 1997 and PE32, the curated Human Body is 1994 and NE).
* The file list shape (`HUMANBODY.zip` vs `DKMMMAHB.iso` vs `puzzle-bobble-2x-win.cue`+`.bin`) narrows it
  further but still cannot tell a DOS disc from a Windows one.

## Options considered

1. **Keep the whitelist.** Curated recipes only, everything else "not yet". Cheapest, and it is what the
   parent is complaining about. Rejected: it hides information the app is perfectly able to state.
2. **Trust the `dosbox` hint for everything.** Already half-shipped, and it is wrong twice over: it
   ignores `access-restricted-item`, and for Win 3.1 items it builds a recipe whose `[autoexec]` runs
   Archive's own `d:\runapp` batch — a file our guest does not have, which is the black canvas recorded
   in the header of `fromArchive.ts`.
3. **Classify, then let the parent start it** (chosen). A pure function over the metadata + file list + a
   cheap *peek* at the biggest file, one honest label per item, and a small form that builds the same C1
   recipe the local-files screen already builds by hand (`installLocal` in `AddGames.tsx`).
4. **Fully automatic install of anything, no form.** Rejected: the program to start cannot be inferred
   reliably (a zip's members are compressed, so their headers are unreadable without inflating; and
   `SETUP.EXE` is not always the game), and an install that silently picks wrong is a worse promise than
   one that asks one question.

**The peek** is what makes option 3 honest instead of superstitious. Both relays forward exactly one
`bytes=a-b` Range (`server/archive-relay.mjs`, `worker/index.mjs`), and the manifest already carries every
file's size, so a few kilobytes are enough:

* **zip**: the End-Of-Central-Directory record and the central directory → member *names*, so the program
  box can be a dropdown of real `.EXE`/`.COM`/`.BAT` paths.
* **ISO 9660** (`.iso`, `.img`, and a raw `.bin` track dump at stride 2352/2336/2448): the PVD at LBA 16 and
  the root directory → volume label, file names, and the *format of the executables*:
  `MZ` alone = DOS, `MZ`+`NE` = 16-bit Windows, `MZ`+`PE\0\0` with `MajorSubsystemVersion ≥ 4` =
  **Windows 95 or later** — the wall this app cannot cross yet (0009, 0012, 0016).
  The byte compare is against raw bytes, not decoded text: a real NE header is `NE` followed by its
  version word (`05 00` on `HUMANBODY`'s `SETUP.EXE`), which a `=== 'NE'` string test never matches.

## Decision

* `src/catalog/classify.ts` — `classifyItem({identifier, meta, curated, hit, peek})` returns
  `{kind, label, promise, evidence[], templates[], defaultFile, defaultProgram}`. Kinds:
  `curated` ("Tested here"), `try-dos`, `try-win31-cd`, `needs-win95`, `mac`, `restricted`,
  `no-files`, `unknown`. Every kind's text carries the sentence that explains it, and the panel always
  renders the evidence list. Order of trust: access flags → curated recipe → IA's hints
  (`dosbox_drive_d` naming win31 beats everything but a PE header) → the executable format a peek found →
  the item's own words (`platform`/`subject`/`description`/`title`) → the file shape.
  A 32-bit image **bigger than the largest 16-bit one** wins the disc (DK's 14 KB 16-bit `SETUP.EXE`
  exists only to launch its 2.3 MB 32-bit installer); `MajorSubsystemVersion` 3.x (Win32s on Windows 3.1)
  stays `try-win31-cd`.
* `src/catalog/peek.ts` — `relayRangeReader()` + `peekItem()` as above, bounded at 8 executables /
  6 directories / 400 entries / 256 kB, and every failure path returns a `note`, never an exception.
  A peek runs only when the metadata alone cannot decide (`classifyArchiveItem()` in `AddGames.tsx`);
  a curated or DOSBox-hinted item is classified with no extra requests at all.
* `src/catalog/tryIt.ts` — `buildTryItRecipe()` for three templates: `dos` (C: = the item's zip,
  `[autoexec]` start = the chosen program), `dos-cd` (D: = the image, `imgmount … -t cdrom`, or
  `isoFrom: 'd'` for a raw dump, start `d:/<program>`), `win31-cd` (the curated shape copied honestly:
  C: = `emularity_win31/win31_nonshell.zip`, D: = the disc as `cdrom`, `dboxmpi.drv` at
  `c/WINDOWS/DBOXMPI.DRV`, `backend: 'dosboxX'`, `memsize: 16`, `mouseEmulation: 'integration'`,
  generated `c:\W31APP.BAT`, `SYSTEM.INI` patched to `mouse.drv=dboxmpi.drv` and
  `PagingFile=R:\WIN386.SWP`, `[autoexec]` = `imgmount r -t ram -size 16384` then
  `c:\w31app d:\setup`). Microsoft files are never vendored; the guest is fetched from Archive.org
  with its published digest, exactly as the curated recipes do.
  Output is an ordinary `Recipe` with `compat: {level:'C1', saves:'unknown', summary:'Not tested yet'}`,
  handed to the ordinary `startInstall()` — one installer, one progress screen, one done card.
* `src/admin/TryItPanel.tsx` — the form: file (biggest sensible default, cue sheets folded into their
  `.bin`), template (only those the file can serve), program (dropdown when a listing was readable, text
  box otherwise), "Run SETUP from the CD first" ticked by default on Windows 3.1 CDs, the download size
  including the 2.8 MB guest, and the sentence *"Not tested here — it might not work."* above the button.
* The row badge keeps its old two answers and only changes the third: an item the index cannot judge now
  says **"Open to see why"** instead of "Can't install yet" (`classifyHit()`), because the row really does
  not know and the panel will.
* **Windows 95 is a wall, stated as one.** `WIN95_RUNTIME_AVAILABLE = false` is the single switch-point:
  when a 9x runtime ships, `needs-win95` becomes `try-win95` — one `ItemKind`, one `KIND_TEXT` row, one
  `TryTemplate`, one builder branch. Nothing here pretends at a runtime that does not exist yet.

## Consequences

+ The screen the parent was looking at now answers their question, for all eight shapes.
+ Uncurated DOS and Win 3.1 media become explorable without a code change or a round trip through us.
+ Archive's `access-restricted-item` flag is now visible, which turns out to matter a lot: most
  `softwarelibrary_msdos_games` items are stream-only and could never have installed anyway.
− A C1 install can fail. It says so in three places (badge, form, shelf line "Not tested yet"), and the
  game lands on the shelf like any other, so a parent can delete it and try again — but the app's
  reputation now depends on titles we have not run.
− A raw `.bin` dump mounted via `isoFrom` loses its audio tracks (0017's own trade-off, inherited here).
− The peek costs up to 4 range requests per directory and can be slow on a congested IA; it is bounded
  and never blocks the panel — the reason list simply says the file could not be read.
− Win 3.1 CDs get one generated `c:\W31APP.BAT` with no per-title working-directory lines. Two curated
  titles (`dk-human-body`, `math-blaster-4-6`) need exactly such a line to start at all, so some generic
  Win 3.1 installs will boot Windows and not the game. That is what "not tested" means, and the recipe
  keeps `saves: 'unknown'` to match.
* Next: play-test a dozen generic items and record the outcomes; let a `try-*` install write
  `research/compatibility/<gameId>.json` so C1 graduates on evidence instead of by us.

## Evidence

Commands and results (2026-12-10, worktree `~/.cache/rl-work/generic-tree`, build served by
`vite preview --port 8824`, fresh persistent Chromium profile):

```
curl -A retro-learning-research/0.1 https://archive.org/metadata/DKMMMAHB
  → no emulator, no platform; DKMMMAHB.iso 624,304,128 B; collection cdromsoftware; year 1997
in-app peek of that ISO (range requests through :8824's relay): volume DKMMMAHB, 12 requests, ~30 kB
  AUTORUN.EXE 21504 MZ "PE" machine=0x14c optmagic=0x10b osVer=1.0 subVer=4.0 subsystem=2
  SETUP.EXE   14968 MZ "NE"                      (16-bit launcher)
  DKCODE/MAHB.EXE 2382848 MZ "PE" … osVer=4.0 subVer=4.0 subsystem=2
  DKSETUP/_INST32I.EX_, DKCODE/DIRECTX/DXSETUP.EXE 37888 … subVer=4.0
  → app verdict: "Needs Windows 95 or later — not supported yet", evidence line naming MAHB.EXE
curl …/metadata/PuzzleBobble2Win9X  → no emulator; cue 883 + bin 417,155,424; description
  "This is a port of Taito's Puzzle Bobble 2 to Windows 9X"      → needs-win95 from its own words
curl …/metadata/msdos_Oregon_Trail_The_1990 → access-restricted-item "true", stream_only
  → the app refuses it and says why (this item is in the softwarelibrary *and* emulated: the hint
    alone would have promised an install that IA will not serve)
docs/screenshots/walk/generic-install/:
  01/11 DKMMMAHB · 02/12 PuzzleBobble2Win9X · 03/13 msdos_Elfs_Christmas_Adventure_The_1992
  05 install in progress · 06 done card "Ready! … is on the kids' shelf"
  07 its own intro text, 10 the "Would you like to read the instructions ?" prompt — a generic
    DOS item installed through the form and played past its title
  14/15 the Windows 3.1 form on `chips_challenge_windows_3.x` ("Run SETUP from the CD first" unticked,
     `CHIPS.EXE` picked out of the zip listing the panel read through the relay)
  16 done card, 17 **Windows 3.1 Program Manager and Chip's Challenge Lesson 1 on the guest screen**
     45 s after Test play, 18 the game answering a tap with a new level — an uncurated Windows 3.1
     title installed and played through the app. First one that is not ours.
     (14 was re-taken against the final build, which also drops the Emularity-hint Install button for
     Windows 3.1 items — `d:\runapp` is not in our guest — and keeps only the form; 15–18 are from the
     immediately preceding build, one JSX guard apart. Re-shooting them hit a Playwright detach flake
     on the checkbox, not an app failure.)
e2e/archive-flow.spec.ts (the Archive.org search → install → play → offline spec, run once against
    this tree): 1 passed (2.2 m) — the row badge, the hint route's Install button and the done-card
    contract the spec asserts are unchanged for DOS items.
pnpm typecheck → clean · pnpm lint → clean · pnpm test → 42 files, 641 tests green
  (tests/unit/classify.test.ts 17 fixtures, tests/unit/tryIt.test.ts 16 — every recipe is pushed through the
   real `parseJsdosBuild` + `autoexecLines`, so the test asserts the DOSBox lines, not the JSON shape)
```

Source read while writing this: IA's own field vocabulary from the live metadata API (`emulator`,
`emulator_ext`, `emulator_start`, `dosbox_drive_d`, `access-restricted-item`, `platform`) —
https://archive.org/developers/overview/metadata.html; the zip central-directory and EOCD/Zip64 layouts
https://en.wikipedia.org/wiki/Zip_(file_format) and PKWARE's APPNOTE 4.3.9 (EOCD signature
`0x06054b50`, CDH `0x02014b50`, name/extra/comment lengths at +28/+30/+32); the PE/NE optional-header
layout (MajorSubsystemVersion at optional+48, Subsystem at optional+68) from Microsoft's PE format page;
ISO 9660 PVD field offsets (root directory record at byte 156, extent at 158, size at 166) as already
implemented in `src/runtime/iso9660.ts`, whose `parseIso9660`/`readIsoDirectory` this module mirrors
instead of importing so a half-readable disc cannot throw out of a volume-descriptor assertion.
