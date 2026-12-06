/**
 * ScummVM runtime adapter (`docs/ARCHITECTURE.md` "Runtime interface",
 * `docs/adr/0004-scummvm.md` for the verified facts about the pinned build,
 * `docs/adr/0008-scummvm-integration.md` for the decisions in this file).
 *
 * What it does:
 *
 *  * **iframe.** The engine runs in a same-origin iframe of
 *    `public/scummvm-host.html`, which owns everything Emscripten-facing: the
 *    `/data` → `/opfs/` mapping, the seeded `scummvm.ini`, direct launch without
 *    a launcher UI, the Escape capture. This file only speaks postMessage to it.
 *  * **Saves.** ScummVM's saves are files the game itself writes below
 *    `$HOME/saves` (IDBFS/IndexedDB). `save()` asks the host page for that
 *    directory, keeps every file of *this* game (name starts with the target) as
 *    one generation in `src/lib/saves.ts`, with a screenshot as the thumbnail.
 *    "Keep going" unpacks that generation again and hands it to the host before
 *    the engine starts, which is the only moment a HE game can be given a save.
 *  * **Pause.** There is no external "stop the game loop" API in this build
 *    (`Engine::pauseEngine` hands out a C++ PauseToken, and `pauseEngineIntern`
 *    is a member function). The host page therefore suspends the AudioContexts
 *    and, when Asyncify is idle, calls `Engine::pauseEngineIntern(this, true)`
 *    through the exported symbol, which is what pauses the mixer. Game logic
 *    keeps running behind the overlay; that is documented, not hidden.
 *
 * Verified against the pinned build (sha256 of `scummvm.wasm`
 * a4ca318330ce5c5bbbc824885f5f833bd014af9ea77d13e80467fd7f7fa70372, build string
 * "ScummVM 2026.4.1git") on 2026-12-07.
 */
import type { LaunchConfig, SaveRecord } from '../lib/types';
import { addSave, readSave } from '../lib/saves';
import { logEvent } from '../lib/log';
import { registerRuntime } from './index';
import type { RunningGame, Runtime, StartOptions } from './types';

/** One saved game file as the host page hands it over. */
export interface ScummvmSaveFile {
  name: string;
  bytes: ArrayBuffer;
}

/** Manifest of our save generation ("SCSV"): one game directory, N files. */
export interface ScummvmSaveArchive {
  format: 1;
  runtime: 'scummvm';
  target: string;
  files: Array<{ name: string; size: number; offset: number }>;
}

export const SAVE_ARCHIVE_MAGIC = 'SCSV';
const ARCHIVE_HEADER_BYTES = 8;
const HOST_PAGE = '/scummvm-host.html';
/** The host gives itself 180 s; we add the iframe's own start-up. */
const BOOT_TIMEOUT_MS = 210_000;
/** Let SIGINT flush the engine's filesystem before the frame goes away. */
const STOP_GRACE_MS = 500;
const EXPORT_TIMEOUT_MS = 15_000;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// ---------------------------------------------------------------------------
// the save archive (a tiny sibling of saves.ts' "RLS1")
// ---------------------------------------------------------------------------

/** Pack the files of one save into the blob that goes into OPFS. */
export function packScummvmSaves(target: string, files: readonly ScummvmSaveFile[]): Blob {
  const manifest: ScummvmSaveArchive = { format: 1, runtime: 'scummvm', target, files: [] };
  const parts: BlobPart[] = [];
  let offset = 0;
  for (const file of files) {
    const size = file.bytes.byteLength;
    manifest.files.push({ name: file.name, size, offset });
    parts.push(file.bytes);
    offset += size;
  }
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(ARCHIVE_HEADER_BYTES + json.length);
  header.set(new TextEncoder().encode(SAVE_ARCHIVE_MAGIC), 0);
  new DataView(header.buffer).setUint32(4, json.length, false);
  header.set(json, ARCHIVE_HEADER_BYTES);
  return new Blob([header, ...parts], { type: 'application/octet-stream' });
}

