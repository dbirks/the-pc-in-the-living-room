# solar-wavedrv — the wave/MCI driver round, and the two things the trace could not see

Task: get MSB Solar System past *"Problem loading or finding files. Please run Magic
School Bus Setup again."* Hypothesis 1 said the guest is missing the multimedia driver
lines a real Windows 3.1 setup writes. **It is not, and the dialog is unchanged** —
but the round found two concrete, measured facts that every earlier round missed, and
they point at the next test. Recipe **reverted** (level unchanged, so nothing ships on
a null result; the exact patch is below and takes ~3 minutes to re-apply).

## 1. What hypothesis 1 actually is, measured (not theorised)

Three sources, all read this round, all agree:

* **the shipped tree** (`win31_nonshell.zip` → `iniback/SYSTEM.INI`, 2,228 B) already
  carries the full Sound Blaster 16 multimedia set: `[boot] drivers=mmsystem.dll
  msmixmgr.dll`, `[drivers] timer=timer.drv / midimapper=midimap.drv / Midi=sb16fm.drv /
  Midi1=sb16snd.drv / Wave=sb16snd.drv / Aux=sb16snd.drv / Mixer=sb16snd.drv`,
  `[mci] WaveAudio=mciwave.drv / Sequencer=mciseq.drv / CDAudio=mcicda.drv`, and a
  complete `[sndblst.drv]` section (`Port=220 Int=7 DmaChannel=1 MidiPort=330
  HDmaChannel=5`). So the task's premise — "add the missing `[drivers]`/`[mci]`/
  `[sndblst.drv]` lines" — is **already satisfied** by the guest we boot.
* **what this disc's own Setup wrote** — recovered from the guest's own backup file
  `c/WINDOWS/SYSTEM.OLD` in `spikes/win31/out/msb-solar-system-changes.zip`, which is
  Kids Setup's SYSTEM.INI before our boot batch restores `c:\iniback` over
  `c:\windows`. It adds exactly: `[mci] AVIVideo=mciavi.drv, MMMovie=mcimmp.drv`;
  `[drivers] IV32=ir32.dll, vidc.cram=msvidc.drv, VIDC.IV32, VIDC.MRLE, VIDC.RT21,
  VIDC.YVU9, VIDC.MSVC, VIDC.CVID, WaveMapper=msacm.drv, MSACM.msadpcm=msadpcm.acm,
  MSACM.imaadpcm=imaadpcm.acm`; `[Userinstallable.drivers] VIDC.CVID=iccvid.drv`.
  Everything else (wave/midi/timer/[sndblst.drv]) it left exactly as it found it.
  **`MMMovie=mcimmp.drv` is a lie on every machine** — no disc or tree here carries
  `mcimmp.drv` — and Setup wrote it anyway, so a dangling MCI line is not fatal.
* **Microsoft KB Q126005** "MSB Solar and Ocean: Err Msg: Problem Loading or Finding
  Files" (http://ftp.zx.net.nz/pub/archive/ftp.microsoft.com/MISC1/DESKAPPS/HOMEAPPS/KB/Q126/0/05.TXT)
  names four causes: dirty disc · **the PC Speaker driver is installed** (this family
  needs a true sound card) · **the Registry file (REG.DAT) is damaged** · Mciavi.drv /
  Msvidc.drv / Msvideo.dll damaged **or duplicated**. Not one of them is a path.
  This guest has no PC Speaker driver and has those three video files exactly once.

## 2. The run (production build, port 8762, fresh profile, one install)

`pnpm exec vite build` → `node server/serve.mjs --port 8762 --dir dist` →
`node spikes/win31/app-play.mjs --game msb-solar-system --phase install|play|restart
--profile ~/.cache/rl-work/solar-wavedrv/p-solar --shots docs/screenshots/msb-solar-system`.
First `--phase play` died with the box's known `RuntimeError: null function` at boot
(documented in the compat JSON, solar-media note 3); the retry of the same profile ran.

Install 211 s, bundle **145,365,950 B / 321 entries**. Kids Setup crossed by trusted
clicks (`140-setup-page1`, `141-setup-page2`, `142-copy`, `143-after-done`,
`144-after-test`, 63.01 % of the picture moved over the display test), Home saved
(changes ZIP 2,989,658 B), full browser process restart → Keep going → the autoexec's
installed branch launched MSBSOLAR.EXE, which answered

