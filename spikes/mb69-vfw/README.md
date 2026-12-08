# mb69-vfw — Math Blaster 6–9 went black because it had no way to decode Cinepak

Previous round: the copy-install worked, the launcher answered the keyboard, and accepting
`megamb.bap` in the Atlas File Chooser left 14 sampled colours, mean 0.8, unmoved for 60 s — three
times. This round read the payload instead of guessing, named the missing runtime, added it the way
ADR 0021 allows, and drove the title through the app into a math question.

## 1. What the binaries actually ask for

`neimports-vs-tree.mjs` (built on `lib.mjs`, copied from `spikes/win31-vfw`) parses the NE
module-reference table of each file and compares it with the tree we boot (`win31_nonshell.zip`,
83 entries). Payload files were read out of the verified local mirror
`~/retro-media/math-blaster-6-9/MB69.bin` (sha1 `9ef3be0ff69e76af28055882456a1907de677af1`).

| binary (D:\MATH1) | size | modules it names | missing from the guest tree |
| --- | --- | --- | --- |
| `MATHB16.EXE` | 519,920 | SHELL SH30W16 DAMESSAG KERNEL GDI USER KEYBOARD COMMDLG MMSYSTEM VER | none — `SH30W16.DLL`/`DAMESSAG.DLL` ship on the disc and ride the copy to `C:\MATH1` |
| `MBEDIT16.EXE` | 179,616 | KERNEL GDI USER KEYBOARD COMMDLG SHELL **CTL3DV2** | `CTL3DV2.DLL` — the editor only; neither the tree nor the donor has it |
| `ATMSS16.DLL` | 58,064 | DAMESSAG KERNEL USER **MSS16** MMSYSTEM | none (`MSS16.DLL` is on the disc) |
| `ATLASRES` `ATSND4` `ATMIDI` `RKEEPER4` `DAMESSAG` `SH30W16` `MSS16` `MSVCIRT` `MB16` `HA102W16` `DIB.DRV` | — | KERNEL/USER/GDI/MMSYSTEM/TOOLHELP/WIN87EM + the disc's own set | nothing |

**So there is no static video import to add** — the compat JSON's earlier note ("no MSVIDEO/WinG/
QuickTime import") was right, and it was a red herring. The video arrives at runtime:

* `MATHB16.EXE`'s strings carry a full MCI video wrapper — `MCIOpen` `MCIPlay` `MCIPause` `MCISet`
  `MCISetVideo` `MCIWindow` `MCIStatus` `MCIUpdate` `VIDEOHOOKWNDPROC` `AtVideoNotifyWnd`
  `VideoPath`, and a `Use &WinG` menu item — while importing `MMSYSTEM`.
* `DAMESSAG.DLL`, the Atlas media layer the engine and every sound/MIDI extension DLL imports, holds
  the globals `VIDEO`, `QTVIDEO`, `DAVIEW`, `MCIPort`, `FRAMEACCURATE`, `HILITE_FRAME`,
  `WAVECALLBACK`.
* `MB16.DLL` and `MEGAMB.BAP` name the media objects (`IntroVideo`, `HNVideo`, `TransAVideo4`,
  `SSVideo4`, `PTVideo`, `DlogoVideo`) against the disc files `mega6int.avi`, `Highnoon.avi`,
  `TransA4.avi`, `Splater4.avi`, `Parent4.avi`, `DLOGO4.AVI`.

`avicodec.mjs` then reads those AVIs' `strh`/`strf` chunks straight out of the mirror:

