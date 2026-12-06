# ADR 0004 — ScummVM in the browser (WebAssembly)

* Status: accepted (spike complete, one open question about the artifact's provenance)
* Date: 2026-12-06
* Spike: `spikes/scummvm/` (fetch.sh + serve.mjs + index.html + run.spec.mjs), evidence in
  `spikes/scummvm/artifacts/evidence.json` and the PNGs next to it
* Proof game: official **Putt-Putt Goes to the Moon (DOS) demo**,
  `https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip` (1 258 407 B)

## Context

We want Humongous / Sierra-style kids' titles (Putt-Putt, Magic School Bus, DK read-alongs)
to run offline in the browser from local files. ScummVM has an in-tree Emscripten backend
(`backends/platform/sdl/emscripten`, `backends/fs/emscripten`, build helper
`dists/emscripten/`), so no third-party emulator layer is needed — but we must know
(a) whether a redistributable browser build exists, (b) how it loads games and plugins,
(c) how/where it stores saves, and (d) whether it needs special HTTP headers.

## Decision

Use the upstream **Emscripten/WebAssembly port of ScummVM**, self-hosted, served as static
files from our own origin, with game data laid out as the port's HTTP filesystem expects.
For the spike we used the prebuilt artefacts of the ScummVM web demo deployment
(`https://scummvm.kuendig.io/`, built by the port's author Christian Kündig from upstream
source; the deployment is described in `chkuendig/scummvm-demo`) because **ScummVM publishes
no official browser artefact** — every GitHub release, including `v2026.4.0`, has zero assets
(verified via `GET /repos/scummvm/scummvm/releases`). Building from source was out of the
spike's budget (see *Alternatives*), so the artefact is pinned by sha256
(`spikes/scummvm/sha256sums.txt`) and re-fetched by `spikes/scummvm/fetch.sh`.

Before shipping we should build our own binary from a tagged tree and replace these files.

## The build

| Fact | Value |
|---|---|
| Version string | `ScummVM 2026.4.1git` (read from `scummvm.wasm`; also shown in the launcher's global menu) |
| Backend | in-tree Emscripten backend, single threaded, **Asyncify**, SDL2 `main` module + side-module plugins |
| Threads / SharedArrayBuffer | not used → **no COOP/COEP needed** (verified both ways, see *Tested*) |
| `DATA_PATH` | compiled in as `data`, resolved **relative to the page URL** → the page must be served from the URL root, or the loader must map `/data/...` |
| Filesystem (reads) | `backends/fs/emscripten/http-fs.cpp`: every directory needs an `index.json` (`{"file": size, "dir": {}}`, optional `"baseUrl"`); files are fetched whole with `fetch()` + a `Range` header and mirrored into a MEMFS cache at `/.cache/<path>` → **game data is re-downloaded on every page load** unless a service worker caches it |
| Filesystem (writes) | `emscripten-fs-factory.cpp` mounts **IDBFS at `$HOME` = `/home/web_user`** with `{autoPersist: true}` and `await FS.syncfs(true)` on startup; `navigator.storage.persist()` is called and returned `false` in our run |
| Config | `$HOME/scummvm.ini`; if it does not exist yet, the backend does `fetch("scummvm.ini")` (relative to the page) and seeds it — that is how we ship a parent-controlled config |
| Saves | `backends/saves/posix/posix-saves.cpp` has an `#elif defined(EMSCRIPTEN)` branch: `savepath = $HOME/saves` → **`/home/web_user/saves`**, i.e. inside the IDBFS/IndexedDB store. Overridable per game with `savepath=` in the ini |
| IndexedDB | one database, literally named `/home/web_user` (seen via `indexedDB.databases()`), version 21 after one session |
| Plugins | `data/plugins/index.json` lists them by name; **all listed plugins are dlopen()ed at startup** (observed), so that index must contain only what a game needs. `libscumm.so` = 16 MB |
| Launch API | `dists/emscripten/custom_shell-pre.js` turns the URL **fragment** into `Module.arguments`: `scummvm.html#--path=/data/games/<dir> <target>`; `--auto-detect`, `--detect`, `--list-games`, `--list-targets`, `--list-engines`, `-x/--save-slot` all work |
| Direct launch gotcha | the positional must be a **registered target** (a domain in `scummvm.ini`) → `Unrecognized game 'x'` otherwise; use `--auto-detect` for an unregistered directory |
| Game id for the demo | detection reports `scumm:puttmoon`, engine ID `scumm`, plugin `libscumm.so` (the Humongous *He* games are handled inside the SCUMM engine; the demo's `.he0/.he1` files and the `/demos/scumm/he/` download path refer to that) |

## Artefacts and sizes (fetched by `spikes/scummvm/fetch.sh` into gitignored `vendor/`)

```
34 097 685  scummvm/scummvm.wasm            engine core (all GUI, no engines)
16 040 735  scummvm/data/plugins/libscumm.so  scumm/HE engine plugin (side module)
 9 980 165  scummvm/scummvm.js              emscripten glue
 6 884      scummvm/scummvm.html            pristine shell page (our index.html is derived from it)
 4 000 965  scummvm/data/fonts-imgui.dat    GUI fonts
 3 315 855  scummvm/data/gui-icons.dat      launcher icons
   641 827  scummvm/data/shaders.dat
   520 352  scummvm/data/access.dat
   179 670  scummvm/data/encoding.dat
    68 366  scummvm/data/scummmodern.zip    launcher theme (without it: "falling back to builtin")
 100 653    scummvm/logo.svg
 2.0 MB     scummvm/data/games/puttmoon-dos-demo-us/   (unpacked demo, + index.json)
 1.3 MB     demos/puttmoon-dos-demo-us.zip  (original archive)
--------------------------------------------------  total 76 MB on disk
```

sha256 of every download is pinned in `spikes/scummvm/sha256sums.txt`; `fetch.sh` verifies
on re-run and regenerates the `index.json` manifests with upstream's own
`dists/emscripten/build-make_http_index.py` (vendored into the spike dir).

## Game-data layout we must produce per title

```
vendor/scummvm/data/
  index.json                     {"games":{}, "plugins":{}, "fonts-imgui.dat": 4000965, ...}
  plugins/index.json             {"libscumm.so": 16040735}     # only what this game needs
  games/index.json               {"puttmoon-dos-demo-us": {}}
  games/puttmoon-dos-demo-us/    index.json + the demo's original files
```

plus a `scummvm.ini` with a domain per game (`path=`, `engineid=`, `gameid=`, `platform=`,
`language=`, `guioptions=`), served at the page root as the IDBFS seed.

## Tested (see `spikes/scummvm/run.spec.mjs` output, `--fresh` on a wiped profile)

* Boot: `User picked target 'puttmoon-dos-demo-us' (engine ID 'scumm', game ID 'puttmoon')`
  after **1.3 s**; 30 HTTP requests; **0 × 404**.
* Video: up to **81 %** of canvas pixels changing between frames 3 s apart with no input
  (Putt-Putt driving over the moon, then the title card — screenshots `01-game-a.png`…`05-game.png`).
* Audio: sampled at a Web Audio `AnalyserNode` tapped on the mixer's master output while the
  game ran (browser muted at the device): peaks **0.24–0.41**, rms up to 0.16; a 0.3-amplitude
  control sine read 0.32–0.72 at the same tap, which proves the tap works.
  First attempts read silence because (a) an `AnalyserNode` only processes when its output is
  pulled (we park it behind a `gain = 0` node) and (b) wrapping `onaudioprocess` *replaces*
  SDL2's handler and silences the mixer.
* Keyboard: `Ctrl+F5` opens the ScummVM global main menu (region diff 57–70 %; the launcher
  pauses the game, which is what makes the detection reliable). Needs two things: the canvas
  must have been **clicked** first (`tabindex=-1`), and the demo **ignores the hotkey while a
  scripted cutscene plays**, so retry.
* Mouse: clicking **Save** in that menu draws a message box
  — *“This game does not support saving from the menu. Use in game interface”* —
  (`07-after-click-save.png`); region diff 55 %, and the picture stays frozen, so the click
  was handled by ScummVM's GUI.
* Persistence: `scummvm.ini` written by ScummVM itself (it adds `lastselectedgame`,
  expanded `guioptions`, `versioninfo=2026.4.1git`) is still there after a **browser
  restart**, and so is a probe file written into `/home/web_user/saves/` — the save path
  really is IndexedDB-backed and survives restarts.
* COOP/COEP: `serve.mjs --coop-coep` (SO: same-origin / COEP: require-corp) boots and runs
  the demo identically → not required (same-origin static hosting, no threads).
* Chromium flag gotcha: launching with `--mute-audio` made ScummVM stop reacting to `Ctrl+F5`
  in every run, while the same test without the flag reacted. Do not mute the test browser.
* Harmless console noise, all reproducible and none fatal:
  `pageerror: Identifier 'EmscriptenEH' has already been declared` (the plugin loader
  re-evaluates the main glue), and ScummVM warnings for missing `translations.dat`,
  `data/gui-icons/` (the *directory*, not `gui-icons.dat`), the virtual-keyboard pack,
  Web MIDI permission, and `No voice is available for language: en`.
  `fetch.sh` can add those files later if the launcher UI needs them.

## Consequences / plan for the product

1. **Saves need no new code**: they are `$HOME/saves` on IDBFS → IndexedDB
   (`webkitIndexedDB` store `/home/web_user`). We do need to (a) call
   `navigator.storage.persist()` from a parent gesture at setup (it returned `false` here),
   and (b) add export/import, because IndexedDB is per-origin and invisible to a parent.
2. **OPFS is the better long-term home** for both saves and cached game data: mount an OPFS
   directory at `/home/web_user/saves` via `FS.mount` (or move to a build that uses
   `-s FILESYSTEM=0` + our own `FS` layer). The spike keeps IDBFS because that is what the
   build does; the interface our app needs is "a directory of `.sav` files", which OPFS can
   back with the same code path, and OPFS is outside the browser's eviction heuristics.
   Plan: mirror `/home/web_user/saves` into OPFS + a Dexie table after each session, so a
   save can be listed, restored, and carried to another device.
3. **Game data must be cached by us.** The HTTP backend writes its read cache to MEMFS only,
   so a service worker (or a pre-populated OPFS copy) is required for offline play, and it
   also removes the re-download of the ~2 MB demo on every start.
4. **Trim the plugin index per game** — `data/plugins/index.json` drives startup downloads.
5. **Demos may not be saveable** (this one refuses it). Child-facing content must be chosen
   by testing the save path per title; the Putt-Putt *retail* game is the real target.
6. **Provenance**: no official prebuilt browser build exists. Before shipping, build from
   a tag (`v2026.4.0`) and pin the source commit + our build script:
   `./dists/emscripten/build.sh build --disable-all-engines --enable-plugins --default-dynamic
   --enable-engine=scumm --bundle-games=` (needs emsdk; see *Alternatives*).
7. The launcher GUI is not needed for us: we will always direct-launch from our own catalog,
   so we can skip `gui-icons.dat`/`translations.dat`/theme files for kiosk-style play and add
   them only where a game's own menu needs them.

## Alternatives considered / rejected

* **Build our own WASM in the spike** — rejected on budget, not on feasibility: emsdk 4.0.10
  plus a full ScummVM compile with Asyncify is well over the 45 min / 3 GB the task allowed
  on this shared 8-core / 15 GB box (disk was already at 90 %). The upstream command is
  documented above; the C++ tree itself was not the problem, only the toolchain download and
  the Asyncify-instrumented link step.
* **`https://scummweb.tsilva.eu`** — a third-party fork of a browser build of ScummVM
  2026.4.0 with its own patches and a GPL-3 source dump; more moving parts and a smaller
  community than the upstream port. Keep as a reference for packaging tricks (their docs
  describe the same `/data` + `index.json` layout).
* **v86 / DOSBox-X for the DOS executable** — heavier, slower to boot, no save-state story
  for kids, and unnecessary: ScummVM *is* the engine for these titles.
* **js-dos for everything** — DOSBox-based; the right tool for the Magic School Bus *DOS*
  executables, but ScummVM gives us per-game save files, resolution scaling and a smaller
  footprint for the Humongous/Sierra titles on our list.

## URLs we relied on

* `https://github.com/scummvm/scummvm/blob/master/dists/emscripten/README.md`
* `https://raw.githubusercontent.com/scummvm/scummvm/master/dists/emscripten/build.sh`
* `.../dists/emscripten/build-make_http_index.py`, `.../custom_shell-pre.js`
* `.../backends/platform/sdl/emscripten/emscripten.cpp`, `.../emscripten.mk`
* `.../backends/fs/emscripten/emscripten-fs-factory.cpp` (IDBFS mount + ini seeding), `.../http-fs.cpp`
* `.../backends/saves/posix/posix-saves.cpp` (EMSCRIPTEN savepath branch)
* `.../base/main.cpp` (CLI: `User picked target`, `--auto-detect`, `--detect`)
* `https://github.com/chkuendig/scummvm-demo` + `https://scummvm.kuendig.io/{scummvm.html,games.js,manifest.json}`
* `https://christian.kuendig.info/posts/2021-08-scummvm-wasm/` and parts 2, 3, 4c (2025-08)
* `https://www.scummvm.org/api/games/v1/games/puttmoon` (engine id)
* `https://scummweb.tsilva.eu/doc/scummvm-source.html`