/** Read a generation written by packScummvmSaves; throws on anything else. */
export function unpackScummvmSaves(buffer: ArrayBuffer): { target: string; files: ScummvmSaveFile[] } {
  if (buffer.byteLength < ARCHIVE_HEADER_BYTES) throw new Error('save archive is too small');
  const bytes = new Uint8Array(buffer);
  const magic = new TextDecoder().decode(bytes.subarray(0, SAVE_ARCHIVE_MAGIC.length));
  if (magic !== SAVE_ARCHIVE_MAGIC) throw new Error(`not a ScummVM save archive (magic ${JSON.stringify(magic)})`);
  const view = new DataView(buffer);
  const manifestLength = view.getUint32(4, false);
  const payloadStart = ARCHIVE_HEADER_BYTES + manifestLength;
  if (payloadStart > buffer.byteLength) throw new Error('save archive manifest is truncated');
  let manifest: ScummvmSaveArchive;
  try {
    manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(ARCHIVE_HEADER_BYTES, payloadStart))) as ScummvmSaveArchive;
  } catch (err) {
    throw new Error('save archive manifest is not JSON', { cause: err });
  }
  if (manifest.format !== 1 || manifest.runtime !== 'scummvm' || !Array.isArray(manifest.files)) {
    throw new Error(`unsupported ScummVM save archive format ${String(manifest.format)}`);
  }
  const files: ScummvmSaveFile[] = [];
  for (const entry of manifest.files) {
    const name = entry.name.split('/').pop() ?? '';
    if (!NAME_PATTERN.test(name)) continue; // never trust a path from a save file
    if (!Number.isInteger(entry.offset) || !Number.isInteger(entry.size) || entry.size < 0) continue;
    if (entry.offset + entry.size > buffer.byteLength - payloadStart) continue;
    files.push({ name, bytes: buffer.slice(payloadStart + entry.offset, payloadStart + entry.offset + entry.size) });
  }
  return { target: manifest.target, files };
}

// ---------------------------------------------------------------------------
// launch config
// ---------------------------------------------------------------------------

interface ScummvmLaunch {
  gameDir: string;
  target: string;
  engine: string;
  platform: string;
  language: string;
  extraArgs: string[];
}

/** The launch config the builder wrote; null when it is not ours to run. */
export function scummvmLaunchOf(launch: LaunchConfig): ScummvmLaunch | null {
  const gameDir = launch['gameDir'];
  const target = launch['target'];
  if (typeof gameDir !== 'string' || !/^games\/[A-Za-z0-9._-]+\/bundle\/game$/.test(gameDir)) return null;
  if (typeof target !== 'string' || !NAME_PATTERN.test(target)) return null;
  const text = (key: string, fallback: string): string =>
    typeof launch[key] === 'string' && (launch[key] as string) !== '' ? (launch[key] as string) : fallback;
  const rawArgs = launch['extraArgs'];
  return {
    gameDir,
    target,
    engine: text('engine', 'scumm'),
    platform: text('platform', 'dos'),
    language: text('language', 'en'),
    extraArgs: Array.isArray(rawArgs) ? rawArgs.filter((arg): arg is string => typeof arg === 'string') : [],
  };
}

/**
 * The launch parameters travel in the URL **fragment**, not the query: the page
 * is precached by the service worker (src/sw.ts), and a workbox precache match
 * ignores nothing — a request for `/scummvm-host.html?target=…` does not match
 * the `/scummvm-host.html` entry, falls through to the navigation fallback and
 * the iframe would show the app itself. A fragment is never sent to the server,
 * so the request stays exactly the cached URL.
 */
function hostUrl(launch: ScummvmLaunch, restoring: boolean): string {
  const params = new URLSearchParams({
    gameDir: launch.gameDir,
    target: launch.target,
    engine: launch.engine,
    platform: launch.platform,
    language: launch.language,
    restore: restoring ? '1' : '0',
  });
  if (launch.extraArgs.length > 0) params.set('extraArgs', launch.extraArgs.join(' '));
  return `${HOST_PAGE}#${params.toString()}`;
}

