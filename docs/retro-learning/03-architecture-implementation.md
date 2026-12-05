# Architecture and implementation specification

Status: proposed design; validate actual APIs with a pinned spike before committing to each adapter. React + Vite + TypeScript + pnpm, not Vue. Keep static hosting, local saves, no server DB. Optional same-origin download relay.

## Layers and dependencies

React Router for routes, Zustand for ephemeral UI state, Dexie and dexie-react-hooks for persistent metadata, native OPFS for binaries, vite-plugin-pwa/Workbox for offline application assets, Zod for validation, @zip.js/zip.js for ZIP, hash-wasm for incremental hashes. TanStack React Query only if remote caching warrants it. Dedicated workers for large media; Comlink optional. Lazy load emulation/admin code and install runtime assets per engine, not every engine at first boot. Pin exact tested versions in pnpm-lock.yaml. Use React Testing Library, Vitest and Playwright Test.

```
apps/web/src/
  app/ routes/ components/
  features/{setup,library,admin,archive,importer,installer,saves,backups}/
  runtimes/{contracts,jsdos,scummvm,v86}/
  storage/{database,opfs,objects,journal}/
  workers/{download,extract,hash}/
  pwa/ diagnostics/
apps/web/public/runtimes/  # pinned redistributable engine assets, licenses
workers/archive-download/ # optional narrow relay; no game storage
packages/contracts/       # schema and shared types (only if needed)
packages/recipes/         # curated JSON, evidence, no proprietary binaries
research/{archive-metadata,media-inspections,compatibility}/
tests/{fixtures,unit,integration,e2e,compatibility}/
```

Single package initially is also fine if simpler; introduce workspace when relay/shared contracts actually needed. No Nx/Turborepo/Next.js. Keep visual style open for design agent.

## Routes and behavior

/ redirects to /setup first time; otherwise child library. /play/:id mounts one runtime, user-gesture audio unlock, aspect-correct canvas, keyboard/mouse mapping, accessible Home/Pause/Continue. Escape opens launcher controls without unintentionally forwarding guest input. Release pointer capture and audio on exit. /admin/login and /admin/{library,search,import,install/:id,games/:id,systems,storage,backups,settings,diagnostics}. Admin approval gates library visibility. First-run custom password, salt + WebCrypto PBKDF2 with documented calibrated work factor, constant-time comparison where feasible; no plain text or default password. Demo mode clearly labeled disposable. Session-scoped unlock, timeout, lock on return to child UI. Local password is only casual parental gating, not protection against someone controlling browser/devtools. Separate real relay credentials; never embed a shared server secret in static JS. No cloud accounts/profiles for MVP.

## Persistence layout

IndexedDB tables: settings, gameDefinitions, sources, recipes, installations, objects, installationAssets, systems, jobs, saveGenerations, playSessions. OPFS: objects/sha256/<prefix>/<digest>, staging/<job>, installations/<id>/writable, systems/<id>, saves/<installationId>/<generation>, backups staging. Content-addressing optional optimization after basic install works. Source immutable, writes per installation isolated. Metadata references hashes, sizes, version, relative storage keys; no object URLs persisted. Use browser storage estimate/persist, show quota and granted status, preflight expanded + compressed + runtime + snapshot working space; handle QuotaExceededError. Never claim persistent means permanent; manual clear or profile deletion loses data. Do not put binary files in localStorage. Cache app assets in Cache Storage, large media in OPFS. Use stable HTTPS origin or localhost (not raw insecure LAN IP).

## Acquisition

GET https://archive.org/advancedsearch.php with URLSearchParams q=mediatype:software AND title variants, fl[]=identifier/title/description/date/mediatype, rows, page, output=json. GET https://archive.org/metadata/{encoded identifier}. Validate flexible metadata fields with Zod (sizes string/number, optional hashes, private/source flags). Debounce, cancel, paginate, cache, respect rate limits and Retry-After. Select files explicitly. Never run metadata-provided arbitrary scripts on host. Offer official demos and local File/FileList/folder imports; multi-file CUE sets must be preserved. Optional PWA launchQueue file handling only when platform supports.