| AVI | size | stream | fourcc | frame | audio |
| --- | --- | --- | --- | --- | --- |
| `MEGA6INT.AVI` | 18,595,734 | vids | **cvid** | 320x240 24 bpp, 15 fps, 1507 frames | 8-bit, `wFormatTag` 0x0002 (MS ADPCM) |
| `HIGHNOON.AVI` | 8,307,904 | vids | cvid | 320x240 24 bpp, 780 frames | ditto |
| `PARENT4.AVI` | 9,391,500 | vids | cvid | 320x240, 992 frames | ditto |
| `SPLATER4.AVI` | 6,422,946 | vids | cvid | 320x240, 482 frames | ditto |
| `TRANSA4.AVI` / `TRANSB4.AVI` | 1,175,688 / 759,292 | vids | cvid | 320x240, 201 / 77 frames | ditto |
| `DLOGO4.AVI` | 22,698 | vids | cvid | 480x360, 3 frames | — |

Every AVI on this disc is **Cinepak with MS-ADPCM audio** — not Indeo (which is what `msb-ocean`
needed), and the tree has neither the codec nor the AVI driver. `win31_nonshell.zip` is *half*
prepared for Video for Windows — it carries `MMSYSTEM.DLL` at exactly the donor's 61,648 B,
`DVA.386`, and a `DIB.DRV` at exactly the 30,544 B the disc also ships — but no `MSVIDEO`, no
`AVIFILE`, no `MCIAVI`, no `ICCVID`, and its `[mci]` names only `WaveAudio`/`Sequencer`/`CDAudio`.
The payload's first act is to play its intro; the MCI open has nothing behind it; the Atlas engine
has no error path for that. Black screen, no dialog, no crash — exactly what was measured.

## 2. The change (recipe data only, no builder touched)

`math-blaster-6-9` now declares `win31-bloat.zip` exactly as `msb-ocean` does (`emularity_win31`,
9,012,405 B, sha1 `a67828d9637b342ab751e8b7175cd2c763f82440`, role `extra`) and extracts 13 members
into `C:\WINDOWS\SYSTEM` via `build.files[].member` (ADR 0021): `MSVIDEO.DLL` 121,936,
`AVIFILE.DLL` 96,944, `MCIAVI.DRV` 72,192, `COMPOBJ.DLL` 109,056 (`AVIFILE` imports it),
`MSACM.DLL` 49,616, `MSACM.DRV` 22,816, `MSADPCM.ACM` 15,104, `IMAADPCM.ACM` 17,936,
`ACMCMPRS.DLL` 12,800, `ICCVID.DRV` 65,408, `MSVIDC.DRV` 43,520, `MSRLE.DRV` 11,776,
`DISPDIB.DLL` 7,168. Deliberately **no** `IR32.DLL`/`IYVU9.DLL`: nothing here is Indeo.

