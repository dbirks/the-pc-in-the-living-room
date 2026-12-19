# Architecture contract

The working contract between modules. Background: docs/retro-learning/03-architecture-implementation.md.
Decisions with evidence live in docs/adr/. UI behaviour: docs/design.md.

## Layout

```
src/
  main.tsx, App.tsx, routes.tsx        app shell + router (react-router v7 data router)
  styles/tokens.css, base.css          design tokens (see design.md)
  ui/                                  shared kid-UI primitives: BigButton, Tile, Twinkle (SVG mascot), sounds.ts
  child/                               Shelf.tsx, PlayScreen.tsx, DoneOverlay.tsx, Trouble.tsx
  admin/                               AdminLayout.tsx, Login.tsx, Setup.tsx, Library.tsx, AddGames.tsx,
                                       InstallProgress.tsx, Saves.tsx, Storage.tsx, Diagnostics.tsx
  lib/db.ts                            Dexie schema (below) — the single source of truth for app state
  lib/opfs.ts                          OPFS helpers (paths below)
  lib/auth.ts                          parent password (PBKDF2 via WebCrypto) + session unlock
  lib/acquire.ts                       downloads (Range-resumable) into OPFS, sha1 verification
  lib/installer.ts                     runs a recipe: acquire → verify → build runtime bundle → ready
  lib/saves.ts                         save generations (keep 3), export/import
  lib/log.ts                           diagnostics log (db.logs)
  catalog/recipes.ts                   curated, typed recipes for target games (data only)
  catalog/types.ts                     Recipe types
  catalog/win95Steps.ts                 Windows 95 prepare scripts (keyboard-only)
  runtime/types.ts                     Runtime interface (below)
  runtime/jsdos.ts, runtime/scummvm.ts runtime adapters
  runtime/win95.ts, runtime/fat16.ts    Windows 95 prepared-drive build (ADR 0033)
  runtime/jsdos-builder.ts              js-dos bundle builder (incl. `build.win95` dispatch)
  runtime/index.ts                     getRuntime(kind)
public/                                self-hosted emulator assets (js-dos, scummvm), icons
e2e/                                   @playwright/test specs     tests/unit/  vitest specs
fixtures/                              tiny redistributable test programs (our own) + licence notes
research/compatibility/<game>.json     evidence ledger (C0–C7)
```

## Data (Dexie, database name `retro-learning`, version 1)

```ts
settings: '&key'              // {key, value}  keys: 'auth' {saltB64, hashB64, iterations}, 'setupDone' true
games:    '&id, status, approved, lastPlayedAt'
  // {id, recipeId, title, runtime: 'jsdos'|'scummvm', status: 'installing'|'ready'|'broken',
  //  approved: boolean, coverPath?: string /* OPFS path */, sizeBytes: number,
  //  installedAt: number, lastPlayedAt?: number, launch: LaunchConfig /* from recipe, resolved */ }
installs: '&gameId, state'
  // {gameId, state: 'downloading'|'verifying'|'building'|'done'|'error'|'paused',
  //  files: [{name, url, size, sha1?, bytesDone, done}], error?: string, updatedAt}
saves:    '++id, gameId, createdAt'
  // {id, gameId, createdAt, kind: 'fs'|'snapshot', opfsPath, thumbPath?, label?}
logs:     '++id, at, gameId'
  // {id, at, level: 'info'|'warn'|'error', gameId?, message, detail?}
```

## OPFS paths

```
games/<gameId>/src/<original file names>     downloaded source media (as fetched)
games/<gameId>/bundle/...                     runtime-ready files (e.g. game.jsdos, or scummvm game dir)
games/<gameId>/cover.jpg                      tile picture (Archive thumbnail or first screenshot)
saves/<gameId>/<createdAt>.bin (+ .png thumb) save generations
```

## Runtime interface (src/runtime/types.ts)

```ts
export interface StartOptions {
  container: HTMLElement;          // element the runtime renders into (fills it, 4:3 letterbox is CSS)
  game: GameRecord;                // from db.games
  restore?: SaveRecord;            // save to restore, if "Keep going"
  onProgress?(fraction: number): void;
  onTrouble?(err: Error): void;    // fatal runtime error → child Trouble screen + db.logs
}
export interface RunningGame {
  pause(): void; resume(): void;
  save(): Promise<SaveRecord | null>;  // persist state (fs changes or snapshot); null if unsupported
  screenshot(): Promise<Blob | null>;
  stop(): Promise<void>;               // release audio, pointer lock, workers; idempotent
  focus?(): void;                      // give the game the keyboard (optional per runtime)
  launchScript?: RunningLaunchScript;  // the launcher script this session is pressing for the
                                       // child (ADR 0025 + its cover update): of, ran(), done,
                                       // onStep(), setCovered(). Absent = no script, no cover.
}
export interface Runtime { kind: string; start(o: StartOptions): Promise<RunningGame>; }
```

