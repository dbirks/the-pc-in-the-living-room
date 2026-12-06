# ADR 0001 — DOS runtime: js-dos 8.5.4, self-hosted, offline-first

- Status: accepted (for the DOS / `backend: "dosbox"` path; `dosboxX` verified with a DOS
  program only, no Windows guest yet; no app code depends on this yet)
- Date: 2026-12-06
- Evidence: `spikes/jsdos/` (harness + `shots/*.png`), `fixtures/dos-counter/`, and the literal
  test output quoted under "Verification". Re-run with `cd spikes/jsdos && node persist.spec.mjs`.

## Context / Options considered

Milestone 1 of the runbook (`docs/retro-learning/05-coding-agent-runbook.md`) demands a real,
measured answer before any app code is written: can the current js-dos run a DOS program
**fully offline from our own files**, can that program **write a file** (`SAVE.DAT`), and does
the change **survive closing the whole browser** and reopening the same profile with no
network. The product is an offline PWA for a 7–8-year-old; nothing may be fetched from a CDN
at play time, and saves must live on the device.

## Decision

Use **`js-dos@8.5.4`** (npm `latest` at time of writing; `dist-tags`: latest 8.5.4, beta
0.80.25) with its bundled **`emulators` 8.5.3** backend, self-hosted from our own origin,
`backend: "dosbox"` (DOSBox, WASM, worker thread) for plain DOS games. Persistence uses
js-dos' own **local filesystem-change saves in OPFS** (default `opfsRoot: "jsdos"`), keyed by
bundle URL. Offline serving of the runtime files is our job (service worker + long-lived HTTP
cache), not js-dos'.

`backend: "dosboxX"` is available and works for DOS programs from the same bundle
(`spikes/jsdos/dosboxx-check.mjs` → PASS); keep it for the Windows 3.x / 9x milestones.

## Verified working API (exact calls)

Everything below was executed in `spikes/jsdos/persist.spec.mjs` (Chromium 159 via Playwright
1.65.2, headless, Linux).

```html
<link rel="stylesheet" href="/vendor/js-dos/js-dos.css">
<script src="/vendor/js-dos/js-dos.js"></script>          <!-- classic script, sets window.Dos -->
<div id="dos"></div>
<script type="module">
const props = window.Dos(document.getElementById("dos"), {
  url: "/bundles/counter.jsdos",          // same-origin .jsdos bundle (ZIP); persistence key
  pathPrefix: "/vendor/js-dos/emulators/",// emulators.js, wdosbox.js, *.wasm are loaded from here
  pathSuffix: "",
  backend: "dosbox",                      // "dosbox" | "dosboxX"
  backendLocked: true,
  workerThread: true,                     // backend in a DedicatedWorker
  renderBackend: "canvas",                // "webgl" | "canvas"; canvas = no GPU needed (headless/CI)
  offscreenCanvas: false,
  autoStart: true,                        // skip the "play" prerun window
  kiosk: true,                            // hide the sidebar
  volume: 0,
  opfsRoot: "jsdos",                      // OPFS folder for saves + bundle cache
  onEvent: (name, arg) => {               // "emu-ready" | "ci-ready" | "bnd-play" | "open-key" | "fullscreen-change"
    if (name === "ci-ready") window.__ci = arg;   // CommandInterface
  },
});
window.__props = props;                   // DosProps
</script>
```

```js
// after onEvent("ci-ready"):
await __ci.screenshot();                  // ImageData of the emulated screen (320x200 for mode 13h,
                                          // 640x400 on dosboxX). Throws "No frame received" for the
                                          // first ~1 s after ci-ready -> retry.
__ci.sendKeyEvent(32, true); __ci.sendKeyEvent(32, false);  // KBD_space == 32
await __ci.fsReadFile("SAVE.DAT");        // Uint8Array; only the volume-relative path works
await __ci.fsTree();                      // {name:".",nodes:[...]} with file sizes
await __ci.getRunningProgram();           // "COUNTER"
await __props.save();                     // -> true; = __ci.persist(true) + write to OPFS
await __props.getLocalChanges("/bundles/counter.jsdos.changes"); // Uint8Array (ZIP) or null
await __props.getVersion();               // ["8.5.4", emulators version]
await __props.stop();                     // clean ci.exit()
```