```
150-relaunch:      6 colors mean 59.1 white 19.7% (7655 bytes)
151-relaunch-later: 6 colors mean 59.1 white 19.7% (7655 bytes)  → changed 0%
```

i.e. the byte-identical media-check dialog of rounds 1–12 (same 6-colour signature,
same mean 59.1, same 7,655-byte PNG). **Hypothesis 1: NO. Passed the dialog: no.**
Furthest screen: the dialog. Save/restart: exercised, install survived, level **C3**.

The lines that were in force (read out of the guest's own `c/WINDOWS/SYSTEM.INI` in the
changes ZIP, 2,591 B — *proved applied*, not assumed):

```
[boot]      drivers=mmsystem.dll mmtask.tsk msmixmgr.dll
[drivers]   timer=timer.drv midimapper=midimap.drv midi=sb16fm.drv midi1=sb16snd.drv
            wave=sb16snd.drv aux=sb16snd.drv mixer=sb16snd.drv WaveMapper=msacm.drv
            MSACM.msadpcm=msadpcm.acm MSACM.imaadpcm=imaadpcm.acm IV32=ir32.dll
            vidc.cram=msvidc.drv  (+ the VIDC.* set already shipped)
[mci]       WaveAudio=mciwave.drv Sequencer=mciseq.drv CDAudio=mcicda.drv
            AVIVideo=mciavi.drv MMMovie=mcimmp.drv
```

plus `MCICDA.DRV` (13,824 B, member-extracted from `win31-bloat.zip` the way msb-ocean
does) and the disc's own `MSADPCM.ACM`/`IMAADPCM.ACM` packed into `C:\WINDOWS\SYSTEM`,
so `[mci] CDAudio` — the one registration the stock tree advertised and could not
resolve — resolved. `mmtask.tsk` (the task MMSYSTEM needs to run MCI/wave calls in 386
enhanced mode) is present in the tree but was **not listed** on `[boot] drivers=`.
None of it changed one pixel of the dialog. Hypothesis 2 (an MCI open failing) is as
weak as it was: the disc's own Setup shipped a dangling `[mci] MMMovie` line, so the
title demonstrably tolerates one.

## 3. Two new facts, both from bytes, both invisible to an INT 21h trace

### 3a. Setup registers MSPAM through `regedit.exe`, which this guest does not have