Only one game runs at a time (Web Locks `navigator.locks.request('runtime', ...)`).

- `/play` keeps the child's loading screen over the stage while the runtime presses a recipe's launcher for
  them (`RunningGame.launchScript`, ADR 0025 and its cover update): keys swallowed, taps landing on the cover,
  the bar walking one step per step, Home as the way out, the game revealed only once the script is over.

## Windows 95 runtime (ADR 0033)

Windows 95 games run on js-dos DOSBox-X, not v86. A recipe declares `build.win95` (OS image, disc, byte
patches, `prepare` script, files expected on C:). At install, `src/runtime/win95.ts` (`buildWin95`) unpacks
Archive.org's `win95_in_dosbox` C: image, builds `d.img` — the game's ISO as an MBR + FAT16 hard disk, with
the recipe's patches and a `LRPC\RUN.REG` autostart entry — via `src/runtime/fat16.ts`, then boots both in a
hidden DOSBox-X and walks the recipe's `prepare` script in `src/catalog/win95Steps.ts` (keyboard-only: keys, Run lines and
typed text, waiting for the picture to settle after each step). The script runs the
disc's own Setup, the base fixes (High Color, MPU-401 removal) and the autostart registration; Windows is
shut down and C: is read back with `fsReadFile`, checked for the expected files, and stored in OPFS with
`d.img`. Play boots both images (`launch.disks` + `launch.dosboxConf` in `src/runtime/jsdos.ts`); Windows
starts the game itself. `save()` returns null — nothing is kept between sessions. First recipe:
`dk-my-amazing-human-body` (C4, "Worth a try"). Add Games classifies Win95 discs as "Windows 95 — try it"
(`src/catalog/classify.ts`, `src/catalog/tryIt.ts`, generic prepare script, C1). Each game gets its own
prepared C:; an install takes ~671 MB of downloads and several minutes of guest Setup.

## Routes
`/` Shelf · `/play/:gameId` PlayScreen · `/setup` · `/admin/login` · `/admin/{library,add,install/:gameId,saves,storage,diagnostics,settings}`.
`/` redirects to `/setup` when `setupDone` is missing. `/admin/*` (except login) redirects to `/admin/login` when locked.

## Test ids (stable, used by e2e)
shelf-tile-<gameId>, shelf-empty, parent-gear, play-home, done-home, done-keep-playing, ready-keep-going,
ready-start-over, trouble-home, setup-password, setup-password2, setup-submit, login-password, login-submit,
admin-nav-<section>, library-row-<gameId>, library-approve-<gameId>, add-recommended-<recipeId>,
add-search-input, add-search-result-<identifier>, install-state, install-resume, settings-speech,
settings-speech-test, settings-pw-current, settings-pw-new, settings-pw-new2, settings-pw-submit,
settings-pw-result, settings-lock.

## Install pipeline (src/lib/installer.ts)

```ts
startInstall(recipe: Recipe, opts?: {localFiles?: Map<string, File>}): Promise<string>      // gameId (= recipe.id); creates games(status installing) + installs rows,
                                                     // runs in background; idempotent if already installing/ready
pauseInstall(gameId), resumeInstall(gameId), cancelInstall(gameId /* removes files+rows */)
resumeInterruptedInstalls(): Promise<void>            // on app start: installs in downloading/verifying/building → resume
subscribeInstall(gameId, cb: (rec: InstallRecord) => void): () => void   // or useLiveQuery on db.installs
registerBuilder(b: Builder), getBuilder(kind)
```
Steps: for each recipe.sources → `downloadToOpfs` (relay URL) into `games/<id>/src/<name>` with size+sha1/md5
verification (state downloading/verifying, bytesDone updated ≤ 4/s) → cover (`__ia_thumb.jpg` via relay, best effort)
→ `getBuilder(runtime).build()` (state building) → games.status ready, launch + sizeBytes set, installs.state done.
Any error → installs.state error + error message, games.status broken, logEvent. A Web Lock `install:<id>` prevents
two tabs installing the same game. Recipes and builders: src/catalog/types.ts.

### Opt-in js-dos `build` keys

`backend`, `mouseEmulation`, `bootMbrFrom`, `win95` (ADR 0033 prepared-drive spec: OS image, disc, patches,
`prepare` script, `expectOnC`), `isoFrom`, `needs`, `win31MouseNoAccel`, `pointerForward`, `pointerScale`, `pointerScaleY`, `pointerFlushMs`,
`pointerChunkMickeys`, `pointerFirstTapRetryMs`, and **`launchSteps`** (ADR 0025, `docs/adr/0025-recipe-launch-steps.md`):
a bounded script of `{waitMs, key?, click?}` steps the *app* presses for the child once per session, after the first
painted frame, cancelled at once by the child's own key or tap. Today only `math-blaster-6-9` declares it; every
other game's bundle and launch config is byte-identical to what it was without the key.