Keyboard input through the real DOM also works: js-dos binds `keydown`/`keyup` on `window`
(`src/window/dos/dos-runtime.tsx`), so `page.keyboard.press("Space")` reached the guest
(asserted separately from the injected events).

### Bundle format

`.jsdos` = ZIP (stored entries are fine) with the payload at the root and config under
`.jsdos/`:

```
COUNTER.COM                 584 bytes
.jsdos/dosbox.conf          (mount c . / c: / COUNTER.COM)
.jsdos/jsdos.json           {"version": "8"}
.jsdos/readme.txt           optional
```

`spikes/jsdos/make-bundle.mjs` writes this with a ~60-line dependency-free ZIP writer
(verified against `python -m zipfile`). js-dos only checks the local header `PK\x03\x04`
(`readBundleConfig`) and then asks `emulators.bundleConfig()` for `.jsdos/dosbox.conf` +
`.jsdos/jsdos.json`; if `jsdos.json` is missing it falls back to `{version: <emulators version>}`.

### Self-hosted asset manifest (from `node_modules/js-dos/dist`, exact byte sizes)

Minimum for the `dosbox` backend (2 299 763 bytes ≈ 2.3 MB, before compression):

| file | bytes | needed |
| --- | --- | --- |
| `js-dos.js` | 330 455 | yes (UI + `Dos()`) |
| `js-dos.css` | 118 505 | yes |
| `emulators/emulators.js` | 91 065 | yes (loaded by js-dos via `pathPrefix`) |
| `emulators/wdosbox.js` | 114 763 | yes (worker entry) |
| `emulators/wdosbox.wasm` | 1 459 535 | yes (DOSBox) |
| `emulators/wlibzip.js` | 72 957 | yes (bundle read/merge/persist) |
| `emulators/wlibzip.wasm` | 112 483 | yes |
| `emulators/wdosbox-x.js` / `.wasm` | 285 604 / 8 045 941 | only for `backend: "dosboxX"` (total 10 631 308 bytes ≈ 10.6 MB) |
| `emulators/wdosbox-x-jspi.*`, `wdosbox-x-dbg.*` | 15.9 MB combined | optional (JSPI / MCP debug builds) |
| `emulators/file-explorer.js/.css/*` | ~283 KB | optional (OPFS file explorer UI) |
| `emulators/webrtcnet.mjs/.wasm` | ~175 KB | optional (IPX multiplayer) |

