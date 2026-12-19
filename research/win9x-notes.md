# Win9x spike — raw log (milestone 6)

Worker log for `docs/adr/0009-win9x.md`. Everything outside the repo lives in
`~/retro-media/` (media rule). Spike code: `spikes/win9x/`.

Screenshot policy: only the six key images named in the ADR are committed
(`spikes/win9x/shots/`); every other run screenshot was deleted, so shot names quoted below
are historical references to what the runs produced, not files that exist.

Machine: Arch Linux x86-64, Node 26.13.1, pnpm 12.23.0, Playwright 1.65.2 /
chromium-headless-shell 1255, `--mute-audio`, viewport 1280×800, shared with ~4 other
workers. Server: `spikes/win9x/server.mjs` (own origin, Range + HEAD support, serves
`/vendor/v86`, `/vendor/js-dos`, `/media/* → ~/retro-media`).

## 0. Media pulled for the spike (all outside the repo)

| path | bytes | hash | note |
| --- | --- | --- | --- |
| `~/retro-media/v86-win98/parts/` | 1200 files, 314,572,800 total | tree `a41d8c9ea63f3dfb…` (sha256 of the per-file sha256 list) | mirror of `https://i.copy.sh/windows98/<off>-<off+262144>.img`, the v86 project's own Win98 SE guest (`?profile=windows98`, 300 MiB FAT32). Fetched with `spikes/win9x/fetch-v86-win98.sh` (8-way curl, resume-safe). |
| `~/retro-media/v86-win98/windows98.img` | 314,572,800 | sha256 `a3325b93873934873a8f39501b9087b6d8e8d73eee8d97b69f1a41eeddea4f91` | flat concat of the parts, for the DOSBox-X test |
| `~/retro-media/v86-win98/state.bin.zst` | 13,434,587 | sha256 `f43234f7609c35ade12c4bfb34b40392f7503998d0b807f1d33ecd92fa9124fb` | upstream's ready Win98 state (`windows98_state-v2.bin.zst`) |
| `~/retro-media/math-blaster-4-6/MB_46.iso` | 90,447,872 | sha1 `e806878524273ba235ba9df548ae34dcf6ebb61d` ✓ matches `research/editions.md` | Archive.org `mb-46`; used as the CD |
| `~/retro-media/win9x/win98.jsdos` | 314,573,774 | — | store-only ZIP bundle (`make-image-bundle.mjs`) for the DOSBox-X test |

Disk before the spike: 12 GB free. After: 8.5 GB free (≥ 4 GB rule respected; no single
file downloaded twice).

## 1. Do the three titles need CD audio? (question 4)

`.cue` files fetched from Archive.org (all tiny, read in full):

| item | cue bytes | tracks | verdict |
| --- | --- | --- | --- |
| `math-blaster-ages-4-6` | 118 | `TRACK 01 MODE2/2352` only | **data-only** |
| `dson_Math_Blaster_Ages_4-6_Win31Mac_1997_Eng` | 102 | `TRACK 01 MODE2/2352` only | data-only (same disc, sha1 matches the row above) |
| `Math_Blaster_Ages_6-9_dson_and_Associates_Version_1.0C_1997` | 77 | `TRACK 01 MODE2/2352` only | **data-only** |
| `Math_Blaster_Age6-9_-_Windows95_Eng` (`MB69.cue`) | 70 | single MODE2/2352 | data-only |
| `201219101939908-jskh-4091-js-800x` (`MB69Sc.cue`, 2000 Ages 7-9) | 72 | single MODE2/2352 | data-only |
| `dkmmbodyv20` (`DKMMBODY.cue`) | 97 | `TRACK 01 MODE1/2352` only, bin 699,190,800 B = 297,275 × 2352 exactly | **data-only** |
| `DKMMTUHB.ISO` / `DKMMBODY.ISO` / `DKMMMAHB.iso` | — | plain ISOs | data-only by construction |

⇒ **No CD-DA for `math-blaster-4-6`, `math-blaster-6-9` or `dk-human-body`.** v86's
ISO-only ATAPI CD (ADR 0005) is sufficient for all three, and the "mixed-mode ⇒ needs
cue/bin" worry recorded in ADR 0002/`research/editions.md` for `dkmmbodyv20` is wrong:
that dump has one data track. (Contrast: `mseo-101-01` for MSB Ocean really has 7 AUDIO
tracks — that belongs to the Win 3.1/DOSBox-X titles, not this milestone.)

`node iso-ls.mjs ~/retro-media/math-blaster-4-6/MB_46.iso` → `volume="MB_46"`,
PVD `CD001` at sector 16, 44,164 data sectors. (The root-directory record is at PVD
offset 158; my first read used 156 and printed 0 entries — fixed.) The guest itself
listed the disc with 30 objects, which is the stronger check.

## 2. v86: booting Windows 98 SE from our own origin

`scenarios/a-boot-cold.mjs` (page `boot-v86.html`):

```
options: memory_size 128 MiB, vga_memory_size 8 MiB, acpi off, autostart false,
hda { url:"/media/v86-win98/parts/.img", size:314572800, async:true, use_parts:true,
      fixed_chunk_size:262144 }, bios/vga_bios/wasm from /vendor/v86
cdrom  { url:"/media/math-blaster-4-6/MB_46.iso", size:90447872 }   (or set_cdrom later)
```

* `new V86()` → `emulator-loaded` + `run()`: **94–223 ms**.
* SeaBIOS → "Starting Windows 98" splash at ~15 s (shot `11-w98-desktop.png` (the splash was observed at 15 s in the first run; pruned)): the splash
  bitmap, i.e. a real Win98 boot, our files, no CDN.
* Graphical desktop (teal fraction of the framebuffer > 15 %; measured 99.9 %):
  **48,339 ms** after `run()`; re-run with the final code **56,568 ms** (shared machine,
  other workers) — same teal 99.9 %, snapshot 125,903,836 B. Screenshot `11-w98-desktop.png` (640×480 guest, Add New
  Hardware Wizard for "VBE Miniport – Standard PCI Graphics Adapter (VGA)" over the teal
  desktop) and `12-w98-desktop-dismissed.png` (wizard cancelled with Esc, clean desktop).
  The dialog is expected: the upstream image was captured from a *state*, so a cold boot
  re-runs first-run hardware detection.
* `save_state()` on that desktop: **126,002,804 B raw in 70 ms**; OPFS usage 120.2 MiB
  (`navigator.storage.estimate()`, quota 10,360 MiB). Written to
  `<profile>/Default/File System/000/t/00/000000NN` (verified by `stat`).
* Restore of that state in a **new browser process**: `readMs 58, initMs 363, totalMs 422`
  (`scenarios/b-restore-install.mjs`, shot `20-w98-restored-desktop.png`) — the *saved*
  desktop, not a boot log.
* Restore of upstream's published `windows98_state-v2.bin.zst` (13,434,587 B, served by
  us, zstd decompressed by v86's own wasm): `readMs 38, initMs 242, totalMs 280`; desktop
  within 2 s (shot `30-…`, full shell: taskbar, Start, clock, 11 icons —
  `35-installer-00.png`). **This is the fast path a builder should ship.**

### CD-ROM in the guest

* `cdrom` in the *construction* options → Win98 shows **`Mb_46 (D:)`** /
  **`MB_46 (D:)`**, and Autoplay opened Explorer windows (shot `35-installer-00`).
* `await emulator.set_cdrom({url,size})` after a restore → returns in **2 ms**; after a
  shell refresh the disc again appears as **D:** (`ac1-cd-selected.png`, `y1-cd-open.png`). Without a refresh the drive shows as the
  empty "DC-ROM Drive (E:)".
* Insertion triggers Win98's "Found Hardware" wizard (PCI VGA / CD device). Its Cancel
  button is at guest (320,432) and clicking it works (`y0-ready` shows a clean desktop).
