# Puzzle Bobble 2X CD-ROM check (`PUZBOB.EXE`)

Static research only. I did not boot Windows or the game. The source is Archive.org item
`PuzzleBobble2Win9X`, file `puzzle-bobble-2x-win.bin` (417,155,424 bytes).

## Headline

The requested `DATA/PUZBOB.EXE` has a drive scan at VMA `0x41e19d`. It calls
`GetLogicalDriveStringsA` and then `GetDriveTypeA` once for each enumerated drive. The only
accepted type is `DRIVE_CDROM` (5). ADR 0033 presents the disc as a FAT16 hard disk, so D: is
`DRIVE_FIXED` (3), and the scan reaches the error message instead.

There is a second gate in the same routine: after the type test it appends `pb2.wri` to the
drive root and calls `CreateFileA(..., GENERIC_READ, ..., OPEN_EXISTING, ...)`. A valid handle
makes the routine return 1; an invalid handle makes it try the next drive. Thus changing the
type test alone is sufficient only if the marker file is present on the selected drive.

Two small patches were applied to copies and disassembled. The required
`~/.cache/rl-work/pb2-cdcheck/PUZBOB-patched.EXE` is the fixed-only copy;
`PUZBOB-patched-fixed-plus-cd.EXE` is the dual-mode alternative.

| Variant | File offset | Old bytes | New bytes | Result | Patched SHA-1 |
| --- | ---: | --- | --- | --- | --- |
| Fixed-only, absolute minimum | `0x1d61f` | `05` | `03` | `cmp eax,3`; `jne next` | `66ec88018a7932fa521bdeb696ae45c07f994545` |
| Fixed + real CD (recommended for preserving both) | `0x1d61f` | `05 75` | `00 74` | `cmp eax,0`; `je next` | `cb1e687e6bae607d333cd18a708928255fc699b0` |

The second variant is only two bytes and is the better general choice: type 0 goes to the next
drive, while every nonzero type is offered to the existing `pb2.wri` existence test. It accepts
both fixed (3) and CD-ROM (5), although it also offers other nonzero types; the marker-file test
is still required. The first variant accepts only fixed drives and would stop accepting a real
CD-ROM drive. If the recipe is intentionally ADR-0033-only, the first variant is the smallest
possible change.

## Fetch and ISO layout

`~/.cache/rl-work/pb2-cdcheck/fetch-iso.mjs` is a dependency-free Node Range reader. It uses
only `User-Agent: retro-learning-research/0.1`, follows the Archive.org redirect, refuses a
non-206 response before consuming it, and strips each 2048-byte ISO payload from the raw sectors.
The current `downloads.jsonl` records 38 range responses totaling 9,171,280 bytes. The first
three scripted passes (listing, DATA executable, and setup metadata) totaled 3,423,600 bytes;
the two duplicate-executable passes added 5,747,680 bytes. Separate manual probes were only a
few KiB. No full-disc download was made.

The cue sheet says `TRACK 01 MODE2/2352`, not MODE1. The PVD is at raw byte
`16 * 2352 + 24 = 37656`; using the brief's offset 16 lands on the MODE2 subheader. The script
probes the actual framing instead of assuming it. The decoded volume is:

- volume ID `PUZZLEBOBBLE2X`, 35,452 logical sectors, 2048-byte logical sectors;
- root directory at LBA 27 (4096 bytes);
- `DATA/PUZBOB.EXE`: LBA 7302, 2,500,608 bytes;
- root `PB2.WRI`: LBA 34855, **zero bytes** (an existence marker, not a data payload);
- `DATA/PICT.DAT`: LBA 667, 13,584,430 bytes;
- `DATA/ENTRY.DAT`: LBA 123, 38,880 bytes;
- map directories contain 416 MAP files plus `FIL.TXT` in MAP, 32 COM files, and 50 VS files.

The requested executable was saved outside the repository as
`~/retro-media/puzzle-bobble-2x/PUZBOB.EXE`. Its SHA-1 is
`d770b4ef73bd34f7815135fae280cdabd9008560`.

No DLL in `DATA/` is imported by this EXE. Its imports are Windows/system DLLs, so there was no
game DLL to fetch for this check. The import table contains `KERNEL32.dll`, `USER32.dll`,
`GDI32.dll`, `ADVAPI32.dll`, `ole32.dll`, `WINMM.dll`, `DDRAW.dll`, `DINPUT.dll`, `DSOUND.dll`,
and `IMM32.dll`. Relevant entries are:

| DLL | Import / IAT |
| --- | --- |
| KERNEL32 | `GetLogicalDriveStringsA` `0x467790`, `GetDriveTypeA` `0x467794`, `CreateFileA` `0x4677ac`, `ReadFile`, `WriteFile`, `GetFileSize`, `GetWindowsDirectoryA`, `GetModuleFileNameA`, `LoadLibraryA`, `GetProcAddress` |
| USER32 | `MessageBoxA` `0x467998` |
| WINMM | `mciSendStringA` `0x467aa8`, `mciGetErrorStringA` `0x467aac`, `mciSendCommandA` `0x467ab0` |