/** A synthetic Escape on the parent window: PlayScreen owns the pause menu. */
function forwardEscape(): void {
  for (const type of ['keydown', 'keyup'] as const) {
    window.dispatchEvent(
      new KeyboardEvent(type, { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }),
    );
  }
}

const RELOAD_FLAG = 'retro-learning-sw-reload';

/**
 * Wait until the service worker controls this document, reloading once when it
 * installed during this visit (the same rule src/runtime/jsdos.ts follows: the
 * /opfs/ route only exists once a worker is in charge).
 */
async function waitForController(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('this browser cannot run games: no service worker support');
  }
  if (navigator.serviceWorker.controller) return;
  // `ready` never settles while the worker's install event is stuck (a precache
  // entry the browser refuses to store, for instance), so every wait here is
  // bounded — a child must land on the Trouble screen, not on a spinner.
  await Promise.race([
    navigator.serviceWorker.ready.catch(() => undefined),
    later(8000),
  ]);
  if (navigator.serviceWorker.controller) return;
  await Promise.race([onceControllerChanges(), later(4000)]);
  if (navigator.serviceWorker.controller) return;
  let reloaded: boolean;
  try {
    reloaded = window.sessionStorage.getItem(RELOAD_FLAG) === '1';
  } catch {
    reloaded = false; // a window without sessionStorage cannot remember the reload
  }
  if (reloaded) throw new Error('the offline helper never took control of this page');
  try {
    window.sessionStorage.setItem(RELOAD_FLAG, '1');
  } catch {
    /* private mode: the error above will explain it */
  }
  window.location.reload();
  // The page is going away; the child lands back on the loading screen.
  await new Promise<never>(() => undefined);
}

