# solar-regdat — the REG.DAT round: regedit found, shipped, and it still does not register

Task: get MSB Solar System past *"Problem loading or finding files. Please run Magic School Bus
Setup again."* by landing the disc's four `.REG` files in the guest's `C:\WINDOWS\REG.DAT`
(solar-wavedrv §3a/§4.1). **Result: no. The dialog is byte-identical, and for the first time the
regedit explanation itself is closed by measurement — the recipe change was reverted.**

## 1. The disc's .REG files, inventoried (SOLARSYS.zip, sha1 6d517524… = the recipe source)

| member | size | zip CRC | sha1 | what it registers |
| --- | --- | --- | --- | --- |
| `MSBSOLAR/MSPAM.REG` | 10,197 | `5C6FC70D` | `d0fc18590eb925887cb24495f64c2af8667221f3` | 100 key lines, 41 classes: `MSPAMArena` CLSID `{CBE57160-031F-1069-9603-08002B36A446}` → `InprocServer = MSPAM.dll`, + SpriteElement, TimeEvent, GenElement, ActMan, Canvas… ('MSPAM' ×143, 'CLSID' ×84) |
| `MSBSOLAR/SYSTEM/OLE2.REG` | 24,606 | `F42B4537` | `e951d6f3c91ccef353ada01caf8b5af989da428c` | 251 key lines: OLE 2.01 core (`Software\Microsoft\OLE2`, CLSID, Interface, FileType, StaticMetafile/StaticDib). No MSPAM |
| `MSBSOLAR/SYSTEM/MPLAYER.REG` | 1,116 | `FD7249C8` | `af2aa98518f1de6ea9f582689226b65720b816dd` | 17 lines: `mplayer` protocol/verbs, CLSID `{0003000E-…}`, `.avi/.mmm/.mid/.rmi = mplayer` |
| `MSBSOLAR/SYSTEM/CLEANUP.REG` | 87 | `7ECBDAEC` | `80432b5fd9d86c213c67eedf77421d86be536d19` | one line: `Interface\{00020020-…-000000000046} = Temporary` |

All four begin with the literal line `REGEDIT` (the Win 3.1 import header, not Win95's
`REGEDIT4`). `MSBSOLAR/SETUP/SETUP.INF` names them in `[MSPAM]`, `[OLE2]`, `[MediaPlayer]`;
`win31-bloat.zip` carries a *different* `WINDOWS/SYSTEM/OLE2.REG` (28,113 B, CRC 3021932A), the
same `CLEANUP.REG` (CRC 7ECBDAEC) and a `SETUP.REG` — the VfW/WfW set, not this title's.

## 2. The task's caveat, answered from bytes: the boot restore does NOT wipe REG.DAT

`c:\W31APP.BAT`'s second line is `copy c:\iniback\*.* c:\windows\ >nul`. `win31_nonshell.zip`
ships exactly five `iniback/` members — `CONTROL.INI`, `MOUSE.INI`, `SYSTEM.INI`, `WAVEMIX.INI`,
`WIN.INI` — and `WINDOWS/REG.DAT` (17,164 B, CRC 1DB9DCEF) **only under `WINDOWS/`**. So the
restore cannot touch the hive: whatever lands in `C:\WINDOWS\REG.DAT` survives every boot. A
round can therefore write REG.DAT once and rely on it.

## 3. Route (a): REGEDIT.EXE exists on Archive.org, in a zip — exactly one item

Method (scripts in `~/.cache/rl-work/solar-regdat/scan*.py`, facts in `regedit-donor.json`):
listed the four donors we already carry and both Solar discs; then 7 advancedsearch queries
(`title:(windows 3.11)`, `title:(windows for workgroups)`, `win31/win311/wfw`,
`subject:(Windows 3.1)`, …) → ~1,200–1,400 items → 475–616 `.zip` files, each opened by HTTP
Range over its EOCD + central directory (whole file under 14 MB), member names matched for
`REGEDIT`; item file lists also scanned for a loose `REGEDIT` (a plain source needs no member).

* **Hit**: item `202507_2025` ("win31", creator *Microsoft*, uploader bigghangrily@gmail.com,
  dated 2025-07-28), file `win31.zip` 13,457,929 B, sha1 `a98f0f6dce9887abfc3e8c9e77f45e383bd96e11`,
  md5 `fae0035266f1708d32705330e087eb51`, 590 entries = an installed tree. Member
  `win31/WINDOWS/REGEDIT.EXE`, **32,336 B, CRC `5E0309B0`, sha1
  `e8d0dff67a2f7ea9192f3901965addc31f0ec49d`**, method 8, MZ + NE header at 0x400.
* Nothing we carry has it: `win31.zip` / `win31_nonshell.zip` / `win31_800x600.zip` (83 entries
  each, `WINDOWS/REG.DAT` present, no REGEDIT), `win31-bloat.zip` (341 entries, has
  `SETINI.EXE`, still no REGEDIT), `SOLARSYS.zip` and retail `MSBSOLAR.iso` (only the .REG files).
* Everywhere else it appears it is `REGEDIT.EX_` / `REGEDIT.HL_` (MS-compressed setup-disk form:
  item `Win311SPA` has `REGEDIT.EX_` 18,462 B; two French-with-Arabic items have `AREGEDIT.HL_`).
  `.EX_` is LZExpand, `build.files` packs verbatim and the guest has no `expand` → unusable.
* Instrument note for the next hunt: my first two scans were **invalid** — the EOCD was unpacked
  as 5 shorts + 2 dwords instead of 4 + 2 (`tail[p+12:p+20]` for size/offset), so the CD offset
  read as 1,195,769,856 and 353 of 475 probes were logged as failures with 0 hits reported. The
  corrected parser is what the hit above came from.