There is no `GetVolumeInformationA`, `GetLogicalDrives`, `FindFirstFile`, or `FindNextFile`
import. There is only one `GetLogicalDriveStringsA` call site and one `GetDriveTypeA` call site
in the executable.

### Extracted-file sizes and hashes

The following were the files saved during the research. The main executable and the zero-byte
marker are the important ones; the setup files were used to check installation/data paths.

| ISO path | Size | SHA-1 |
| --- | ---: | --- |
| `DATA/PUZBOB.EXE` | 2,500,608 | `d770b4ef73bd34f7815135fae280cdabd9008560` |
| `PB2.WRI` | 0 | `da39a3ee5e6b4b0d3255bfef95601890afd80709` |
| `AUTORUN.EXE` | 186,880 | `405b89e74a8d7bff1558e07524b4af690c013005` |
| `AUTORUN.INF` | 53 | `9ce5965ea3b4af1ddde5fa166ee3e21ba8c99606` |
| `SETUP.EXE` | 60,416 | `a420557b48437de7016a0764d29e914ce40e04b9` |
| `SETUP.INI` | 73 | `06068069f3fb51fa2f4d7670bd4442c0afb8f5c2` |
| `SETUP.INS` | 59,846 | `1fb9b3ccecb519ad03d5934e666ec8fdcbd39821` |
| `SETUP.PKG` | 7,572 | `6ea0427db98d8a0b667b585584586558063b2c81` |
| `README.TXT` | 8,842 | `758a65215dc0832fae44bd7b4cba4f761f2c8b64` |
| `DATA/PB2X.CNT` | 798 | `595cd062fad68f44c4e363fe6c43488ecdd2652d` |
| `LANG.DAT` | 4,525 | `87b7d26466a3e26a6ad233487397b392f5709bff` |
| `DATA1.CAB` | 31,877 | `febd3a8530dd731eb78a203605f69cb335277661` |

## The check, before and after

The error string is at file offset `0x54e64`, VMA `0x456664`:
`Please set Puzzle Bobble 2X CD-ROM on your CD-ROM Drive.` The marker string `pb2.wri` is at
file offset `0x54e4c`, VMA `0x45664c`. The helper at `0x438f20` is `strcat` (the helper at
`0x438f10` is `strcpy`, and `0x438e90` is `strlen`, from their instruction semantics).

Original instructions:

```asm
41e1b2: call   DWORD PTR ds:0x467790  ; GetLogicalDriveStringsA
41e217: call   DWORD PTR ds:0x467794  ; GetDriveTypeA
41e21d: cmp    eax,0x5                 ; DRIVE_CDROM
41e220: jne    0x41e27a                ; next drive
41e222: push   0x45664c                ; "pb2.wri"
41e22e: call   0x438f20                ; strcat(driveRoot, "pb2.wri")
41e24c: call   DWORD PTR ds:0x4677ac   ; CreateFileA
41e258: cmp    DWORD PTR [ebp-0x118],0xffffffff
41e261: jmp    0x41e1c5                ; invalid handle: next drive
41e266: ... CloseHandle ...
41e273: mov    eax,0x1                 ; success
41e27f: ... MessageBoxA(...)
41e286: push   0x456664                ; the error string
```

The caller at `0x41db17` calls the stub at `0x401429` (which jumps to `0x41e19d`), tests the
return value, and returns failure when it is zero. Therefore simply suppressing the message box
would not be enough.

Fixed-only patched instructions:

```asm
41e21d: cmp    eax,0x3                 ; DRIVE_FIXED
41e220: jne    0x41e27a
```

Fixed + real CD patched instructions:

```asm
41e21d: cmp    eax,0x0
41e220: je     0x41e27a                ; zero: next drive; nonzero: try marker
```

The PE `.text` section has VMA `0x401000` and file offset `0x400`, so the immediate at VMA
`0x41e21f` is file offset `0x400 + (0x41e21f - 0x401000) = 0x1d61f`. The following branch is at
`0x1d620`. The patch script verifies the original bytes before writing either copy.

### Why the path is still D:

