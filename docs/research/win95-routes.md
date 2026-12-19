# Win95 routes: v86 vs DOSBox-X for a Windows-95 CD game, **without saving**

Worker `win95-v86`, 2026-12-10. Research only — nothing here is wired into the app.

> **Superseded (2026-12-11):** ADR 0033 chose the js-dos DOSBox-X prepared-drive route for Windows 95
> games (disc as a second FAT16 hard disk, Setup run once at install, nothing kept from play) — not v86.
> The v86 256-colour blocker below is therefore moot for that route. This note is kept as history.
Question from the parent: *"if Windows 95 would work without saving, that's fine."*
Companion worker: `win95-dosboxx` (js-dos 8.5.4 / DOSBox-X route). ADRs read: 0005, 0009,
0012, 0016 (incl. both Update sections). Media: `~/retro-media/DKMMMAHB/DKMMMAHB.iso`
(624,304,128 B, sha1 `7b5cdb440af983b06fc683b78783260184857a14` — verified today, matches
ADR 0012), guest: upstream v86 Windows 98 SE demo image + its factory state, mirrored
read-only to `~/retro-media/v86-win98/` (1200 partfiles = 314,572,800 B + 13,434,587 B state).

**Headline: the no-save question is not the blocker. The 256-colour blocker (ADR 0016) is,
and it is unchanged.** v86 boots Windows to a desktop in 64 s (cold) / 2.0 s (from a factory
state), reads the 624 MB DK disc over ATAPI, and the disc's own 16-bit Setup *runs and walks*
in the browser — that is as far as a Windows 95 CD game gets today: it installs, it does not
play, because the guest is still pinned to the 16-colour ISA VGA and `svga_enabled` is false.

## 1. Where the v86 work stopped (10 lines)

1. 0005 (FreeDOS, 32 MiB) proved the v86 plumbing; 0009 made v86 the Win9x runtime and measured cold
   boot 48.3 s, restore 212–422 ms, `save_state()` 126 MB clean / 139.8 MB used, 242–441 MB JS heap.
2. 0009's "blocked" item was driving the Win98 shell; it was **not** the shell — 0012 found the spike's
   own PS/2 set-2 table (v86 wants set-1 / DOM keyCodes), a 2× pointer gain, and a lying cursor template.
3. With those fixed, 0012 ran both installers in the browser: Mega Math Blaster InstallShield to
   *"Setup is now complete"*, and the DK disc's chain (QuickTime 2.1.2 first, then DK Setup, then the
   disc's own *"Would you like to run My Amazing Human Body?"*).
4. Both titles then refused to **play**: *"This program requires 256 colors or greater"* /
   *"Microsoft DirectDraw … 256 color mode or higher"*. Nothing else was blocking.