function later(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function onceControllerChanges(): Promise<void> {
  return new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
}

// ---------------------------------------------------------------------------
// the running game
// ---------------------------------------------------------------------------

type HostMessage = {
  type?: string;
  fraction?: number;
  message?: string;
  text?: string;
  code?: number;
  count?: number;
  files?: Array<{ name: string; bytes?: ArrayBuffer; size?: number }>;
};

class ScummvmGame implements RunningGame {
  private stopped = false;
  private exited = false;
  private pendingExport: ((files: ScummvmSaveFile[]) => void) | null = null;
  private restoreSent = false;
  private hostHeardBack = false;
  private readonly onMessage: (event: MessageEvent) => void;
  private settleReady: (() => void) | null = null;
  private rejectReady: ((err: Error) => void) | null = null;

  constructor(
    private readonly iframe: HTMLIFrameElement,
    private readonly launch: ScummvmLaunch,
    private readonly gameId: string,
    private readonly restore: SaveRecord | undefined,
    private readonly listeners: {
      onProgress?: (fraction: number) => void;
      onTrouble?: (err: Error) => void;
    },
  ) {
    this.onMessage = (event: MessageEvent) => this.handleMessage(event);
    window.addEventListener('message', this.onMessage);
  }

  /** Resolves on the host's first painted frame. */
  ready(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.settleReady = resolve;
      this.rejectReady = reject;
    });
  }

  /**
   * Kick the restore off as soon as the iframe exists, and again every time the
   * host page says it is ready. Whichever message lands first is applied and the
   * rest are ignored, so no timing between "the frame exists", "the host page
   * has installed its message listener" and "the save file is read from OPFS"
   * can lose the restore.
   */
  prefetchRestore(): void {
    if (this.restore === undefined) {
      this.restoreSent = true;
      this.send({ type: 'import-saves', files: [] });
      return;
    }
    void this.sendRestore();
  }

  private retryRestore(attempt: number): void {
    if (this.stopped || this.hostHeardBack || attempt > 6) return;
    window.setTimeout(() => {
      if (this.hostHeardBack || this.stopped) return;
      this.restoreSent = false;
      void this.sendRestore();
      this.retryRestore(attempt + 1);
    }, 500);
  }

  /** Give up on the boot (a timeout, or an error we saw from outside). */
  failed(err: Error): void {
    if (this.stopped) return;
    const reject = this.rejectReady;
    this.rejectReady = null;
    this.settleReady = null;
    reject?.(err);
  }

  private sameFrame(event: MessageEvent): boolean {
    return event.source === this.iframe.contentWindow && event.origin === window.location.origin;
  }

  private send(message: Record<string, unknown>, transfer?: Transferable[]): void {
    const frame = this.iframe.contentWindow;
    if (!frame || this.stopped) return;
    try {
      frame.postMessage(message, window.location.origin, transfer);
    } catch (err) {
      logQuiet(`scummvm: postMessage ${String(message['type'])} failed`, err);
    }
  }

  private handleMessage(event: MessageEvent): void {
    if (!this.sameFrame(event)) return;
    const data = event.data as HostMessage | null;
    const type = data?.type;
    if (typeof type !== 'string') return;

    if (type === 'host-ready') {
      void this.sendRestore().catch((err: unknown) => logQuiet('scummvm: the saved game could not be read', err));
      return;
    }
    if (type === 'progress') {
      if (typeof data?.fraction === 'number') this.listeners.onProgress?.(data.fraction);
      return;
    }
    if (type === 'ready') {
      this.listeners.onProgress?.(1);
      this.focus();
      this.settleReady?.();
      return;
    }
    if (type === 'escape') {
      forwardEscape();
      return;
    }
    if (type === 'saves-imported') {
      // Only the acknowledgement of receipt stops the retries; `applied: true`
      // follows from the seeding itself.
      this.hostHeardBack = true;
      return;
    }
    if (type === 'ready' || type === 'progress' || type === 'error') {
      this.hostHeardBack = true;
      return;
    }
    if (type === 'info') {
      if (typeof data?.text === 'string') void logEvent('info', `ScummVM: ${data.text}`, { gameId: this.gameId });
      return;
    }
    if (type === 'exited') {
      this.exited = true;
      void logEvent('warn', 'ScummVM: the engine ended the session on its own', {
        gameId: this.gameId,
        detail: { code: data?.code ?? null },
      });
      return;
    }
    if (type === 'saves') {
      const settle = this.pendingExport;
      this.pendingExport = null;
      const files: ScummvmSaveFile[] = [];
      for (const entry of data?.files ?? []) {
        if (typeof entry.name !== 'string' || !entry.bytes) continue;
        files.push({ name: entry.name.split('/').pop()!, bytes: entry.bytes });
      }
      settle?.(files);
      return;
    }
    if (type === 'error') {
      const error = new Error(String(data?.message ?? 'the game failed'));
      this.rejectReady?.(error);
      this.listeners.onTrouble?.(error);
    }
  }

  /**
   * Hand the generation to restore to the host page.
   *
   * This runs twice on purpose: once as soon as the iframe exists (the host
   * page buffers it and applies it before it starts the engine, so a
   * "Keep going" game is never playable before its saves are in place) and
   * again when the host says it is ready. The host applies the first payload it
   * gets and ignores later ones, which makes the whole thing independent of
   * which of the two wins the race at document-parse time.
   */
  async sendRestore(): Promise<void> {
    if (this.stopped || this.restoreSent || this.restore === undefined) return;
    this.restoreSent = true;
    this.retryRestore(0); // in case this particular message is the one that gets lost
    try {
      const file = await readSave(this.restore);
      const unpacked = unpackScummvmSaves(await file.arrayBuffer());
      this.send(
        { type: 'import-saves', files: unpacked.files.map((entry) => ({ name: entry.name, bytes: entry.bytes })) },
        unpacked.files.map((entry) => entry.bytes),
      );
    } catch (err) {
      // A generation we cannot read must not be restored as "no save at all".
      this.restoreSent = false;
      this.send({ type: 'import-saves', files: [] });
      logQuiet('scummvm: the saved game could not be read', err);
      this.listeners.onTrouble?.(new Error('the saved game could not be restored'));
    }
  }

  pause(): void {
    if (this.stopped) return;
    this.send({ type: 'pause' });
  }

  resume(): void {
    if (this.stopped) return;
    this.send({ type: 'resume' });
  }

  /** The picture behind the overlay, straight out of the engine's canvas. */
  screenshot(): Promise<Blob | null> {
    if (this.stopped || this.exited) return Promise.resolve(null);
    const canvas = this.iframe.contentDocument?.querySelector('canvas');
    if (!canvas || typeof canvas.toBlob !== 'function') return Promise.resolve(null);
    return new Promise((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
  }

  /**
   * Ask for the game's own save files. None (the child never opened the save
   * screen) is a normal answer and gives no generation.
   */
  async save(): Promise<SaveRecord | null> {
    if (this.stopped || this.exited) return null;
    const files = await this.exportSaves();
    if (files.length === 0) return null;
    const thumb = await this.screenshot();
    const blob = packScummvmSaves(this.launch.target, files);
    return await addSave(this.gameId, 'fs', blob, thumb ?? undefined);
  }

  private exportSaves(): Promise<ScummvmSaveFile[]> {
    if (this.pendingExport !== null) return Promise.resolve([]); // already asking
    return new Promise((resolve) => {
      let settled = false;
      const settle = (files: ScummvmSaveFile[]): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.pendingExport === settle) this.pendingExport = null;
        resolve(files);
      };
      const timer = window.setTimeout(() => settle([]), EXPORT_TIMEOUT_MS);
      this.pendingExport = settle;
      this.send({ type: 'export-saves' });
    });
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.send({ type: 'quit' });
    await new Promise((resolve) => window.setTimeout(resolve, STOP_GRACE_MS));
    window.removeEventListener('message', this.onMessage);
    this.settleReady = null;
    this.rejectReady = null;
    this.iframe.remove();
  }

  focus(): void {
    const canvas = this.iframe.contentDocument?.querySelector('canvas');
    if (!canvas) return;
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = -1;
    try {
      canvas.focus({ preventScroll: true });
    } catch {
      /* the child's first click will focus it */
    }
  }
}

