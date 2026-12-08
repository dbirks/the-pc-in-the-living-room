# solar-trace — asking MSB Solar System which file it cannot find

Task: `research/compatibility/msb-solar-system.json` has sat at **C3** for seven rounds on one symptom —
MSBSOLAR.EXE launches inside the Windows 3.1 guest and answers *"Problem loading or finding files. Please run
Magic School Bus Setup again."* (`docs/screenshots/msb-solar-system/39`, `59-cold-relaunch-game.png`). Every
round argued about the cause; the missing-runtime theory died in `spikes/win31-vfw`, the CD-layer theory in
ADR 0017, and drive letter / working directory / memory gate were varied in place without effect. This spike
was the "stop guessing, trace" round: an INT 21h tracer TSR of our own, so the guest can be asked directly
which name it fails on.

**Where this round got to, honestly:** the instrument is built and **validated against a positive control**,
and the symptom was reproduced in the spike configuration. The *failing names from the game* were **not**
obtained, because the run could not be brought back to DOS to print the buffer — measured, see §5. The
static cross-check the task's step 2 also asked for **did** run, and turned up one content difference worth
the next round (§6).

## 1. The instruments

| file | what it is |
| --- | --- |
| `trace.inc` | the block layout, as derived constants + the emitter + `.if` guards on every adjacency |
| `t21trc.S` → `T21TRC.COM` (21,940 B) | the tracer TSR: hooks INT 21h, records, trampolines for the outcome, owns INT 5Dh |
| `tcdump.S` → `TCDUMP.COM` (2,872 B) | the dumper: finds the tracer through the INT 5Dh vector, prints the block, `R` resets it |
| `tctest.S` → `TCTEST.COM` (712 B) | the positive control: nine real INT 21h calls, each printed with its own result |
| `mk-ctree.mjs` | builds the guest C: drive from files already on disk (no download): the OS zip + a real install's changes-zip + the recipe's VFW members + the driver + this spike's .COMs + the recipe's INI patches |
| `spec-dos.json` / `spec-win.json` | the two bundle specs (DOS-only control run; the installed game with the disc as a generated ISO) |
| `spec-inifix.json` | §7's control: the `[Media]` copy's *batch semantics*, C: only, markers between every line (~20 s) |
| `spec-mfx3.json` | §7's Windows shape: a real install's overlay, the disc folder-mounted as `-t cdrom -label MSBSOLAR`, the recipe's own branch, markers, tracer before Windows and `TCDUMP` after |
| `spec-tcd.json` / `spec-probe.json` | the two specs that produced the findings in §2 (the shell commands that bypass INT 21h; the handle-not-printing probe) |
| `make.sh` | build → mk-ctree → both bundles |
| `serve.mjs`, `player.html`, `run.mjs` | the harness: static server (port 8761), a js-dos host that captures `onStdout`, and the driver (screenshot → keys → wait for the batch's closing marker) |

What the hook records, and why it can be trusted:

* functions: **3Dh** open, **6Ch** extended open (name at `DS:DX+10`), **4Eh/4Fh** find first/next,
  **43h** get/set attribute, and **4Bh** EXEC as a timeline marker;
* per record: sequence number, function, status (`OK` / `ER` / `--` = no outcome), the returned error word,
  the caller CS, and up to 39 characters of the name, control bytes replaced by `.`;
* a **256-word histogram** of every INT 21h function seen. This is what answers the prior question — *does a
  pre-Windows hook see this guest's file I/O at all* — because "no file calls" next to a busy histogram of
  other functions is a different finding from "no calls at all";
* two rings: 256 traced records and a separate 128-record ring that only ever receives **failures**, so a
  noisy boot cannot push the interesting records out;
* the outcome comes from a trampoline: for a traced call the hook replaces the return far pointer on the
  guest stack with its own `post` stub (real target kept in a depth-indexed slot table, cap 8, high-water
  reported). AH=4Bh is deliberately **never** trampolined — a child program's exit restores the parent's
  stack, which would silently undo the patch and leak a slot — so EXEC records carry `--`;
* `T21TRC N` disables the trampoline (entry records only) — the fallback if a guest ever dies with this hook
  loaded. The hook never calls DOS on its own path: all file I/O happens in TCDUMP, at the DOS prompt.

The segment-register traps that bit `spikes/busytown-int33log` and `spikes/busytown-x` are handled the same
way as in `spikes/busytown-native/m3374.S`: the hook saves the flags and all ten registers, sets `DS := CS`
before touching its own data, reads the caller's ASCIIZ with `DS := caller's DS` and stores through a
`%cs:` override, and every exit is `%cs`-qualified (`ljmp *%cs:T_OLD21`, `movw %cs, 22(%bp)`).

## 2. Two bugs this round found in its own code (both caught by measurement, not by reading)

1. **The block overlapped the code.** `trace.inc` first emitted the header with hand-written `.space` runs;
   the emission came out 12 bytes short of `T_TEND`, so `T21TRC.COM`'s own hook began 12 bytes *inside* the
   failure ring — the first failure record overwrote the hook that was writing it. Symptom: the guest froze
   with nothing printed after the AUTOEXEC marker, which looks exactly like "TSRs of our own keep killing
   Windows" and is not. Fixed by emitting one `.word`/`.space` per field, derived from the same constants the
   readers use, plus `.if` guards on every adjacency (`./build.sh` also checks the magic sits at 0x104 and
   that the image fits the `T_RESIDENT` reservation the TSR asks for).
2. **`movb $1, %bh` is not handle 1.** TCDUMP wrote its report with `INT 21h/4000h` and BX = 0x0100 = 256, an
   invalid handle, so it exited having printed *nothing at all*. Fixed to `movw $1, %bx`. Documented here
   because "our dumper prints nothing" was the misleading symptom, not the cause.

## 3. Positive control (`--phase smoke`, bundle from `spec-dos.json`)

Why a control program at all: **DOSBox-X's internal shell commands do not trap INT 21h** — `DIR`, `TYPE` and
`ATTRIB` call its DOS emulation directly, so a first attempt that "opened and looked for files" with shell
commands recorded nothing (`CNT total=0004 traced=0001`, the one record being TCDUMP's own load). TCTEST.COM
makes the calls itself. Measured, program printout against the dump:

| case | TCTEST's own line | the tracer's record | agree |
| --- | --- | --- | --- |
| 0 | `TCTEST n=00 fn=3D ax=0005 cf=0` | `R 0001 0001 3D OK 0000 0E5F "c:\windows\win.com"` | ✓ (AX = handle) |
| 1 | `n=01 fn=3D ax=0002 cf=1` | `F 0000 0002 3D ER 0002 … "c:\windows\nope.txt"` | ✓ 2 = not found |
| 2 | `n=02 fn=43 ax=0002 cf=1` | `F 0001 0003 43 ER 0002 … "c:\windows\nosuch.ini"` | ✓ |
| 3 | `n=03 fn=4E ax=0000 cf=0` | `R 0004 0004 4E OK 0000 … "c:\windows\*.exe"` | ✓ |
| 4 | `n=04 fn=4F ax=0000 cf=0` | `R 0005 0005 4F OK 0000 … "c:\windows\*.exe"` | ✓ |
| 5 | `n=05 fn=4E ax=0003 cf=1` | `F 0002 0006 4E ER 0003 … "c:\nothere\*.*"` | ✓ 3 = path not found |
| 6 | `n=06 fn=6C ax=0001 cf=1` | `F 0003 0007 6C ER 0001 … "c:\tctest.tmp"` | ✓ (this DOS: 1 = invalid function — AH=6Ch is **not** implemented by the wasm's DOS, worth remembering for any guest that uses it) |
| 7 | `n=07 fn=43 ax=0020 cf=0` | `R 0008 0008 43 OK 0000 … "c:\windows\win.com"` | ✓ (0x20 = archive bit, a success record) |
| 8 | `n=08 fn=3D ax=0003 cf=1` | `F 0004 0009 3D ER 0003 … "d:\missing.on.d"` | ✓ |

`CNT … traced=000B failed=0005 … fhead=0005`, `NEST 01 max=02`: five failures into the failure ring, all nine
cases plus the two EXEC markers in the traced ring, nesting depth reaching 2 (DOSBox's loader performing a
traced open inside an EXEC). Names, statuses and error codes agree with the program's own printout in all
nine cases, so the records this tool will produce for the game can be read as facts.

## 4. The Windows run: the symptom reproduces in the spike

`node spikes/solar-trace/run.mjs --phase win --bundle twin --wait 170000 --keys "Enter:6000,…"`, i.e. the
same C: tree, the recipe's `imgmount r -t ram -size 16384`, the tracer loaded *before* Windows,
`c:\w31app c:\mskids\msbsolar\msbsolar.exe` as the recipe's AUTOEXEC takes it, and the disc as an ISO
`imgmount d d/DISC.IMG -t iso` (ADR 0017's `isoFrom`, built from `~/retro-media/msb-solar-system/SOLARSYS.zip`
by the app's own `src/runtime/iso9660.ts`: 261,324,800 bytes, one long name mangled).

* guest stdout reaches exactly the expected points and no further: `MSCDEX installed.`, `Drive D is mounted
  as d/DISC.IMG`, `Drive R is mounted as RAM drive`, `T21TRC installed old21=F000:D0E0 indos=00A3:0001
  trap=0000`, then the pre-Windows dump (`CNT total=0004 traced=0001` — its own EXEC only) — and the
  screenshot at 150 s is the **6-colour** frame (`out/shots/win/01-after-boot.png`, mean 44.8), which is the
  same signature the app rounds recorded for the media-check dialog (`59-cold-relaunch-game.png`: "6 colours,
  idle 0.00 %"). The DOM `Enter` then moves **99.52 %** of the picture to a 10-colour Program Manager
  (`key-Enter.png`) — the game dismissed and exited, PM on screen.
* so: the spike configuration reproduces the shipped symptom, and the tracer survives Windows boot, Program
  Manager and the game's launch (the hook was still answering calls at that point — see the histogram
  `HX 09:0039 31:0031 35:0035 4B:0042` of the pre-Windows phase).
* **what is still unknown**: the records accumulated while Windows ran. The buffer is only readable from
  DOS, and getting back to DOS is §5.

## 5. The blocker: the buffer never got printed in the Windows run

The dumper is a DOS program, so the AUTOEXEC must regain control, i.e. Windows must exit. Tried and measured:

| route | result |
| --- | --- |
| DOM `Alt+f` then `x` (Program Manager's File → Exit Windows) | **0 %** of the picture changed on each press, where a DOM `Enter` changed 99.52 % in the same session — the Alt chord never reached the guest |
| raw scancodes through `ci.sendKeyEvent` (0x1C Enter, 0x38+0x21 Alt+F, 0x2D X) | **0 %** on every press, including the Enter that the DOM event did manage to send — this build's `sendKeyEvent` path is not the one the DOM listener uses |
| `PROGMAN.INI [settings] Shell=c:\mskids\msbsolar\msbsolar.exe`, so the game *is* the shell and its exit takes PM and Windows down with it (`win` started with no program argument) | the guest died during startup: page error `RuntimeError: null function`, picture frozen at 9 colours from then on, no further guest output at all |

Per the task's "if a step fails twice the same way, record and move on", the loop stopped there. The design
that does not need Windows to exit at all, and which the next round should spend its time on:

**flush from the DOS-idle hook.** Windows 3.1 in 386 enhanced mode raises **INT 28h** in the virtual machine
while its DOS is idle — the documented place a TSR is allowed to make DOS calls (the tracer already saves the
InDOS address from AH=34h to verify that). Hook INT 28h; on the *second* idle after a traced call, and at
most every ~10 s, `INT 21h/3Ch` + `/40h` a **raw copy of the block** (`T_HDR..T_TEND`, 20,732 bytes, one
write, buffer = the tracer's own segment + 0x104) to `C:\TRACE.BIN`, then `/3Eh`. No formatting in the TSR,
no return-address games, no UI interaction: the dialog appears, the system goes idle, the file appears, and
anything that knows `trace.inc`'s layout unpacks it (a dozen lines of python: header words at the
documented offsets, then `T_NREC`/`T_NFAIL` records of `T_RECSZ` bytes). The records are already the ones that matter —
the dialog only appears after the failing calls have happened. If the failure list still cannot be blamed on
DOS (INT 28h never firing, or the file arriving empty), that *is* the evidence for the task's fallback
(`win /s`, standard mode), and the tracer can say so with numbers because it also carries the histogram.

## 6. What step 2's static cross-check did find (an observation, not a proven cause)

Diffing the INI the disc ships against the INI the repack's Setup wrote (both read out of the archives; the
disc's `MSBSOLAR/SYSTEM/MSBSOLAR.INI` 1,255 B, the installed `C:\MSKIDS\MSBSOLAR\MSBSOLAR.INI` 1,254 B) — the
`[Media]` block is not merely re-cased, **the two media sets are swapped**:

```
disc (shipped)                       installed by this repack's Setup
mdf1=c:\mskids\msbsolar\msbsolar.mdf mdf1=C:\MSKIDS\MSBSOLAR\MSBAMB.MDF
cmf1=d:\msbsolar\msbsolar.cmf        cmf1=C:\MSKIDS\MSBSOLAR\MSBAMB.CMF
root1=d:\msbsolar\                   root1=D:\MSBSOLAR\
mdf2=c:\mskids\msbsolar\msbamb.mdf   mdf2=C:\MSKIDS\MSBSOLAR\MSBSOLAR.MDF
cmf2=c:\mskids\msbsolar\msbamb.cmf   cmf2=D:\MSBSOLAR\MSBSOLAR.CMF
root2=d:\msbsolar\                   root2=D:\MSBSOLAR\
```

KB Q151732 documents the shipped shape (the game's own CMF as media 1, on the disc). Every name in *both*
shapes resolves: `MSBAMB.MDF` 480 B, `MSBAMB.CMF` 423,814 B, `MSBSOLAR.MDF` 75,688 B in the installed tree,
`MSBSOLAR.CMF` 118,043,808 B on the disc — all at the sizes the listings show, so this is not a missing file.
It is however the first *content* difference found between what this repack installs and what the title's own
documentation says it should install, in a title whose remaining suspect has all along been the repack; and
it is one `build.patches` away (`{key: 'cmf1', value: 'd:\msbsolar\msbsolar.cmf', section: 'Media'}` etc. into
`c/MSKIDS/MSBSOLAR/MSBSOLAR.INI` — ADR 0021's mechanism, no new bytes). The trace must still say whether the
game looks at that INI at all; do not ship the patch on the strength of this alone.

## 7. §6's `[Media]` swap: forced, verified inside the guest, and rejected (2026-12-07, solar-media)

The disc's own `MSBSOLAR/SYSTEM/MSBSOLAR.INI` (1,255 B, sha1 `053e586ac014d313e43c51231220a6c835dfeffe`) was
staged with the *existing* ADR 0021 mechanism — one `build.files[]` entry with `member:`, from this recipe's
already-declared and digest-checked `SOLARSYS.zip`, no new bytes — at `c/INIFIX/MSBSOLAR.INI`, and copied over
the installed INI at boot. Two shapes were run through the app (production build, `node server/serve.mjs
--port 8761 --dir dist`, profile `~/.cache/rl-work/solar-media/p-solar`, install → Kids Setup by Enters → Home
→ a new browser process → Keep going):

| where the copy ran | did it land? | did the boot continue? | the game |
| --- | --- | --- | --- |
| `del` + `copy c:\inifix\msbsolar.ini c:\mskids\msbsolar\msbsolar.ini >nul` as two `[autoexec]` lines | **yes** — the changes ZIP's `c/MSKIDS/MSBSOLAR/MSBSOLAR.INI` became 1,255 B with the disc's ordering | **no.** `Z:\>` at 15 s after Keep going and byte-identical at 25/35/45/60/80/100/140 s (0.00 % over 125 s); a DOM Enter printed a second prompt line, so the shell was alive and the batch was over. The `if exist … c:\w31app …` written *after* the pair never ran (`70-autoexec-abort`, `71/72` idle pair, `73-autoexec-live-prompt`, `75-boot-15s`) | never launched |
| one `if exist c:\mskids\msbsolar\msbsolar.exe copy c:\inifix\*.* c:\mskids\msbsolar\ >nul` inside `c:\W31APP.BAT`, right after the `c:\iniback` line | **yes** — same 1,255 B / disc ordering read back out of the changes ZIP (3,036,448 B) after Home | yes: Windows booted and the recipe's own game branch launched the title (`90-setup-page1`…`94-display-test`, 55.71 %) | **the same** 'Problem loading or finding files' — 6 colours, mean 59.1, white 19.7 %, 0.00 % of the picture over 110 s (`95-restart-20s`, `98-game-70s`, `101-dialog-with-disc-ini`) |

**Conclusion: the swapped `[Media]` block is not the media check, and the copy is not shipped** — the recipe is
byte-identical to how this round found it. Re-applying it is one `files[]` entry plus one `c:\W31APP.BAT` line,
both quoted above, for the case where the trace says the game really does look at that INI.

Three findings worth the next round's time, measured rather than reasoned:

1. **Guest file surgery goes in `c:\W31APP.BAT`, never in `[autoexec]`.** In a DOS-only control bundle (C: only,
   no cdrom, no RAM drive — `spec-inifix.json`) the very same `del` + `copy file file` pair ran and the batch
   carried on printing its markers, with `dir` showing the 1,255-byte target; in the shipped guest the pair ran
   and everything after it did not. The `copy <dir>\*.* <dir>\` form on a line of `c:\W31APP.BAT` is the shape
   this emulator already executes silently at every boot (it is how `c:\iniback` is restored), and it is now
   measured to leave the batch and the dialog intact. `spec-inifix.json` re-runs this control in ~20 s.
2. **A recipe change needs a re-install.** `[autoexec]` and `c/W31APP.BAT` live *inside* the bundle, so
   `pnpm build` + reload proves nothing about them; only the install wizard rebuilds it. Budget ~2 minutes —
   the 140 MB source is re-fetched and re-verified, the whole install measured 108 s and 117 s here.
3. **This box can kill this title's boot.** Twice a first `--phase play` after an install came up black with
   `RuntimeError: null function` (7 colours, mean 0.6, no other console error) and both retries of the same
   profile booted normally; `run.mjs` on the 145 MB spike bundles died at the disc mount with
   `RuntimeError: unreachable` / `table index is out of bounds` while `free -g` still showed 7 GB available.
   Retry once before believing a guest death — and note the ISO route has now aborted three workers.

The INT 28h flush of §5 is still the next instrument and still unbuilt. `spec-mfx3.json` is the bundle to build
the experiment on (C: from a real install's own changes ZIP + `INIFIX/MSBSOLAR.INI` + the tracer, D: as the
recipe's *folder-mounted* labelled CD-ROM rather than an ISO, the recipe's `[autoexec]`, `echo` markers around
each new line, `T21TRC` before Windows and `TCDUMP` after `c:\w31app` returns). `mk-ctree.mjs` now takes
`CHANGES=<zip>` and `OUTDIR=<dir>` (so the tree can be rebuilt from a fresh install's overlay without touching
this spike's cached copy), no longer bakes `PROGMAN.INI Shell=` in unless `PROGMAN_SHELL=1` — that shape is what
killed the last Windows run — and always mirrors the recipe's `INIFIX` staging so the spike and the app agree.

## 8. How to run it again

```bash
cd spikes/solar-trace && ./make.sh                    # .COMs, c-tree.zip, out/trace-dos.jsdos, out/trace-win.jsdos
node serve.mjs --port 8761 &
node run.mjs --phase smoke --bundle trace-dos --wait 18000 --stdout smoke.txt      # the control, ~30 s
node run.mjs --phase win --bundle trace-win --wait 170000 --keys "Enter:20000"     # the game to its dialog
```

`--rawkeys "+1C,-1C;+38,+21,-21,-38"` sends DOSBox raw scancodes instead of DOM chords (`;` = screenshot).
Bundles and logs live in `~/.cache/rl-work/solar-trace/` (never in the repository, never in /tmp); the
145 MB `twin*.jsdos` is disposable — `make.sh` rebuilds it from the local archives in ~90 s.
