# 0039. Windows 95 discs keep their Joliet long names; After Dark Games 1998 retried and still left out

Status: Accepted
Date: 2026-12-20
Amends: 0035 (its After Dark findings and wall 3; 0035's decision to keep Try it generic stands)

## Context

ADR 0035 left After Dark Games 1998 out: its Setup's Welcome page took no keys, and from the shelf
`D:\AFTERDAR.EXE` stopped on "missing or damaged file (D:\Default.adz)". ADR 0037 then put the Sound
Blaster on IRQ 7, where the base image's Windows drives it. On 2026-12-20 After Dark was installed again
through Try it (Windows 95 CD, Setup ticked, program `AFTERDAR.EXE`) and Setup was run by hand inside
the session (Start ▸ Run `d:\setup.exe`).

1. **Setup now takes keys.** Its splash, then the Welcome page (active), then a "System Test — Did you
   hear the sound file?" box (the sound test plays on IRQ 7), then Destination `C:\SIERRA\After Dark Games`.
   The generic prepare still installs nothing: its blind Enters do not survive this sound test and the
   pages after it (Start ▸ Programs has no Sierra group after a Try it install).
2. **Copy stopped at error -113**: "ComponentMoveData … File: D:\After Dark Games.exe". The D: drive was
   built from the disc's ISO 9660 primary names only (8.3); that file existed only as `AFTERDAR.EXE`. The
   disc's Joliet tree holds the long names Setup asks for.

## Decision

`listIso` reads a Joliet supplementary volume descriptor when there is one and gives each entry an
optional `longName`. `fat16DiskChunks` writes standard VFAT long-name records before the 8.3 entry
(`ceef971`). Short names stay exactly the primary names, because recipes patch and run files by them
(`DKCODE/MAHB.EXE`, `D:\DATA\PUZBOB.EXE`). A disc without Joliet builds byte-identical to before. If
the long names would overflow the fixed 512-entry root, the root keeps 8.3 names only.

## What it did for After Dark (`docs/screenshots/after-dark-win95/joliet-*.png`)

- D: shows the long names in Explorer: `After Dark Games`, `Sierra Attractions Demos`, `Bad Dog 911.adz`.
- Setup copied past `After Dark Games.exe` and stopped at -113 again, on `D:\Mowin' Maniac.adz`.
  Explorer shows that one file as `Mowinman.adz`, and only that one. Its records are valid (sequence,
  checksum and padding were checked by hand and against Microsoft's FAT specification and Fastfat source,
  `~/.cache/rl-work/lfn-apostrophe/FINDINGS.md`). It is the only root name whose disc short name is not one
  Windows could have generated from its long name (`MOWIN'~1`, `MOWIN'MA`: the apostrophe is legal in 8.3
  names). A 1994 Microsoft Systems Journal article on the Chicago beta saw VFAT drop a long name whose
  alias "no longer matched according to the alias-generation rules". This is the likely cause, not a
  proven one.
- With that file renamed inside the guest, a fresh session's Setup finished: data copied, Sierra
  utilities and the screen saver installed, then "DirectX requires a minimum of 15 MB of free disk space"
  on C: (the copy left too little), then "Setup is now complete" and an After Dark Games group with every
  game in Start ▸ Programs.
- After Dark Games from that group stopped at once: "AFTER DARK GAMES caused an invalid page fault in
  module ADGXPL10.DLL", EAX=0. The likely cause is the DirectX install that did not fit, on a base
  image that has DirectX 3.

## Walls

1. **Long names whose short names Windows would not have made** (`Mowin' Maniac.adz`, and two directories
   under `SIERRAAT` with `Don't`) are dropped by Windows 95. Fixing that means generating Windows-style
   short names for those entries only, which changes 8.3 names; it needs an A/B test in the guest first.
2. **C: is too small for this game plus its DirectX.** After Setup's copy ("requires 30 MB"), C: had
   less than the 15 MB DirectX asks for (free space was not measured beyond that message). A bigger C: (ADR 0033's named alternative) or a C: with DirectX 5
   preinstalled is the way past it.
3. ADR 0035's wall 3 (a Welcome page that never takes focus) no longer holds on IRQ 7. The generic
   prepare's blind Enters are still not enough for this Setup.

## Consequences

- Every Windows 95 title's D: now carries the disc's long names. Each title needs a fresh install to
  get them; titles already on a shelf keep their old D:. DK My Amazing Human Body and Puzzle Bobble 2X
  were re-installed fresh and played after this change (see the round-5 walk report).
- After Dark Games 1998 stays out of the Shortlist. Its blockers are recorded above and in
  `research/compatibility/after-dark-games-1998.json`. A recipe would need a bigger C:, DirectX 5, and
  a short-name rule for apostrophes. None of these is promised.