Try browser fetch if permitted. On readable response stream through dedicated worker into OPFS staging; hash SHA-1/MD5 for source match when available and SHA-256 for identity. Avoid full response.blob()/arrayBuffer() for large files. Sync access handle worker writes can be partial: loop until written, flush at checkpoints, close in finally. Cancel with AbortController, preserve only validated partial files. HTTP Range resume: require strong source validator (ETag/Last-Modified as applicable) and correct Content-Range/length; 206 append, 200 truncate/restart, 416 reconcile or restart, 429 backoff, 403 restricted, 404 refresh. If headers unavailable or source changed, restart. Rehash partial prefix on resume, verify total size and digest. Browser no-cors and service worker do not bypass CORS. Fallback relay, then normal download/import. Do not circumvent restrictions.

Relay (optional): GET /api/archive/download/{identifier}/{filename}, server-side fetch with manually followed bounded redirects to verified Archive-owned hosts, reject arbitrary URL schemes/ports/credentials/private addresses and unsafe path segments; validate identifier and exact file manifest membership, public access, no cookies forwarded, restrict methods and single range, apply authentication/rate/size limits, preserve appropriate Range/Content-Range/ETag/Last-Modified/Retry-After/Content-Type, no unsafe shared cache. Stream upstream.body, never buffer entire file. Use Cloudflare Workers or tiny trusted local server; validate actual platform limits and CORS/CDN behavior. Local demo password is NOT endpoint auth. Do not create open public proxy. Same-origin endpoint avoids CORS, not licensing restrictions.

## Installer and storage transaction protocol

discovered -> queued -> acquiring -> validating -> inspecting -> preparing -> awaiting-test -> awaiting-approval -> ready; interrupted/failed/cancelled recoverable. Persist stage/checkpoint after each step. Write staging bytes, validate size/hash and safe paths, commit immutable objects and database references only after files are complete, reconcile missing/orphan staging on startup. IDB and OPFS are not one atomic transaction: use journal, idempotent operations and pointer publication after flush. Never expose half-installed game. Remove staging on cancellation with confirmation, preserve saves by default when uninstalling, garbage collect only unreferenced immutable objects after lock.

ZIP/JSDOS inspect central directory via zip.js BlobReader/ZipReader; enforce file count, total expanded size, depth, ratio limits, reject traversal, absolute/drive/UNC paths, NUL, case-insensitive collisions, symlinks, malformed CRC, unsupported encryption. Stream entries to OPFS. RAR/7z libarchive WASM optional after memory spike; external extraction fallback. ISO/BIN+CUE/IMG+CUE/MDF/MDS/CCD+IMG+SUB preserve raw source and descriptors, validate all companion files and relative paths. ISO is not substitute for mixed-mode disc. Do not convert without verifying audio/data/track layout. Never execute imported installers on host. Guest network off where supported.

## Runtime contract (proposed application interface, not vendor API)

```ts
interface RuntimeAdapter {
  readonly id: string;
  readonly version: string;
  capabilities(): { nativeSaves: boolean; filesystem: boolean; snapshot: boolean; cdAudio: boolean };
  initialize(container: HTMLElement, signal: AbortSignal): Promise<void>;
  launch(game: InstalledGame, checkpoint?: SaveGeneration): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  flushSaves(): Promise<Artifact[]>;
  captureSnapshot?(): Promise<Artifact>;
  restoreSnapshot?(generation: SaveGeneration): Promise<void>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
}
```
Artifact references staged OPFS file, hash, bytes, kind. Runtime owns virtual FS transfers and native API calls, not UI. Capability flags earned per game/runtime version. Web Locks exclusive retro-learning:active-emulator across tabs/PWA; hold for entire runtime lifetime and save transaction; no double writer. No fallback to unsafe concurrent writes. BroadcastChannel for UI refresh. In React use effect cleanup and guard async initialization/StrictMode double mount.