* ⇒ v86 + data-only ISO = the disc is visible and browsable to a Win98 app. What is *not*
  proven is the installer run (see §5).

### Persistence of guest disk writes (question 3, the important one)

`scenarios/af-persist.mjs` (state size + restart round trip), `ag-persist-delete.mjs` / `ah-persist-delete2.mjs` (icon-cell probe across restore vs cold boot), `ai-persist-write.mjs` (context-menu write attempt):

* hda write-set introspection after a session with CD insertion + PnP + Explorer browsing
  (`memInfo()` walking `cpu.devices.ide`):
  `{path:"ide.primary.master.buffer", bytes:314572800, dirty:16028, cached:26268,
  chunk:262144}` — v86's async buffer keeps a write-set (`block_cache_is_write`, 16,028
  entries — the async buffer tracks its write-set in `block_cache_is_write` and
  `save_state()` serialises exactly that set (`AsyncXHRBuffer.get_state`). Observable
  consequence: the state grew from 126,002,804 B (clean desktop, 70 ms; re-run 125,903,836 B / 119 ms) to
  **139,797,208–139,797,232 B** (+13.8 MB) after the session, in 58–150 ms. Cache-block
  unit check: `cached:185344` right after boot on a 300 MiB image ⇒ 1 KiB blocks ⇒ the
  `dirty:16028` write-set ≈ 16 MB. Quote the +13.8 MB state growth as the durable number.
* **Writes never reach the served image.** `find ~/retro-media/v86-win98/parts -name
  '*.img' -newermt '2026-12-06 08:00' | wc -l` → **0** after a whole session: no byte of
  our origin changed (v86 has no write-back writer; ADR 0005's rule confirmed on a Win98
  guest). And a *cold* boot after the session reproduces the pre-session desktop (the
  Sheep.exe probe cell goes from ink 806 in the session to ink 0 cold, because the icon
  layout is the untouched one). So a save slot is valid **only** together with the exact
  base image it was taken against.
* Round trip across a *real* process exit works repeatedly (59 ms read + 153–363 ms init
  + restore, screen identical; `ag3`/`ah3` probes: Sheep.exe cell ink 797/806 before the
  snapshot = same after the restart, `0` on a cold boot without state).
* Compression, measured on the OPFS object of a 139,797,228 B session state:
  gzip -6 → 68,093,416 B; **zstd -19 → 60,830,864 B (2.30×)**; zstd -12 → 64,080,910 B.
  ADR 0005's "~13 MiB compressed" figure was copied from upstream's published
  13,434,587 B state; for a *used* 128 MiB Win98 session the honest number is
  **≈ 60 MiB per save slot** at zstd-19 (upstream's state compresses ~10× because it was
  captured with mostly-zero RAM). Budget consequence in ADR 0009.

### v86 API traps found (all cost real time)

1. **`mouse_set_enabled(true)` is mandatory after `restore_state`.** The 8042
   "aux output enabled" flag is *not* part of the state, so `MouseAdapter.enabled`
   stays false and every DOM mouse event is dropped by `may_handle()` — clicks looked
   like they were "mis-aimed" for hours. With the call, clicks land (±2 px).
   (`boot-v86.html` now calls it in both `boot()` and `restore()`.)
2. **`initial_state` + `cdrom` in the same construction options hangs init** —
   reproduced twice (`emulator-loaded timeout 180000ms`) with the zstd state; the
   OPFS/uncompressed state + cdrom also hung once. Workaround: restore first, then
   `set_cdrom()`.
3. The mouse is **relative PS/2 only** (`SPEED_FACTOR=1`, no `mouse_set_status`;
   `mouse_set_enabled` is the only mouse API). v86 clamps each event's delta to ±127 and
   Win98 applies pointer acceleration, so a single big jump lands ~16 % short/long. The
   recipe that works: slam the guest pointer to (0,0) with two *inside-the-canvas*
   sweeps (clamping is deterministic and needs no vision), then walk in ≤24 px hops
   with ~16 ms between them, then correct closed-loop against a drawn-cursor template
   (palette-independent luminance test; white-core tests produce false hits on icon text).
4. The guest clock jumps: restored state showed 8:29 AM, a minute later 12:52 PM
   (`56-after-50s.png`). v86's RTC state is `date_offset` based; anything that trusts
   the guest clock (RealKeeper child profiles, licences) must be checked.
5. `get_text_screen()` keeps returning the SeaBIOS banner after the guest switches to
   graphics, so a text-mode assertion can't be used to detect the "Starting Windows 98"
   banner/F8 window; it goes stale → the F8 startup-menu experiments (§5) never got a
   reliable trigger.
6. No COOP/COEP needed (`crossOriginIsolated:false` throughout), consistent with ADR 0002.

## 3. Timing / memory / storage summary (question: "record timings, memory, storage")

| what | number |
| --- | --- |
| mirror the 300 MiB guest (1200 partfiles, 8-way curl) | ~50 s, 314,572,800 B |
| cold boot → Win98 desktop | 48.3 s (first measured 48,339 ms; repeat ~48 s) |
| restore (upstream zstd state) → desktop | 280 ms init + < 2 s to paint |
| restore (own OPFS state) → desktop | 212–422 ms |
| `save_state()` at 128 MiB, used session | 58–150 ms, 139.8 MB raw |
| compressed save (zstd-19 / gzip-6) | 60.8 MB / 68.1 MB |
| `set_cdrom` call | 2 ms (lazy fetch) |
| tab JS heap, v86 + 128 MiB guest + 90 MB ISO mounted | 242 MB (after restore), 441 MB peak observed at 128 MiB with state + ISO fetched |
| tab JS heap, js-dos + 300 MB image bundle | 326–347 MB |
| OPFS after one save slot | 120–133 MiB (quota reported 10.3 GiB) |

## 4. js-dos 8.5.4 / DOSBox-X branch

* Where their Win9x support actually lives: `https://js-dos.com/win9x-sockdrive.html`
  (Studio flow) and `https://js-dos.com/system-images.html`, which lists the base images
  *only* as sockdrive references — `imgmount 2 sockdrive wss://sockdrive.js-dos.com:8001
  system win98-v1` (2 GB, +Daemon Tools), `win95-v1` (256 MB), `win95-v2` (2 GB),
  `fat32-2gb`. Probed today: `https://br.cdn.dos.zone/js-dos/system/system-win98-v1.qcow2`
  and `system-win95-v1.qcow2` → **HTTP 404** (only `system-fat16-256m.qcow2` is public, as
  ADR 0002 recorded). The presets in `src/frame/editor/defaults.ts` (Win 95 line 299,
  Win 98 line 404, both `backend:"dosboxX"`, `memsize=128`, `vmemsize=8`,
  `cputype=pentium_mmx`, `cd-rom insertion delay=4000`) contain **no imgmount line**: the
  mount comes from Studio's sockdrive flow, so there is no documented self-hosted route.
