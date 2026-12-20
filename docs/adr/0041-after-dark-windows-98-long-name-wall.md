# 0041. After Dark Games 1998 on Windows 98: the same long-name wall

Status: Accepted
Date: 2026-12-20

## Context

ADR 0039 left After Dark Games 1998 out on Windows 95. Windows 95 drops the long name
`Mowin' Maniac.adz` on D:, so the disc's Setup fails -113 mid-copy. With the file renamed
by hand, Setup completed, but DirectX 5 did not fit on C: and the game page-faulted in
ADGXPL10.DLL. ADR 0040 added a Windows 98 route: DirectX 6.1 is built in, and C: has
192 MiB free. So After Dark was retried there, through the new Try it class, as a light test.

## What was measured

The install went through the app: Add games ▸ the Archive.org item ▸ Try it ▸ Windows 98 CD,
with "Run SETUP from the CD first" ticked and `C:\SIERRA\After Dark Games\AFTERDAR.EXE` as the
program (a 975 MB download).

In the hidden Windows 98 the generic script's Enters got through the Sierra Attractions frame,
the Welcome page with its "Attempting to play digital WAV file" test, and the destination, and
the copy started. They did not get through on Windows 95 before ADR 0037. The copy then stopped
with `ComponentMoveData … Error Number: -113` on `D:\Mowin' Maniac.adz`, exactly as on Windows 95.
Setup ended and C: holds nothing of the game (`docs/screenshots/after-dark-win98/`).

## Decision

After Dark Games 1998 stays out (C1). The wall is the same as on Windows 95: Windows drops a long
name whose disc short name (`MOWINMAN`) it would not have generated (ADR 0039). It is not the
Windows version. The DirectX and ADGXPL10.DLL steps were not reached on Windows 98, so nothing is
known about them there.

## Consequences

- The next step is in the FAT16 builder, not the guest: give such long names a Windows-style
  short name (`MOWINM~1.ADZ`) on D:, then retry on Windows 98. That changes D: for every disc
  carrying such a name, so it needs its own measurement first.
- `research/compatibility/after-dark-games-1998.json` carries the evidence and the blocker.