js-dos: pin player and WASM assets, check actual Dos(container, options) API; candidates onEvent ci-ready, save(), stop(), setPaused(), fsChanges.urlToKey / pull / push, command interface fsTree/fsReadFile/fsWriteFile/screenshot/persist. Verify names/types and lifecycle from pinned source. Stable save key based on installation ID + edition hash + engine version, never blob URL. Package .jsdos ZIP with .jsdos/dosbox.conf and game/system files. Avoid duplicate giant in-memory bundles if possible; benchmark transfer to worker. QuickSave DOSBox-X UI is not proof of exportable RAM state. Read implementation, prove capture/restore before advertising exact resume. Bundle editor snapshot != machine state.

Windows 3.1: import licensed guest OS template, file-mounted C:, read-only CD D: before WIN, SVGA 640x480/256 colors, SB16, multimedia drivers per game. Candidate autoexec launches WIN C:\MSKIDS\GAME\GAME.EXE; verify working directory and installer in guest. Capture actual installer screen transitions, wait for expected pixels/files rather than hardcoded sleeps; use validated declarative scenario actions. No proprietary OS shipped. Win9x: separate disk image per install initially if capacity permits; block overlay only after proven. QCOW2 whole-image deltas may be huge; investigate Sockdrive v2 offline writable backend or v86 disk backing. Preserve full disk and state consistently; measure Pi memory and CD audio. v86 save_state/restore_state documented; verify matching version/disk/config and all modified disk blocks, BIOS licensing. ScummVM WASM: build/select engines, load extracted game data from OPFS, detect exact target, set game path and savepath, use Emscripten FS/IDBFS populate and sync or export, test restart and audio. Only native saves unless verified snapshot. Avoid third-party iframe player; no access to its state.

## Save and backup semantics

Three classes: native game save; durable guest filesystem/disk; exact emulator snapshot. Model ResumeMode = snapshot | native-save | restart. Never label exact Continue if runtime can only restart. Snapshot and disk must match generation. Pause input/guest, capture consistent disk/FS + state according to backend protocol, write staged immutable checkpoint artifacts, flush and hash, publish one generation pointer in IDB, retain 3 previous valid generations; recover previous generation if corrupt/incomplete. Never overwrite last valid checkpoint before commit. Native save may require actual guest graceful exit; explicit save prompt for Ocean, no native save Solar. Periodic checkpoint ~60s only if non-disruptive and measured; deliberate Home awaits save, show failure and offer retry, no silent loss. Page visibility change best effort; unload cannot guarantee async flush. Stop guest before unmounting CD (later MSB issue). Backup save-only and optional full library export to user-selected file/stream; manifest schema version, media/system/runtime/config hashes, checksums; restore into staging, verify then publish, no arbitrary file paths. Preserve native saves on incompatible runtime upgrade; pin old engine offline until checkpoint migration verified. Backups may contain proprietary content; local personal use only.

## Offline and deployment

Manifest name, icons, start_url/scope, display standalone; cache versioned shell and engine-specific JS/WASM/BIOS/data assets only when licensed. Workbox default asset-size limit must be checked; explicit cache for large runtime dependencies; no CDN runtime dependencies after offline-ready. Defer SW activate/update while game/installer running; keep previous runtime assets for saved generations. SPA navigation fallback excludes /api and media endpoints; correct MIME application/wasm. If engine requires SharedArrayBuffer configure COOP same-origin and COEP require-corp or credentialless where supported, check crossOriginIsolated; test external metadata/worker responses and CSP/WASM requirements. Serve stable origin; changing hostname/port/profile loses access to existing store. Build with pnpm build; serve dist over HTTPS with SPA fallback. Local dev localhost; test actual production build and offline restart, not Vite HMR only. Static hosting plus optional same-origin relay; no server database. Diagnose WASM, workers, OPFS, quota, locks, isolation, WebGL/audio and device memory. Cache only trusted application assets; no blanket caching of relay errors or large downloads. 