* `sockify` (https://github.com/caiiiycuk/sockdrive) needs `guestfs-tools brotli curl
  gzip qemu-system-i386 qemu-utils 7zip` (README, read today) — none installed here, no
  sudo. So we cannot produce sockdrive images or convert qcow2→raw on this machine.
* Archive.org `windows-98-in-dosbox-x` (found via search): `WinBox 98 SE.zip` 701,683,555 B
  + `W98Soft&Drives.zip` 429,762,950 B, no licence metadata, no per-file listing without
  fetching 700 MB ⇒ not usable as a template ancestor, and not needed for the decision.
* Self-hosted attempt anyway: `make-image-bundle.mjs` put the flat raw `windows98.img`
  (the v86 image — one FAT32 image is valid for both emulators) into a store-only
  `.jsdos` bundle with the Win98 preset conf + `[autoexec] imgmount … / boot c:`.
  Loaded with `backend:"dosboxX", workerThread:true, renderBackend:"canvas", kiosk:true`
  (`boot-dosboxx.html`): `emu-ready`, `bnd-play`, `ci-ready`, version `["8.5.4","-"]`,
  **no page errors**, tab heap 326 MB (the image really is in MEMFS, as ADR 0002 says).
  But the shell answers (`shots/bx-06.png`):
  ```
  HAVe RUN WITH js-dos/DOSBox-X !
  Must specify drive number (0 to 5) to mount image at (0,1=fda,fdb;2,3=hda,hdb).
  BOOT: Failed to open disk image
  2:\>
  ```
  Tried four spellings: `imgmount 2 windows98.img -t hdd -fs none`,
  `imgmount c windows98.img -t hdd -fs none`, `imgmount c windows98.img -t hdd`,
  `imgmount 2 windows98.img -t hdd -size 1021,16,63`, `imgmount 2 windows98.img` —
  all produce that message and `boot c:` fails. js-dos mounts the bundle root as drive 2
  itself (`2:\>` prompt), so `imgmount 2 …` collides with js-dos' own mount; the
  numeric-slot form documented for sockdrive is consumed by their integration.
  ⇒ **DOSBox-X never reached the Win98 boot sector with our bundle.** Not chased further:
  even if it booted, the persistence model below is fatal for us.
* Persistence cost, measured as far as possible: `props.save()` → `{ok:true, ms:3,
  bytes:null}` — with nothing written, the changes archive is *empty* (good). But the
  mechanism is unchanged from ADR 0002's probe8: `persist(true)` archives whole files
  (STORED, `jsdos-libzip.c zip_recursively` + mtime>fsCreatedAt), so **any** guest write
  to a mounted image re-archives the *entire 300 MB* image into every save. With the
  image inside the bundle, the OPFS bundle cache already costs 300 MB
  (`navigator.storage.estimate()` reported usage 300 MB, quota 10,540 MB).
  js-dos also refuses save/load for block-image bundles upstream
  (https://js-dos.com/publish-sockdrive-bundle.html) and hosted sockdrive writes require
  an account (https://js-dos.com/getting-started.html).

## 5. In-browser install of Math Blaster Ages 4-6 — NOT completed (blocker)

Reached (screenshots): Win98 SE desktop from local files; CD mounted and browsable
(`Mb_46 (D:)`, 30 objects, `SETUP.EXE` visible); Explorer window opened from the desktop
by double-click; keystrokes reaching the guest (Explorer type-select responds to typed
prefixes; the address bar accepted `d:\setup.exe`, shot `41-address-typed`/`y2-…`).

Not reached: the InstallShield wizard. Attempts, in order, with the reason each failed:

1. `Win+R` / `Ctrl+Esc` chords → Start menu / Run dialog never appeared (three variants,
   `51-startmenu`, `d1-startmenu`, `f1-after-start-click`). Type-ahead on the desktop
   proves the keyboard reaches the guest, so the chords specifically didn't take.
2. `Alt+D` + type + Enter in Explorer's address bar → text landed in the address bar but
   Enter closed the window instead of executing the file (shots `41-address-typed`, `y2/y3`, since pruned); Win98's Web-content view intercepts it.
3. Type-select in the folder view → selected the wrong items because focus was on the
   desktop, not the list (shot `ad3-installer`, pruned: desktop type-select had picked `Sheep.exe`).
4. Double-click into `Mb_46 (D:)` → only the *selection* was reproducible; the second
   click of the pair often did not register as a double-click (relative mouse + the
   mouse-enable trap above made these runs unreliable).
5. F8 → "Command prompt only" → write `C:\WINDOWS\WINSTART.BAT` → `win`. The Startup Menu
   **was** reached (screenshot with "Please select startup option: 1 Normal … 6 Command
   prompt only", shot `t0-startup-menu`/`utry-2`, since pruned), but
   `screen_adapter.get_text_screen()` still reported the SeaBIOS banner at that moment
   (trap 5), so the scenario's detection loop kept pressing keys past the menu and the
   `6` landed after it had timed out. The route is un-disproven, just unfinished.

**Exact blocker**: automating the *Windows 98 shell* (Run dialog) through v86's
keyboard + relative-PS/2-mouse plumbing in a headless browser, not the emulator, the
image, or the media. **Next step, cheapest first:** (a) install `vmdisp9x`'s VMMouse
driver into the guest image (v86 registers a `vmware` device and honours the
`vmware-absolute-mouse` bus event) so the pointer can be *placed*, not walked; (b) or
drive the install once under QEMU (`docs/windows-9x.md` recipe) and ship the installed
image + factory state — that is the product recipe anyway; (c) or use a *pre-baked*
Startup-folder launcher written by the builder (no shell automation needed).
The product decision does not depend on (b): ADR 0005 already says installs happen once,
off-device.

## 6. What the builder must produce (recipe sketch, detail in ADR 0009)

Guest image (FAT32, ≤ 2 GiB, v86-bootable, `machine=pc,acpi=off`, 128 MiB RAM budget),
game **pre-installed** with the title's own `SETUP.EXE` (media: data-only ISO),
`HIMEM.SYS`/`EMM386` stock, VBE9x or `vmdisp9x` driver, no screensaver, Autoplay off,
desktop shortcut for the game + a "quit to desktop" path. Split the image into
256 KiB partfiles (or serve one file with Range + `fixed_chunk_size`), zstd-compress the
chunks (v86 supports `.zst` parts). Capture `save_state()` *after* install+first-run as
the factory state, zstd it (expect ~60 MiB for 128 MiB RAM after use, ~13 MiB if RAM is
still mostly empty), store `{v86 build hash, memory_size, image size, chunk size}` next
to it. Keep the CD as one data-only ISO mounted via `cdrom`/`set_cdrom`.

---

# Part 2 — worker `win9x-install`, 2026-12-06/07 (milestone 6: install + play)

Task: get the *installer* running in the browser for `math-blaster-6-9` (Mega Math Blaster, Ages 6-9) and the
DK human-body title, play into a real activity, prove a native save across a restart, and write down what the
v86 builder must produce. Decision record: **docs/adr/0012-win9x-install.md**. Same box, same stack, same
screenshot policy (only the images copied to `docs/screenshots/` are committed).

## 7. Media pulled for part 2 (all outside the repo; nothing downloaded twice)

| path | bytes | sha1 | note |
| --- | --- | --- | --- |
| `~/retro-media/math-blaster-6-9/MEGAMB.iso` | 409,544,704 | `10655a095d611e9c2a63342aa40f7a58e48238e7` ✓ equals the value in `research/compatibility/math-blaster-6-9.json` | Archive.org `MegaMathBlasterDisc1DavidsonAssociatesInc.1996`, Disc 1 of 2 |
| `~/retro-media/dk-human-body/DKMMMAHB.iso` | 624,304,128 | `7b5cdb440af983b06fc683b78783260184857a14` ✓ equals the recorded value | Archive.org `DKMMMAHB` = My Amazing Human Body (1997), the Win95-only edition |
| `~/retro-media/tmp/probe/MB-README.TXT` | 13,965 | — | extracted out of the ISO by `iso-fetch.mjs --out` (install instructions, the "do not install to the root of a drive" Passport warning, the 256-colour and AVI hints) |

Disk before part 2: 11 GB free. Floor observed: the browser profile with its OPFS slots peaked at 2.3 GB and I
pruned it (`opfs-prune.mjs`) whenever `df -h ~` went under 4.5 GB; the last measurement is in §12.

`iso-fetch.mjs` (new) reads an ISO-9660 image over HTTP `Range` *or* from disk, walks PVD/Joliet, extracts a
single member, and classifies MZ/NE/PE headers — this is what replaced guesswork for the DK edition question
and it cost a few hundred KB, not gigabytes.

## 8. DK edition question, answered by reading exe headers (question asked in the task)

```
$ node spikes/win9x/iso-fetch.mjs https://archive.org/download/DKMMTUHB/DKMMTUHB.ISO --head DKCODE/BODY.EXE
DKCODE/BODY.EXE: MZ | NE 16-bit targetOS=2(Windows) otherFlags=0x8 windowsAPI=no expectedWindowsVersion=0x30a(3.10) segs=0
$ node ... DKMMTUHB.ISO --head SETUP.EXE
SETUP.EXE:  MZ | NE 16-bit ... expectedWindowsVersion=0x300(3.0)
$ node ... DKMMBODY/DKMMBODY.ISO --head DKSETUP/SETUP.EXE
DKSETUP/SETUP.EXE: MZ | PE32 i386 machine=0x14c subsystem=2(GUI) dll=no linker=6.0 sections=4
$ node ... DKMMBODY.ISO --head AUTORUN.EXE
AUTORUN.EXE: MZ | PE32 i386 machine=0x14c subsystem=2(GUI) dll=no linker=6.0 sections=3
$ node ... DKMMMAHB.iso --head DKCODE/MAHB.EXE
DKCODE/MAHB.EXE: MZ | PE32 i386 machine=0x14c subsystem=2(GUI) dll=no linker=5.0 sections=5
$ node ... DKMMMAHB.iso --head DKCODE/DKRES32.DLL
DKCODE/DKRES32.DLL: MZ | PE32 i386 machine=0x14c subsystem=2(GUI) dll=yes linker=2.55 sections=8
$ node ... DKMMMAHB.iso --out /tmp/mahb-autorun.inf AUTORUN.INF → [autorun] open=autorun.exe, icon=DKCode\MAHB.exe, shell\install\command=Setup.exe
```
The decoder was calibrated on known-good Win 3.1 binaries (`PROGMAN.EXE`, `USER.EXE`, `GDI.EXE`,
`KRNL386.EXE` inside `~/retro-media/_research/win31_nonshell.zip`): all four decode to `targetOS=2 (Windows)`,
`expectedWindowsVersion=0x030A`, which matches `file(1)` and the field offsets used in C8 of
`research/editions.md` (0x36 targetOS, 0x37 otherFlags, 0x3E expectedWindowsVersion). One trap fixed on the
way: `e_lfanew` is at **0x3C**, not 0x3A.

**Answer for the orchestrator: the 1994 *The Ultimate Human Body* is a 16-bit Windows 3.10 program**
(`DKCODE/BODY.EXE`, 750,272 B) — it belongs to the win31-playtest worker's path, not to v86.
*2.0*'s shipped binaries are PE32 (its game payload sits in `DKSETUP/DATA1.CAB`/`DATA2.CAB` next to
`ENGINE32.CAB`; the CABs were not opened — no `cabextract` on this box and `bsdtar` got a truncated
Range download), and *My Amazing Human Body* (1997) is PE32 + `DKCODE/DIRECTX/` → Win9x only, so that is the
edition this worker installed.

## 9. The blocker in 0009 was the spike's own scancode table (this is the important part)

Every "Enter does nothing / chords never open the Start menu / F8 does not stop the boot" observation in
0009 §5 is explained by one line in `spikes/win9x/drive.mjs`: the table is labelled *PS/2 set-2* and sends
set-2 codes, but this v86 build writes `keyboard_send_scancodes` bytes straight into the 8042 output buffer
with **no set-2→set-1 translation**, and its own keyboard adapter emits **set-1**:

```
$ grep -o 'Enter:28' vendor/v86/libv86.mjs   → Enter:28      (0x1C = set-1 Enter, drive.mjs sends 0x5A)
$ grep -o 'F8:66'    vendor/v86/libv86.mjs   → F8:66         (0x42 = set-1 F8, drive.mjs sends 0x0A = '9')
$ grep -o 'ControlLeft:29' …                                  (0x1D, drive.mjs sends 0x14 = 'A')
Pc.prototype.kbd_send_code=function(a){this.enable_keyboard_stream&&(y(a),this.kbd_buffer.push(a),this.raise_irq())}
```
`type()` went through `keyboard_send_text` (v86's own mapper) and therefore *did* work — precisely the
asymmetry 0009 recorded ("type-select responds, Enter and chords do nothing").

Fixed in `spikes/win9x/input.mjs`: keys go out as DOM keyCodes via `emulator.keyboard_send_keys([...])`,
held modifiers as raw set-1 make/break (`ctrl 0x1D/0x9D`, `alt 0x38/0xB8`, `shift 0x2A/0xAA`), and the 8042's
`enable_keyboard_stream`/`use_mouse` flags are re-asserted after a state restore (defensive only: a restored
guest *does* get the flag back from `Pc.set_state` — unlike the mouse-enable trap of 0009 §Decision 6, which
really is mandatory — but the keyboard drops codes silently when it is off).

Proof, same scenario family, after the fix (`scenarios/n8-install.mjs`):
```
[drive] Ctrl+Esc -> region(2,250,170,200): {"mean":177.4,"top":[{"rgb":"192,192,192","pct":79.1}, …]}   ← Start menu open
[drive] autoplay visible after 12353 ms
[drive] after click(171,425) pointer at (168,432)  → InstallShield Welcome page
[drive] step 0 via enter … 4 pages later …  → "Setup is now complete" + Start Menu group + desktop shortcut
SCENARIO_OK  METRICS installMs 421243
```
So: **the installer runs in the browser, driven by the keyboard**, and none of 0009's three proposed next
steps (vmdisp9x, WINSTART.BAT, QEMU) was needed to get there. Ctrl+Esc, Alt+F4, Tab and Enter all work now.

## 10. Pointer gain and how to place the cursor honestly

`n6-cal2.mjs` measures the mapping without any cursor template: freeze the canvas (`snap()`), walk the host
pointer, diff the pixels (`diffBoxes()`) — a moved pointer leaves exactly two changed boxes, so the new
position is the one that is not where we parked.

| wanted (guest px) | box found | guest px per CSS px |
| --- | --- | --- |
| (40,40) | (32,32) | 1.6 (short move) |
| (120,90) | (112,82) | 1.9 |
| (300,200) | (292,192) | 2.0 |
| (520,300) | (512,292) | 2.0 |

Consequences: (a) walk at 0.5 CSS px per guest px (`input.mjs` default), (b) park by walking the *full*
container diagonal — an over-travel outside the container is silently dropped by v86's `may_handle()`, which
is why the first version of my `park()` did nothing, (c) any guest y beyond ~2×(canvas height) is
unreachable in one walk, so the builder should set the pointer speed to 1:1 (ADR 0012 decision 4), and
(d) the whole-screen arrow template in `boot-v86.html` is unsafe over artwork — `find-cursor.mjs` shows it
inventing 17 candidates on a desktop screenshot, all of them text glyphs.

## 11. Install + run, title by title

**Mega Math Blaster (Disc 1).** Autoplay 12.3 s after `set_cdrom`; the disc's launcher presents
`[Install]`/`[Quit]` (its `AUTORUN.INF` is 48 B and points at the teaser, and the disc's own README says
AutoPlay is the intended path — the ADR's earlier "no AUTORUN.INF on this disc" note is wrong); one click
starts InstallShield; the wizard is Welcome → *Information: "This program requires 256 colors or greater to
run"* → destination → copy → **"Setup is now complete"**, and Enter is enough for every page. The result:
`C:\WINDOWS\Start Menu\Programs\Mega Math Blaster` with 5 objects (game, editor, README, Davidson Product
Sampler Setup, Uninstall - Insert CD) and a desktop shortcut. Launching the title gives
`Microsoft DirectDraw — You must be running in 256 color mode or higher`; after OK the game does continue
and shows its player screen (`06-game-player-screen-16colours.png`, colours mangled), which is as far as this
guest can take it. Disc 2 was never requested by the installer.

**My Amazing Human Body.** Autoplay → **Apple Computer Software License** → Agree → **Complete Install**
(QuickTime for Windows 2.1.2, from the disc) → Movie Player opens and plays the disc's sample movie; the DK
setup finishes; the disc then asks *"Would you like to run My Amazing Human Body?"* (`05`, `06`). The title's
own window never appeared on the 16-colour guest, so DK is C2, not C3.

Audio: not verified (the runs use `--mute-audio`); the guest does expose `devices.sb16`, and all three dumps
remain single-data-track, so no CD-DA is involved.

## 12. Storage, timing, and the state-header inspection that changed the numbers

`save_state()` output starts with a JSON header (`{"buffer_infos":[{offset,length}…],"state":[…]}`), so a slot
can be audited offline. Two slots of the *same* machine, one run apart (`scenarios/n24-state-size.mjs`):

```
with CD mounted : 478,310,888 B   (largest buffer: 409,544,704 B = the ISO, 85.9 % of the file)
after eject     :  68,766,084 B   (largest buffers: 50,929,664 dirty hda + 8,388,608 VGA)
delta           : 409,544,804 B   vs ISO 409,544,704 B
zstd -19 of the ejected slot: 16,116,764 B in 8.0 s
zstd -19 of the DK slot (106,562,368 B): 26,952,718 B in 16.9 s
save_state() call: 62–398 ms   |   restore 478 MB slot: 3.4–4.9 s   |   restore 69 MB slot: 305–400 ms
OPFS usage after pruning: 66 MB of an 11.1 GB quota (five intermediate slots deleted
   as they were superseded; the box never went below 4.1 GB free)
```
So a mounted disc is copied into every slot byte for byte. 0009's "≈60 MiB per slot" was therefore *nearly*
right (its 139.8 MB measurement had a 90.4 MB disc inside it) and the app rule is `eject → save` (ADR 0012
decision 2). Timings for the install itself: 421 s wall for Mega Math Blaster (autoplay→complete, including
the copy and ~12 stable-image waits), ~310 s for the DK disc's autorun chain, dominated by guest CPU, not by
the network (everything was local).

Handoff artifact: the installed Mega Math Blaster slot is exported as
`~/retro-media/tmp/m69-native-installed-state.bin.zst` (69,370,756 B raw → 16,175,431 B at zstd-19). Put it
back with `window.__spike.opfs.write("m69/state.bin", await decompress(file))`, then
`restore({mem:128, stateOpfs:"m69/state.bin"})`, `set_cdrom(...)`, and launch by double-clicking the desktop
shortcut at guest (180,26) or by select+Enter in the Start Menu folder window.

Honesty line: everything above was installed **with the spike's own driver scripts, not through the app**.
The app-side path is builder-produced (ADR 0012's artifact layout); the milestone-6 checkbox "installer runs
in the browser" is now demonstrated, and "child presses one button and plays" still waits on a 256-colour,
1:1-pointer guest build.

## 13. Part 3 (2026-12-07, worker `win9x-display`): the 256-colour attempt, in full

Task: give the guest a ≥256-colour display driver, snapshot that as a base image, then play
Mega Math Blaster and DK My Amazing Human Body into real activities and test their native saves.
**Outcome: the driver install was driven to within one dialog of success twice, and never once
came up in 256 colours. Both titles therefore stay where ADR 0012 left them (C3 / C2) and the
256-colour guest is still the blocker.** Everything below is measured; the numbers are reproducible
with the scenarios named.

### 13.1 The emulated hardware was never the problem

`window.__spike.vgaInfo()` (new in `boot-v86.html`) reads v86's own VGA device, which is more honest
than a screenshot:

```
MODE[before] dispi enabled=false 0x0x32 dispi=0x0 vram=8388608 canvas=640x480 pciIds="34 12 11 11"
             on-screen colours=16          # exactly 16: the Standard-VGA ceiling
```

* `pciIds 34 12 11 11` = PCI **1234:1111**, i.e. QEMU standard VGA / Bochs DISPI, exactly the device
  `vmdisp9x`'s `[Qemu]` section is written for. Source: `src/vga.js` at the pinned commit
  (`pci_space = [0x34,0x12,0x11,0x11, 0x03,0x01, …]`, subsystem bytes `F4 1A 00 11` = 1AF4:1100,
  revision 0x00 → Win9x sees `PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_00`).
* DISPI (ports 1CE/1CF) is implemented and asserts bpp ∈ {4,8,15,16,24,32}, `MAX_XRES 2560`,
  `MAX_YRES 1600`; `VGA_MAX_MEMORY_SIZE` is 256 MB and this harness already asks for
  `vga_memory_size: 8 MB` (`vramBytes=8388608`), so no v86 option has to change.
* `svga_version = 45253` = `0xB0C5` — the Bochs VBE identity is already answering reads.
* `src/vga.js` even carries a comment about a Windows 9x VBE driver: *"XXX hack to make cmd.exe work
  on Win9x with vbemp driver"*, i.e. running a VBE display driver in this guest is a known-good
  configuration upstream.

So the guest needs **a driver, not more memory**, and the stock driver was read directly for the
first time (ADR 0012 could only infer it): *Driver File Details* →
**`C:\WINDOWS\SYSTEM\vga.drv`, Provider Microsoft Corporation, file version 4.10.1998**, plus
`vmm32.vxd` (`docs/screenshots/math-blaster-6-9/09-stock-driver-file-details.png`). The Device
Manager calls the device **"Standard Display Adapter (VGA)"** (ADR 0012 wrote "Standard PCI Graphics
Adapter (VGA)" — that is the Windows 2000 name).

### 13.2 Driver choice: vmdisp9x (MIT), and the one line its INF must change

Chose **JHRobotics vmdisp9x 2D driver v1.2025.0.119b** over VBEMP 9x:

| | vmdisp9x | VBEMP 9x |
| --- | --- | --- |
| licence | MIT, verified by reading `licence.txt` inside the release zip | "free for non-commercial", no OSI licence text in the download → not shippable in a product recipe |
| QEMU std VGA / Bochs VBE | native `[Qemu]` section (`qemumini.drv` + `qemumini.vxd`, mini-VDD, DirectDraw via VMHal9x) | generic VBE through the INT 10h BIOS |
| shape of the distribution | ships a ready **1.44 MB FAT12 floppy image** (1,474,560 B) and a 355,886 B zip | Windows installer + ISO |
| sources | <https://github.com/JHRobotics/vmdisp9x> (README, `releases/latest`, `src/vga.js` cross-check) | <https://bearwindows.zcm.com.au/vbe9x.htm> |

Downloaded (outside the repo, `~/retro-media/_drivers/vmdisp9x/`, sha256 as published by GitHub):

```
vmdisp9x-2d.zip  355,886  e0d698a6089347a6a619ed439c092f247392fbafac6b342f4651c1380911fb23
vmdisp9x-2d.ima 1,474,560 96eed45b78672d94f8a90dfa7806dd95a71c2114d22c568ec857a07efd174a63
```

**The blocker inside the INF.** `[Mfg.VM]` offers
`%QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111`, but a Win98 PCI device's *compatible-ID list* is
`VEN/DEV/SUBSYS/REV`, `VEN/DEV/SUBSYS`, `VEN/DEV/CC_ccccc`, `VEN/DEV/CC_cccc` — never a bare
`VEN&DEV`. Measured consequence: Have Disk against that disk offered only
**"VESA ISA Adapter"** (matched through the class line `PCI\CC_0300`), and answered a full-path
query with *"The specified location does not contain information about your hardware"*
(`docs/screenshots/math-blaster-6-9/10-vmdisp9x-select-device.png`). `make-driver-floppy.sh` therefore
adds the line the guest can actually match:

```
%QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_00
```

After that patch the guest **did** start installing the `[Qemu]` section: at the next boot the PnP
wizard ran with the caption `%QemuStd.DeviceDesc%` (the string table was mid-parse) and asked for
`qemumini.vxd` from the disk labelled `VMDISP9X` — see 13.4. The same script rewrites
`[SourceDisksNames]` to an 11-character label (`VMDISP9X`) that a FAT volume can actually carry, and
copies the INF to **`OEMSETUP.INF`**, the file name Win9x's Have Disk looks for on a disk root.

### 13.3 Getting files into the guest: two working routes, and a FAT12 writer of our own

This box has no `mtools`/`mformat`, no `mkisofs`/`genisoimage`/`xorriso` and no sudo, so the task's
"second CD ISO or a FAT floppy" option had to be built from scratch. New tool
**`spikes/win9x/fat.mjs`** (no dependencies) writes and reads 1.44 MB FAT12 images:

```
$ node fat.mjs mk ~/retro-media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima --label VMDISP9X … 15 files …
  payload 695,908 B, cluster-aligned 699,904 B, root 15/224 entries, FAT space left 757,760 B
```

and the guest agrees, for an image holding 18 of those files (`docs/screenshots/dk-human-body/09-driver-floppy-in-guest.png`):

```
Volume Serial Number is 1234-5678      Directory of A:\
BOXVMINI DRV 15,534  BOXVMINI VXD 21,063  LICENSE TXT 1,088  QEMUMINI DRV/VXD 15,534/21,123
README TXT 13,335    TRAY3D EXE 52,224    VERSION TXT 91     VESAMINI DRV/VXD 15,618/26,331
VESAMODE EXE 50,176  VMDISP9X DLL 39,936  VMDISP9X INF 11,495  VMHAL486/VMHAL9X 151,552/386,048
VMWSMINI DRV/VXD 15,596/42,671  INSTALL BAT 174
18 File(s)  879,589 bytes        0 Dir(s)  573,440 bytes free
```

(The image written later by `make-driver-floppy.sh` holds 21 files, sha256 `8d22e62b…33bf3`; it was
checked offline with `fat.mjs ls`/`cat`, not re-mounted, so the in-guest proof above is for the
18-file variant of the same writer.)

Three real bugs were found and fixed while writing it, each of which is a trap for the next
implementation: (1) a FAT12 entry is 12 bits — masking the *value* with `0xFF` truncated every chain
entry ≥ `0x100` and every `0xFFF` end-of-chain to `0xFF`, and Win98 answered that with
*"General failure reading drive A"*; (2) end-of-chain must be ≥ `0xFF8`, not `0xFF`; (3) the standard
1.44 MB layout is **1 sector/cluster with a 9-sector FAT**, and the DOS 3.31+ extended BPB signature
`0x29` belongs at offset `0x26`, not `0x24`. A volume-label directory entry (attribute `0x08`) also
occupies root entry 0, so file entries must start at 1. Upstream's published `.ima` reading correctly
in the same guest (`dir a:` → volume `JHR`, 17 files, 879,415 bytes) was the control that proved the
guest, not v86, was rejecting my first images.

`set_fda({url})` hot-inserts after a state restore (13 ms, `fdcInfo()` confirms
`type:4, hasBuffer:true, bytes:1474560, tracks:80, heads:2, sectors:18`); the floppy is *not* part of
a saved state's drive contents, so every scenario that reboots has to re-insert it before the first
`Enter`.

### 13.4 How far the Device Manager walk gets, and the two ways it dies

Keyboard-only, no coordinate guesswork (all five steps verified in `shots/n3*`, `shots/z*`):

```
Win+R → control sysdm.cpl,,1                       System Properties, Device Manager tab
Tab, Down×3, Right, Down                            tree focus → "Display adapters" → the adapter
Tab, Enter                                          Properties → "Standard Display Adapter (VGA) Properties"
Ctrl+Tab, Tab, Enter                                Driver tab → Update Driver…
Enter, Down, Enter                                  wizard: intro → "Display a list…" → manufacturer/model
Alt+H, Enter                                        Have Disk → Install From Disk (field pre-filled "A:\") → scan
Down, Enter                                         Select Device → Show all devices → OK
Shift+Tab, Enter                                    "Update Driver Warning" → Yes
Enter, Enter                                        Next → Finish  →  Copying Files…
```

Two distinct failures, both recorded:

1. **A missing file on the source disk.** The `[Qemu]`/`[VESA]` copy lists need
   `qemumini.drv`, `qemumini.vxd`, `vmdisp9x.dll`, `vmhal486.dll`, `vmhal9x.dll`. My first floppy
   omitted `vmdisp9x.dll` (a file-list slip when I swapped the patched INF in), and the wizard
   stopped at *"The file 'vmdisp9x.dll' on VMDISP9X cannot be found"* with the correct label already
   matched (`docs/screenshots/math-blaster-6-9/11-vmdisp9x-copying-files.png`). The hda dirty-block
   count at that point had already risen 23,894 → 26,382 (≈1.2 MB), so the copy was really running.
2. **A hard CPU reset during a pending copy loses the install.** To reboot without a Windows
   shutdown dialog I used `emulator.restart()` (the API exists in this build,
   `Q.prototype.restart → v86.restart`). Twice, the next boot came back as
   *"Microsoft Registry Checker — You Have Restored a Good Registry: Windows found an error in your
   system files and restored a recent backup of the files to fix the problem"*
   (`docs/screenshots/math-blaster-6-9/12-registry-checker-rollback.png`), i.e. Win98 rolled the
   registry back to the pre-install copy. **A display-driver install must be restarted by Windows
   itself (Start ▸ Shut Down ▸ Restart), never by resetting the emulator mid-copy.** That is a
   builder-recipe requirement, not a v86 bug.

The third route tried — skipping the wizard entirely with `regedit /s vm.reg` (the INF's
`[Qemu.AddReg]`+`[VM.AddReg]` written out against `Services\Class\Display\0000`) plus
`INF_SYS.BAT` — also ended in the Registry Checker screen. The hand-written registry edit is
probably wrong about the *driver-key index* (0000 vs 0001) or about a value the class manager
validates; before anyone retries it, export the key from the guest (`regedit /e a:\out.reg
"HKEY_LOCAL_MACHINE\System\CurrentControlSet\Services\Class\Display"`) and read the floppy back —
v86 keeps floppy writes in the drive buffer, and `fdcInfo()`/`fat.mjs cat` can pull it out, which
makes the guest→host path as easy as the host→guest path.

### 13.5 Dialog geometry: what had to be built to click at all

ADR 0012's pointer work holds (0.5 CSS px per guest px, park by over-travel, diff-based locating),
but two more things are needed for *dialogs*:

* Win98 cascades every dialog, so a coordinate read off one screenshot is wrong in the next run
  (the same wizard appeared at guest `(124,131)` and at `(127,89)` in runs two minutes apart).
  New harness probe **`titleBars()`** finds an active title bar as a run of ≥200 navy pixels and
  merges the caption-induced breaks; scenarios then click `bar + offset`, and the offsets are stable
  because a dialog's own layout is fixed.
* The residual aim error is **vertical** and up to ~20 px, because the diff-locator sometimes locks
  onto a dialog's own repaint instead of the pointer (`moveTo(284,41)` reported `err (4,-1)`,
  `err (4,-15)` across fixups). A 22-px-tall button is marginal. Keyboard activation is the reliable
  path, and Enter on the default button works throughout the wizard — with the one trap that
  **the focus ring starts on `Cancel`** in the Update Driver Wizard, so Enter must never be the first
  keystroke there; `Shift+Tab` moves `No → Yes` on the confirmation box.
* `Start ▸ Run` by accelerator is flaky; **Win+R is not** (`chord(["win"],"r")`, used by every
  scenario here).

### 13.6 Audio

An SB16 really is enumerated in the guest — Computer ▸ Properties ▸ *IRQ* lists
**"Sound Blaster 16 or AW-E32 or compatible" at IRQ 05**, `Standard Floppy Disk Controller` at 06,
`Realtek RTL8029(AS) PCI Ethernet NIC`, `Intel 82371SB PCI Bus Master IDE Controller`
(`docs/screenshots/dk-human-body/10-guest-sb16-irq-map.png`). v86 implements `devices.sb16` and the
three dumps remain single-data-track, so no CD-DA is involved. **Nothing audible was verified**:
every run here uses Chromium's `--mute-audio`, and capturing the guest's PCM output would need the
harness to tap `speaker`/`sb16` — an explicit, still-open task, not a claim.

### 13.7 Storage and disk floor

Slot sizes seen in this session (raw, CD ejected, floppy inserted — the floppy costs 1.44 MB):

| slot | bytes | note |
| --- | --- | --- |
| `m69-native` (handoff base) | 69,370,756 | unchanged; the handoff file `~/retro-media/tmp/m69-native-installed-state.bin.zst` is intact |
| post-wizard, pre-restart | 73,475,936 | +4.1 MB raw: the driver files in the dirty hda blocks |
| after a boot with a pending copy | 78,766,496 … 83,753,404 | registry churn, then the rollback |
| `vminst` (hand-registry route) | 81,138,784 | rolled back at boot; deleted |

All intermediate slots except the handoff base were deleted (`opfs-prune.mjs`); OPFS is back to
66 MB. `df -h ~` floor this session: **4.3 GB free** (never below the 4 GB rule); nothing new was
downloaded except the 1.8 MB of driver artifacts, and no game media was copied twice.

### 13.8 Level, and what the next worker should do

* `math-blaster-6-9`: **C3** (unchanged). It boots to its own player screen in 16 colours and refuses
  DirectDraw; no math round was entered, because the guest still cannot do 256 colours.
* `dk-human-body`: **C2** (unchanged). Not re-installed in this session (the disc's chain —
  QuickTime 2.1.2 from the disc, then setup — is ~5 minutes of wizard, and the title cannot render on
  the guest that exists).
* Next steps, in the order that will pay: (1) rebuild the floppy with `make-driver-floppy.sh` — run
  at the end of this session, it now emits the complete 21-file image every copy list needs
  (4 `.drv`, 4 `.vxd`, `vmdisp9x.dll`, `vmhal486/9x.dll`, `tray3d.exe`, `vesamode.exe`, the three
  text files, patched `VMDISP9X.INF` + `OEMSETUP.INF`, `INSTALL.BAT`, `INF_SYS.BAT`, `vm.reg`;
  sha256 `8d22e62b…33bf3`, upstream's own floppy `96eed45b…74a63` alongside it), (2) run
  `scenarios/n32-install.mjs`, (3) when the copy is done, restart **through
  Windows** (Ctrl+Esc, `u`, Restart) and only then snapshot the base slot, (4) `n34-verify.mjs` reads
  DISPI and photographs the palette dropdown, (5) only then gameplay and native saves. If the wizard
  stays stubborn, the deterministic builder path is 13.4's `regedit /e` export first, `vm.reg` second.
* Honesty line for this session: no screenshot in this document shows a game in 256 colours, because
  no such state was ever reached.

## 14. Part 4 (2026-12-07, worker `win9x-256`: the driver install, in the guest's own words)

Task: finish ADR 0016 — persistent 256 colours, then play Mega Math Blaster and DK My Amazing
Human Body. **Outcome: 256 colours still not reached, so both titles keep their levels (C3 / C2)
and neither was re-run.** What this session adds is the reason, taken from the guest's own
registry rather than from v86's source, plus a guest→host channel that makes that possible.
Everything below is measured; `scenarios/n38, n40, n42, n44…n49, n52…n59` are the runs.

### 14.1 A guest→host channel, so the guest can be *read* instead of guessed

`set_fda({url})` hands drive A: a plain ArrayBuffer backing store (libv86's `z` buffer class,
whose `.set` writes straight into `.buffer`), so files the guest writes to A: stay in the page
and come back out whole. New probe **`__spike.floppyImage()`** (`boot-v86.html`) returns the
1,474,560-byte image and `fat.mjs`'s reader parses it host-side. Insert, `regedit /e`, pull:

```
$ SLOT=m69-native node drive.mjs scenarios/n38-hwid.mjs --port 9733 --profile .p-n9x
[drive]   ~/.cache/rl-work/win9x-256/PCI.REG: 17602 B
[drive]   ~/.cache/rl-work/win9x-256/DISP.REG: 42673 B
```

Two bugs found on the way, both fixed in files of this task: `opfs-prune.mjs` deleted its
positional arguments when `--delete` was absent (`indexOf` → `-1` → `slice(0)`), and `fat.mjs`
ran its argv CLI **at import time**, so importing `readDir` printed `usage:` into the scenario
and exited — now guarded by a `pathToFileURL(process.argv[1])` main-module check.

### 14.2 What the guest actually enumerates, and why ADR 0016's patch could not match

`HKLM\Enum\PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_02\BUS_00&DEV_02&FUNC_00`:

```
"HardwareID"    = PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_02, …&SUBSYS_11001AF4,
                  …&REV_02&CC_0300, …&CC_030000, …&CC_0300
"CompatibleIDs" = PCI\VEN_1234&DEV_1111&REV_02, PCI\VEN_1234&DEV_1111, …&CC_030000, …&CC_0300
"DeviceDesc"    = VBE Miniport - Standard PCI Graphics Adapter (VGA)
"Driver"        = DISPLAY\0001        "Mfg" = Anapa Corp.
```

Three corrections to ADR 0016:

1. **The revision is `REV_02`, not `REV_00`.** 0016 §"What was measured" 1 inferred `REV_00`
   from the revision byte in `src/vga.js` and patched the INF with it; the guest reports 0x02,
   so that patch matched nothing and every later conclusion built on it ("the published INF is
   invisible to the compatible filter") is unfalsified but not what blocked us. The INF patch
   in `make-driver-floppy.sh` now writes all three forms the guest reports (REV_02, REV_00,
   SUBSYS-only) so the revision byte can't matter again.
2. **A bare `PCI\VEN_1234&DEV_1111` *is* in this guest's CompatibleIDs list** — 0016's premise
   that a PCI compatible-id list never contains the bare form is wrong for Win98 SE here, so
   the *published* INF would match the PCI device untouched.
3. **The device the wizard edits is not the PCI device at all.** `HKLM\Enum\Root\*PNP0900\0000`
   says `HardwareID=*PNP0900`, `DetFunc=*:DETECTVGA`, `InfName=MSDISP.INF`,
   `Driver=Display\0000` — a **root-enumerated legacy ISA VGA**, and `Class\Display\0000`
   (the first/primary key) is `MSDISP.INF [VGA]`, `DEFAULT\drv=vga.drv`,
   `DEFAULT\Mode=4,640,480`. *That* is the desktop, and it is why Have Disk offered
   "VESA ISA Adapter": `%VESAISA.DeviceDesc%=VESA, *PNP0900` is the INF's **correct** line for
   this device, which 0016 §13.2 dismissed as a class-line accident. The PCI instance
   (`DISPLAY\0001`, Anapa VBE Miniport, `DEFAULT\Mode=8,640,480`, 201 MODES subkeys) is a
   *second* display adapter that owns no screen.

And the driver files are already in the image: `dir c:\windows\system\v*emp*` →
**`VBEMP.DRV 18,464 B 02-14-14`**, `dir c:\windows\system\vbe.*` → **`VBE.VXD 5,317 B`**
(`n42`). v86's shipped Win98 guest came with a VBE miniport installed on the PCI instance.

### 14.3 The wizard was never going to work, and four runs prove it

Runs n41 (Enter-only), n44 (Enter on the warning), n45 (Alt+Y), n46 (click the row, then
Alt+Y) — each followed by `regedit /e` of `Class\Display` and a pull. The export came back
**byte-identical, 42,673 B, `InfPath=MSDISP.INF`, `DEFAULT\Mode=4,640,480`, every time**: no
copy, no re-bind, nothing. Two traps cost a run each and are now in the code comments:

* the **"Update Driver Warning" defaults to No**. ADR 0016 §13.5's Shift+Tab-then-Enter moved
  the ring to Yes but the next Enter went to the wizard behind it; `Alt+Y` is the right key.
  Detection must not use the *count* of `titleBars()` rows either — the probe reports the
  wizard's **navy selected list-row** as a title bar (`{x:140,y:210,w:219,h:1}`, 15 px tall)
  while the real caption is `{x:127,y:89,w:435,h:18}`, so "is a modal up" lies. Sorted by `y`
  and take `[0]`, or check `h >= 8`.
* ADR 0016 §13.4's *other* failure mode is now confirmed as **avoidable, not inherent**: the
  registry edits below survived two `user.exe,ExitWindowsExec` restarts each, with no Registry
  Checker screen at all. Hard-reset-mid-copy was the whole problem; the rule stands.

The wizard is also offering the wrong thing to begin with: a **PCI** model to an **ISA** device.
Its own Models list says so — `Standard Display Adapter (VGA) [4-23-1999]` and
`VBE Miniport - Standard Graphics Adapter (VGA) [2-14-2014]`
(`docs/screenshots/math-blaster-6-9/21-…png`).

### 14.4 The no-dialog route: it takes, it persists, and it still isn't 256 colours

Following 0016's advice (export first, then edit), `make-fix-floppy.sh` writes
`vesa0.reg`/`qemu0.reg`/`vbemp0.reg`/`vbemp1.reg` from the *exported* shape — same keys, same
REG_SZ types (`"RefreshRate"="-1"`, `"DDC"="1"` are strings in the guest) — and `n47-dosfix.mjs`
applies `a:\fix*.bat`, restarts through Windows, and re-exports. Results:

| run | FIX= | `Class\Display\0000` after **two** Windows restarts | DISPI | distinct on-screen colours |
| --- | --- | --- | --- | --- |
| n47b | `vbemp` | `ANAPAC~1.INF [PCIVID]`, `Mode=8,640,480`, `drv=vbemp.drv`, `minivdd=vbe.vxd` | `enabled=false` | 14 → 15 |
| n53 | `vesa` (MIT) | `VMDISP9X [VESA]`, `drv=vesamini.drv` | `enabled=false` | 15 |
| n58 | `qemu` (MIT, DISPI direct) | `VMDISP9X [Qemu]`, `drv=qemumini.drv` | `enabled=false` | 15 |

So the class key is now *whatever we want it to be, durably* — `docs/screenshots/
math-blaster-6-9/20-settings-tab-driver-swapped-still-16-colours.png` shows Display Properties
saying `Display: Default Monitor on VBE Miniport - Standard PCI Graphics Adapter (VGA)` with
`Colors: 16 Colors` — and v86's `svga_enabled` still never goes true, so no mode was ever
programmed. Two things follow:

* Windows writes these keys itself at boot (`EnumDriverStack=enumfile.dll,EnumDisplayDriverStack`
  rebuilds `Class\Display` from `C:\WINDOWS\INF\OTHER\*.INF`). The hand-written `vm.reg` that
  0016 §13.4 blamed on a bad index was probably fine; it just never got a clean shutdown.
  **A class-key edit that skips the class installer changes what Windows *says*, not what the
  VDD loads.**
* Binding the *device* rather than the key was also tried (n52: `Enum\Root\*PNP0900\0000` →
  `Driver=Display\0001`, verified in the export, survived a reboot): still `enabled=false`.
  So was ticking **"Remove from this hardware profile"** on the ISA adapter's General tab
  (n55/n56 — the tick is visible in `…/23-remove-from-hardware-profile-ticked.png`, and after a
  clean restart Win98 had re-created the device: `Display\0000`, `MSDISP.INF`, 15 colours).
  **Win98 will not give up its primary legacy VGA from inside the running desktop.**

`ExtModeSwitch=1` (let the driver switch modes itself instead of via the VBIOS — the documented
answer when a VBE driver loads but enumerates no modes) **was run but is void**: my own image
named it `FIXVBEMP1.BAT`, which truncates to `FIXVBEMP.BAT` in 8.3 and collided with the other
batch, so `n57` applied the wrong file and the key came back unchanged. The generator now names
it `VBEMP1.BAT` (verified unique in `fat.mjs ls`) — that single retry is cheap and still open.

### 14.5 The one next experiment, and why it comes before any driver choice

Every hypothesis left makes the same measurement unnecessary if this one says "no":

> **Can v86's Bochs-VBE/DISPI path be programmed from inside the emulated guest at all?**
> `a:\vesamode.exe 100` — vmdisp9x's own mode-setter, on `fixdisp.ima`, calls `INT 10h AX=4F02`
> from a DOS box inside Windows, with no Windows display plumbing in the way. Read
> `__spike.vgaInfo()` immediately after. Prepared as `scenarios/n59-vesamode.mjs` (not run:
> the session ran out of budget). `dispi enabled=true 800x600x8` ⇒ the hardware path works and
> the remaining problem is Win98's install plumbing (fix: install a *PCI* driver by removing
> `Enum\Root\*PNP0900` **offline**, i.e. in the saved state before Windows ever boots with it,
> or set `ConfigFlags` so the PCI instance enumerates first). Still `enabled=false` ⇒ v86's
> VBE path is unusable from this guest, milestone 6's Win9x titles need a different emulator
> or a DOS/Win3.1 edition, and ADR 0016 should be superseded on that evidence.

> Superseded by ADR 0033: the "different emulator" turned out to be js-dos DOSBox-X with a prepared
> drive (see banner above); the `vesamode` probe was never needed.

### 14.6 Levels, storage, honesty

* `math-blaster-6-9` **C3** unchanged; `dk-human-body` **C2** unchanged. Neither was re-run:
  the guest's rendered depth did not change, and 0012/0016 already recorded the DirectDraw
  refusal and the never-appearing DK window on exactly this configuration.
* Slots: every intermediate slot from this session (`drv`, `drv2`, `vesa8`, `vb8`, `pal256`,
  `vesamit`, `bind1`, `s256`, `dropisa`, `vbe1`, `q8`, `vesa8`) was deleted; OPFS is back to the
  69,370,756 B `m69-native` handoff base, and the only new media under `~/retro-media/` is
  `_drivers/vmdisp9x/fixdisp.ima` (1,474,560 B, sha256 `8dd569a2…c368`) plus the regenerated
  `vmdisp9x-2d-mk.ima` (`cc198d68…3014`, INF now with the REV_02 line). Scratch
  (`~/.cache/rl-work/win9x-256`) deleted. `df -h ~` floor this session: **3.3 GB free** — the
  floor is shared with four other workers (their scratch was 794 MB + 673 MB at one point); my
  own footprint peaked at one 78 MB slot plus 1.4 MB of images and was pruned to zero.
* Honest negative result: this session did **not** achieve the task's step 1, therefore not
  step 2 either. It did move the blocker from "the INF's hardware ID is wrong" (0016) to "the
  desktop belongs to a root-enumerated legacy ISA VGA that Win98 will not hand over, and the
  VBE mode switch never reaches the hardware" — which is a different, smaller, and testable
  claim, and 14.5 is the test.