`GetLogicalDriveStringsA` returns roots such as `D:\` (including the trailing backslash). The
routine copies that root to a stack buffer and appends `pb2.wri`, producing `D:\pb2.wri`; it does
not synthesize a drive letter. The buffer is local to this routine, and the resulting path is used
only by the immediate `CreateFileA` call—there is no global “CD drive” variable for later code to
consume. The ISO root really contains `PB2.WRI` with size zero, and the FAT16 builder retains
zero-length directory entries, so `OPEN_EXISTING` can succeed on that marker. On the expected
layout C: is tried first; if it lacks the root marker, D: then succeeds. If another drive has
the marker, succeeding there is still valid for this local existence check.

## Duplicate executables on the disc

The ISO contains two other files with the same name. They are not byte-identical to the requested
DATA build, so a recipe must patch the copy that Setup actually installs/launches:

| ISO path | Size | SHA-1 | Check / immediate file offset |
| --- | ---: | --- | --- |
| `PATCH/PUZBOB.EXE` | 2,500,608 | `1651fc504fe426d96dc1d480f64e6496eb2f72ee` | `0x41e23d` / `0x1d63f` |
| `DIRECTX/DATA/PUZBOB.EXE` | 2,499,584 | `d3c4706f0787dd26a6bdfe87ea5d3d098f798638` | `0x41e20d` / `0x1d60f` |

Both have the same `cmp eax,5; jne` pattern and the same `05 75` -> `00 74` dual-mode patch at
the listed immediate/branch offsets (or `05` -> `03` for fixed-only). The PATCH build is a later
2X build; the DIRECTX/DATA build identifies itself as the older Puzzle Bobble 2, not 2X. The
Setup cabinet's file table names a 2,500,608-byte `puzbob.exe`, which matches both 2X copies by
size, so the cabinet metadata alone does not distinguish them. I statically verified the patch
bytes and disassembly for these duplicate copies too; confirm the installed copy before applying
a recipe.

## Other disc reads at play time

There is no second drive enumeration in this EXE. The other file accesses are:

- `entry.dat` and `Pict.dat`: direct `CreateFileA` calls at `0x431e16` and `0x431f20`, using the
  module directory held at `0x463140`. That directory is initialized from `GetModuleFileNameA`
  at `0x41da77` and stripped to its directory portion.
- `%03d.map` with `\MAP\`, `\VS\`, and `\COM\`: the generic opener at `0x4174d0` copies that same
  module directory, appends the arguments, and calls `CreateFileA` at `0x41752c`. Examples are
  `0x41e5d5`/`0x41e5f5`, `0x43308d`/`0x4330ad`, and `0x437147`/`0x437167`.
- `puzzle2.dat` and `wkfil.dat`: these are based on `GetWindowsDirectoryA` (`0x42a3d5`,
  `0x42a5de`, and `0x41dcc6`), not on the CD drive scan.
- CD audio uses MCI: `open cdaudio` at `0x406080` through `mciSendStringA`, and `mciSendCommandA`
  calls in the audio routines (for example `0x405afc`). This is a possible audio-device dependency,
  not another data-file read; it was not runtime-tested.

Thus, if the game is launched from the installed `<TARGETDIR>`, its data files are intended to be
installed beside it. If it is launched as `D:\DATA\PUZBOB.EXE`, the module-relative reads are from
D:, and the complete ISO file tree is present on the ADR D: disk (including PICT.DAT, ENTRY.DAT,
and the maps). The Setup metadata also lists the executable, help, PICT.DAT, ENTRY.DAT, and map
files for installation. No claim is made that the installer or audio path was run.

## Verification and references

Checks run:

- `node --check ~/.cache/rl-work/pb2-cdcheck/fetch-iso.mjs` — passed.
- `node --check ~/.cache/rl-work/pb2-cdcheck/apply-patch.mjs` — passed.
- `node ~/.cache/rl-work/pb2-cdcheck/apply-patch.mjs` — exit 0; fixed-only differs at `0x1d61f`,
  dual-mode differs at `0x1d61f` and `0x1d620`.
- `objdump -d -M intel` on the original and both patched copies — original `cmp eax,0x5`,
  fixed-only `cmp eax,0x3`, dual-mode `cmp eax,0x0` + `je`.
- `sha1sum` on original and patched copies — values in the table above.
- A static truth-table check gave original/fixed-D: = no drive, fixed-only/fixed-D: = D:, and
  dual-mode/fixed-D: and dual-mode/real-CD-D: = D:. This was a logic check, not a game run.

References used for API/framing details:

- `https://archive.org/download/PuzzleBobble2Win9X/puzzle-bobble-2x-win.cue`
- `https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getdrivetypea`
- `https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilea`
- `https://learn.microsoft.com/en-us/windows/win32/multimedia/command-strings`
- `https://learn.microsoft.com/en-us/windows/win32/multimedia/open`
- `https://github.com/twogood/unshield` (InstallShield cabinet format used to inspect Setup metadata)

**Confidence:** high for the requested DATA executable's check, file offset, and patched
instructions; the patch is statically verified but not runtime-tested. The installed-copy choice
among the duplicate 2X builds and the MCI CD-audio behavior remain the two items to check in a
real Windows 95 run.
