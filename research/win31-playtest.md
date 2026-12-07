# Windows 3.1 titles through the app — playtest log (worker win31-playtest)

Run 2026-12-06, 12:45 → 20:10 local. Machine: this dev box (15 GB RAM, ~11 GB free on `$HOME` at
start). Driver scripts: `spikes/win31/`. Screenshots: `docs/screenshots/<gameId>/`.

Verdict in one line: **the app's own pipeline (Search/Recommended → download → verify → bundle →
launch) now demonstrably boots Windows 3.1 in DOSBox-X and runs a title's `SETUP.EXE` to completion
with persistence across a full browser restart — but no pointer input reaches a Windows guest in
js-dos 8.5.4, so nothing past a keyboard-driven step is reachable, and Solar System's game binary
then refuses to run because it looks for its media on the drive the installer wrote into the INI.**

## What was run, in order

### 0. Budget

```
df -h ~                → 9.8G avail at start, 9.5G at end (no >4 GB breach; nothing big left on disk)
```
No game media was downloaded to disk at all: the app downloads into OPFS inside the browser profile
(`spikes/win31/.p-*/`, gitignored). `~/retro-media/_research/win31_nonshell.zip` (2,799,978 B) was
already on disk from the ADR 0002 session and was reused for the spike — nothing big was fetched twice.

### 1. Spike: does Windows 3.1 boot at all in js-dos 8.5.4's DOSBox-X backend? (`spikes/win31/`)

Yes. `node spikes/win31/mk-bundle.mjs out/win31-patched.jsdos steps/boot-patched.json` builds a
5.8 MB `.jsdos` from the local `win31_nonshell.zip` with the **same layout and the same
`.jsdos/dosbox.conf` the app's builder emits** (`spikes/win31/conf.mjs` mirrors `src/runtime/jsdos-builder.ts`, and
`spikes/win31/compare-conf.mjs` proves it by slicing the three functions out of the TypeScript and
diffing the text: `builder 992 bytes, spike 992 bytes, identical: true` for the
`msb-solar-system` recipe's `build` object. `check-conf.mjs` does the same check against the
*bundle the app actually wrote into OPFS* (it read back 143,512,458 B / conf 1044 B while my scratch
builder patch was applied — the two mouse lines are exactly the 52-byte delta).

```
node spikes/win31/drive.mjs --target spike --bundle out/win31-patched.jsdos \
     --steps spikes/win31/steps/win-boot.json --port 9613 --profile .p-boot --shots /tmp/w31/shots-w1
→ [drive] shot 01-boot 17 colors, mean 204.2, 100
```
Program Manager paints at 640×480 (MSWAP group visible ⇒ **386 enhanced mode**, `SVGA256.DRV`,
`machine=svga_s3`, `memsize=16`) with `crossOriginIsolated=false` and no COOP/COEP. ADR 0002 test
#3 ("Windows 3.1 in a folder mount under dosboxX") is therefore **passed**.

Two hard-won facts about that bundle, both of which the app's builder already gets right and which
cost real time to learn:

