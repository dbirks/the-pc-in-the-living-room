# 0040. Windows 98: Archive.org's WinBox 98 SE drive, compacted at install

Status: Accepted
Date: 2026-12-20

## Context

The Magic School Bus Volcano Adventure (2001) will not install on Windows 95. Its
InstallShield Setup answers "Scholastic's The Magic School Bus(r) Volcano Adventure
requires Windows(r) 98 or later" (ADR 0035; `research/compatibility/msb-volcano.json`).
Its engine is a second wall: ScummVM marks the title unsupported and our build has no
mTropolis plugin, so a Windows 98 guest is the only route we have. ADR 0033's prepared
drive is Windows 95, so a Windows 98 route had to be measured before any recipe could
use it.

The owner approved any Archive.org Windows 98 image, fetched at install on the parent's
own machine and never committed to this repository. The spike that measured the route
is `spikes/win98-dosboxx` (2026-12-20): Windows 98 SE booted to its desktop in about
20 s at 1024×768 in High Color from Archive.org's `windows-98-in-dosbox-x` drive once
it was compacted to its used clusters, and Volcano's Setup installed and started the
game. The app code is `src/runtime/win95.ts` (`buildWin95`'s Windows 98 branch,
`win9xDosboxConf`), `src/runtime/fat32compact.ts`, `src/runtime/inflate64.ts`, and
`src/catalog/win95Steps.ts` (`WIN98_*`, `MSB_VOLCANO_PREPARE`).

## Walls

**The ready-made images are too large to hold in memory.** js-dos keeps every disk in
memory (`initFs`), and the two ready-made Windows 98 images are `windows-98-in-dosbox-x`
at 4,293,596,672 B (4.3 GB) and `win-98_harddisk`, a 31 GB dynamic VHD for 86Box.
The 4.3 GB image is mostly empty: its FAT32 partition has 1,047,294 clusters of 4 KiB
and only 75,100 used (307.6 MB). Holding the whole image in the tab's heap is not an
option, so the drive has to shrink before it is booted.

**Sockdrive is not usable unmodified.** Sockdrive streams a drive in 256 KiB ranges
instead of holding it in memory, but `~/.cache/rl-work/sockdrive-research/FINDINGS.md`
measured three blockers for this image: the native range calculations use 32-bit byte
offsets and wrap at 4 GiB (sector 8,388,608, byte 2^32, returns the wrong range); the
native range cache has no eviction, so every range read stays in memory; and the
published `sockdrive` converter accepts only two template sizes (FAT16-256 MB and
FAT32-2 GB), not an arbitrary 4.3 GB raw image. A patched prototype is conceivable but
is new native work, not a drop-in.

**The zip is Deflate64, which neither fflate nor `DecompressionStream` reads.** The
drive ships inside `WinBox 98 SE.zip` (701,683,555 B) as the member
`WinBox 98 SE/windows98.img`, compressed with zip method 9 (Deflate64). fflate's
streaming `Inflate` handles method 8 only, and `DecompressionStream` offers `deflate`
and `deflate-raw`, not Deflate64. The app therefore carries its own streaming
Deflate64 decoder, `src/runtime/inflate64.ts`, shaped like fflate's `Inflate` so
`zipEntryChunks` can swap it in for method 9.

## Decision

A Windows 98 recipe uses the `jsdos` runtime with `build.win98`, and no bundle:

- **Install** (`src/runtime/win95.ts` `buildWin95`), in order:
  1. Stream the `windows98.img` member out of `WinBox 98 SE.zip` through `Inflate64`
     into `compactFat32` (`src/runtime/fat32compact.ts`). The compactor renumbers the
     used clusters densely in order, rewrites the FATs, FSInfo, backup boot sector and
     directory entries, and leaves headroom for the game's install:
     `WIN98_HEADROOM_BYTES` is 192 MiB in the app. The spike's reference run used
     128 MiB and produced 444,165,120 B (`-size 512,63,255,54`); the app's larger
     headroom gives a larger image, with the cylinder count returned by the compactor.
     The compacted image is kept in memory as the base C: and is never written to
     OPFS before the prepare.
  2. Build `d.img`, the disc as MBR + FAT16, exactly as ADR 0033 does, with the
     recipe's byte patches and the app's own small files (`LRPC\RUN.REG`).
  3. Boot both in a hidden js-dos DOSBox-X and walk the recipe's `prepare` script,
     then shut Windows down and read C: back with `fsReadFile` — the ADR 0033 flow
     unchanged from this point. The prepared C: and the disc are stored in OPFS and
     the downloads are deleted.