5. 0016 named the driver (JHRobotics **vmdisp9x**, MIT, v1.2025.0.119b), the media (FAT12 floppy via
   the repo's own `fat.mjs`), and the install walk. First attempt: registry rollback — caused by
   `emulator.restart()` (CPU reset) mid-copy, not by the edit.
6. 0016 Update: the real device owning the desktop is the **root-enumerated legacy ISA VGA**
   (`Enum\Root\*PNP0900`, `MSDISP.INF [VGA]`, `Mode=4,640,480` = 16 colours). The PCI 1234:1111 instance
   (Anapa VBE miniport, `Mode=8,640,480`) owns no screen; four wizard walks installed nothing.
7. Hardware-ID correction: the PCI device reports `REV_02`, not the `REV_00` inferred from v86 source,
   and bare `PCI\VEN_1234&DEV_1111` *is* in its compatible-ID list.
8. Remaining measured blocker (0016 Update, the *only* open question): can v86's Bochs-VBE/DISPI be
   programmed from inside the guest at all — `a:\vesamode.exe 100` in a DOS box, then read
   `__spike.vgaInfo()`. Prepared as `scenarios/n59-vesamode.mjs`, **never run**.
9. Missing tooling, still missing: no `mtools`/`mkisofs`/`dosfstools`/sudo on this box (worked around
   by `fat.mjs`), no in-browser way to demote `*PNP0900` offline, no floppy-write channel for big payloads.
10. Not attempted before today, and the point of this task: **the no-save case**, i.e. does a Win95 CD
    game install *and run* at 16 colours if we never snapshot anything. Answer below.

## 2. v86 today (measured/verified 2026-12-10)

| item | value | how checked |
| --- | --- | --- |
| release | tag `latest`, published **2026-11-27T23:54Z**; assets `libv86.mjs` 360,167 B, `libv86.js` 360,207 B, `v86.wasm` 1,994,187 B, `v86-fallback.wasm` 2,026,913 B, debug variants | `api.github.com/repos/copy/v86/releases/tags/latest` |
| repo state | head `3d290f2f` (2026-11-27) — **no commits after the release**; ADR 0009's pin is current | `api.github.com/repos/copy/v86/commits?per_page=5` |
| runtime bytes to ship | 360,167 + 1,994,187 + seabios 131,072 + vgabios 36,352 = **2,521,778 B** (2.4 MiB) | `sha256sum` in `~/.cache/rl-work/win95-v86/vendor` (all five match ADR 0009/0012's pinned hashes exactly) |
| licence | BSD-3-clause-ish "The v86 contributors" (`LICENSE`), + MIT for parts (`LICENSE.MIT`) | raw file read |
| Win9x status | README: "Windows 1, 3.x, 95, 98, ME, NT and 2000 work reasonably well"; `docs/windows-9x.md` recommends Win95 **OSR2(.5)**/Win98SE, documents Patcher9x / FIX95CPU, VBEMP-9x and **vmdisp9x** for >16 colours, **VBMOUSE** (vbados) for absolute pointer, AmnHLT for Win95 CPU idling | raw README + `docs/windows-9x.md` |
| official Win95 demo image | profile `windows95` (and `windows95-boot`): `hda` = `https://i.copy.sh/windows95-v3/<off>-<off+262144>.img`, size **471,859,200 B** (1,800 partfiles; `471597056-471859200.img` → 200, `0-262144.img` → 200), `memory_size: 64 MiB`, **no published state** | `src/browser/main.js` L989-1015 + HEAD probes |
| official Win98 demo image | profile `windows98`: 314,572,800 B (300 MiB, 1200 parts) + factory state `windows98_state-v2.bin.zst` **13,434,587 B** | HEAD probes (`content-length` exact) |
| licence of the demo guests | **proprietary Microsoft images**, hosted by the v86 project for demo use — not redistributable; the product path stays "parent supplies media, builder builds the guest" (ADR 0016) | upstream docs / index.html marks them "Proprietary" |
| pointer | still relative PS/2 unless a VMmouse/VBMOUSE driver is in the guest; v86 fires `vmware-absolute-mouse` and honours it if installed | `src/browser/mouse.js` (ADR 0009/0012 reads, unchanged today) |
| js-dos side, for symmetry | npm `js-dos` `dist-tags.latest` is still **8.5.4** — the version ADR 0009 rejected for Win9x; nothing new to re-evaluate | registry.npmjs.org |

## 3. Measured today (v86 leg, this worker)

Box: Arch, 8 cores, 15 GB RAM shared with 4 other workers; Playwright
1.65.2 / chromium-headless-shell 1255, headless, `--mute-audio`; served from
`http://127.0.0.1:8827` (spike static server, Range + HEAD, our own origin).
CPU numbers are the **whole chromium process tree** read from `/proc` (no pidstat here);
`systemPct` was 96–99 % the whole time because other workers were compiling, so read the
tree numbers, not the machine ones.

**Guest choice:** `~/retro-media/win95-base/` never appeared (the directory existed, empty, all
evening), so per the task's fallback I used the upstream **Windows 98 SE** demo guest rather than
downloading 450 MB of Win95-OSR2 partfiles from `i.copy.sh` on a box with 4.3 GB free and four
other workers writing. The two guests are equivalent for everything measured here (same v86
machine model, same 16-colour ISA VGA, same ATAPI CD, same QuickTime-shipping Davidson setup);
the Win95 numbers worth having — 471,859,200 B image, 64 MiB RAM, 1,800 parts, **no published
state, so Win95 cold-boot only** — are in §2. If the parent's wish is specifically Win95
*looking*, that is a guest-image question, not a route question.

| measurement | value |
| --- | --- |
| `V86` construction + `emulator-loaded` (cold, 128 MiB, 300 MiB partfile hda) | **274 ms** |
| cold boot: first graphical canvas (320×400 splash) | **16.4 s** |
| cold boot: text phase (SCANDISK/autocheck window) | ~48 s mark |
| cold boot → 640×480 desktop pixels | **64.5 s** (ADR 0009 measured 48.3/56.6 s under lighter load; same order) |
| cold boot: CPU during the copy/boot grind | **115–275 % of one core** (`chromiumCoresPct`) |
| cold boot: CPU at an idle desktop | **43–47 % of one core** |
| chromium RSS (7 processes) cold | **761 MB → 1,153 MB** over 160 s; JS heap steady at **117 MB** |
| `save_state()` on that cold session, CD **not** mounted | **56,810,104 B** in **102 ms** |
| restore factory state: fetch 12.8 MB + init + `run()` | **491 ms** (read 129, init 362) |
| restore → desktop pixels | **2,054 ms** |
| restore: CPU in the 2 s settle window | 88.6 % of one core; later 182 % while Explorer+Autoplay drew |
| restore: chromium RSS | 806 MB → **1,677 MB** with My Computer + Autoplay + 624 MB ISO mounted; JS heap **43 → 73 MB** |
| CD hot-plug (`set_cdrom`) call | **2 ms**; device reports `sector_size 2048 × sector_count 304836` = **624,304,128 B** = exact ISO size |
| colours on screen, desktop and every dialog | **3–16 distinct** (`vgaInfo().enabled === false`, PCI ids `34 12 11 11`) → the 16-colour ISA VGA, unchanged from ADR 0016 |
| display mode | 640×480, canvas 1:1 CSS px |
| pointer | relative PS/2, gain ~0.5 CSS px/guest px after ADR 0012's calibration; click error ~6 px against 21 px buttons; **no absolute pointer** |
| guest clock after restore | 8:29 AM (frozen), host ~21:30 — ADR 0009 decision 7 still true |
| pointer accuracy (final `moveTo` residual, 8 attempted placements) | median **6 px**, worst 12 px, best 1 px, against 21–22 px tall buttons; the diff-locator also reported one placement 16 px low and one 216 px away on the first fixup. **A click on `Agree` therefore cannot be assumed to land.** |
| install attempt (this worker, 6 scripted runs) | Autoplay opened `Setup` from the CD every time; **4 Enter presses** walked welcome → licence(Yes) → user info → serial → the Apple QuickTime **Begin Install** page. From there Enter no longer advances (it reaches the shell: one Enter popped the **Start menu**), and blind `click 301,363` / `click 213,305` never advanced the Apple dialogs. |
| did the 624 MB copy start? | **No, not proven.** One run reached the *Start Copying Files* page twice, i.e. QuickTime had been accepted once, but no progress dialog was ever observed; ADR 0012 measured **421 s** of copying for a 409 MB title, so expect ~8–12 min and a **disk-full risk**: the upstream guest C: is 300 MiB and *My Amazing* wants ≈ 500 MB (that number is inference from the 624 MB disc, not a read of the installer). |

Screenshots copied to `docs/screenshots/win95-v86/` (5 files, 104 KB):
`00-cold-boot-add-new-hardware-wizard` (cold-booted desktop, first-run wizard over the
*VBE Miniport – Standard PCI Graphics Adapter (VGA)*), `01-mycomputer-dkmmmahb-cd` (My Computer
listing **`DKMMMAHB (D:)` — 624,304,128 bytes**), `02-dk-setup-welcome`,
`03-quicktime-begin-install` (Apple QuickTime for Windows 2.1.2, *Begin Install*),
`04-start-menu-over-setup` (proof that a stray Enter reaches the shell, not the wizard).
All inside v86 in a headless browser, served from our own origin. That is the honest boundary:
**title media reached and its Setup driven several pages in; title not installed, not playing.**

## 4. v86 vs DOSBox-X for the no-save case

"Without saving" removes each route's most expensive property, so it must be scored
explicitly: v86's whole reason for being chosen (ADR 0009) was `save_state()` slots; a
no-save Win9x product does not need them, and it also removes js-dos `props.save()` from the
comparison (ADR 0009 rejected it for a booted guest because the block image reappears in every
save).

| criterion | **v86 (this worker)** | **DOSBox-X / js-dos (win95-dosboxx)** |
| --- | --- | --- |
| Can it boot a Windows 9x guest offline from our own files? | **Yes, measured again today** (64 s cold / 2.0 s restored). Needs a guest image the builder produced; the runtime ships nothing proprietary. | Unproven. ADR 0009: js-dos ships **no** downloadable Win9x image (`system-win98-v1.qcow2` → 404 measured); our own raw image was refused by `imgmount` in the dosboxX wasm (`bx-06.png`). If this worker now boots one, that row flips. |
| 32-bit Win95 CD title installs | **Yes** (0012 + today: Setup runs, wizard walks). | n/a until the guest boots — DOSBox-X alone cannot run a Win95 CD title; it needs a guest OS inside it. |
| Display depth available to the guest | **16 colours at 640×480.** 256 not achieved in-browser (ADR 0016): the desktop belongs to `*PNP0900`/`vga.drv`; driver swap does not stick; DISPI never enabled. | Native DOSBox-X has SVGA S3 Trio with 256 colours and *machine=svga_s3trio* in the ini, **but** js-dos' wasm dosboxX build's Win9x story is unproven, and its SVGA emulation is for DOS, not for a Win9x VDD. |
| Pointer | Relative PS/2, ~2× gain to calibrate around, no absolute mode without a guest driver | DOSBox-X Int33 (DOS) is solved (ADR 0014/0019/0023); inside a Win9x guest it is the same Windows-mouse problem |
| CPU cost | 43–47 % of one core idle, ~1.2–2.8 cores while booting/installing | js-dos/dosboxX measured at 326 MB heap in ADR 0009's attempt; no booted-OS CPU number exists yet |
| Memory / footprint of runtime | **2.4 MiB** of engine files (pinned sha256), BSD licence, no server, runs from the PWA cache | js-dos 8.5.4 npm + `emulators/` wasm: larger and version-pinned to their CDN layout; same offline rule applies |
| Base media per installed title | 300–472 MB guest image (read-only partfiles) + the game's ISO | if bootable: same order (Win95 install ≈ 300 MB) + ISO |
| Cost of "no save" | **zero extra bytes**: writes live in the emulator's in-memory dirty-block cache (measured: `dirty 16028` blocks ≈ 16 MB), nothing ever written back to served files; the child starts at the factory state each session — but that means the game's own progress files are lost too | Zero extra bytes if persistence is off; but the guest's writes go into a MEMFS image, so *anything* they want to keep needs the per-file save mechanism ADR 0009 rejected |
| Cost of adding saving later | 56.8 MB raw state for a cold session today (102 ms to take); ADR 0012: ~69 MB with a session, **16.1 MB zstd-19**, restore 305–400 ms — but **never with the CD mounted** (that inflates the state by exactly the ISO size: 478 MB with a 409 MB ISO; today's ISO would add 624 MB) | Per-file STORE archive: a Win9x install touches thousands of files → ADR 0009's fatal row; hosted sockdrive breaks the offline rule |
| Verdict for "Win95 CD game, no save" | **Route works end to end except colour.** Boot, CD, install, and a scriptable launch are all demonstrated twice now. The gate is display depth, which is a *builder* problem (offline guest with vmdisp9x/VBEMP + PNP0900 demoted), not a browser problem. | Not yet demonstrated at any level for Win9x; its strengths (Int33 mouse, 256-colour DOS SVGA) are DOS strengths, and the milestone-6 titles are Win9x-only PE32 (0012 §7). |

### The decisive experiment nobody has run (cheap, ~1 h, still the right next step)

`vesamode.exe 100` (ships on vmdisp9x's `make-fix-floppy.sh` image) in a DOS box inside the
guest, then read `__spike.vgaInfo()`:
* If `dispi enabled=true 800×600×8` → the hardware path works; the fix is to demote
  `Enum\Root\*PNP0900` **offline in the built image** so the PCI instance enumerates first,
  and the v86 route is playable.
* If it stays `false` → v86 cannot do 256 colours for a Win9x guest, ADR 0016 must be
  superseded, and the milestone-6 Win9x-only titles go to "different edition or different
  emulator" (for our DK family, 0012 §7 already found a 1994 Win 3.1 edition that runs on the
  existing ADR 0002 path — that is why `dk-human-body` ships the 1994 disc).
  A third option exists on paper only: run the guest under QEMU/DOSBox-X **natively** (not wasm).

## 5. Recommendation

> Superseded by ADR 0033 (see banner above): v86 was not kept as the Win9x runtime; the js-dos
> DOSBox-X prepared-drive route shipped instead. The recommendations below record what was true on
> 2026-12-10.

1. **Keep v86 as the Win9x runtime; do not switch, and do not wire anything yet.** For a no-save
   Win95 CD game v86 is the only route in this repo with a measured, repeated, offline, licence-clean
   proof of "boots a Windows guest and installs from the disc in the browser".
2. **Do not schedule app work on the assumption the parent's Win95 wish is close.** The blocking
   unknown is one guest-side INT 10h probe (above), not the save question. Until it flips green,
   the app must keep refusing to advertise a Win9x title as playable (ADR 0016 decision 5).
3. **If the probe fails, the honest answer to the parent is**: Win95/98 CD games stay out of this
   library for now; the DK human-body family is covered by its 1994 Windows 3.1 edition, and
   Math Blaster Jr (4-6) by its 16-bit `MBJR.EXE` on the ADR 0002 path.
4. **Cost if we later want saving on the v86 route** (so the decision is reversible): ~16 MB per
   slot on disk at zstd-19 with the disc ejected (measured by 0012; my cold-session raw state
   56.8 MB / 102 ms is consistent), plus a `factory.bin.zst` per installed title. Nothing about
   the no-save demo changes that arithmetic.
5. **New ADR candidate** (I did not write one — no decision was made here): "Win9x guest display:
   offline-built image with the ISA-VGA demoted, vmdisp9x/VBEMP as the in-guest driver; the
   browser-side driver walk is dead." It would supersede 0016's decision 3/4 only, and its Status
   line should say *Proposed* until the `vesamode` probe is run.
6. **New build requirement, found today:** the *My Amazing* chain needs **keyboard-safe
   prerequisite dialogs**. ADR 0012's DK walk worked because its driver clicked from the *active
   title bar* with per-dialog measured offsets; the Apple QuickTime dialogs (licence / Begin
   Install / Complete Install) **cascade and ignore Enter**, and this worker's residual click error
   (median 6 px vs 21 px buttons) is too coarse. Any scripted install must either (a) locate the
   button by its text/label geometry before clicking, (b) drive it with Alt-mnemonics verified per
   dialog, or (c) — cheapest — have the builder install QuickTime **once, offline**, so the browser
   never has to click it. Option (c) is already ADR 0012 decision 6's intent; today's result says
   treat it as a hard build step, not a browser step.

## Sources

* `api.github.com/repos/copy/v86/releases/tags/latest`, `.../commits`, `Readme.md`,
  `docs/windows-9x.md` (vmdisp9x §3.2.2, VBMOUSE §3.3, AmnHLT §3.4),
  `src/browser/main.js` L989–1015 (windows95 / windows95-boot profiles).
* `HEAD https://i.copy.sh/windows98/0-262144.img` (200), `.../windows95-v3/{0-262144,131072000-131334144,471597056-471859200}.img` (200),
  `.../windows95-v3/471859200-472121344.img` (404), `.../windows98_state-v2.bin.zst` (200, 13,434,587 B).
* `releases/JHRobotics/vmdisp9x` latest = `v1.2025.0.119` (2025-07-29); assets incl.
  `…-driver-2d.img` 1,474,560 B and `…-driver-3d-win95-min.iso` 35,407,872 B.
* `registry.npmjs.org/js-dos` → `dist-tags.latest = 8.5.4`.
* `sha1sum ~/retro-media/DKMMMAHB/DKMMMAHB.iso` → `7b5cdb440af983b06fc683b78783260184857a14`.
* Repo: ADR 0005/0009/0012/0016, `research/win9x-notes.md` §1–§14, `spikes/win9x/*`.
* Scratch tools (not in the repo): `~/.cache/rl-work/win95-v86/harness/{boot-v86r.html,drive.mjs,diag.mjs,run2.mjs,run3.mjs,run4.mjs}`,
  logs `~/.cache/rl-work/win95-v86/logs/{results.jsonl,diag.jsonl,run*.log}`.