async function start(options: StartOptions): Promise<RunningGame> {
  const { game, container, restore, onProgress, onTrouble } = options;
  const launch = scummvmLaunchOf(game.launch ?? {});
  if (launch === null) throw new Error(`game ${game.id} has no scummvm game directory in its launch config`);
  // The game data is read through /opfs/, which only src/sw.ts can answer.
  await waitForController();
  onProgress?.(0.05);

  const iframe = document.createElement('iframe');
  iframe.className = 'runtime-scummvm';
  iframe.title = game.title;
  iframe.allow = 'autoplay; fullscreen';
  iframe.setAttribute('referrerpolicy', 'same-origin');
  iframe.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#000';
  container.appendChild(iframe);

  const running = new ScummvmGame(iframe, launch, game.id, restore, {
    onProgress: (fraction) => onProgress?.(fraction),
    onTrouble: (err) => {
      onTrouble?.(err);
    },
  });
  const ready = running.ready();
  const bootTimer = window.setTimeout(() => {
    running.failed(new Error(`the game did not start within ${Math.round(BOOT_TIMEOUT_MS / 1000)} s`));
  }, BOOT_TIMEOUT_MS);

  iframe.src = hostUrl(launch, restore !== undefined);
  running.prefetchRestore();

  try {
    await ready;
  } catch (err) {
    window.clearTimeout(bootTimer);
    await running.stop().catch(() => undefined);
    const error = err instanceof Error ? err : new Error(String(err));
    onTrouble?.(error);
    throw error;
  }
  window.clearTimeout(bootTimer);
  onProgress?.(1);
  return running;
}

export const scummvmRuntime: Runtime = { kind: 'scummvm', start };

registerRuntime(scummvmRuntime);

/** Used by the unit tests and the shelf's "can this run here?" check. */
export function scummvmSupportedHere(): boolean {
  return (
    typeof WebAssembly === 'object' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    !!navigator.storage &&
    typeof navigator.storage.getDirectory === 'function'
  );
}

function logQuiet(message: string, err: unknown): void {
  void logEvent('warn', message, { detail: err instanceof Error ? err.message : String(err) });
}

export type { RunningGame };