`.map` / `.symbols` files are dev-only; do not ship them. js-dos does **not** use
`SharedArrayBuffer` (0 matches for `SharedArrayBuffer` in `dist/js-dos.js` and every
`dist/emulators/*.js`), so **no COOP/COEP / cross-origin isolation is required** — the spike
served the page with none and everything worked, including the audio worklet path
(`audioWorklet: true` is hard-coded in js-dos' own CI creation).

## How persistence works (and its limits)

1. `url: "/bundles/counter.jsdos"` → js-dos computes the changes key
   `url + ".changes"` (overridable with `fsChanges.urlToKey`).
2. On start, changes are pulled from OPFS (`<opfsRoot>/saves/<key>` with `://` and non
   `[A-Za-z0-9._-]` characters replaced by `_`; in the spike: `jsdos/saves/_bundles_counter.jsdos.changes`)
   unless `fsChanges.pull` is provided. The bundle itself is cached in
   `<opfsRoot>/caches/bundles/<same sanitised key>`.
3. The backend gets `[bundle, changes]`: the changes ZIP is unpacked **over** the bundle, i.e.
   it is a pure filesystem overlay. `DosProps.save()` calls `CommandInterface.persist(true)`
   ("onlyChanges"), which asks the backend to pack the dirty files into a ZIP (measured: 116
   bytes for our 2-byte `SAVE.DAT`), then stores it under the key (`putChanges`) or hands it to
   `fsChanges.push(key, data)` if the app supplies one. That hook is the intended integration
   point for our own backup/export format.
4. Consequences / limits:
   * **Filesystem changes only.** No RAM/CPU snapshot is taken by `save()`; a guest that keeps
     state in memory and writes only on exit will lose that state unless it is given a
     keypress/quit. Exact-resume (MSB "machine snapshot" cases, runbook M5) is a different
     mechanism (`sendBackendEvent({type:"wc-trigger-event", event:"hand_savestate"})` /
     `hand_loadstate`, plus `quickSave`); not exercised in this spike.
   * The key is the bundle **URL**. Moving/renaming a bundle file orphans its saves — our DB
     must store a stable save key and pass `fsChanges.urlToKey` if we ever want to rename.
   * `DosProps.save()` returns `false` (no-op) when the session was started from
     `dosboxConf` + `initFs` instead of `url`, because `bundleChangesUrl` is `null` in that
     path (`src/player-api-load.ts` / `src/player-api.ts`) — read from source, not exercised.
     Games must be shipped as real `.jsdos` files at stable URLs.
   * The bundle is served from the OPFS bundle cache before any network fetch
     (`src/host/bundle-storage.ts`), so replacing a game's bytes at the **same URL** does not
     update the running copy — version bundle URLs.
   * js-dos only saves when asked: `autoSave: true` triggers `save()` on fullscreen-exit and
     pointer-lock-exit only. Our app must call `props.save()` itself (visibilitychange / pagehide
     / after a play session) — that is what the spike does.
   * `applySockdriveOptionsIfNeeded()` disables saving when the bundle config mounts a
     `.qcow2` image (`canSave(false)`), which matters for the planned Windows guests.
   * Nothing in js-dos enforces a storage quota; `navigator.storage.estimate()` is only shown
     in its UI. We must handle quota + our own export/backup.

## Offline loading (what the spike actually did)

Chosen approach (recorded per the task): **the HTTP server is stopped** for the second run and
Playwright aborts *every* request (`context.route("**", abort)`), i.e. nothing can reach the
network — stronger than `setOffline(true)`, which also blocks `127.0.0.1`.
`spikes/jsdos/sw.js` is a cache-first service worker (precache of the 12 core URLs + store
everything else same-origin); `server.mjs` serves emulator assets with
`Cache-Control: public, max-age=31536000, immutable`, so the HTTP disk cache is a second
safety net (js-dos fetches the bundle with `cache: "no-store"`, which still hits the SW
handler). Run 2 evidence: route interceptor saw **0** requests, all 9 resource timings report
`transferSize: 0`, the server access log did not grow (the port was closed).
Consequence for the app: precache the runtime assets with `vite-plugin-pwa` (or equivalent) —
js-dos' own OPFS bundle cache only covers the `.jsdos` file, never the wasm.

## Verification

Commands run (Arch Linux, Node 26.13.1, pnpm 12.23.0, Playwright 1.65.2 / Chromium 159
headless, SwiftShader available but `renderBackend: "canvas"` used):

```
fixtures/dos-counter/build.sh                  -> COUNTER.COM 584 bytes
spikes/jsdos: node make-bundle.mjs             -> bundles/counter.jsdos (1425 bytes)
spikes/jsdos: node persist.spec.mjs            -> PASS 19/19 assertions   (clean profile, run A)
spikes/jsdos: node persist.spec.mjs            -> PASS 19/19 assertions   (clean profile, run B)
spikes/jsdos: node persist.spec.mjs            -> PASS 19/19 assertions   (clean profile, run C, after
                                               the final rebuild of COUNTER.COM from the committed source)
spikes/jsdos: node dosboxx-check.mjs           -> PASS (dosboxX)
```

The 19 assertions cover, in order: screen shows counter 0 on a fresh profile; a trusted
`page.keyboard.press("Space")` and two `sendKeyEvent(32,…)` injections move it to 3 and change
the background colour; `C:\SAVE.DAT` == `[3,0]` inside the guest; `props.save()` → `true`; the
changes blob is a ZIP in OPFS (`jsdos/saves/_bundles_counter.jsdos.changes`, 116 bytes); the
12 core assets are SW-cached; no request left the origin. Then the browser is closed, the
server killed, and the *same* profile reopened: the page and emulator boot, the guest redraws
`00003`, `C:\SAVE.DAT` is back, and the pixel probe (background RGB, 5×15 glyph mask, hint
bar) is identical to the pre-restart probe.

Screenshots (full viewport, `spikes/jsdos/shots/`, gitignored): `run1-1-counter0.png` — solid
blue screen (VGA palette index 1) with white block digits `00000` and a white hint bar;
`run1-2-counter1.png` — green `00001`; `run1-3-counter3.png` and
`run2-offline-counter3.png` — visually identical magenta screens (index 5) with white
`00003`, the second one taken after the full browser restart with the server down.

## What failed / gotchas found

* **ASCII save format (first fixture revision).** With `SAVE.DAT` = 5 ASCII digits, the guest
  drew `parsed + 9040` after any restart that restored the file (seed `12345` → screen
  `21385`; seed `0` → `48`; non-numeric seed → `0`), while `ci.fsReadFile` always reported the
  correct bytes. No key events were involved (`sendKeyEvent` wrapper counted 0 calls, DOM
  listener 0 events). The host-side file round-tripped correctly, so this was a bug in my
  hand-written 8086 decimal parser/`INT 21h/3Fh` interaction, not in js-dos — unresolved when
  the fixture was switched to a 2-byte little-endian counter, after which the behaviour is
  deterministic (19/19 twice). Kept as a caution: **use a binary save format for fixtures.**
* Missing `movb %al,%bl` before an indexed palette lookup — colours were wrong on the first
  attempt; fixed (background now encodes `counter & 15` and is asserted via pixel readback).
* `ci.screenshot()` throws `Error: No frame received` for the first moments after
  `ci-ready`; the probe must retry.
* `ci.fsReadFile` only accepts the volume-relative path (`SAVE.DAT`); `C:\SAVE.DAT`,
  `/c/SAVE.DAT`, `c/SAVE.DAT`, `./SAVE.DAT` all throw an **uncaught-looking `ErrnoError`** from
  Emscripten (visible as a page error — wrap these calls).
* On `dosboxX` the same DOS program works but the reported frame is 640x400 (mode 13h at 2x)
  and `fsTree()` returned `{}` until the guest had been up a few seconds; expect pixel/UI code
  to scale and DOSBox-X to boot slower.
* nasm is not installed here and `sudo` is not allowed; GNU `as`/`ld`
  (`as --32`, `ld -m elf_i386 -N --oformat binary -Ttext 0x100`) build .COM files fine.
* js-dos keeps a settings store in `localStorage` (`worker`, `backend`, `renderBackend`,
  `volume`, …). Those keys override defaults on the *next* start (e.g. someone flipping the
  backend in the UI) — the product should pin them via options and, if the UI is hidden
  (`kiosk`), that is fine; do not assume a fresh browser profile.

## Alternatives considered / if OPFS changes had not worked

* `fsChanges: { urlToKey, pull, push, delete }` — app-owned storage for the changes ZIP
  (IndexedDB/Dexie + export file). The spike wrote OPFS-only to prove the default path; the
  hook is the sanctioned replacement and only requires the app to store/replay the same ZIP.
* Keep the changes ZIP ourselves and replay it as an extra init entry:
  `emulators.dosboxWorker([bundle, changesZip])` (the lower-level `emulators` API is
  documented exactly like that at js-dos.com/save-load.html), or restore single files with
  `ci.fsWriteFile`.
* Own OPFS copy of specific save files via `ci.fsReadFile`/`fsTree` (works today, verified
  readable; `fsWriteFile` exists but was not exercised).

## Sources read

* `npm registry`: js-dos dist-tags/versions; package tarball `js-dos-8.5.4.tgz`.
* Actual shipped sources extracted from the tarball source maps
  (`dist/js-dos.js.map` → `src/main.tsx`, `src/store.ts`, `src/store/dos.ts`, `src/store/ui.ts`,
  `src/host/opfs.ts`, `src/host/bundle-storage.ts`, `src/player-api.ts`,
  `src/player-api-load.ts`, `src/window/dos/dos-window.tsx`,
  `src/window/dos/controls/keyboard.ts`; `dist/emulators/emulators.js.map` →
  `src/dos/bundle/dos-bundle.ts`, `src/impl/emulators-impl.ts`, `src/protocol/protocol.ts`).
* https://js-dos.com/player-api.html (DosOptions / DosProps table)
* https://github.com/caiiiycuk/js-dos/blob/8.xx/src/public/types.ts (full option/type list)
* https://js-dos.com/emulators.html , https://js-dos.com/save-load.html ,
  https://js-dos.com/save-load-game-progress.html , https://js-dos.com/jsdos-bundle.html ,
  https://js-dos.com/dos-api.html
* https://github.com/caiiiycuk/js-dos/blob/8.xx/index.html (embedding example)
