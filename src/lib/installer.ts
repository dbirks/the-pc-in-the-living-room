/**
 * Install pipeline (docs/ARCHITECTURE.md "Install pipeline").
 *
 * One install = a `games` row plus an `installs` row, the latter carrying the recipe JSON
 * so the job survives a page reload (the in-memory recipe object is gone by then). The
 * runner walks the states `downloading → verifying → (cover) → building → done`:
 *
 *   downloading  every recipe source through `downloadToOpfs` (Range-resumable; `.part`
 *                plus a sidecar live in OPFS, so a crash or a Pause loses nothing but the
 *                bytes that had not been written yet), or `importLocalFile` for `local:`
 *                entries — which cannot survive a reload, hence MSG_LOCAL_AGAIN;
 *   verifying    acquire already checked size + sha1/md5 while streaming; we re-stat the
 *                committed files and report the step so the UI can show it;
 *   cover        `__ia_thumb.jpg` through the relay. A missing tile picture must never
 *                fail an install, so failures are logged and ignored;
 *   building     `getBuilder(runtime).build()` turns `src/` into a runnable bundle;
 *   done         the games row goes `ready` with the builder's launch config.
 *
 * Errors land in `installs.error` (worded for a parent, not a stack trace) and flip the
 * game to `broken`; the stack goes to db.logs. Web Lock `install:<gameId>` (ifAvailable)
 * keeps two tabs from driving the same job; inside one tab the `runners` map does it.
 *
 * APIs relied on (read 2026-12-07):
 *   https://developer.mozilla.org/en-US/docs/Web/API/LockManager/request
 *   https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/estimate
 *   https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist
 */

import type { Builder, Recipe, SourceFile } from '../catalog/types';
import { downloadToOpfs, DownloadError, importLocalFile, sha1OfFile, VerifyError } from './acquire';
import { relayUrl, thumbnailRelayUrl } from './archive';
import { db } from './db';
import * as opfs from './opfs';
import { logEvent } from './log';
import type { GameRuntime, InstallFileRecord, InstallRecord, InstallState, LaunchConfig } from './types';

export interface StartInstallOptions {
  localFiles?: Map<string, File>;
}

/**
 * One file of an install job as this module writes it. `sha1` is the field in
 * `types.ts`; the extra `unverified` flag lives on the stored JSON only — a
 * forward-compatible addition (an older reader ignores it) that keeps one boolean from
 * costing a schema migration. Read it through {@link fileIsUnverified}: do not infer it
 * by comparing the row against the recipe, because this module fills `sha1` in for
 * exactly those files.
 */
export type NotedInstallFileRecord = InstallFileRecord & { unverified?: boolean };

function markUnverified(file: InstallFileRecord): void {
  (file as NotedInstallFileRecord).unverified = true;
}

/** True when this file was installed with no checksum published by the source. */
export function fileIsUnverified(file: InstallFileRecord): boolean {
  return (file as NotedInstallFileRecord).unverified === true;
}

/** The files of an install job no published checksum covered (SEC-INST-HASH; /admin shows this). */
export function unverifiedFilesOf(record: InstallRecord | undefined): InstallFileRecord[] {
  if (!record) return [];
  return record.files.filter(fileIsUnverified);
}

/** Messages shown verbatim in the admin UI; exported so tests and docs agree on them. */
export const MSG_RETRY = 'Download interrupted — press Try again';
export const MSG_DAMAGED = 'A downloaded file was damaged; it will be downloaded again';
export const MSG_LOCAL_AGAIN = 'Please choose the file again';
export const MSG_NO_RECIPE = 'This install was started in another session — please start it again';

const LOCK_PREFIX = 'install:';
const RUNNING_STATES: readonly InstallState[] = ['downloading', 'verifying', 'building'];
const PROGRESS_PERSIST_MS = 250; // ≤ 4 db writes per second
const SPACE_HEADROOM = 1.1; // refuse to start unless 110 % of the payload fits
const MB = 1024 * 1024;
const GB = 1024 * MB;

// ---------------------------------------------------------------------------
// builders (src/runtime/<kind>-builder.ts registers itself)
// ---------------------------------------------------------------------------