## 4. Route (a), run through the app: installed, Setup unchanged — the hive read is PENDING

Production build, `node server/serve.mjs --port 8764 --dir dist` (mine, stopped), fresh profile,
recipe carrying `202507_2025/win31.zip` as a source and
`files[] {source:'win31.zip', member:'win31/WINDOWS/REGEDIT.EXE', path:'c/WINDOWS/REGEDIT.EXE'}`:

* install done **76 s** (the extra 13.4 MB donor included), approved;
* Kids Setup crossed by trusted clicks — `170-setup-page1`, `171-setup-page2`, `172-copy`
  ("I've finished setting up the program!"), Done, and `173-after-done` catches the MSPAM display
  test at **53 %** with its own caption. **No new dialog of any kind**: no "merge into registry?"
  prompt, no REGEDIT window, no error. `174-after-test` is Program Manager (63.04 % moved);
* the Home press did **not** persist that session (`net::ERR_FILE_NOT_FOUND` in the play log, and
  the next session's Get Ready offered *Start over*, then timed out) — so the changes ZIP was
  never read, and **`MSPAM` in `C:\WINDOWS\REG.DAT` with regedit in the tree is UNMEASURED, not
  "no"**.

One correction, stated plainly because it nearly produced a false negative: the *first* install of
this round read a changes ZIP (3,022,663 B, 55 entries, no `c/WINDOWS/REG.DAT`) and I wrote that
up as route (a) being dead. That reading is **void** — `dist` was built *before* the recipe
change, and that bundle's own central directory (145,318,737 B, 318 entries, read out of OPFS)
lists no `REGEDIT.EXE`. Anything that reads a bundle must confirm the member is in it; the
builder verifies digests, the *test* has to verify presence.

So the regedit hypothesis is alive and cheap to finish: same recipe, install, cross Setup, watch
the saving overlay on Home, then read the hive. And the association half of it is already true —
the base hive's own text heap carries `.reg` → `regedit` / `Registration Entries` /
`regedit.exe %1` (visible in `strings` of `WINDOWS/REG.DAT`), so a `ShellExecute("open",
"*.REG")` by Setup has a target the moment the file exists at `C:\WINDOWS\REGEDIT.EXE`.

## 5. Step 2, measured clean: keeping Setup's WIN.INI writes changes nothing

Same build/port, a different fresh profile, recipe `patches` on `c/INIBACK/WIN.INI` adding what
Setup itself writes (`[mci extensions] mmm=MMMovie`, `[Microsoft Kids Catalog] CatalogNum=2 /
Path=D:\kidscat\ / ParentCD=Magic School Bus: Lost in the Solar System`, `[drawdib]
SVGA256.DRV 640x480x8(5)=1,0,0,0`) so the boot restore keeps them. Install 50 s, Kids Setup
crossed (`160`–`164`, display test 63.02 %), Home saved (changes ZIP 14,942 B — an earlier attempt
lost the session because my steps file forgot the in-session `home` step), the guest's own
`c/WINDOWS/WIN.INI` measured 4,309 B with all three keys, then a full browser process restart →
Keep going:

```
170-relaunch:       6 colors mean 59.1 white 19.7% (7655 bytes)
171-relaunch-later: same  → changed 0%
172-after-enter:    8 colors mean 194.4 (5339 bytes) → Program Manager
173-after-enter-later: same → changed 0%
```

— the same 7,655-byte dialog PNG of rounds 1–13. Step 2: **NO**, recipe reverted. (Three cold
boots died first on the box's known `RuntimeError: unreachable`/`null function` under the shared
load; each retry booted.)

## 6. What is left, in cost order

1. **Finish route (a)** — the recipe block is in this file's §4 and in git history of this round:
   source `202507_2025`/`win31.zip` (13,457,929 B, sha1 `a98f0f6d…e11`) + `files[]` member
   `win31/WINDOWS/REGEDIT.EXE` → `c/WINDOWS/REGEDIT.EXE`. Rebuild, install, cross Setup, Home, read
   the changes ZIP: if `c/WINDOWS/REG.DAT` appears, grep it for `MSPAM` (the base hive has none).
2. **Ask the guest directly**: with regedit placed, drive Program Manager File → Run →
   `c:\windows\regedit.exe c:\windows\mspam.reg` (ADR 0020's absolute pointer is proven on this
   title, and Enter reaches the guest) and read the hive back. That splits "Setup never calls
   regedit" from "regedit will not import this file".
3. **Route (b), the SHCC3.10 writer**, if 1 and 2 say the guest will not do it. Measured facts for
   the base hive (17,164 B): `SHCC3.10` at 0x00; dwords 0x20/0x20 at 0x08/0x0C; **999** nav entries
   at 0x10, and 0x20 + 999·8 = 0x1F58 = the data-block offset at 0x14; data size 0x23B4 at 0x18, and
   0x1F58 + 0x23B4 = 17,164 = the file size; words 0x25/0xC7 at 0x1C/0x1E (hash table size 37 and
   199, matching the reader's `hash ^= toupper(c) … hash % hashsize`). Nav records are 8 bytes:
   either `next-key / first-subkey / name-text-record / default-value-text-record` or a text record
   `flag / refs / length / data-offset` (offset relative to the data block, and a word sits in
   front of each string). The heap is *prefix-compressed* — a naive record walk returns overlapping
   suffixes of the tail — so a merge is a real parser, not a splice. Docs read:
   `github.com/mechinn/chntpw/blob/main/WinReg.txt`, `github.com/osfree-project/WIN16`
   `dlls/shell/note.txt` + `dlls/shell/Registry.c`, winreg-kb "Windows Registry files".

Recipe and compat JSON are reverted/updated; level stays **C3**; audio unverified (headless
Chromium).
