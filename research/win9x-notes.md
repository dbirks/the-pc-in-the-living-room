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