const builders = new Map<GameRuntime, Builder>();

export function registerBuilder(b: Builder): void {
  builders.set(b.kind, b);
}

export function getBuilder(kind: GameRuntime): Builder | undefined {
  return builders.get(kind);
}

// ---------------------------------------------------------------------------
// per-tab state
// ---------------------------------------------------------------------------

/** Why the runner was aborted, so it knows which state the caller already wrote. */
type AbortReason = 'pause' | 'cancel';

interface Runner {
  controller: AbortController;
  reason: AbortReason | null;
  /** Resolves when this tab's runner stops: finished, failed, paused, or locked out. */
  done: Promise<void>;
}

/** One runner per gameId per tab. */
const runners = new Map<string, Runner>();
/** Files the parent picked; alive only as long as this tab is. */
const localFiles = new Map<string, Map<string, File>>();
let persistRequested = false;

class NotEnoughSpace extends Error {}
class MissingRecipe extends Error {}
class LocalFileMissing extends Error {}
class NoBuilder extends Error {}

function srcPathOf(gameId: string, name: string): string {
  return `games/${gameId}/src/${name}`;
}

function isRunningState(state: InstallState): boolean {
  return RUNNING_STATES.includes(state);
}

/** Bytes we still expect to fetch for the files that are not done. */
function remainingBytes(files: readonly InstallFileRecord[]): number {
  return files.reduce(
    (sum, file) => (file.done ? sum : sum + Math.max(0, file.size - Math.max(0, file.bytesDone))),
    0,
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= GB) return `${(Math.ceil((bytes / GB) * 10) / 10).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.ceil(bytes / MB)} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | undefined)?.name === 'AbortError';
}

function isNetworkError(err: unknown): boolean {
  const e = err as { name?: string; message?: string };
  const name = e?.name ?? '';
  const message = e?.message ?? '';
  return (
    name === 'TypeError' ||
    name === 'NetworkError' ||
    /fetch failed|failed to fetch|network|ERR_|ETIMEDOUT|ECONN|socket hang up/i.test(message)
  );
}

/** Human-readable, parent-facing wording for the install row. */
export function installErrorMessage(err: unknown): string {
  if (isAbortError(err)) return MSG_RETRY;
  if (err instanceof VerifyError) return MSG_DAMAGED;
  if (err instanceof NotEnoughSpace) return err.message;
  if (err instanceof MissingRecipe) return err.message;
  if (err instanceof LocalFileMissing) return MSG_LOCAL_AGAIN;
  if (err instanceof NoBuilder) return err.message;
  if (err instanceof DownloadError) return MSG_RETRY;
  if (isNetworkError(err)) return MSG_RETRY;
  return err instanceof Error && err.message !== '' ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Free bytes according to the browser, or null when it has nothing to say. */
async function estimateFreeBytes(): Promise<number | null> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage || typeof storage.estimate !== 'function') return null;
  try {
    const { quota, usage } = await storage.estimate();
    if (typeof quota !== 'number' || quota === 0) return null;
    return quota - (usage ?? 0);
  } catch {
    return null; // a browser that won't talk about storage must not block an install
  }
}

async function assertRoomFor(title: string, files: readonly InstallFileRecord[]): Promise<void> {
  const needed = remainingBytes(files);
  if (needed <= 0) return;
  const free = await estimateFreeBytes();
  if (free !== null && free < needed * SPACE_HEADROOM) {
    throw new NotEnoughSpace(`Not enough space on this computer for ${title} (needs ${formatBytes(needed)})`);
  }
}

async function setState(gameId: string, state: InstallState, error?: string): Promise<void> {
  const patch: Partial<InstallRecord> = { state, updatedAt: Date.now() };
  if (error !== undefined) patch.error = error;
  await db.installs.update(gameId, patch);
}

async function writeFiles(gameId: string, files: readonly InstallFileRecord[]): Promise<void> {
  await db.installs.update(gameId, { files: files.map((file) => ({ ...file })), updatedAt: Date.now() });
}

async function markBroken(gameId: string): Promise<void> {
  const game = await db.games.get(gameId);
  if (game && game.status !== 'broken') await db.games.update(gameId, { status: 'broken' });
}

async function fail(gameId: string, title: string, err: unknown): Promise<void> {
  const message = installErrorMessage(err);
  await setState(gameId, 'error', message);
  await markBroken(gameId);
  await logEvent('error', `Install failed: ${title}: ${message}`, {
    gameId,
    detail: {
      stack: err instanceof Error ? (err.stack ?? err.message) : String(err),
      name: err instanceof Error ? err.name : undefined,
    },
  });
}

/**
 * Same-origin path prefixes a recipe source may name (SEC-INST-URL). `/api/` is the
 * relay; `/fixtures/` is media this build ships itself (our own Counter test zip, see
 * `fixtures/dos-counter/`), and `/vendor/` is the tracked third-party driver package
 * under `public/vendor/doslib/` (LGPL, `SOURCE.md` there); both served by the same
 * static handler that serves index.html.
 * Anything else — an absolute URL, a foreign host, a `//protocol-relative` one — is
 * refused before a single request leaves the app, because a recipe is data and ADR 0003
 * invites "recipe files" from somewhere we do not control.
 */
const SAME_ORIGIN_SOURCE_PREFIXES = ['/api/', '/fixtures/', '/vendor/'] as const;

/** A recipe source URL that may be fetched at all; throws with a parent-readable line. */
function assertSameOriginSource(url: string, name: string): string {
  if (url.startsWith('local:')) return url;
  const bad =
    url.startsWith('//') ||
    /^[a-z][a-z0-9+.-]*:/i.test(url) ||
    url.includes('\\') ||
    url.includes('..') ||
    !SAME_ORIGIN_SOURCE_PREFIXES.some((prefix) => url.startsWith(prefix));
  if (bad) {
    throw new Error(`"${name}" comes from "${url}", which is not this machine's /api/ relay — the recipe was not written by us`);
  }
  return url;
}

function urlFor(source: SourceFile): string {
  if (source.identifier !== undefined) return relayUrl(source.identifier, source.name);
  if (source.relayPath !== undefined) return assertSameOriginSource(source.relayPath, source.name);
  return `local:${source.name}`;
}

function filesFromRecipe(recipe: Recipe): InstallFileRecord[] {
  return recipe.sources.map((source) => {
    const file: InstallFileRecord = {
      name: source.name,
      url: urlFor(source),
      size: source.size,
      bytesDone: 0,
      done: false,
    };
    if (source.sha1 !== undefined) file.sha1 = source.sha1;
    return file;
  });
}

/**
 * Keep the progress *and* the digest already recorded for files the recipe still lists.
 * The digest matters: a source we fetched without one in the recipe gets the hash we
 * computed ourselves (SEC-INST-HASH), and a resume must verify against that, not forget it.
 */
function mergeFiles(stored: readonly InstallFileRecord[], recipe: Recipe): InstallFileRecord[] {
  const byName = new Map(stored.map((file) => [file.name, file]));
  return filesFromRecipe(recipe).map((fresh) => {
    const old = byName.get(fresh.name);
    if (!old) return fresh;
    return {
      ...fresh,
      sha1: fresh.sha1 ?? old.sha1,
      bytesDone: old.done ? fresh.size : old.bytesDone,
      done: old.done,
    };
  });
}

/** Remove a file plus its `.part` and sidecar; never throws. */
async function removeQuietly(path: string): Promise<void> {
  for (const candidate of [path, `${path}.part`, `${path}.part.json`]) {
    try {
      await opfs.remove(candidate);
    } catch {
      /* not there */
    }
  }
}

// ---------------------------------------------------------------------------
// the pipeline
// ---------------------------------------------------------------------------

/** Throttled persistence of per-file progress (≤ 4 writes/s, plus forced ones). */
interface ProgressWriter {
  report(fileIndex: number, bytesDone: number): void;
  flush(): Promise<void>;
}

function makeProgressWriter(gameId: string, files: InstallFileRecord[]): ProgressWriter {
  let lastWrite = 0;
  let pending: Promise<void> = Promise.resolve();
  const write = () => {
    pending = pending.then(() => writeFiles(gameId, files)).catch(() => undefined);
  };
  return {
    report(fileIndex, bytesDone) {
      const file = files[fileIndex];
      if (!file) return;
      file.bytesDone = bytesDone;
      const now = Date.now();
      if (now - lastWrite < PROGRESS_PERSIST_MS) return;
      lastWrite = now;
      write();
    },
    flush() {
      write();
      return pending;
    },
  };
}

async function runPipeline(gameId: string, runner: Runner): Promise<void> {
  const row = await db.installs.get(gameId);
  if (!row) return; // cancelled before we got the lock
  const recipe = row.recipe;
  if (!recipe) {
    stopRunner(gameId, runner);
    await fail(gameId, row.gameId, new MissingRecipe(MSG_NO_RECIPE));
    return;
  }
  const title = recipe.title;
  const files = mergeFiles(row.files, recipe);
  const writer = makeProgressWriter(gameId, files);

  if (!(await db.games.get(gameId))) return; // cancelled while we were getting here
  await db.games.update(gameId, { status: 'installing' });
  await db.installs.update(gameId, {
    files: files.map((file) => ({ ...file })),
    state: 'downloading',
    error: undefined,
    updatedAt: Date.now(),
  });

  try {
    await assertRoomFor(title, files);
    await setState(gameId, 'downloading');
    await downloadFiles(gameId, recipe, files, runner, writer);
    await writer.flush();
    await setState(gameId, 'verifying');
    await verifyFiles(gameId, files);
    await fetchCover(gameId, recipe, runner);
    await setState(gameId, 'building');
    await buildBundle(gameId, recipe, files);
  } catch (err) {
    await writer.flush();
    stopRunner(gameId, runner); // the job is over (or paused): allow the next Try again
    if (runner.reason === 'pause') {
      // pauseInstall owns the state; remember exactly where the bytes stopped.
      await writeFiles(gameId, files);
      return;
    }
    if (runner.reason === 'cancel') return; // cancelInstall deletes the rows
    await fail(gameId, title, err);
  }
}

async function downloadFiles(
  gameId: string,
  recipe: Recipe,
  files: InstallFileRecord[],
  runner: Runner,
  writer: ProgressWriter,
): Promise<void> {
  for (const [index, file] of files.entries()) {
    if (file.done) continue;
    const opfsPath = srcPathOf(gameId, file.name);
    const source = recipe.sources.find((candidate) => candidate.name === file.name);
    const extra: { sha1?: string; md5?: string; expectedSize?: number } = {};
    if (file.sha1 !== undefined) extra.sha1 = file.sha1;
    if (source?.md5 !== undefined) extra.md5 = source.md5;
    if (file.size > 0) extra.expectedSize = file.size;
    // SEC-INST-HASH: no digest in the recipe means nothing to check the bytes against
    // while they arrive, so we say so out loud (log line + the flag /admin reads).
    const listedDigest = file.sha1 !== undefined || source?.md5 !== undefined;
    let acquired: { bytes: number; sha1: string };

    try {
      if (file.url.startsWith('local:')) {
        const picked = localFiles.get(gameId)?.get(file.name);
        if (!picked) throw new LocalFileMissing(`${MSG_LOCAL_AGAIN}: ${file.name}`);
        acquired = await importLocalFile(picked, opfsPath, {
          ...extra,
          onProgress: (done) => writer.report(index, done),
        });
      } else {
        acquired = await downloadToOpfs({
          url: file.url,
          opfsPath,
          ...extra,
          signal: runner.controller.signal,
          onProgress: (done) => writer.report(index, done),
        });
      }
    } catch (err) {
      if (err instanceof VerifyError) await removeQuietly(opfsPath); // re-download it next time
      throw err;
    }

    if (file.sha1 === undefined) file.sha1 = acquired.sha1; // always record what the bytes hashed to
    if (!listedDigest) {
      // Our own digest. It proves what is on disk is what we downloaded — *not* that
      // what we downloaded is what Archive.org published. That is what the flag says.
      markUnverified(file);
      await logEvent(
        'warn',
        `${file.name} was installed without a published checksum (hashed to ${acquired.sha1})`,
        { gameId, detail: { unverified: true, source: file.url, sha1: acquired.sha1, size: acquired.bytes } },
      );
    }

    file.bytesDone = file.size;
    file.done = true;
    await writeFiles(gameId, files); // one clean write per finished file
  }
}

/**
 * acquire.ts verified size and digests while streaming. Re-check anyway, and re-hash for
 * real (SEC-INST-HASH): a byte-count is not integrity, so a same-length substitution — a
 * mutated mirror, a `.part` that survived a crash with the wrong bytes at the right
 * length — would otherwise be committed and marked ready. A file that fails here is
 * un-marked `done` and stripped from OPFS, so the next Try again really does re-fetch it —
 * which is what the error message promises.
 */
async function verifyFiles(gameId: string, files: InstallFileRecord[]): Promise<void> {
  for (const file of files) {
    if (!file.done) continue;
    const opfsPath = srcPathOf(gameId, file.name);
    let handle: File;
    try {
      handle = await opfs.readFile(opfsPath);
    } catch {
      handle = null as unknown as File; // no file at all
    }
    const size = handle ? handle.size : -1;
    const expected = file.sha1?.toLowerCase();
    let digest: string | null = null;
    if (handle && expected !== undefined) digest = await sha1OfFile(handle);
    const digestMismatch = digest !== null && expected !== undefined && digest !== expected;
    if (size < 0 || (file.size > 0 && size !== file.size) || digestMismatch) {
      await removeQuietly(opfsPath);
      file.done = false;
      file.bytesDone = 0;
      await writeFiles(gameId, files);
      throw new VerifyError(
        digestMismatch
          ? `checksum mismatch after download: ${file.name} (on disk ${digest}, expected ${expected})`
          : `missing or wrong size after download: ${file.name} (${size} of ${file.size} bytes)`,
      );
    }
  }
}

async function fetchCover(gameId: string, recipe: Recipe, runner: Runner): Promise<void> {
  if (!recipe.coverFrom) return;
  const opfsPath = `games/${gameId}/cover.jpg`;
  try {
    await downloadToOpfs({ url: thumbnailRelayUrl(recipe.coverFrom), opfsPath, signal: runner.controller.signal });
    await db.games.update(gameId, { coverPath: opfsPath });
  } catch (err) {
    if (runner.reason !== null) throw err; // a pause is not a cover problem
    await removeQuietly(opfsPath);
    await logEvent('warn', `No cover picture for ${recipe.title}`, {
      gameId,
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Packing can take a minute or two. Keep `updatedAt` moving at ≤ 4/s so the admin screen
 * shows a live heartbeat instead of looking frozen on the "Set up" step.
 */
function makeBuildTicker(gameId: string): (fraction: number, label: string) => void {
  let lastWrite = 0;
  let pending: Promise<void> = Promise.resolve();
  let lastLabel = '';
  return (fraction, label) => {
    void fraction;
    const now = Date.now();
    // A new label is written at once: a step that then runs for minutes must not be
    // shown as the one before it.
    if (now - lastWrite < PROGRESS_PERSIST_MS && label === lastLabel) return;
    lastWrite = now;
    lastLabel = label;
    pending = pending
      .then(async () => {
        await db.installs.update(gameId, { updatedAt: now, buildLabel: label });
      })
      .catch(() => undefined);
  };
}

async function buildBundle(
  gameId: string,
  recipe: Recipe,
  files: readonly InstallFileRecord[],
): Promise<void> {
  const builder = getBuilder(recipe.runtime);
  if (!builder) throw new NoBuilder(`No runtime for ${recipe.runtime} yet`);
  const built = await builder.build(gameId, recipe, makeBuildTicker(gameId));
  const srcBytes = files.reduce((sum, file) => sum + (file.done ? file.size : file.bytesDone), 0);
  // One transaction: the game turning `ready` is what puts up the "Ready!" card, and a
  // parent who leaves the page on that card ends the runner. Written separately, the job
  // row could still say `building` when the next page loaded, and `resumeInstall` would
  // then set the game back to `installing` — off the kids' shelf, the install re-run.
  // Measured under load in e2e/pwa.spec.ts: Counter Test missing from the shelf after
  // its install, and a second install whose done card never came.
  await db.transaction('rw', db.games, db.installs, async () => {
    await db.games.update(gameId, {
      status: 'ready',
      launch: built.launch as LaunchConfig,
      sizeBytes: built.sizeBytes + srcBytes,
    });
    await db.installs.update(gameId, { state: 'done', error: undefined, updatedAt: Date.now() });
  });
  await logEvent('info', `Installed ${recipe.title}`, { gameId });
}

// ---------------------------------------------------------------------------
// locking + runner lifecycle
// ---------------------------------------------------------------------------

interface LockLike {
  request<T>(name: string, opts: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<T>): Promise<T | undefined>;
}

function lockManager(): LockLike | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as { locks?: LockLike }).locks;
}

/**
 * Run `fn` under the `install:<gameId>` lock — or not at all when another tab holds it.
 * Without navigator.locks (jsdom, insecure contexts) the `runners` map is the guard.
 */
async function withInstallLock(gameId: string, fn: () => Promise<void>): Promise<void> {
  const manager = lockManager();
  if (!manager) {
    await fn();
    return;
  }
  await manager.request(`${LOCK_PREFIX}${gameId}`, { ifAvailable: true }, async (lock) => {
    // With ifAvailable the callback still runs when another tab holds the lock, with
    // `lock === null`. Running the pipeline then started a second download of the same
    // files in this tab: two writers raced on the row's bytesDone and the progress bar
    // jumped between their numbers. The other tab's progress reaches this one through Dexie.
    if (lock === null) return undefined;
    await fn();
    return undefined;
  });
}

function startRunner(gameId: string): void {
  if (runners.has(gameId)) return;
  const runner: Runner = { controller: new AbortController(), reason: null, done: Promise.resolve() };
  runners.set(gameId, runner);
  runner.done = withInstallLock(gameId, () => runPipeline(gameId, runner))
    .catch(async (err: unknown) => {
      stopRunner(gameId, runner); // a Try again must not be swallowed by a dead runner
      if (runner.reason === null) await fail(gameId, gameId, err);
    })
    .finally(() => stopRunner(gameId, runner));
}

/**
 * Forget this tab's runner for a game. Called before a terminal state is written, so a
 * Resume/Try again that arrives with that state can start a runner straight away instead
 * of being dismissed as "already running".
 */
function stopRunner(gameId: string, runner: Runner): void {
  if (runners.get(gameId) === runner) runners.delete(gameId);
}

/** Common reset for a paused/errored job before the runner starts again. */
async function resumeRows(gameId: string, row: InstallRecord, fallback?: Recipe): Promise<void> {
  const recipe = row.recipe ?? fallback;
  if (!recipe) throw new MissingRecipe(MSG_NO_RECIPE);
  await db.games.update(gameId, { status: 'installing' });
  await db.installs.update(gameId, {
    state: 'downloading',
    error: undefined,
    recipe,
    updatedAt: Date.now(),
  });
}

// ---------------------------------------------------------------------------
// public API (docs/ARCHITECTURE.md "Install pipeline")
// ---------------------------------------------------------------------------

/**
 * Start — or join — the install of `recipe`. Resolves with the gameId as soon as the rows
 * exist and the background runner is on its way; progress arrives through `db.installs`.
 * Idempotent: a ready game is a no-op, an installing one just joins the existing runner.
 */
export async function startInstall(recipe: Recipe, opts: StartInstallOptions = {}): Promise<string> {
  const gameId = recipe.id;
  if (typeof gameId !== 'string' || gameId === '') throw new Error('recipe.id is required');
  // Everything the recipe says is validated here, before a row or a request exists:
  // a source that comes off the network must publish a checksum to verify against
  // (SEC-INST-HASH) — `recipeFromArchiveItem` can always supply IA's md5, and a curated
  // or imported file that has none is either refused (remote) or flagged (local).
  for (const source of recipe.sources) {
    const remote = source.identifier !== undefined || (source.relayPath ?? '').startsWith('/api/');
    if (remote && source.sha1 === undefined && source.md5 === undefined) {
      throw new Error(
        `"${source.name}" is downloaded, but the recipe names no sha1 or md5 for it — refusing to install bytes nothing can be checked against`,
      );
    }
  }
  const game = await db.games.get(gameId);
  if (game?.status === 'ready') return gameId;

  if (opts.localFiles && opts.localFiles.size > 0) localFiles.set(gameId, opts.localFiles);

  const row = await db.installs.get(gameId);
  if (row && isRunningState(row.state)) {
    startRunner(gameId); // already installing (maybe in the other tab): make sure we drive it
    return gameId;
  }
  if (row && (row.state === 'paused' || row.state === 'error')) {
    await resumeRows(gameId, row, recipe); // the caller has the recipe even if the row lost it
    startRunner(gameId);
    return gameId;
  }
  if (row && row.state === 'done') await db.installs.delete(gameId); // stale job row

  if (!persistRequested) {
    persistRequested = true;
    void opfs.requestPersist().catch(() => false); // ask once; a denial is not fatal
  }

  await db.games.put({
    id: gameId,
    recipeId: recipe.id,
    title: recipe.title,
    runtime: recipe.runtime,
    status: 'installing',
    // Installed games go on the kids' shelf by default (design/handoff R0, note 9);
    // test games stay off it.
    approved: recipe.testOnly !== true,
    sizeBytes: 0,
    installedAt: Date.now(),
    launch: {},
  });
  await db.installs.put({
    gameId,
    state: 'downloading',
    files: filesFromRecipe(recipe),
    recipe,
    updatedAt: Date.now(),
  });
  startRunner(gameId);
  return gameId;
}

/** Abort the download (the `.part` files stay); the UI shows the job as paused. */
export async function pauseInstall(gameId: string): Promise<void> {
  const runner = runners.get(gameId);
  if (runner) {
    runner.reason = 'pause';
    runner.controller.abort();
    await runner.done;
  } else {
    // No runner in this tab (another tab has it, or the row is left over from a crash):
    // the row is still ours to stop, and the bytes on disk stay resumable.
    const row = await db.installs.get(gameId);
    if (!row || !isRunningState(row.state)) return;
  }
  await setState(gameId, 'paused');
}

/**
 * Run the job again from the file states on the row. Never rejects for a business reason:
 * the admin screen calls it through `void …`, so anything surprising becomes an error row
 * plus a log line instead of an unhandled rejection.
 */
export async function resumeInstall(gameId: string): Promise<void> {
  const row = await db.installs.get(gameId);
  if (!row) {
    await logEvent('warn', `Nothing to resume: no install job for ${gameId}`, { gameId });
    return;
  }
  if (row.state === 'done' || runners.has(gameId)) return;
  try {
    if (isRunningState(row.state)) {
      await db.games.update(gameId, { status: 'installing' }); // left by a crash: the row is the truth
    } else {
      await resumeRows(gameId, row);
    }
  } catch (err) {
    await fail(gameId, row.recipe?.title ?? gameId, err);
    return;
  }
  startRunner(gameId);
}

/** Throw the job away: abort, delete the OPFS files, delete both rows. */
export async function cancelInstall(gameId: string): Promise<void> {
  const runner = runners.get(gameId);
  if (runner) {
    runner.reason = 'cancel';
    runner.controller.abort();
    await runner.done;
  }
  localFiles.delete(gameId);
  try {
    await opfs.remove(`games/${gameId}`, { recursive: true });
  } catch (err) {
    if ((err as Error).name !== 'NotFoundError') throw err;
  }
  await db.installs.delete(gameId);
  await db.games.delete(gameId);
}

/**
 * Called once at app start (src/main.tsx, as a bare `void`): an install left in a running
 * state was interrupted by the page going away, so pick it up from the file list (and the
 * `.part` files) on the row. Never rejects — nothing may hang on it.
 */
export async function resumeInterruptedInstalls(): Promise<void> {
  try {
    const rows = await db.installs.where('state').anyOf(...RUNNING_STATES).toArray();
    for (const row of rows) {
      try {
        await resumeInstall(row.gameId);
      } catch (err) {
        await fail(row.gameId, row.gameId, err);
      }
    }
  } catch (err) {
    // A broken IndexedDB must not take the shelf down with it.
    await logEvent('warn', 'Could not resume interrupted installs', {
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Installs this tab is actively driving (diagnostics, tests). */
export function activeInstallIds(): string[] {
  return [...runners.keys()];
}
