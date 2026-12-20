# 0035. Windows 95 Try it: three titles measured, two walls a generic install cannot pass

Status: Accepted; amended in part by 0039 (After Dark retried with long names)
Date: 2026-12-19
Relates to: 0033 (does not supersede it)

## Context

ADR 0033 gave Windows 95 games a drive prepared once at install, with the disc as a
second hard disk. Its Try it class uses the same machinery with a generic script:
base fixes, Enter through the disc's installer, then start the program the grown-up
names. On 2026-12-19 three titles were tried through that route. One needed help a
generic script cannot give. Two could not run on this image at all. This record
writes down what each one did, so the next title is judged against evidence, not hope.

## What was measured

### Puzzle Bobble 2X

The first attempt failed to build the disc: an 11-character volume label was checked
as an 8.3 name (fixed in `1a21b40`). The second built it, but the setup's keys went
to the desktop because Display Properties opened slowly (fixed in `fd1716b`). The
third ran SETUP, InstallShield and DirectX 5 to a clean desktop
(`docs/screenshots/win95-tryit/pb2-00-setup-directx5.png`).

Played from the shelf, the game stopped at "Please set Puzzle Bobble 2X CD-ROM on
your CD-ROM Drive." (`pb2-01-cd-check.png`). The disc is a hard disk on this route,
so the check fails. A two-byte patch to `PUZBOB.EXE` at file offset `0x1d61f`
(`05 75` to `00 74`, `docs/research/pb2-cdcheck.md`) removed the message. The game
then opened full screen on Taito's logo with "CREDIT 6" and never changed again:
Enter, 1, 5, Space, Z, arrows and F1 over four minutes left the frame byte-identical
(`pb2-02-patched-taito-logo.png`). The hang is a DirectSound wait on the title
(`docs/research/pb2-hang.md`).

A curated recipe now adds that patch and, after Setup, a registry file turning
sound, music, CD audio and joysticks off (`OPT_SOUND`, `OPT_MUSIC`, `OPT_CDR`,
`OPT_JOY1`, `OPT_JOY2` = 0). It reaches Play Instructions, Game Select and Stage 1,
where arrows aim and Space fires (`pb2-03` to `pb2-05`). It is silent, so it is C3
(`73505ed`).

### After Dark Games 1998

Add games first called the item "Mac only", until the hybrid fix in `9a44595` read
its PC side. It then offered Windows 95 CD with 14 programs from disc `ADGAMES`.
Install 1 showed the Sierra Attractions frame and the "Welcome to the After Dark
Games Setup program" page, with neither window active, and the ten Enters of the
generic script went nowhere (`after-dark-00-setup-frame.png`,
`after-dark-00-setup-welcome-no-focus.png`). Install 2 added one click in the
middle of the screen before the Enters. C: afterwards still had no After Dark
folder. Nothing was installed.

Played from the shelf, the Run key started `D:\AFTERDAR.EXE`, which stopped at
"After Dark Games has detected a missing or damaged file (D:\Default.adz)"
(`after-dark-01-missing-default-adz.png`). The title stays out (`9be8fea`).

### MSB Volcano Adventure

Add games classified it "Windows 95 — try it" from `MSBVAUTO.EXE`'s PE header. The
disc has no root `SETUP.EXE`; its installer is `INSTALL\SETUP.EXE`, so it was
installed with Setup unticked and `MSBVAUTO.EXE` as the program. From the shelf,
Windows 95 booted and the disc's launcher showed the title art with Install and
Cancel (`msb-volcano-01-launcher-title.png`). Install answered "Scholastic's The
Magic School Bus(r) Volcano Adventure requires Windows(r) 98 or later."
(`msb-volcano-02-needs-win98.png`). The title stays out (`9c9c0d7`).

Its engine is still a second wall. ScummVM marks `msb_volcano`
`GAME_NOT_IMPLEMENTED` and `ADGF_UNSUPPORTED`, in v2026.4.0 and in master
(`docs/research/msb-volcano-mtropolis.md`). Our ScummVM build has no mTropolis
plugin at all.

## Walls

1. **A generic Try it install cannot carry per-title byte patches or registry
   settings.** Puzzle Bobble 2X needed both. A title that needs them must become a
   curated recipe, with its own prepare script.
2. **Windows 98-only titles cannot run on this image.** The only Windows guest is
   Archive.org's `win95_in_dosbox`. Volcano's installer refuses Windows 95, and no
   other route here runs its mTropolis engine.
3. **An installer page that never takes keyboard focus defeats the keyboard-only
   prepare.** After Dark's Welcome page took neither Enters nor a centre click.
   The generic script has no other way in.
4. **A Try it install with Setup has nothing to check on C:.** Curated recipes
   check expected files and fail loudly. A generic install has no list to check
   against, so a silently failed Setup still "finishes".

## Decision

Keep Try it generic. Promote a title to a recipe when it needs patches or settings;
Puzzle Bobble 2X is the example. Leave After Dark Games 1998 and MSB Volcano
Adventure out, with their blockers in their compatibility files. Build no Windows
98 image now.

## Consequences

- Try it stays honest at C1: it proves a disc builds and a program starts, not that
  a game installs or plays.
- Every Windows 95 title that needs a patch or a setting costs a recipe of its own,
  measured frame by frame. There is no shortcut in the generic script.
- After Dark may still be winnable with a recipe that focuses its Welcome page
  first. That work is not done, and nothing is promised.
- Volcano needs a Windows 98 guest or ScummVM mTropolis support upstream. Neither
  exists here. Re-check the ScummVM verdict on each release.
- A generic install that "finishes" may have installed nothing. Until Try it gains
  a check, treat its success as a build success only.
