# 0008. ScummVM in the app: host iframe, OPFS game data, save round trip

Status: Accepted; known gap 2 investigated by 0010 (auto-resume is implemented and measured, and stays off for HE games)
Date: 2026-12-06
Supersedes: — (extends `0004-scummvm.md`, which stays accepted; this ADR records how the spike's findings are wired into the product and what measuring the product added)

## Context

ADR 0004 proved the pinned Emscripten build (self-hosted copy of
`https://scummvm.kuendig.io/`, build string `ScummVM 2026.4.1git`) runs the Putt-Putt
Goes to the Moon demo from static files, and recorded the facts this ADR builds on:
`DATA_PATH="/data"` resolved against the page URL, `http-fs` needing an `index.json`
per directory, IDBFS mounted at `$HOME=/home/web_user` with `autoPersist`, saves under
`$HOME/saves`, `fetch("scummvm.ini")` as the config seed, and the direct-launch
gotchas. The spike served everything from the URL root of its own tiny server.

The app cannot do that. Game data lives in OPFS under `games/<id>/bundle/game`, the
service worker (src/sw.ts) is the only thing that can answer `/opfs/...`, the app is a
SPA whose own `/index.html` owns every navigation the worker sees, the child UI (not
ScummVM's launcher) must own Esc and the loading screen, and a save has to become one
row of our `saves` table so a parent can back it up and move it to another machine.
This ADR records the decisions that reconcile the two, all of them measured on
2026-12-06/07 with `e2e/play-scummvm.spec.ts` (the demo) and a scripted run of the
retail game in a persistent profile.

## Options considered

**Where the game bytes come from.**
1. *`baseUrl` in a generated `index.json` pointing at `/opfs/…`* (chosen). The port reads
   a directory's children from `<dir>/index.json` and honours a `"baseUrl"` key per
   directory entry (`backends/fs/emscripten/http-fs.cpp`, read 2026-12-06), so
   `/data/games/index.json` — answered by our host page — is the single place that maps
   the ScummVM view of the world onto our storage. The builder then writes completely
   ordinary manifests (identical in shape to upstream's
   `dists/emscripten/build-make_http_index.py`, which the spike used), and *every* read —
   including this build's `Range` requests — goes through `src/sw.ts`, which already
   serves OPFS with 206 support. Offline, resumable, no server route to add.
2. *Copy the game into `public/vendor/scummvm/data/games/<id>`* — rejected: game media
   must never be in the repo or the build output (project rule), and it would put 17 MB
   per title into the precache manifest.
3. *A dedicated `/scummvm-data/` route in the service worker* — rejected: needs a change
   in another worker's file to duplicate what `/opfs/` already does.
4. *Rewriting `/data/…` URLs in the fetch wrapper instead of `baseUrl`* — kept only as a
   belt-and-braces rule in the host page; it is not how the mapping is done, because
   `baseUrl` also makes the child listing correct for nested data folders.

**How the command line and the parent's config reach the engine.**
The upstream deployment puts the command line in the URL fragment
(`dists/emscripten/custom_shell-pre.js` turns the fragment into `Module.arguments`) and
lets the backend seed `scummvm.ini` with a `fetch("scummvm.ini")` — which happens *once
per browser profile*, because the backend only fetches it when `$HOME/scummvm.ini` does
not exist. Rejected for the product: the second game installed on a machine would run
with the first game's ini, and no parent setting could ever be changed. Chosen instead:
`Module.noInitialRun = true`, mount IDBFS ourselves, write our generated
`scummvm.ini` (plus the save games to restore), `FS.syncfs(false)`, `FS.unmount()`, and
then call the exported `__main_argc_argv` (`Module['_main']`) with our own argv. ScummVM
mounts the same directory a moment later with `autoPersist` and reads exactly what we
wrote, so the config and the restore are deterministic per launch.

**Pause.** The build exports `Engine::pauseEngine()`, but it returns a C++ `PauseToken`
(sret ABI) whose destructor unpauses, and the useful member `pauseEngineIntern(bool)`
needs the engine's `this` pointer. We take that pointer from the exported global
`_g_engine` (`Module['HEAPU32'][Module['_g_engine'] >> 2]`) and call the member while
Asyncify is idle — measured to pause the mixer, not the game loop (see Consequences).
Suspending the collected `AudioContext`s is what guarantees silence; both are done.
Rejected: injecting the global-menu hotkey (Ctrl+F5) as a pause, because the launcher
dialog appears under/behind our overlay, the demo ignores the hotkey during scripted
cutscenes, and a child could click into that dialog.

**The host page's launch parameters.** Fragment, not query. Measured: with
`/scummvm-host.html?gameDir=…` the iframe received the *app's* `index.html` — a request
with a query string does not match the workbox precache entry, and the navigation
fallback answered instead. A fragment is never sent to the server, so the request stays
exactly the cached URL.

## Decision

* `public/scummvm-host.html` + `public/scummvm-host.js` is the iframe document. It hooks
  `window.fetch` (before `scummvm.js` captures it), maps `/data/games/index.json` to
  `{ "<target>": { "baseUrl": "/opfs/<gameDir>" } }`, rewrites anything else under
  `/data/games/<target>` to that base and any other `/data/**` to `/vendor/scummvm/**`,
  seeds the ini and the saves, runs `main` with `--path=/data/games/<target> <target>`,
  forwards Escape, pause/resume, export-saves and quit, and reports
  `host-ready | progress | ready | error | exited | escape | saves | saves-imported | info`.
  It forces `preserveDrawingBuffer` on the WebGL context (patching
  `HTMLCanvasElement.prototype.getContext`, which the build's own Safari workaround then
  captures) — without it neither the first-frame check nor a screenshot works.
* `src/runtime/scummvm-builder.ts`: streaming `fflate` unpack of each `role: 'game'`
  source (or `build.sources`) into `games/<id>/bundle/game`, honouring `build.subdir`
  (case-insensitive; `PUTTMOON.zip` keeps its data under `PUTTMOON/`), refusing `..`,
  absolute and drive-qualified entries, dropping a previous bundle first, and writing an
  exact-size `index.json` in every directory. `launch = { gameDir, target, engine,
  platform, language, files, extraArgs? }`. No CRC verification: fflate's streaming
  reader neither checks nor exposes the entries' CRC32, and the archive's sha1 was
  already verified while downloading (src/lib/acquire.ts).
* `src/runtime/scummvm.ts`: same-origin iframe with `allow="autoplay; fullscreen"`,
  filling the container; `start()` resolves on the host's first painted frame; a
  generation is a `SCSV` blob (manifest + concatenated files, the small sibling of
  saves.ts' `RLS1`) stored through `addSave(gameId, 'fs', …)` with a PNG thumbnail.
* Saves: `save()` asks the host for `$HOME/saves` files starting with the target —
  measured names for this game: `puttmoon-puttmoon.sg4` (24,132 B), the 36-byte
  `puttmoon-puttmoon.sg0`, plus ScummVM's own `timestamps`, and a `puttmoon-temp.sgs`
  while the panel is open — and stores them as one generation. `start({restore})` hands
  the files back through `import-saves` before the engine mounts IDBFS.
* Vendor files: `scripts/fetch-scummvm.mjs`, pinned by sha256 (the spike's
  `sha256sums.txt` is the source of truth; the plugin's digest was missing there and is
  pinned in the script), reused from the spike's `vendor/` when present so the same big
  file is never downloaded twice, trimmed to `scummvm.{js,wasm}`, the one plugin
  `libscumm.so`, the four `.dat`s and the `scummmodern` theme, with the manifests
  regenerated in Node. 65.7 MB in `public/vendor/scummvm/` (gitignored); the build's
  precache list is 54 MB / 25 entries.

## Consequences

* Easier: games are ordinary OPFS directories, so install, verify, delete and the disk
  quota story are the same as for js-dos. A save is a file archive a parent can export.
  Esc, the loading screen and the Home button stay ours.
* Harder, and accepted: the engine re-reads every game file through the service worker
  on each boot (the port's read cache is a MEMFS `/.cache` that dies with the page). For
  Putt-Putt that is 17 MB per start, measured ~1 s from OPFS on this machine at 30–62 MB/s.
* Pause is not a freeze. `Engine::pauseEngineIntern` pauses the mixer and the audio
  contexts are suspended, so it is silent — but the game loop keeps running behind the
  overlay: a 5-minute idle pause lets Putt-Putt wander on. A real freeze needs the port
  to expose a stop-the-loop hook, or our own build (ADR 0004 Alternatives).
* "Keep going" restores the *save files*; the Humongous games boot into their own opening
  and the child picks the slot with `L`. Auto-resume is a product decision (Known gaps).
* The iframe must be precached, so its launch parameters live in the fragment; a future
  `sw.ts` denylist entry for `/scummvm-host.html` would make that independent of the
  precache (noted for the orchestrator, not required today).

## The save round trip, as measured

Home (or the 5-minute idle pause) calls `save()`, which asks the host page for the
engine's own `$HOME/saves` and packs the answer into one generation. Restarting the
browser and pressing **Keep going** sends that generation back as `import-saves`; the
host writes it into IDBFS *before* ScummVM mounts the directory, so the game's own save
panel lists the slot. It does not auto-resume the scene: the Humongous games always play
their opening first and progress is only picked up through the game's own Load panel,
which is what "the game saves through its own interface" (ADR 0004) means in practice.
A child-facing auto-resume would mean scripting that panel (S/L keys and fixed slot
geometry, `17-save-panel.png`/`30-in-game-save-panel-with-slot.png`), and is deliberately
not done here.

Proof that the generation, not the browser, carried the save: with the game installed and
one generation stored, the engine's save directory was emptied through its own `FS`
(`WIPED ["puttmoon-puttmoon.sg0","puttmoon-puttmoon.sg4","timestamps"]`), the browser was
closed and reopened, Keep going was pressed, and the directory contained those files
again.

While measuring this, the ScummVM splash appeared stretched over the whole 16:10 iframe
before SDL sets the game's video mode — the port draws the splash itself, so no CSS can
re-letterbox it. The host page now keeps `html`, `body` and the canvas black and gives the
canvas `object-fit: contain`, so the splash stays inside its own frame instead of becoming
a full-bleed orange field (`26-after-keep-going-files-restored.png` shows the result after
the fix: the Humongous logo, 4:3, on black). The app's own loading screen still covers the
stage until `ready`, which is the first painted frame — the splash, by definition.

### Known gaps

1. No pause of game logic (above).
2. No auto-resume of the saved scene, and no UI text telling a child to press `L`.
3. `libscumm.so` and the `.dat` files are not precached (`vite.config.ts`
   `injectManifest.globPatterns` matches `js|wasm|css|html|…` only), so the first start
   after a cold offline boot cannot load the engine plugin.
4. `src/runtime/register.ts` (another worker's file) needs four additive lines for this
   runtime to exist at all — `import { scummvmBuilder } from './scummvm-builder';`,
   `import './scummvm';`, `registerBuilder(scummvmBuilder);`. They are in the tree as this
   lands, because without them the shelf cannot start a ScummVM game and
   `e2e/play-scummvm.spec.ts` fails with "No runtime for scummvm yet"; review or move them.
5. Only one HE title is certified; the same builder path should be tried on Fatty Cat /
   Pajama Sam before the recipe list grows.

## Evidence

* Commands: `pnpm typecheck` (clean apart from two other workers' files),
  `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm e2e e2e/play-scummvm.spec.ts`
  (`1 passed (1.0 m)`), `node server/serve.mjs --port 9245 --dir dist` plus a scripted
  persistent-profile run of the retail game.
* Timings, demo recipe: install 8.7 s (1,258,407 B through the relay, sha1
  `0729966518d9efd9d1f479d9e8f703176db080e6`), first painted frame 3.4 s after the
  loading screen, whole e2e 59.8 s. Retail: install 17 s (11,636,885 B → 17 MB unpacked),
  first frame 3.3 s, cutscene → gameplay ~80 s of clicking, save + Home + restart +
  in-game load ≈ 60 s.
* Engine log lines that decide the claims: `User picked target 'puttmoon' (engine ID
  'scumm', game ID 'puttmoon')`; `Fetch #9 … /opfs/games/putt-putt-moon-demo/bundle/game/moondemo.he1
  … Range: bytes=0-919549 … status: 206`; and the absence of `Download default
  scummvm.ini`, which proves our own seed was used.
* Screenshots, `docs/screenshots/putt-putt-moon/` (retail game, one run):
  `01-shelf-empty` child home before anything is installed · `02-admin-add-recommended`
  the two Putt-Putt recipes · `03-install-done-ok` install job finished through the relay ·
  `04-install-approved` "Show to kids" on the done card · `05-library-approved` the row in
  the library · `06-shelf-with-tile` the tile with the Archive cover picture ·
  `07-play-loading` our loading screen over the black stage · `08-game-started` first
  painted frame (the game's own loading line for `PUTTMOON.HE1`) ·
  `09`…`15-cutscene-0..6` the opening cutscene, panning the hills ·
  `16-gameplay` interactive: Putt-Putt driving, dashboard, Fireworks Factory sign ·
  `17-save-panel` the game's Save Game panel after `S` · `18-save-slot-clicked` ·
  `19-save-committed` back in the car after the disc button ·
  `20-overlay-after-escape` Esc opened the app overlay, not the game ·
  `21-resumed` after "Keep playing" · `22-back-on-shelf` Home ended the session ·
  `23-admin-saves-generation` `/admin/saves` shows the 24 KB `fs` generation ·
  `24-reopened-shelf` `25-get-ready-keep-going` `26-after-keep-going-files-restored`
  (Humongous logo on black: the game replays its opening; the saves were seeded before it
  booted) · `27-after-restore-gameplay` · `28-after-in-game-load` the saved road with the
  dog back in the car after `L` + click · `29-back-on-shelf-after-restart` ·
  `30-in-game-save-panel-with-slot` a committed slot with its thumbnail (separate
  iteration, kept because it shows the panel best).
  Compatibility ledger: `research/compatibility/putt-putt-moon.json` (C3; audio for C4
  not measured in this session).
* Pixel proof for the demo: `e2e/play-scummvm.spec.ts` compares two full-viewport
  screenshots taken across five clicks and requires > 5 % of pixels to change.
* Sizes: `scummvm.wasm` 34,097,685 B · `libscumm.so` 16,040,735 B · `scummvm.js`
  9,980,165 B · `fonts-imgui.dat` 4,000,965 B · `gui-icons.dat` 3,315,855 B · bundle for
  the retail game 17,049,920 B in 7 files + 2 manifests.
* APIs read: `backends/fs/emscripten/http-fs.cpp`,
  `backends/fs/emscripten/emscripten-fs-factory.cpp`,
  `dists/emscripten/{custom_shell-pre.js,custom_shell-post.js,build-make_http_index.py}`,
  `engines/engine.{h,cpp}` (`PauseToken`, `pauseEngineIntern`), `node_modules/fflate`
  (`Unzip`, `UnzipInflate`, handler `(err, data, final)`, no CRC check),
  https://developer.mozilla.org/en-US/docs/Web/API/FileSystemDirectoryHandle