The registrations are the ones KB Q108362 ("Changes Made by Video for Windows 1.1 Run-Time
Installation", https://learn.microsoft.com/en-us/troubleshoot/windows/setup/video-for-windows-runtime-install)
says the installer writes — `[drivers] VIDC.CVID=iccvid.drv`, `VIDC.MSVC`, `VIDC.MRLE`,
`WaveMapper=msacm.drv`, `MSACM.msadpcm`, `MSACM.imaadpcm` and `[mci] AVIVideo=mciavi.drv` in
`c/INIBACK/SYSTEM.INI`, plus `[mci extensions] avi=AVIVideo` in `c/INIBACK/WIN.INI`. `iniback` is
because the boot batch re-copies it into `C:\WINDOWS` on every start, so the INI state cannot drift.
`[386Enh] device=dva.386` was already in this tree. No new unit test was needed (the mechanism is
`msb-ocean`'s), but the existing `math-blaster-6-9` case in `tests/unit/jsdos-builder.test.ts` now
pins the 13 members and both patch blocks.

## 3. Measured through the app (production build, port 8763, one fresh profile)

`run.mjs` is this round's copy of `spikes/win31-editions2/run.mjs` — so both harness traps from
that README stay handled (largest canvas, not `.child-stage canvas`; the app's `Stop playing?` card
dismissed before every step; the guest→page box re-derived each session).

| step | measurement | shot |
| --- | --- | --- |
| install | Recommended, done in 68 s, digest-checked | — |
| launch the bundle | Alt+F → Enter → File Chooser → `megamb.bap` → Enter | 431 / 451 |
| the intro decodes | 139–150 sampled colours, mean 86–108, **81.48 %** of the picture different 30 s later | 221 → 222 |
| player roster | appears after the movies; `New Player` at guest (99,177) → name field → `ZOE` → Enter: 3.01 % then 0.26 % of the picture | 183, 185 |
| same profile, new browser process | the roster carries ZOE and refuses a duplicate: `Name entered is not unique. Please choose a new name.` | 226 |
| the game's own menu | Play Mission / Training / Change Player / Play Intro Again / Options / High Scores / Help / Quit + a `Credits` blob | 185, 453 |
| Play Mission | `Mission Mode! Choose your game play level.` | 186, 227 |
| Easy → mission board | 212 sampled colours, 240,896 B PNG; the board's own title bar reads `ZOE` and `default.mb1` | 455 |
| the board answers | Subtraction **8.61 %** (its Level 1–6 list appears), Level 1 **4.8 %**, the `PLAY` card **20.23 %**, `MASTERY` opened its level picker; **idle over 10–20 s = 0.00 %** | 436, 439, 456, 457 |
| **a math round** | Subtraction Level 1 + `PLAY`: cockpit HUD with `5 - 3 = _` / `8 - 4 = _`, a countdown (0:51 → 0:46 → 0:28 → 0:15) and `SCORE 0` | 458, 473 |
| answering | typing `2` put it in the answer field: `8 - 4 = 2`; Enter cleared the field for the next try. The per-step diffs look tiny (0.01–0.03 %) because only the HUD text moves — cropping the answer field shows the digit and the timer, and nothing else, are the changed pixels | 475, 476 |
| Home | pressed in every session; **no save row appeared** and the app logged `js-dos: save is too large to copy into the save table — 78.6 MB (limit 16 MB)` | 500 |
| the installed bundle | `verify.mjs` reads the zip central directory out of OPFS: all 13 members at donor sizes, `c/iniback/SYSTEM.INI` 2,228 → 2,386 B, `c/iniback/WIN.INI` 4,004 → 4,018 B | — |
| traps | 5 of ~19 play sessions died at start (`RuntimeError: unreachable` ×2, `RuntimeError: null function` ×3, black canvas). The recipe change did not move the rate | — |

## 4. Where that leaves the title

C4: meaningful graphics and input are verified, including a real question answered. Not C5 — and the
reason is worth reading twice: the game's own player record survives (ZOE came back across four
separate browser processes) but only because **js-dos** restores its own OPFS filesystem save;
the *app* never writes a save row for this title, because the copy-install's diff (78.6 MB) is over
`src/runtime/jsdos.ts`'s `SAVE_COPY_LIMIT` (16 MB, ADR 0007). So the shelf shows no `Keep going`
(`ready overlay: none` all round) and a child can't resume this game through the product. Two ways
out, neither of them this worker's file: lift the cap for titles whose payload is inherently big, or
stop copying the 18.6 MB intro AVI / 29.8 MB `.RES` into the diff (mount the payload read-only
instead of copying it). Audio is also still unverified (headless, no output check).

## 5. Files

| file | what it does |
| --- | --- |
| `lib.mjs` | copied verbatim from `spikes/win31-vfw` (range/local reader, zip central directory, NE parser, string scan) |
| `neimports-vs-tree.mjs` | §1's table: NE module references of the given payload files vs. the guest tree |
| `avicodec.mjs` | AVI `strh`/`strf` reader: stream type, handler fourcc, frame size/bpp, audio format tag |
| `run.mjs` | the app's own loop (install / play / restart / home / changes), `--base http://127.0.0.1:8763` |
| `verify.mjs` | reads the installed bundle's central directory + the Dexie `saves`/`logs` tables out of a profile, without booting the emulator |
| `steps/mb69-vfw*.json` | the click/key scripts, one per experiment (numbers follow the screenshots) |
