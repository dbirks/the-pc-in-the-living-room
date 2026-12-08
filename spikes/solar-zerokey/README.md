# solar-zerokey — Setup's WIN.INI writes survive the boot; the cold launch now walks into the classroom with ZERO keys and no display test

Task: make what Kids Setup writes to `WIN.INI` survive `c:\W31APP.BAT`'s every-boot
`copy c:\iniback\*.* c:\windows\`, and see whether tile → **Keep going** lands in the game hands-free.

**Answer: shipped, and better than the round's own hypothesis predicted.** A full browser-process restart →
tile → Keep going stands the child at **the classroom board 84 s later with nothing pressed and no display
test at all** (`343-zero-80`: 99 colours, mean 49.8, 121,032 B — the picture the last round only reached by
pressing Enter twice), idling 1.15–2.36 % over the next 30 s against the ~25 % a card press moves, and by
155 s the title's own opening has walked into the full-screen room with Ms Frizzle (`345-zero-150`: 95
colours, mean 159.1, 186,071 B, 96.61 %; the last round's hand-pressed `245` was 186,122 B). Warm — Home →
tile → Keep going in the same process — is the same 84 s (`353-warm-80`). Level **C4 → C5**.

## 1. The recipe change (`build.patches` on `c/INIBACK/WIN.INI`, msb-solar-system only)

`patches` apply to the packed bundle, so a key written here is exactly what the every-boot restore copies
back — that, not a post-Setup copy, is the mechanism the boot batch leaves available. The block carried one
line (`[mci extensions] avi=AVIVideo`); it now carries every write this disc's Setup makes to
`C:\WINDOWS\WIN.INI`, byte for byte out of the guest's own file:

```
[mci extensions]         mmm=MMMovie
[Microsoft Kids Catalog] CatalogNum=2 / Path=D:\kidscat\ / ParentCD=Magic School Bus: Lost in the Solar System
[WinG]                   SVGA256.DRV640x480x8(0,12)v4.0.0.58-5D88-1.0.0.37=HCHG…DDFF1F   ← the display test's gate
[drawdib]                SVGA256.DRV 640x480x8(5)=15,0,0,0
```

`winini.test.ts` (this directory) runs the app's own `applyIniPatches` over the real `iniback/WIN.INI` member
of `~/retro-media/_research/win31_nonshell.zip` (sha1 `28a5a7af…`, the recipe's `os` source) and asserts each
line lands in its own section, CRLF, interleaved rather than replacing:
`pnpm exec vitest run --config ~/.cache/rl-work/solar-zerokey/vitest.config.ts` → 2 passed. It is outside
`pnpm test`'s include (tests/unit, tests/security) and skips its second case where `~/retro-media` is absent.

## 2. The lines persist — read out of the changes ZIP after a full restart

`node spikes/solar-zerokey/changes.mjs --profile ~/.cache/rl-work/solar-zerokey/p-solar --want win.ini`, third
install, after Kids Setup + Home + a cold process restart + a played session: `c/WINDOWS/WIN.INI` **4,310 B**
carrying `mmm=MMMovie`, `CatalogNum=2`, `Path=D:\kidscat\`, `ParentCD=Magic School Bus: Lost in the Solar
System`, the `-5D88-` `[WinG]` line and `[drawdib] …=15,0,0,0`. Install 1 (four writes, no `[WinG]`) read back
**4,309 B** with its four lines, so persistence never varied between installs — only the dialog did.
`c/WINDOWS/REG.DAT` is still 20,951 B, and the installed tree is still the same 56 entries (§4).

`SYSTEM.INI` is restored the same way and Setup's own additions to it (the `[386Enh] device=` reorder,
`[mci] AVIVideo/MMMovie`, `[drivers] VIDC.*/IV32/vidc.cram/WaveMapper/MSACM.*`, `[Userinstallable.drivers]`;
guest 2,580 B vs the tree's 2,228 B) are still erased every boot. Left alone deliberately: `spikes/solar-wavedrv`
shipped that whole set, proved it applied by reading the guest's `SYSTEM.INI` back, and the title did not care.

## 3. Three installs, and the gate found by subtraction

| install | WIN.INI patch | Kids Setup ends on | cold restart, zero keys | tap → classroom |
| --- | --- | --- | --- | --- |
| 1 | four writes, `[drawdib]=1,0,0,0` | display test (`283`: 19 colours / 29,483 B) | classroom, no keys, **test ran** (`290` at 20 %) | ~185 s (`294`) |
| 2 | the same, `[drawdib]=15,0,0,0` | display test (`303`: 19 colours / 25,043 B) | classroom, no keys, test again (`311` at 37 %); warm `325` | ~155 s / ~156 s |
| 3 | **+ the `[WinG] -5D88-` line** | **Program Manager** (`333`/`334`: 12 colours, mean 223.9, 9,639 B, changed 0 %) | classroom, no keys, **no test** (`340` is already 72 colours at 24 s); warm `353` | **84 s / 84 s** |

So `spikes/solar-regedit/README.md §7`'s pointer was wrong and worth recording as such: **`[drawdib]` is not the
gate** — installs 1 and 2 differ only in that value, `1,0,0,0` (what Setup writes, `solar-wavedrv §3b`) versus
`15,0,0,0` (what a finished test leaves, read out of the guest at 4,361 B), and both re-tested. Both installs
nevertheless closed the *other* half of §7 — the quit back to Program Manager — because the restore stopped
eating `[Microsoft Kids Catalog] Path=` and `mmm=MMMovie`, so installs 1–2 already needed no keys, only patience.

The gate is the **second `[WinG]` registration**. `MSBSOLAR/SETUP/PROFDISP.EXE` ("Profile DIB display",
4,352 B, on the disc) profiles WinG for the running driver/mode and records it under a key whose checksum
names the `WINGDIB.DRV` **this recipe ships** (`-5D88-`), not the stock tree's (`-483E-`); `MSPAM.DLL`'s own
strings name `NoWinG` and `WinGRecommendDIBFormat`. Restore that registration and the title treats the display
as already profiled — Setup's own test stops too. The blob is the guest's recorded value; one guest, one
`SVGA256.DRV` at 640x480x8, so it is machine-independent inside this product. It drifts one token between
sessions (`…FDFF`DDFF…` post-Setup vs `…FDFF`FDFF…` post-restart, both read out of the guest), so re-measure
it if the shipped WinG set ever changes. No disc binary contains the literal string `drawdib` (`MSBSOLAR.EXE`
ships compressed as `.EX_`, so that scan cannot see inside it) — `[drawdib]` is written by the game, and read
by nothing that gates the test.

Input still answers on the launched board: press **EARTH** at guest (412,146) 105 s into that same cold boot →
`361-earth-20` 30.83 % (the black transition frame) → `362-earth-60` 97.38 %, the full-screen room, 186,299 B.

## 4. No save, no progress file (KB Q140768, executed)

The changes ZIP read after Kids Setup, and the read after a cold restart + a played session + Home: **56
entries both times, none added, none removed, and not one size difference under `c/MSKIDS`** — `MSBSOLAR.INI`
1,254 B, `MSBSOLAR.TDF` 1,024,000 B, the `.MDF/.CMF` media all unmoved. The only files that ever move across a
session are the three the boot restores (`CONTROL.INI`, `SYSTEM.INI`, `WIN.INI`). `c/MSKIDS/USERS/` and
`c/MSKIDS/SHARED/USERS/`, which Setup creates, stay empty directories. So the title writes nothing as it plays:
`saves: 'none'` stands and the app's Home → OPFS round trip is this game's entire persistence.

## 5. Repro

```bash
cd ~/dev/the-pc-in-the-living-room
pnpm exec vite build && node server/serve.mjs --port 8767 --dir dist &      # pid in ~/.cache/rl-work/solar-zerokey/serve.pid
P=~/.cache/rl-work/solar-zerokey/p-solar; L=~/.cache/rl-work/solar-zerokey
node spikes/win31/app-play.mjs --game msb-solar-system --phase install --base http://localhost:8767 \
  --shots docs/screenshots/msb-solar-system --profile $P                    # --fresh semantics: wipes $P