`strings -a SETUP.EXE` (600,464 B, the repack's) ends with four triplets of
`<file>.reg` / `regedit.exe` / `open`, next to the SETUP.INF section names
`OLE2 / MediaPlayer / VSHARE / WinG / MSPAM / VfW Runtime / …`:

```
mplayer.reg   regedit.exe   open
ole2.reg      regedit.exe   open
cleanup.reg   regedit.exe   open
MSPAM.REG     regedit.exe   open
```

and `MSBSOLAR/MSPAM.REG` (10,197 B) is an OLE 2.0 registration file:
`HKEY_CLASSES_ROOT\MSPAMArena\CLSID = {CBE57160-031F-1069-9603-08002B36A446}`,
`…\InprocServer = MSPAM.dll`, `ProgID = MSPAMArena`.

Now the two halves that make this the lead suspect:

* `win31_nonshell.zip` (83 entries, listed in full this round) contains **no
  `REGEDIT.EXE`**. `win31.zip` and `win31-bloat.zip` (341 entries) neither.
* In the changes ZIP of a *completed* Kids Setup the four `.REG` files are there
  (copied to `C:\WINDOWS\SYSTEM`), and `C:\WINDOWS\REG.DAT` is **absent** — untouched.
  The base `REG.DAT` (17,164 B, `SHCC3.10`) contains no `MSPAM` string.

So Setup's four registry imports silently no-op in every one of our twelve rounds, and
`MSBSOLAR.EXE` (whose NE import table is COMPOBJ, STORAGE, OLE2, KERNEL, GDI, USER,
MSPAM) then asks OLE for the object that registration would have created. Its own
strings carry the failure in order: `GENEXE` · `SPAMINIT` · `Failed to init idle
manager!` · `Cannot initialize Time Event Manager` · `Cannot initialize MOM` ·
**`Error getting IMediaInitialization`** · `Cannot initialize Action List Manager`, and
the user-facing text of that family is the dialog we have been staring at. The trace
(README §9) fits with no tension at all: seq 394 opens `C:\WINDOWS\REG.DAT` **OK** and
nothing fails — a lookup that finds nothing is not an I/O error, which is exactly why
twelve rounds of file-level reasoning could not see it.

### 3b. Kids Setup writes WIN.INI, and our boot batch deletes it every time

The guest's own `c/WINDOWS/WIN.INI` (4,309 B) versus the `c/iniback/WIN.INI` (4,018 B)
that `c:\W31APP.BAT` copies over it at *every* boot:

```
+[mci extensions] mmm=MMMovie
+[WinG] SVGA256.DRV640x480x8(0,12)v4.0.0.58-5D88-1.0.0.37=…   (a second registration)
+[Microsoft Kids Catalog]
+CatalogNum=2
+Path=D:\kidscat\
+ParentCD=Magic School Bus: Lost in the Solar System
+[drawdib] SVGA256.DRV 640x480x8(5)=1,0,0,0
```

`[Microsoft Kids Catalog] Path=` is hypothesis 3's "CD-path key written by setup" — and
it is a real write, from the disc's own Setup, that our recipe throws away before the
game ever starts. It belongs to `KIDSCAT.EXE` (the catalog shell, not the title's own
window), so it is a weaker candidate than §3a, but it is the *same class* of bug and it
is one `patches` entry away. Note the `[WinG]` line differs only in its checksum field
(`-5D88-` where our shipped tree carries `-483E-`), i.e. Setup re-registers WinG for
this display mode; `MSBSOLAR.EXE` is a WinG client.

## 4. Next round, in the order that is now cheapest

1. **Get the four `.REG` files into `REG.DAT`.** No `regedit.exe` in any donor we
   carry, so either (a) find a redistributable Win 3.x `REGEDIT.EXE` and pack it like
   `MCICDA.DRV`, or (b) stage the merged `REG.DAT` as a member. Decisive and cheap to
   *check* either way: after Setup, is `C:\WINDOWS\REG.DAT` in the changes ZIP?
2. Put `[Microsoft Kids Catalog]` (+ `mmm=MMMovie`, + the `[drawdib]`/second `[WinG]`
   line) into `c/INIBACK/WIN.INI` via `patches`, so Setup's own writes survive the boot
   restore. Independent of 1; also fixes a class of bug for the other Kids titles.
3. If both fail: raise `T_NREC`/`T_NFAIL` in `spikes/solar-trace/trace.inc` (README §9
   says the failure ring wrapped) and add an **INT 2Fh/14xx + `LoadLibrary`** watch —
   this round says the missing thing is a registry lookup and a module load, both of
   which an INT 21h open-tracer cannot see.

## 5. Repro

```bash
cd ~/dev/the-pc-in-the-living-room
pnpm exec vite build && node server/serve.mjs --port 8762 --dir dist &
node spikes/win31/app-play.mjs --game msb-solar-system --phase install \
  --base http://localhost:8762 --shots docs/screenshots/msb-solar-system \
  --profile /home/david/.cache/rl-work/solar-wavedrv/p-solar
node spikes/win31/app-play.mjs --game msb-solar-system --phase play --steps …/steps-setup.json …
node spikes/win31/app-play.mjs --game msb-solar-system --phase restart --steps …/steps-restart.json …
```

The two steps files live in `~/.cache/rl-work/solar-wavedrv/` with the profile
(528 MB, disposable). The guest-INI dumps this round read out of OPFS are in
`~/.cache/rl-work/solar-wavedrv/work/` (`guest-WINDOWS-SYSTEM.INI`,
`bundle-INIBACK-SYSTEM.INI`); the disc's own Setup-written INI is reproduced in §1 and
in `disc/` of that work dir. Static reads used `spikes/win31-vfw/lib.mjs` (`neParse`,
`szddDecode`) plus `strings` on the local `~/retro-media/msb-solar-system/SOLARSYS.zip`
— no new downloads beyond the 9 MB `win31-bloat.zip` this recipe would have shared with
msb-ocean, and that fetch is now reverted too.