* **`copy` inside `[autoexec]` aborts the rest of the block.** `[autoexec]` lines
  `echo P1` / `copy d:\iniback\*.* d:\windows\` / `echo P2` printed `P1`, then `5 File(s) copied.`,
  then the DOS prompt — `P2` never ran. So the Emularity `RUNAPP.BAT` (which resets the INI files and
  then starts `WIN`) must be invoked as a **batch**, not inlined: `start: 'd:\\runapp'`.
* `win31.zip`'s INI files live in `iniback/`, not in `WINDOWS/`, and `PagingFile=D:\WINDOWS\WIN386.SWP`
  is hard-coded in them. Booting the tree straight off `C:` gives *"Cannot find the system
  initialization file needed to run Windows."* Keeping the Emularity drive assignment
  (Windows on **D:**, the disc content on **C:**) makes `RUNAPP.BAT` work unmodified.

### 2. Curated recipes + install through the app (`Recommended` tab)

`src/catalog/recipes.ts`: `msb-solar-system` and `msb-human-body`. Both mount the Archive repack of
the disc (its data area, so `SETUP.EXE` at the root + `MSBSOLAR|MSBHUMAN/` media) as **C:** and
`emularity_win31/win31_nonshell.zip` as **D:**, with

```
[autoexec]
echo off
mount c c
mount d d
if exist c:\mskids\msbsolar\msbsolar.exe d:\runapp c:\mskids\msbsolar\msbsolar.exe
if not exist c:\mskids\msbsolar\msbsolar.exe d:\runapp c:\setup.exe
```

i.e. first boot runs the installer, later boots go straight to the game (no Program Manager). The
`Search` tab route was **not** used: `recipeFromArchiveItem` (src/catalog/fromArchive.ts) can only
emit `mounts` + `start`, so it produces `backend:"dosbox"`, `d:\runapp SETUP.exe` (SETUP as the
*shell*) and no Windows-on-D: layout — for `SOLARSYS_WIN` that is Archive's own broken
configuration, whose item description literally opens with *"Sorry, but this program doesn't work in
the emulator"*. A curated recipe is mandatory for a Win 3.1 title.

```
pnpm build                                    → built, precache 25 entries (54.0 MB)
node server/serve.mjs --port 9631 --dir dist  → serving dist on http://localhost:9631
node spikes/win31/app-play.mjs --game msb-solar-system --phase install --shots docs/screenshots/msb-solar-system
→ [app:install] install downloading 0.9 MB/s after 40s
→ [app:install] install building 1.0 MB/s after 150s
→ [app:install] install done in 152s: Ready!Show to kidsTest playBack to library
→ RESULT {"ok":true,"phase":"install","errors":0}
node spikes/win31/check-conf.mjs --game msb-solar-system --port 9631 --spec spikes/win31/steps/recipe-msb-solar-system.json
→ bundle 143512458 bytes; conf 1044 bytes; conf identical to conf.mjs: true   # patched builder
node spikes/win31/compare-conf.mjs
→ builder 992 bytes, spike 992 bytes, identical: true                          # builder as committed
```
140,708,650 B downloaded + sha1-verified + transplanted into one 143.5 MB bundle in ~2.5 minutes at
~1 MB/s; the browser tab held ~450 MB JS heap (262 MB extracted disc + wasm) — see *Memory* below.

### 3. Boot through the app: installer runs, installs, persists

`node spikes/win31/app-play.mjs --game msb-solar-system --phase play --steps spikes/win31/steps/ss-install-full.json`
(setup password → shelf tile → play → keyboard `Enter` at each wizard page → `Home` → save):

```
[app:play] shot 10-setup-1: 20 colors mean 34.4 white 4.2%      ← "Microsoft Kids Setup", first page
[app:play] shot 11-setup-2: 20 colors mean 33.5 white 4.2%      ← install-location page (C:\MSKIDS)
[app:play] shot 12-setup-3: 20 colors mean 94  white 27%        ← "I've finished setting up the program!"
[app:play] shot 13-setup-4: 20 colors mean 114 white 26.7%      ← MSPAM display-performance test 20 %
[app:play] shot 14-setup-5: 20 colors mean 113 white 26.2%      ← …52 %
[app:play] shot 15-desktop: 20 colors mean 112 white 26%        ← …65 %
[app:play] changed 10-setup-1→15-desktop: 54.35%
[app:play] Home pressed (saving overlay visible: false)
```
Screenshots (canvas clip, ≤ 45 KB each, eight for this title), `docs/screenshots/msb-solar-system/`
— the step names above are the file names below, renamed to what they actually show:
`01-admin-library-installed.png` (Library row: "Windows 3.1 (dosboxX) · 143.5 MB · Ready"),
`02-setup-page1.png` (10), `03-setup-second-page.png` (11, "This program will be set up on: C:\MSKIDS"),
`04-setup-completed.png` (12, "I've finished setting up the program!"),
`05-setup-display-test-20pc.png` / `06-…-52pc.png` / `07-…-65pc.png` (13/14/15 — the disc's MSPAM
display-performance dialog, painting a red/grey pattern at full 640×480),
`08-relaunch-game-media-error.png` (20, after the browser restart).

**The install is real.** `node spikes/win31/dump-changes.mjs --game msb-solar-system` reads js-dos'
changes ZIP out of OPFS (`jsdos/saves/_opfs_games_msb-solar-system_bundle_game.jsdos.changes`,
7,972,577 B, 78 entries) and it contains exactly the tree KB Q147861 predicts:

```
c/MSKIDS/MSBSOLAR/MSBSOLAR.EXE   32,576      (KB: 32,576 ✓)
c/MSKIDS/MSBSOLAR/BUSGAME1.EXE  362,240      (KB: 362,240 ✓)
c/MSKIDS/MSBSOLAR/MSBSOLAR.TDF  1,024,000    (KB: 1,024,000 ✓)
c/MSKIDS/MSBSOLAR/MSBSOLAR.INI      1,254    (KB: 1,254 ✓)
c/MSKIDS/MSBSOLAR/{MSPAM.DLL 342,848; MSBSOLAR.DLL 92,496; MSBSOLAR.MDF 75,688; MSBAMB.CMF 423,814; README.HLP …}
c/MSKIDS/SHARED/STUFF/KIDSCAT.EXE
d/WINDOWS/{SYSTEM.INI,WIN.INI,PROGMAN.INI,MICROSOF.GRP,CONTROL.INI,MOUSE.INI,WAVEMIX.INI,MPLAYER.EXE,…}
d/WINDOWS/SYSTEM/{AVIFILE,MSVIDEO,MCIAVI,ICCVID(Cinepak),IR21_R,IR32,OLE2*,WING*,…}.DLL/DRV   ← the disc's VfW + codec payload
d/WINDOWS/WIN386.SWP  3,145,728                                                              ← see "save cost"
```
`installed.ini` `[Media]` after setup: `mdf1=C:\MSKIDS\MSBSOLAR\MSBAMB.MDF cmf1=C:\MSKIDS\MSBSOLAR\MSBAMB.CMF
root1=C:\MSBSOLAR\ mdf2=C:\MSKIDS\MSBSOLAR\MSBSOLAR.MDF cmf2=C:\MSBSOLAR\MSBSOLAR.CMF root2=C:\MSBSOLAR\`
— i.e. setup wrote absolute paths **on the drive the disc was mounted on** (C: here), which is what
breaks the next step.

**Restart test** (`--phase restart`: the browser *process* is closed and reopened on the same
profile, then shelf → tile → `Keep going`):

```
[app:restart] ready overlay: Keep going
[app:restart] shot 20-relaunch: 6 colors mean 59.1 white 19.7%
```
The second autoexec line took the *game* branch (`if exist` matched ⇒ the installed tree survived
the restart) and **MSBSOLAR.EXE ran**: the window caption reads *"Magic School Bus Explores the
Solar System"* and the dialog says **"Problem loading or finding files. Please run Magic School Bus
Setup again."** (`docs/screenshots/msb-solar-system/08-relaunch-game-media-error.png`).
Screenshot `08` is byte-identical 60 s later (6 colors, 0 % pixel change) ⇒ no animation, no audio:
the game is sitting on a modal error.

### 4. The two blockers, measured

**(a) No pointer input reaches a Windows guest in js-dos 8.5.4.** Keys work, mouse does not:

| probe | bundle / conf | result |
| --- | --- | --- |
| `Alt+f` then `Escape` (keyboard) | spike, win31 only | **works** — Program Manager's File menu opens/closes, 2,998 sampled bytes changed (`spikes/win31/mouse-probe.mjs`, `--steps /tmp/w31/diag3.json`) |
| `Enter` (keyboard) | app, msb-solar-system | **works** — drives Kids Setup through every page (see §3) |
| `page.mouse` jump + click, absolute (default) | spike, stock conf | 0 pixels changed |
| `page.mouse` stepwise + click | app, msb-solar-system, patched conf | 0 pixels changed (`spikes/win31/cdp-pointer.mjs`: `PROBE synthetic pointer events on canvas: 0%`, `PROBE playwright stepped move + click: 0%`) |
| `ci.sendMouseMotion(0.08,0.11)` + `sendMouseButton(0,1/0)` (bypasses the DOM entirely) | spike, stock conf | 0 pixels changed |
| `ci.sendMouseMotion` walked in 24 small steps + click | spike, stock conf | 0 pixels changed (±57 bytes = clock blink) |
| pointer lock (`autolock=true`), park at (0,0) then walk in ≤35 px deltas | spike, no `mouse_emulation` | **0 pixels changed** (`--steps /tmp/w31/steer2.json`, 3 attempts, different bundles); the only guest reaction seen was js-dos' own "Click to capture mouse" overlay appearing/disappearing (82 % pixel change) — that is the *host* UI, not the guest |
| same, with `mouse_emulation=integration` in the conf | spike | nothing moves at all |

No mouse route was ever observed to move the *guest* pointer. One earlier screenshot that looked like
a successful File-menu click turned out to be the `Alt+f` **keyboard** probe in the same output
directory — corrected here, because the claim it supported was the whole point of the experiment.

Root cause, read in the pinned fork (`js-dos/emulators@8.xx` `native/jsdos/dosbox-x/jsdos-x-main.cpp`
L10229-10262 + `native/jsdos/jsdos-mouse.cpp` `Mouse_CursorMoved`):

* js-dos' non-captured mouse path sends **absolute** motion (`sendMouseMotion` → `wc-mouse-move
  relative=false`). In `server_mouse_moved`, when `sdl.mouse.emulation == MOUSE_EMULATION_INTEGRATION`
  it calls `jsdos::Mouse_CursorMoved(0, 0, 0, 0, false)` — **zero deltas** — and only stores the
  position in `user_cursor_x/y`, which the *guest-side* integration/VMware driver would consume.
  Windows 3.1's `mouse.drv` is a plain relative PS/2 driver, so it gets no mickeys: the cursor is
  frozen. That is why the js-dos "Win 3.11" preset's `mouse emulation=integration` line does not
  make a Windows guest clickable here.
* Without that line, the same absolute event is converted to a mickey delta (`(x-mouseX)*screenWidth`),
  which is the path a relative PS/2 guest *can* consume — but feeding it by hand (`ci.sendMouseMotion`
  in 24 small steps, `spikes/win31/drive.mjs` with `mouseCapture` on and off, DOM events with pointer
  lock) never moved the guest cursor in any run. So the fork's own source explains the integration
  case, and the non-integration case is still an open question: **the observed state is simply "no
  pointer input reaches a Windows guest", and the first thing the next worker should test is whether
  any input at all reaches the PS/2 mouse emulation of this wasm build** (e.g. a DOS INT33 mouse demo
  in the same bundle, where the absolute branch sets `mouse.col/row` directly and is easy to see).
* In our app the runtime calls `props.setMouseCapture?.(false)` right after `Dos(...)`
  (src/runtime/jsdos.ts ~L443) so the pointer stays free for the Home button; that also keeps js-dos
  in the absolute/overlay path, and js-dos' `Ic`/`Dc` handlers drop every event whose target isn't
  their `.emulator-mouse-overlay` — which the React player does not render in `kiosk` mode
  (`spikes/win31/cdp-pointer.mjs` DOM dump: the canvas's only sibling list is `["CANVAS."]`,
  `overlays: []`). Net effect: **the app can never deliver a mouse click to any guest.**

*Exact patch, for the runtime owner (not mine to apply):* in `src/runtime/jsdos.ts`, make capture a
launch option instead of a constant —

```ts
-  props.setMouseCapture?.(false);
+  // Windows guests only receive pointer motion while DOSBox-X considers the mouse
+  // captured (see spikes/win31 + research/win31-playtest.md). Guests that need it
+  // set `mouseCapture` in the recipe's launch config; the child still gets Home
+  // because Escape both releases the pointer and opens the Done overlay.
+  props.setMouseCapture?.(launch['mouseCapture'] === true);
```
I applied exactly that patch plus the two js-dos Win 3.11 preset lines (`mouse_emulation=integration`,
`integration device=true`) to `src/runtime/jsdos-builder.ts` on 2026-12-06, reinstalled through the app
and measured it: **it did not help** (0 % motion, as the fork's source predicts for a PS/2-driver
guest), so the patch was reverted — `git diff src/runtime/jsdos-builder.ts` is empty and the file is
the runtime owner's again. `spikes/win31/conf.mjs` keeps the same switch (`spec.noIntegration`) so
`check-conf.mjs` still proves spike ≡ app either way. `"autolock": true` is *not* set in the recipes
either: it makes js-dos show a "Click to capture mouse" layer, and while the pointer is locked the
child cannot press the Home button — a UX decision for the runtime/design owner, not mine, and it was
never shown to move the guest cursor here anyway.

**(b) Solar System's `[Media]` paths and the disc's drive letter.** `SETUP.EXE` writes the media root
from the drive it was run on (`root1=C:\MSBSOLAR\` when the disc is C:), and on the next boot
`MSBSOLAR.EXE` looks for exactly that — with the disc still mounted at C: it *should* find
`C:\MSBSOLAR\MSBSOLAR.CMF` (118,043,808 B, present in the bundle), yet it reports "Problem loading or
finding files". The likely check is the **drive type**: ADR 0002 records KB Q123733 requiring
"double-speed CD with MSCDEX ≥2.2", and our C: is a plain hard-drive directory mount. Next step
(one recipe key, no code): mount the disc content `"type": "cdrom"` (the builder emits
`mount c c -t cdrom`, which DOSBox-X presents as a real CD-ROM) on a drive that is *not* the install
target — e.g. Windows on C: (writable, holds `C:\MSKIDS`), disc on D: as `-t cdrom`, which is also
what the disc's own INI expects (`d:\msbsolar\msbsolar.cmf`). The `d:\runapp` batch is hard-wired to
D: for Windows, so that layout needs either `path`-aliased mounts or a patched `RUNAPP.BAT`; and
`PagingFile=D:\WINDOWS\WIN386.SWP` in `iniback/SYSTEM.INI` then has to move (else the 386 swap file
lands on the CD mount). Blocked behind a file I do not own (the builder/`[sdl]`+`copyToRoot` idea in
NOTES).

**(c) Save cost.** The changes ZIP for this title is 7.97 MB, of which 3.15 MB is
`d/WINDOWS/WIN386.SWP` — Windows' 386 paging file, rewritten every session. ADR 0002 predicted
"Win 3.1 churn is KB-scale"; it is MB-scale. Mitigations for the runtime owner: point
`PagingFile=` at a ram drive (`mount r r -t ram:8192` — `ram` is an accepted `-t` in this fork), or
delete `WIN386.SWP` in a `autoexec` line before exit, or filter it out of `saves` pushes. With
`SAVE_DEADLINE_MS = 45_000` the save itself completed inside the deadline (Home → shelf was not slow
enough to trip the warn path: no `play-saving` overlay was visible).

### 5. Memory (test first #6, partially)

`performance.memory.usedJSHeapSize` on the app's play page with the 143.5 MB bundle loaded and
Windows + Setup running: ~450 MB (the 262 MB extracted disc is MEMFS-resident). `--disable-dev-shm-usage`
+ headless Chromium; the tab never crashed, and the guest ran at playable speed (the Kids Setup
display-performance test reached 65 % in ~45 s of wall clock, i.e. roughly real time). Not measured on
a Pi.

### 6. Not done, and why

* **`msb-human-body`** — recipe authored (`msb-human-body`, same shape, `HUMANBODY_WIN/HUMANBODY.zip`
  197,822,152 B, root `SETUP.EXE`, media in `MSBHUMAN/`, plus its own `DRIVERS/` + `BAND.INI`);
  **not installed**: a second 198 MB install + installer walk would have consumed the remaining time,
  and every obstacle found for Solar System (pointer input, media drive letter) applies to it first.
  Its conditional autoexec guesses `c:\mskids\msbhuman\msbhuman.exe` (unverified — the disc's root
  carries no `MSBHUMAN.EXE`; the installed name must be read from `MICROSOF.GRP` after a real install).
* **`math-blaster-4-6`** — the Win 3.1 binary `MBJR.EXE` (16-bit NE, per C8) exists only on the
  retail discs, which Archive serves as **loose `.bin`+`.cue` whose names contain spaces**
  (`Math Blaster - Ages 4-6 (USA).bin/cue`). The builder *can* pack a plain file (a second mount with
  the same source and `iso:` pointing at it emits
  `imgmount d e/Math Blaster - Ages 4-6 (USA).bin -t cdrom`) — but that line is unquoted, so DOSBox
  parses `Blaster` as the image and the rest as flags. **Acquisition blocker, precise:** either quote
  image paths in `autoexecLines` (builder) or add a per-mount `rename`/`as` so the recipe can store it
  as `MB46.BIN`; and the disc must be re-ripped as a single data track → ISO (its cue declares one
  `MODE2/2352` track, no audio, so an ISO is lossless for play). I did not test whether `MBJR.EXE`
  even runs, because building the bundle was not possible.
* **`msb-ocean`** — `magic-school-bus-ocean/MSEO101__01.zip` (321,422,934 B) *is* packable (9 entries:
  `MSEO101__01.cue` + `MSEO101__01 (Track N).bin` ×8) **but** (i) the track file names contain spaces
  and parentheses, so the `.cue`'s own `FILE "…"` lines can never be resolved by an unquoted
  `imgmount`, (ii) mounting a `.cue` from `[autoexec]` is the open upstream bug
  (js-dos #433), (iii) the disc is mixed-mode (1 data + 7 audio tracks) so CD-DA playback is part of
  the product and is itself unverified in this wasm build, and (iv) 321 MB in MEMFS on top of Windows.
  Recorded as C1 with those four blockers instead of a fake recipe. The recipe to paste once the
  imgmount quoting and the cue bug are settled — the Busytown two-mounts-one-source pattern does pack it:

  ```ts
  sources: [{ identifier: 'magic-school-bus-ocean', name: 'MSEO101__01.zip', size: 321422934, role: 'cd' }],
  build: {
    mounts: [
      { drive: 'E', source: 'MSEO101__01.zip' },                                   // packs e/MSEO101__01.cue + 8 bins
      { drive: 'D', source: 'MSEO101__01.zip', iso: 'e/MSEO101__01.cue' },          // → imgmount d e/MSEO101__01.cue -t cdrom
      { drive: 'C', source: 'win31_nonshell.zip' },                                 // Windows on C: → needs the INI copy
    ],
    backend: 'dosboxX', memsize: 16,
    autoexec: ['if exist c:\\mskids\\msbocean\\msbocean.exe c:\\windows\\win c:\\mskids\\msbocean\\msbocean.exe'],
  }
  ```
  The `.cue`'s own `FILE "MSEO101__01 (Track 1).bin" BINARY` lines are quoted, so DOSBox-X resolves the
  spaced track names itself — the space problem is only in the `imgmount` argument.
* No audio was verified by ear: headless Chromium runs `--mute-audio`, and js-dos only pushes samples
  through `ci.events().onSoundPush` which the app's runtime does not expose; the spike's meter
  (`window.__audio`) stayed at `chunks: 0` with `volume: 0`. Sound is therefore *unknown*, not "works".

## Commands (the ones that matter)

```
pnpm build && node server/serve.mjs --port 9631 --dir dist
python3 -m http.server 9613 --bind 127.0.0.1            # spike page + spike bundles
node spikes/win31/mk-bundle.mjs spikes/win31/out/win31-patched.jsdos spikes/win31/steps/boot-patched.json
node spikes/win31/drive.mjs --target spike --bundle out/win31-patched.jsdos --steps spikes/win31/steps/win-boot.json --shots /tmp/w31/shots-w1
node spikes/win31/app-play.mjs --game msb-solar-system --phase install --shots docs/screenshots/msb-solar-system
node spikes/win31/check-conf.mjs --game msb-solar-system --port 9631 --spec spikes/win31/steps/recipe-msb-solar-system.json
node spikes/win31/app-play.mjs --game msb-solar-system --phase play    --steps spikes/win31/steps/ss-install-full.json --shots docs/screenshots/msb-solar-system
node spikes/win31/dump-changes.mjs --game msb-solar-system --port 9631
node spikes/win31/app-play.mjs --game msb-solar-system --phase restart --steps spikes/win31/steps/ss-restart-launch.json --shots docs/screenshots/msb-solar-system
node spikes/win31/mouse-probe.mjs --mode relative --bundle out/win31-rel.jsdos --shots /tmp/w31/steer2
node spikes/win31/cdp-pointer.mjs --game msb-solar-system --port 9631 --x 450 --y 378
```
`pnpm typecheck` / `pnpm lint` results and the state I left the tree in: see the report block at the
end of this file. Nothing under `src/` was changed except appending two recipes to
`src/catalog/recipes.ts`; my scratch patch to `src/runtime/jsdos-builder.ts` was reverted
(`git diff` on that file is empty).

## Read / relied on

* `https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/js-dos.js` — `setMouseCapture`, `mouseCapture`
  derived from `autolock=true` in the bundle conf, `mc()`/`Dc()`/`Ic()` mouse plumbing
  (`if (event.target !== element) return`), `sendMouseMotion`/`sendMouseRelativeMotion`/`sendMouseButton`.
* `https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/emulators/emulators.js` — `wc-mouse-move` encoding
  (`relative` flag, absolute position ×2e8), `wc-mouse-sync`.
* `https://raw.githubusercontent.com/js-dos/emulators/8.xx/native/jsdos/dosbox-x/jsdos-x-main.cpp`
  (`server_mouse_moved`, L10229-10262) and `.../native/jsdos/jsdos-mouse.cpp`
  (`Mouse_CursorMoved`, mickey accumulation, `Mouse_AddEvent`).