node spikes/win31/app-play.mjs --game msb-solar-system --phase play --steps spikes/solar-zerokey/steps-setup3.json …
node spikes/solar-zerokey/app-timed.mjs --game msb-solar-system --phase restart --steps spikes/solar-zerokey/steps-zero3.json …
node spikes/solar-zerokey/app-timed.mjs --game msb-solar-system --phase warm --steps spikes/solar-zerokey/steps-warm3.json …
node spikes/solar-zerokey/changes.mjs --profile $P --want win.ini --work …/work4
```

`app-timed.mjs` is `spikes/win31/app-play.mjs` plus the one thing this task needed: every shot line carries
**seconds since the Keep going click** (`shot 343-zero-80@84s`), which is the number a parent waits, and
`--phase warm` does Home → tile → Keep going inside one browser process. Kids Setup was crossed unchanged on
all three installs (Next, Next at 467,378, Done at 169,385). Two of five cold boots died on this box's known
`RuntimeError: unreachable` / `null function` wasm flake (black canvas, no shot); the retries booted — the same
rate every prior round recorded. Audio unverified (headless Chromium).

## 6. What C5 does and does not cover

C5 = save/restart verified, and that is now measured end to end: the browser **process** closed and reopened,
the tile offered Keep going, the installed tree and the written hive came back out of OPFS, and the launch
reached gameplay hands-free. The title has no save system, so "save" means exactly that round trip. Not
claimed: an activity played through to its end (the board answered the EARTH press and the room opened; what
happened inside it was not walked through), and audio.