- **The conf** (`win9xDosboxConf`) differs from Windows 95 in three lines, all
  measured in `spikes/win98-dosboxx`: the geometry is `512,63,255,<cylinders>`, with
  255 heads and the cylinder count taken from the compacted image (the original
  image's own conf used `-size 512,63,255,522`); memory is 128 MB, not 64 MB; and
  the Sound Blaster is the plain `sb16`, not `sb16vibra`, because that is what the
  image's Windows was installed with.
- **The Windows 98 first boot** (`WIN98_FIRST_BOOT` in `src/catalog/win95Steps.ts`)
  reaches the desktop, closes the two windows the image opens at every start with
  Alt+F4, Alt+F4, Escape (Welcome has the focus at boot, then Demos; the Escape cancels
  the Shut Down dialog a spare Alt+F4 opens), then removes both for good:
  `command /c deltree /y c:\windows\desktop\demos` (about 100 MB of Microsoft demo
  installers) and `command /c del c:\windows\welcome.exe`. Welcome must be closed first:
  its program cannot be deleted while it runs (measured in the app: the del failed and
  Welcome came back). Everything else goes through Start ▸ Run: with focus left on the
  desktop, typed text selects icons (measured in the spike: it opened MSN signup). The prepared image already has
  High Color and a working Sound Blaster, so unlike Windows 95 it needs none of the
  base display and sound fixes.
- **Volcano's script** (`MSB_VOLCANO_PREPARE`) runs the first boot, installs the
  Run key, then `d:\install\setup.exe` by keyboard only: Enter through Welcome,
  licence, product number, destination and program folder, each followed by an 8 s quiet
  spell (InstallShield shows a still blue screen between pages; the default 2.5 s let an
  Enter reach "Product Registration" as Yes, which opened MSN signup). Then a new
  `repeat` step presses `n` every 5 s until the picture changes, for the question that
  comes up after the copy behind a still splash, however long the copy takes, plus two
  spare `n` presses (harmless on the next page). Then Tab Tab Space to untick "Run …
  Volcano Adventure", Enter to finish, and shutdown. The game lands at
  `C:\Program Files\Microsoft Kids\Scholastic's The Magic School Bus Volcano\MSBVolc.exe`.
  A first version waited for "the picture changes" instead; in the app the question
  was already up when that step began, so it waited its full ten minutes.
- **Play** is ADR 0033's: `launch.disks` + `launch.dosboxConf`, both images read
  from OPFS into `initFs`, `boot -l c`, Windows starts the game from the Run key,
  and `save()` returns null — nothing is kept from a session.
- **Try it** gains a Windows 98 class. `src/catalog/classify.ts` adds the
  `win98-cd` template and the `try-win98` kind (an item mentioning Windows 98 opens
  on the Windows 98 template first; `try-win95` falls back to it), and
  `src/catalog/tryIt.ts` builds a `build.win98` recipe with `genericWin98Prepare`:
  the first boot, the Run key, then `d:\setup.exe` with up to ten Enters, then
  shutdown. It installs at C1, like the Windows 95 class.

## Alternatives considered

- **Installing Windows 98 from the retail ISO** (`win98se_201607`, 656 MB, with
  `CdKey.txt`) at app install. Rejected for now: a 40+ minute unattended text-mode
  and GUI install with many more steps to break than a prepared drive, for a result
  the ready-made image already provides. The ready-made image is the decision; the
  retail ISO stays a fallback if the image disappears.
- **v86** (ADR 0009, 0032 history). v86 boots a Windows 98 SE guest and has
  `save_state()` slots, but ADR 0009's prerequisites (a 256-colour guest and 1:1
  pointer motion) were left unmet in the browser, and ADR 0032 showed js-dos'
  DOSBox-X reaches the desktop with nothing saved. The prepared-drive route reuses
  the Windows 95 machinery that already works, so v86 is not used here.
- **Hosting a compacted image ourselves.** Rejected: it would mean redistributing
  Microsoft files. The image is fetched from Archive.org at install, on the parent's
  own machine, and never enters this repository.

## Consequences

- An install downloads about 702 MB for Windows plus the disc (Volcano's ISO is
  443,056,128 B), then decompresses about 4.3 GB in a streaming pass: 25 s of decoding
  in Node at 172 MB/s, and about 40 s for decoding plus compaction in Chromium.
- Memory while playing: C: is about 572 MB and D: is in memory too. The spike
  measured a heap of 491 MB with C: only and 949 MB with the 447 MB Volcano D:.
  Nothing is saved between sessions, as with Windows 95.
- The `prepare` script depends on this exact base image and on dialog positions, as
  with ADR 0033. A different Windows 98 image means measuring the keys again.
- Cards stay "Worth a try": Volcano is C4 (played past its title, nothing kept), and
  Try it's Windows 98 class installs at C1.
- Measured in the app (2026-12-20, fresh profile, local build): Volcano installed from
  Add games (2,012 MB stored; C: 518,192,640 B with the 192 MiB headroom; D: 446,939,136 B),
  the hidden Setup took about five minutes, and from the kids' shelf Windows 98 booted
  to a clean desktop, started the game, and it played through the intro, the Name screen,
  Lava License and into the bus (`docs/screenshots/win98-volcano/`). JS heap 1,070 MB in
  the game. Volcano is C4 ("Worth a try"); sound was not measured.

## Evidence

- `spikes/win98-dosboxx/README.md` (boot, Volcano install, heap figures, the
  128 MiB compaction: 444,165,120 B, `-size 512,63,255,54`, sha256
  `5d478326…3ba` from both implementations, `tools/verify.py` with 206 files
  byte-identical to the original).
- `~/.cache/rl-work/sockdrive-research/FINDINGS.md` (32-bit byte offsets at 4 GiB,
  no cache eviction, two template sizes only).
- `src/runtime/inflate64.ts` (streaming Deflate64, zip method 9) and
  `src/runtime/jsdos-builder.ts` (`zipEntryChunks` swaps it in for method 9).
- `src/runtime/fat32compact.ts` and `src/runtime/win95.ts` (`WIN98_HEADROOM_BYTES`,
  the Windows 98 branch of `buildWin95`, `win9xDosboxConf`).
- `src/catalog/win95Steps.ts` (`WIN98_OS_SOURCE`, `WIN98_FIRST_BOOT`,
  `MSB_VOLCANO_PREPARE`) and the `msb-volcano` recipe in `src/catalog/recipes.ts`.