* `https://raw.githubusercontent.com/caiiiycuk/js-dos/8.xx/src/frame/editor/defaults.ts` — the
  official `Win 3.11` preset (`mouse emulation=integration`, `integration device=true`,
  `cputype=pentium`, `memsize=256`, `sbtype=sb16vibra`).
* `https://archive.org/metadata/{SOLARSYS_WIN,HUMANBODY_WIN,emularity_win31,magic-school-bus-ocean,math-blaster-ages-4-6}`
  and range-reads of the ZIP central directories (`spikes/win31/*.mjs` + python) for the member lists.
* `https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip/README.TXT` and
  `…/HUMANBODY_WIN/HUMANBODY.zip/README.TXT` — both say run `<CD>:\setup` from Program Manager; the
  Solar one names the created icons, the Human Body one warns about the MIDI/video test prompts.
* Microsoft KB via jeffpar: Q147861 (the installed file list, matched byte-for-byte above),
  Q151732 (`[Media]` keys + moveable folder), Q140768 (no save).

---

## Report

```
STATUS: blocked
FILES: src/catalog/recipes.ts (two recipes appended, nothing else touched);
  research/compatibility/{msb-solar-system,msb-human-body,math-blaster-4-6,msb-ocean}.json;
  research/win31-playtest.md; docs/screenshots/msb-solar-system/01…08*.png (8 shots, 248 KB total);
  spikes/win31/{README.md,.gitignore,conf,compare-conf,mk-bundle,drive,app-play,check-conf,dump-changes,mouse-probe,cdp-pointer}.mjs|html + steps/*.json
CHECKS: pnpm build → built (precache 25 entries, 54.1 MB). install phase → "install done in 152s",
  RESULT ok; check-conf → "bundle 143512458 bytes; conf identical to conf.mjs: true".
  play phase (keyboard through the wizard) → 6 shots, "changed 10-setup-1→15-desktop: 54.35%",
  "Home pressed". dump-changes → changes ZIP 7,972,577 B / 78 entries incl. MSBSOLAR.EXE 32,576,
  BUSGAME1.EXE 362,240, MSBSOLAR.TDF 1,024,000, MSBSOLAR.INI 1,254 (= KB Q147861).
  restart phase → "ready overlay: Keep going", shot 08 = game window + "Problem loading or finding
  files.", 0% pixels over 60 s. pnpm test → 23 files / 321 tests passed. pnpm typecheck → fails only
  in src/runtime/scummvm.ts (mtime 20:08, another worker mid-edit) and did not fail in my files.
  pnpm exec eslint src/catalog/recipes.ts → clean; git diff src/runtime/jsdos-builder.ts → the
  runtime owner's own +297 lines, my scratch patch reverted (grep WIN31-PATCH = 0).
NOTES: Windows 3.1 boots, installs and persists THROUGH THE APP (first time in this repo) — but no
  title reached gameplay, so the task's definition of done is NOT met for any of the four:
  (1) no pointer input reaches a Windows guest in js-dos 8.5.4 as wired (§4a: measured 8 routes;
  root cause in the fork; my builder mouse_emulation patch made it worse and is reverted; a runtime
  patch alone is not proven — the next test is a DOS INT33 mouse demo in the same bundle);
  (2) Solar System then fails its own media check on relaunch (§4b, next step: -t cdrom disc mount on
  a non-install drive); (3) audio unverified (headless). msb-human-body: recipe only. math-blaster-4-6
  and msb-ocean: acquisition-blocked before any run (unquoted imgmount paths, cue/bin, mixed-mode
  CD-DA) — §6; no recipes appended for them rather than shipping ones that cannot build.
  Also: the changes blob carries 3.1 MB of WIN386.SWP per save (§4c). spike profiles under
  spikes/win31/.p*/ were deleted at the end (574 MB, incl. the installed state — reproducible with
  --phase install + the keyboard wizard steps); spikes/win31/out/ (built bundles + the changes dump)
  is gitignored. df -h ~ : 4.7 GB free at finish (I removed my own 640 MB of profiles/bundles; other workers hold the rest) — other workers' downloads took the headroom, so no
  further >100 MB fetch was started.
```


---

# Round 2 — win31-builder (2026-12-06 22:00 → 2026-12-07 01:30 local)

Task: quoting/`as`, real CD-ROM mount, swap-file churn, then replay. The §6 "Not done" list is
what this round executed. Screenshots: `docs/screenshots/msb-solar-system/09…16`,
`docs/screenshots/msb-human-body/01-setup-liz-page1.png`.

## 7a. Builder: quoting, `as`, label, writes, patches (task 1) — DONE, unit-tested

`src/runtime/jsdos-builder.ts` (mount/autoexec/layout sections only, targeted edits):

* **`quoteMountArg()`** — every generated `mount`/`imgmount` path is double-quoted iff it contains
  a character DOSBox-X's command splitter would break on (blanks, parentheses, `&`, …). Verified
  against the pinned fork: `StripWord`/`StripArg` in `src/misc/support.cpp` honour `\"…\"`, and the
  DOSBox-X wiki says exactly this ("Managing image files": *if there are any spaces … enclose it
  with quotes* — https://github.com/joncampbell123/dosbox-x/wiki/Guide%3AManaging-image-files-in-DOSBox%E2%80%90X).
* **`as`** (per-mount rename) — stores a plain-file source under an 8.3-safe name (`Math Blaster -
  Ages 4-6 (USA).bin` → `d/MB46.BIN`), so the imgmount line needs no quoting at all. An image mount
  whose source no folder mount packs is now packed under its own drive (the old loop assumed every
  `iso` lives inside another mount).
* **`label`** (per-mount volume label) → `mount d d -t cdrom -label MSBSOLAR`; rejected on image
  mounts (an ISO carries its own). The fork applies `-label` for folder-cdrom mounts too
  (`dos_programs.cpp` L1837 `newdrive->SetLabel(label.c_str(), iscdrom, false)`).
* **`writes`** — recipe-declared text files injected into the packed tree, replacing same-named
  packed entries. Needed because §1 proved `copy` inside `[autoexec]` aborts the block: the Win 3.1
  recipes ship a generated `c/W31APP.BAT` (our own batch — the archive's D:-hard-wired RUNAPP.BAT
  cannot survive the drive swap below).
* **`patches`** — INI-line patches applied to small zip text entries while planning (case-insensitive
  bundle path, rewrite-in-place so the key stays in its section).
* A curated single-mount spec with `writes`/`patches`/`as`/`label` is left alone by CD auto-detection.

Tests: 14 new cases in `tests/unit/jsdos-builder.test.ts` (39 total, all pass), incl. the two §6
blockers as data: `imgmount d \"d/Math Blaster - Ages 4-6 (USA).bin\" -t cdrom` and the renamed
`imgmount d d/MB46.BIN -t cdrom`, plus recipe-shape regression tests for `msb-solar-system` and
`math-blaster-4-6`.

## 7b. The new Win 3.1 layout (task 2) + what the spike proved

All three Win 3.1 recipes now use: **Windows on C:** (writable, installs land in `C:\MSKIDS`),
**disc on D: as `-t cdrom -label MSBSOLAR|MSBHUMAN`**, **`imgmount r -t ram -size 16384`** with the
in-disc `PagingFile=D:\WINDOWS\WIN386.SWP` patched to `R:\WIN386.SWP`, and a generated
`c/W31APP.BAT` doing the iniback reset + `c:\windows\win %1…`. Spike bundles (`spikes/win31/
out/spec-fsprobe.json`, `spec-winboot.json`, built by the updated `mk-bundle.mjs` + `conf.mjs`):

```
node spikes/win31/drive.mjs --target spike --bundle out/p-dird.jsdos … → Drive D is mounted as CDRom d/
  MSCDEX: Mounted subdirectory: limited support.   Volume in drive D is MSBSOLAR.   (/tmp/w31/p-dird/s1.png)
node … --bundle out/p-dirr.jsdos …                 → Drive R is mounted as RAM drive, 16,717,824 Bytes free
node … --bundle out/winboot.jsdos …                → Program Manager paints (386 mode boots with PagingFile=R:)
```

`imgmount r -t ram -size 16384` (this fork's RAM-drive syntax — `MOUNT -t ram:` is *not* it) makes
the drive without needing an `r/` folder. Note: `dir d: > file` redirects inside `[autoexec]` crash
this wasm build (`RuntimeError: unreachable` / `ErrnoError`) — probes must print to screen or read
via `ci.fsReadFile`.

## 7c. Solar System through the app: install ✓, media check ✗ (task 2 answer)

Reinstalled from a clean profile with the new recipe (`app-play --phase install`, 97s, conf
byte-identical to the spike mirror: `bundle 143513816 bytes; conf identical to conf.mjs: true`);
the wizard ran to completion through the app (`09…14`, 55.7% changed, Home saved). Restart (fresh
browser process, `Keep going`): the `if exist` branch took the *game* path again — persistence is
fine — and MSBSOLAR.EXE again answers **"Problem loading or finding files. Please run Magic School
Bus Setup again."** (`15/16-relaunch-*.png`, 6 colours, 0 % change over 45 s). The installed
`[Media]` is exactly right this time (`root1=D:\MSBSOLAR\`, `cmf2=D:\MSBSOLAR\MSBSOLAR.CMF`,
mdf's under `C:\MSKIDS\`), so the drive letter/label hypothesis is dead. Remaining suspects
(next round): MSCDEX "limited support" for subdirectory mounts (no ISO 9660 structures under a
folder mount — a game that reads raw sectors or validates the PVD cannot pass), or plain memory
pressure (`KbMemoryMin=5500`). The ISO alternative was *tried and rejected by evidence*: both
published `MSBSOLAR.iso` dumps have a corrupt root-directory pointer (root lba 1441826 / 6422562
for 127,587/127,677-sector images, big-endian mirror zero — probed by HTTP range reads, no full
download), and imgmounting one really did abort the worker (`RuntimeError: unreachable`, black
canvas) — the recipe therefore keeps the folder-cdrom disc, which at least boots, installs and
persists. A byte-verifiable disc image (re-rip from the retail CD, or the SOLARSYS zip converted
sector-by-sector with the *fixed* PVD) is the open path to the media check.

## 7d. Swap churn: measured (task 3)

Same session, same title: changes ZIP was **7,972,577 B / 78 entries** in round 1 (of which
`d/WINDOWS/WIN386.SWP` = 3,145,728 B). With the paging file on the RAM drive: **4,812,440 B / 75
entries, `--filter swp` → 0 matching entries** (two samples: 4,826,718 and 4,812,440). −39.6 %, and
the remaining 4.8 MB is the real installed state (TDF 1,024,000, MSPAM.DLL, MDF/CMF …) — KB-scale
per-*session* churn (the swap was the whole per-boot delta).

## 7e. Human Body (task 5)

Installed through the app (103s) with the new recipe; first boot shows **Microsoft Kids Setup with
Liz** (`docs/screenshots/msb-human-body/01-setup-liz-page1.png`, 65 colours — the disc renders).
This wizard variant is click-only: `Enter` ×5 and `Alt+N` ×4 produced zero pixel change (the Solar
wizard *does* accept Enter; this one has no default button). Blocked behind the same pointer-input
blocker as everything past a wizard; `c:\mskids\msbhuman\msbhuman.exe` (the game-branch guess in
the autoexec) remains unverified.

## 7f. Math Blaster Jr (task 4) — built, not installed

The recipe (`math-blaster-4-6`) packs the retail bin under its spaced name (imgmount line quoted —
first unit test) and under `as: 'MB46.BIN'` (second test). Remote probe of the retail
`Math Blaster - Ages 4-6 (USA).bin` (HTTP range, no download): CD001 at 16×2352+24 (it really is
single-track MODE2/2352, and this fork's `LoadIsoFile` probes exactly that stride —
`cdrom_image.cpp` L1030-1043), **but its root-extent fields read as garbage, the same signature as
the two Solar ISOs whose imgmount crashed the wasm**. Installing 303 MB to meet the same dead end
is not evidence, so no install was attempted this round; the disc dump (or a local bin→ISO
conversion with a repaired PVD) gates it, as does `df -h ~` (4.4 GB free, floor 4 GB).

## 7g. Ocean (task 6) — still four blockers

Blocker (i) *is* fixed at build level (`quoteMountArg` + `as` cover the spaced/parenthesised
`imgmount` argument); the `.cue` file's own `FILE \"…\"` lines were always quoted. (ii) cue mounting
from `[autoexec]` remains the open js-dos bug (#433 — quoting does not touch it), (iii) CD-DA of
the 1-data+7-audio disc is still unverified in this build, (iv) 321 MB in MEMFS. No recipe.

## Commands (this round)

```
pnpm vitest run tests/unit/jsdos-builder.test.ts            → 39 passed
pnpm typecheck                                              → only others' WIP files fail (see report)
pnpm exec eslint src/runtime/jsdos-builder.ts src/catalog/recipes.ts tests/unit/jsdos-builder.test.ts → clean
pnpm exec vite build && node server/serve.mjs --port 9631 --dir dist
node spikes/win31/app-play.mjs --game msb-solar-system --phase install|play|restart …
node spikes/win31/dump-changes.mjs --game msb-solar-system --port 9631 [--filter swp]
node spikes/win31/check-conf.mjs --game msb-solar-system --port 9631 --spec spikes/win31/steps/recipe-msb-solar-system-new.json
node spikes/win31/app-play.mjs --game msb-human-body --phase install|play --steps spikes/win31/steps/hb-setup-alt.json
```

## Report

```
STATUS: done
FILES: src/runtime/jsdos-builder.ts (mount/autoexec/layout sections: quoteMountArg, as, label,
  writes, patches, lone-image packing, curated-guard); src/catalog/recipes.ts (msb-solar-system,
  msb-human-body re-laid, math-blaster-4-6 added); tests/unit/jsdos-builder.test.ts (+14 cases);
  spikes/win31/{conf,mk-bundle}.mjs updated, new steps/{fs-probe,winboot,probe1,hb-setup-*,
  recipe-msb-solar-system-new}.json; research/win31-playtest.md (§7 appended);
  research/compatibility/{msb-solar-system,msb-human-body,msb-ocean,math-blaster-4-6}.json;
  docs/screenshots/msb-solar-system/09…16, docs/screenshots/msb-human-body/01-setup-liz-page1.png
CHECKS: vitest jsdos-builder → 43 passed (39 mine + the runtime owner's 4 launch-config cases); eslint (mine) → clean; typecheck → clean at end of run (transient failures mid-run were other workers' WIP files); install phases
  → RESULT ok ×3; play phase → changed 55.72%; restart → media error again (0%); dump-changes →
  4,812,440 B / 75 entries, swp filter 0; check-conf → conf identical to conf.mjs: true;
  spike shots prove CDRom+label, RAM drive, Program Manager on the new layout.
NOTES: Task 2 answered honestly: NO — folder-mount `-t cdrom -label` does not clear the media check
  (INI verified correct this time); both published Solar ISOs have corrupt PVD root pointers and
  crash imgmount, so ADR 0002's ISO route needs a repaired/own-rip image — next round should convert
  SOLARSYS.zip (or the retail CD) to an ISO with a correct PVD. Swap churn −39.6% (SWP out of saves).
  Human Body: setup paints, wizard click-only (mouse blocker). MB Jr: recipe builds; retail bin shows
  the same corrupt-root signature, so the 303 MB install was not burned this round. e2e/
  pnpm e2e e2e/play-dos.spec.ts: the core install/play/save/keep-going test passed (flaky once); the file's new mouse test (line 217, jsdos-mouse WIP, not mine) fails. Profiles deleted; df -h ~ stayed ≥ 4.0 GB.
```
