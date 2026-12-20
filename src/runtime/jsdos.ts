/**
 * js-dos runtime adapter (`docs/ARCHITECTURE.md` "Runtime interface",
 * `docs/adr/0001-runtime-jsdos.md` for the verified API surface).
 *
 * What this file adds on top of the spike:
 *
 *  * **A stable bundle URL.** js-dos keys its persistence (and its own bundle
 *    cache) on the `url` option, so the bundle is served from our own service
 *    worker at `/opfs/games/<id>/bundle/game.jsdos` (src/sw.ts). Until that
 *    worker controls the page we wait for `controllerchange` and, if that does
 *    not happen, reload the page once.
 *  * **Save generations.** `save()` lets js-dos write its native changes, then
 *    copies the changes ZIP into `src/lib/saves.ts` with a screenshot thumbnail
 *    so the parent can back it up and put it on another machine.
 *  * **Restore.** "Keep going" is just `start()`: js-dos replays its own OPFS
 *    changes for the URL. A generation we stored is only replayed when the
 *    native one is missing (cleared site data, imported backup). "Start over"
 *    deliberately does *not* delete anything — the old native state simply
 *    rolls forward again on the next `save()`.
 *  * **Progress.** js-dos has no download/extract progress callback in
 *    `DosOptions` (`onEvent` only reports `emu-ready`, `ci-ready`, `bnd-play`,
 *    `open-key`, `fullscreen-change`), so the fraction comes from our service
 *    worker streaming the bundle (`opfs-progress` postMessage) plus a coarse
 *    bump when the emulator is ready.
 *  * **The app playing a launcher.** A recipe may carry `launchSteps`, a short
 *    script pressed for the child once per session (ADR 0025, `runLaunchSteps`
 *    below). Keys go in on `sendKeyEvent` directly rather than through the child's
 *    keydown path, because a synthesized keystroke has no user focus to be refused
 *    by js-dos's `shouldHandleKeyEvent` — and because the script must not depend on
 *    the canvas having focus, which is exactly what a two-minute boot is bad at.
 *
 * Verified against js-dos 8.5.4 (source maps in dist, plus
 * https://js-dos.com/player-api.html and the spike in spikes/jsdos/).
 */
import type { LaunchConfig, SaveRecord } from '../lib/types';
import { addSave, readSave } from '../lib/saves';
import { logEvent } from '../lib/log';
import { launchStepKeys, parseLaunchSteps, type JsdosLaunchStep } from './jsdos-builder';
import { frameProofOf, installFrameProof } from './frame-proof';
import { AppPainter } from './app-painter';
import { WIN95_POINTER_KEYS } from './win95-pointer';
import { withWin95SoundIrq } from './win95-sound';
import { registerRuntime } from './index';
import { readFile } from '../lib/opfs';
import type { LaunchScriptOutcome, RunningGame, RunningLaunchScript, Runtime, StartOptions } from './types';

const VENDOR_BASE = '/vendor/js-dos';
const BUNDLE_PREFIX = '/opfs/';
/** js-dos' own OPFS root; `saves/` below it holds the native changes. */
const OPFS_ROOT = 'jsdos';
const SCRIPT_ID = 'retro-learning-jsdos-script';
const STYLE_ID = 'retro-learning-jsdos-style';
/** Boot budget: big bundles are unpacked by the backend before ci-ready. */
const BOOT_TIMEOUT_MS = 5 * 60 * 1000;
/**
 * Games whose last session in this document drew nothing at all (ADR 0028, and
 * its addendum). The next `start()` of one of these paints with js-dos' CPU
 * painter instead of WebGL, because a wedged session does not come back to life
 * and the second attempt at the same painter wedged too often to be the answer.
 */
const wedgedGames = new Set<string>();

/** Headless CI renders without a GPU; try webgl, fall back to canvas. */
const RELOAD_FLAG = 'retro-learning-sw-reload';

/**
 * How long Home waits for the filesystem diff before giving up. Busytown 1993
 * (354 MB bundle, one 440 MB CD image inside it) had not finished one after
 * five minutes, and PlayScreen shows "Saving…" until `save()` settles — a child
 * must not be stuck there. Measured and decided in ADR 0007.
 */
const SAVE_DEADLINE_MS = 45_000;

/**
 * Largest changes ZIP we copy into our own save table. Above it only a `native`
 * marker generation is written (thumbnail, empty payload): js-dos keeps the real
 * progress in its own OPFS copy, so "Keep going" still works, but the parent's
 * export cannot carry that game's progress.
 */
const SAVE_COPY_LIMIT = 16 * 1024 * 1024;

/**
 * How long the audio wake retries for before the runtime gives up on sound.
 *
 * js-dos 8.5.4 creates its `AudioContext` inside a React effect (so *after* the
 * tap that started the game) and only resumes it from a `pointerdown`/`keydown`
 * listener it puts on `document` at that same moment — a second session never
 * sends that event, and until the context runs the emulator's audio queue backs
 * up and the canvas stays black. `research/jsdos-mouse.md` measured a black
 * canvas for 90 s on "Keep going". We therefore arm every context created while
 * a game starts (see {@link armAudioContext}) and wake it on the next real input
 * if it still will not run. Three minutes is far past the ~1 s a healthy boot takes.
 */
const AUDIO_WAKE_WINDOW_MS = 180_000;

export interface DosPropsLike {
  save(): Promise<boolean>;
  stop(): Promise<void>;
  getLocalChanges(key: string): Promise<Uint8Array | null>;
  setKiosk?(value: boolean): void;
  setVolume?(value: number): void;
  setPaused?(value: boolean): void;
  setMouseCapture?(value: boolean): void;
  getVersion?(): [string, string];
}

export interface CommandInterfaceLike {
  pause(): void;
  resume(): void;
  exit(): Promise<void>;
  screenshot(): Promise<ImageData>;
  width(): number;
  height(): number;
  sendMouseMotion?(x: number, y: number): void;
  sendMouseRelativeMotion?(x: number, y: number): void;
  sendMouseButton?(button: number, pressed: boolean): void;
  /**
   * The key wire. js-dos' own DOM keydown handler funnels into exactly this
   * method (`public/vendor/js-dos/js-dos.js`: `sendKeyEvent(e.keyCode, ...)`) and
   * the soft keyboard's combinations use `simulateKeyPress(...codes)` — every code
   * pressed at one instant and released 16 ms later, which lifts the modifier
   * *before* the base key. A menu accelerator needs the other order (hold Alt, tap
   * the letter, lift Alt), so the `launchSteps` runner drives `sendKeyEvent`
   * itself rather than borrowing that one. ADR 0025.
   */
  sendKeyEvent?(code: number, pressed: boolean): void;
  /** Read a file of the emulator's in-memory filesystem (a Windows 95 guest's C: image, ADR 0033). */
  fsReadFile?(path: string): Promise<Uint8Array>;
  events(): { onExit?(consumer: () => void): void };
}
export interface DosGlobal {
  (element: HTMLElement, options: Record<string, unknown>): DosPropsLike;
}

declare global {
  interface Window {
    Dos?: DosGlobal;
  }
}

type Progress = (fraction: number) => void;

/**
 * The URL js-dos loads a bundle from and persists under. The builder writes
 * `bundleUrl` into the launch config; older rows only have `bundlePath`.
 */
function bundleUrlOf(launch: LaunchConfig): string | null {
  const explicit = launch['bundleUrl'];
  if (typeof explicit === 'string' && explicit.startsWith(BUNDLE_PREFIX)) return explicit;
  const path = launch['bundlePath'];
  if (typeof path === 'string' && path.startsWith('games/')) return `${BUNDLE_PREFIX}${path}`;
  return null;
}

/**
 * A Windows 95 session (docs/adr/0033): no bundle at all. The builder leaves the
 * guest's disks in OPFS (`c` = the prepared Windows drive, `d` = the disc as a
 * second hard disk) and a DOSBox-X conf that mounts them by drive number and boots
 * C:. Nothing the guest writes is ever kept: the session reads both images into the
 * emulator's memory and throws them away at the end.
 */
export interface DiskLaunch {
  dosboxConf: string;
  files: { name: string; path: string }[];
}

export function disksOf(launch: LaunchConfig): DiskLaunch | null {
  const d = launch['disks'];
  const conf = launch['dosboxConf'];
  if (d === null || typeof d !== 'object' || !Array.isArray((d as { files?: unknown }).files)) return null;
  if (typeof conf !== 'string' || conf.length === 0) return null;
  const files = ((d as { files: unknown[] }).files).filter(
    (f): f is { name: string; path: string } => typeof f === 'object' && f !== null
      && typeof (f as { name?: unknown }).name === 'string' && typeof (f as { path?: unknown }).path === 'string'
      && (f as { path: string }).path.startsWith('games/'),
  );
  return files.length === 0 ? null : { dosboxConf: conf, files };
}

/** Wait until the service worker actually controls this document. */
async function waitForController(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('this browser cannot run games: no service worker support');
  }
  if (navigator.serviceWorker.controller) return;

  // `ready` only resolves once a worker has been activated, which never happens
  // if registration itself failed (a 404 on the dev worker, for instance). Bounded
  // so the child gets the Trouble screen instead of an endless "Getting your game
  // ready…".
  await Promise.race([
    navigator.serviceWorker.ready.catch(() => undefined),
    new Promise<void>((resolve) => window.setTimeout(resolve, 15_000)),
  ]);
  if (navigator.serviceWorker.controller) return;

  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(() => {
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      resolve();
    }, 4000);
    const onChange = (): void => {
      window.clearTimeout(timer);
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      resolve();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onChange);
  });
  if (navigator.serviceWorker.controller) return;

  // A worker installed in this very visit needs one reload to take over.
  if (alreadyReloadedForController()) throw new Error('the offline helper never took control of this page');
  window.location.reload();
  await new Promise<never>(() => undefined); // the page is going away
}

/** Did we already reload once waiting for the controller? Default: no. */
function alreadyReloadedForController(): boolean {
  let reloaded: boolean;
  try {
    reloaded = window.sessionStorage.getItem(RELOAD_FLAG) === '1';
  } catch {
    reloaded = false; // private mode: no memory of the reload, so reload once
  }
  if (reloaded) return true;
  try {
    window.sessionStorage.setItem(RELOAD_FLAG, '1');
  } catch {
    /* nothing else to do */
  }
  return false;
}

/** Inject js-dos once; resolve with `window.Dos`. */
export async function loadJsDos(): Promise<DosGlobal> {
  if (window.Dos) return window.Dos;
  await injectOnce(STYLE_ID, () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `${VENDOR_BASE}/js-dos.css`;
    return link;
  });
  await injectOnce(SCRIPT_ID, () => {
    const script = document.createElement('script');
    script.src = `${VENDOR_BASE}/js-dos.js`;
    script.async = false;
    return script;
  });
  if (!window.Dos) throw new Error('js-dos did not load from /vendor/js-dos/');
  return window.Dos;
}

function injectOnce(id: string, create: () => HTMLLinkElement | HTMLScriptElement): Promise<void> {
  const existing = document.getElementById(id);
  if (existing) {
    // A stylesheet is done as soon as it is in the document; a script must have run.
    if (existing.tagName !== 'SCRIPT' || window.Dos) return Promise.resolve();
  }
  const element = create();
  element.id = id;
  const where = element.getAttribute('src') ?? element.getAttribute('href') ?? id;
  const loaded = new Promise<void>((resolve, reject) => {
    element.addEventListener('load', () => resolve(), { once: true });
    element.addEventListener('error', () => reject(new Error(`could not load ${where}`)), { once: true });
  });
  document.head.appendChild(element);
  return loaded;
}

/**
 * Does this browser do WebGL? Asked once per document, and the probe's own
 * context is handed straight back.
 *
 * The first version built a fresh canvas on every `start()` and let it go, which
 * is one WebGL context leaked per game on the way to the GPU process; measured
 * with a counting patch over a run of Home → "Keep going" cycles, that is two
 * contexts per session (this probe and js-dos' painter) and none ever released
 * (`contextsLost: 0` after ten sessions). Under a software renderer that is the
 * kind of debt that turns into a black canvas (docs/adr/0028 addendum).
 */
let webGlHere: boolean | null = null;

function supportsWebGl(): boolean {
  if (webGlHere !== null) return webGlHere;
  try {
    const canvas = document.createElement('canvas');
    const context = (canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    webGlHere = context !== null;
    releaseContext(context);
  } catch {
    webGlHere = false;
  }
  return webGlHere;
}

/**
 * Tell the driver this context is finished with. `WEBGL_lose_context.loseContext()`
 * is the only way to hand a context back before the canvas itself is collected:
 * removing a canvas from the document does not free its context, and js-dos does
 * not ask either (no `forceContextLoss` in its bundle).
 */
function releaseContext(context: WebGLRenderingContext | null): void {
  if (context === null) return;
  try {
    context.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    /* a driver without the extension will collect the context on its own */
  }
}

/** Release every WebGL context under `root`, which the caller is throwing away. */
function releaseGlContexts(root: ParentNode): void {
  const canvases = root instanceof HTMLCanvasElement ? [root] : [...root.querySelectorAll('canvas')];
  for (const canvas of canvases) {
    for (const kind of ['webgl2', 'webgl', 'experimental-webgl'] as const) {
      try {
        releaseContext(canvas.getContext(kind) as WebGLRenderingContext | null);
      } catch {
        /* a canvas that will not hand out its context is not worth a crash */
      }
    }
  }
}

/** `url + '.changes'` is js-dos' default persistence key (ADR 0001). */
function changesKey(url: string): string {
  return `${url}.changes`;
}

/** Same sanitisation js-dos applies in `src/host/opfs.ts` (`keyToDirectory`). */
function changesFileOf(url: string): string {
  return changesKey(url)
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 200);
}

async function hasNativeChanges(url: string): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    const saves = await root.getDirectoryHandle(OPFS_ROOT, { create: false })
      .then((dir) => dir.getDirectoryHandle('saves', { create: false }));
    await saves.getFileHandle(changesFileOf(url), { create: false });
    return true;
  } catch {
    return false;
  }
}

async function putNativeChanges(url: string, bytes: Uint8Array): Promise<void> {
  const root = await navigator.storage.getDirectory();
  const inner = await root.getDirectoryHandle(OPFS_ROOT, { create: true });
  const saves = await inner.getDirectoryHandle('saves', { create: true });
  const handle = await saves.getFileHandle(changesFileOf(url), { create: true });
  const writable = await handle.createWritable();
  await writable.write(bytes as unknown as BlobPart);
  await writable.close();
}

/** ImageData → PNG, for the parent's save list. */
async function pngFromImageData(image: ImageData): Promise<Blob | null> {
  try {
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.putImageData(image, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } catch {
    return null;
  }
}

/** Thrown by `deadlineError` when a bounded step gives up. */
class SaveTimeout extends Error {}

/** A promise that rejects after `ms`, plus the handle to stop the timer. */
function deadlineError(ms: number, message: string): { promise: Promise<never>; cancel: () => void } {
  let timer = 0;
  const promise = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => reject(new SaveTimeout(message)), ms);
  });
  return { promise, cancel: () => window.clearTimeout(timer) };
}

/** js-dos throws "No frame received" for the first moments after ci-ready. */
async function grabFrame(ci: CommandInterfaceLike, attempts = 12): Promise<Blob | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await pngFromImageData(await ci.screenshot());
    } catch {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// audio wake (ADR 0014 "Second session")
// ---------------------------------------------------------------------------

/** Contexts built while a game is starting, waiting to be resumed. */
let pendingContexts: resumable[] = [];
let armedUntil = 0;

type resumable = { state: string; resume(): Promise<void> };

function resumeQuietly(context: resumable): void {
  if (context.state !== 'suspended') return;
  try {
    context.resume().catch(() => undefined);
  } catch {
    /* a context we are not allowed to resume is not worth a crash */
  }
}

/**
 * Take note of every `AudioContext` created between now and `AUDIO_WAKE_WINDOW_MS`
 * and resume it as soon as it exists.
 *
 * js-dos does not resume the context it builds for a session until the *next*
 * `pointerdown`/`keydown` on the document (its own one-shot listener is added
 * after the tap that started the game). The first session never notices, because
 * the child taps again; "Keep going" does, and the canvas stays black while the
 * audio queue fills. Chrome lets `resume()` run whenever the document has been
 * activated at all — the child's tap on the tile did that — so resuming from the
 * constructor is enough; the input listeners below are the belt-and-braces path
 * for a browser that wants a gesture first.
 */
function armAudioContext(): void {
  armedUntil = Date.now() + AUDIO_WAKE_WINDOW_MS;
  const holder = window as unknown as Record<string, unknown>;
  let patched = false;
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    const base = holder[name];
    if (typeof base !== 'function') continue;
    if ((base as { __armed?: boolean }).__armed === true) continue;
    const Base = base as new (...args: unknown[]) => { state: string; resume(): Promise<void> };
    const Armed = class extends Base {
      constructor(...args: unknown[]) {
        super(...args);
        if (Date.now() > armedUntil) return;
        pendingContexts.push(this);
        resumeQuietly(this);
      }
    };
    Object.defineProperty(Armed, '__armed', { value: true });
    holder[name] = Armed;
    patched = true;
  }
  if (!patched) return;
  const wake = (): void => {
    for (const context of pendingContexts) resumeQuietly(context);
    pendingContexts = pendingContexts.filter((context) => context.state !== 'running');
    if (pendingContexts.length === 0 || Date.now() > armedUntil) {
      document.removeEventListener('pointerdown', wake, true);
      document.removeEventListener('keydown', wake, true);
    }
  };
  /*
   * Capture phase, deliberately: `attachPointerInput` stops propagation on the
   * runtime's host element so the guest is driven exactly once, and js-dos' own
   * resume listener sits on `document` in the *bubble* phase — behind us. Without
   * capture here, our own forwarder would swallow the very tap that wakes the
   * audio, which is the black "Keep going" screen this exists to fix.
   */
  document.addEventListener('pointerdown', wake, true);
  document.addEventListener('keydown', wake, true);
}

function disarmAudioContext(): void {
  pendingContexts = [];
  armedUntil = 0;
}

/**
 * Wake the session until its picture arrives.
 *
 * Resuming the contexts at construction is not enough on a loaded machine: the
 * browser can still hand js-dos a suspended context, and the emulator's frame
 * loop waits behind the audio queue. So after `ci-ready` we look at the picture
 * ourselves and, while it is black, do what the child's first tap would have
 * done — resume the contexts and fire the event js-dos listens for. Bounded, and
 * it stops the moment a frame shows up; a guest that paints a genuinely black
 * first screen (a title that opens on a fade-in) just costs the extra ~6 s of
 * harmless wakes, one per second.
 */
/** When the wake fires: once before the first paint is even possible, then on a
 * decaying schedule up to a minute. Cheap, harmless, and it covers the case the
 * frame-buffer check could not: js-dos holding a picture it never drew.
 *
 * The first seconds are the crowded ones (ADR 0028's addendum): a session that is
 * going to come up at all comes up inside them, and every extra early wake is a
 * shorter stare at a black stage. Measured on the counter fixture, a second
 * session that needed the wake needed the *next* one, so the gaps between the
 * early wakes — not the total budget — are what the child waits through. */
const WAKE_TIMES_MS = [250, 700, 1_200, 1_800, 2_600, 4_000, 6_000, 12_000, 30_000, 60_000];

/** When `settle` wakes again after the first lit frame, in ms from that frame. */
const SETTLE_WAKES_MS = [0, 400, 1_000, 2_000, 3_500];

/**
 * How long a session may hold a lit emulator buffer without ever drawing to the
 * canvas before the app calls it wedged and takes the child out of it (ADR 0028).
 * Measured: a healthy session draws inside the first 3 s; every wedged session of
 * 2026-12-09 was still at zero draws a minute in.
 */
export const WEDGE_AFTER_MS = 15_000;

/**
 * How long to give a *restored* canvas that has drawn nothing before asking the
 * emulator whether it has a picture at all (ADR 0028's addendum). The early
 * question is asked of a restored session only: every measured black session was
 * one the child came back to, and a fresh boot earns the whole boot budget. Measured on the counter
 * fixture: a restored session that is going to paint at all paints within ~1 s of
 * being ready, and the wake at 700 ms is the one that normally starts it. So a
 * restored canvas still dark at the 2.6 s wake *while the emulator holds a picture*
 * is the deaf painter — and a session that has drawn once never takes
 * this branch at all, which is what keeps Busytown's ~150 s boot (ADR 0017) and
 * every deliberate black fade-in on the clocks ADR 0017 left them on.
 */
export const EARLY_WEDGE_PROBE_MS = 2_000;

/**
 * The wake loop's one decision, split out so a unit test can hold it (ADR 0028).
 *
 *  * `bufferLit` — what the emulator says it has ready.
 *  * `draws`     — what the canvas in front of the child actually received.
 *
 * Only both together mean "the game is on screen". A lit buffer with no draws is the
 * wedge (`'wedged'`), and it is *not* the same thing as a black picture with a live
 * renderer (`'dark'`): Busytown inflates a 440 MB CD out of a 354 MB bundle and sits
 * on a black screen for minutes (docs/adr/0017 measured ~150 s), and a game that is
 * drawing a black boot screen is a game that may still arrive. Saying "wedged" about
 * that would take a working game away from a child, so the two are kept apart and
 * only the first gets the app's relaunch and the Trouble screen.
 */
export type WakeVerdict = 'waiting' | 'on-screen' | 'dark' | 'wedged';

export function wakeDecision(input: {
  bufferLit: boolean;
  draws: number;
  msSinceCiReady: number;
  wedgeAfterMs: number;
  budgetOver: boolean;
}): WakeVerdict {
  if (input.draws > 0 && input.bufferLit) return 'on-screen';
  if (input.draws > 0) return input.budgetOver ? 'dark' : 'waiting';
  if (input.msSinceCiReady >= input.wedgeAfterMs) return 'wedged';
  if (input.budgetOver) return 'wedged'; // the budget ended and the canvas has never drawn at all
  return 'waiting';
}

/**
 * The emulator answered and holds a frame; the canvas in front of the child never
 * received one (ADR 0028). A distinct error because the screen's answer is different
 * from "the game did not start": this one is worth trying again, so PlayScreen
 * relaunches the session once before it shows Trouble.
 */
export class PictureNeverReachedScreenError extends Error {
  /** Marker PlayScreen matches on without importing this module. */
  readonly pictureNeverReachedScreen = true;

  constructor() {
    super('the game was ready but the screen stayed black');
    this.name = 'PictureNeverReachedScreenError';
  }
}

/** The marker, read off an unknown error (PlayScreen may receive anything). */
export function pictureNeverReachedScreen(err: unknown): boolean {
  return (
    typeof err === 'object'
    && err !== null
    && (err as { pictureNeverReachedScreen?: unknown }).pictureNeverReachedScreen === true
  );
}

/**
 * How long after a session began a wasm trap is still early enough to answer with a
 * relaunch (docs/adr/0030). Measured: the five traps of 26 launches all landed 9.5 –
 * 10.5 s after the tile tap, as `WIN.COM` took over, and the 95 % CI of that rate
 * (8.5 % – 37.9 %) is wide enough that the mitigation must not depend on the exact
 * number. 60 s is a round multiple of the worst observed trap and still far short of
 * the time a Win 3.1 title takes to reach something a child can lose; a later crash
 * keeps the Trouble screen it has today.
 */
export const EARLY_CRASH_MS = 60_000;

/**
 * The emulator thread died (a wasm trap: `unreachable`, `null function`) — marked so
 * the screen can tell it apart from every other `onTrouble` and give it the one
 * automatic relaunch ADR 0030 proposes. The three numbers travel with it because the
 * decision is not "did it crash" but "did the child have anything to lose": how far
 * into the session the trap landed, whether their own key or tap had reached the
 * guest by then, and whether the guest had painted anything.
 */
export class EmulatorCrashError extends Error {
  /** Marker PlayScreen matches on without importing this module. */
  readonly emulatorCrashed = true;
  /** Milliseconds from the start of this session to the trap. */
  readonly msSinceStart: number;
  /** True once a trusted key or pointer event had reached the guest. */
  readonly guestTookInput: boolean;
  /** True if the canvas had already received a frame when the trap landed. */
  readonly paintedBefore: boolean;
  /**
   * The gate, applied by the runtime — the half that owns the measurement — so the screen
   * matches on one boolean instead of importing a threshold: early enough, and not one
   * key or tap of the child's had reached the guest. "Nothing painted yet" (ADR 0030's
   * words) is *not* the gate: the measured traps land with the DOS banner on screen (the
   * canvas lit at ~5 s, the trap at ~10 s), so that wording would veto the relaunch in
   * exactly the case it is built for, while "the child never touched it" is what actually
   * guarantees there is nothing of theirs to lose.
   */
  readonly earlyRelaunch: boolean;

  constructor(text: string, info: { msSinceStart: number; guestTookInput: boolean; paintedBefore: boolean }) {
    super(`the game stopped working: the emulator crashed (${text.slice(0, 200) || 'no message'})`);
    this.name = 'EmulatorCrashError';
    this.msSinceStart = info.msSinceStart;
    this.guestTookInput = info.guestTookInput;
    this.paintedBefore = info.paintedBefore;
    this.earlyRelaunch = info.msSinceStart < EARLY_CRASH_MS && info.guestTookInput === false;
  }
}

/**
 * "A crash the screen should answer by starting the game again itself" — read off an
 * unknown error the way {@link pictureNeverReachedScreen} is read, so PlayScreen needs
 * neither this module nor its threshold.
 */
export function earlyEmulatorCrash(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { emulatorCrashed?: unknown; earlyRelaunch?: unknown };
  return e.emulatorCrashed === true && e.earlyRelaunch === true;
}

type WakeOutcome = WakeVerdict;

function wakeUntilPainted(
  wake: () => void,
  ci: CommandInterfaceLike,
  host: HTMLElement,
  restored: boolean,
  timeoutMs = 120_000,
): Promise<Exclude<WakeOutcome, 'waiting'>> {
  return wakeAt(wake, ci, host, restored, Date.now() + timeoutMs, Date.now() + 20_000);
}

/**
 * Every second while the boot is young, every five seconds after that: the first
 * 20 s are when a healthy picture arrives, and the slow tail is there so a child
 * on a slow machine still gets a game instead of a black canvas.
 */
async function wakeAt(
  wake: () => void,
  ci: CommandInterfaceLike,
  host: HTMLElement,
  restored: boolean,
  until: number,
  fastUntil: number,
): Promise<Exclude<WakeOutcome, 'waiting'>> {
  // The first six scheduled wakes are unconditional (the 250 ms one is what makes
  // js-dos re-measure its letterbox and start drawing). Since ADR 0028 the loop asks the
  // *screen* as well as the emulator: a frame sitting in the emulator's buffer is not a
  // picture a child is looking at, and saying otherwise is what left a black stage up
  // with the wake loop stopped.
  const startedAt = Date.now();
  let asked = false;
  for (let index = 0; index < WAKE_TIMES_MS.length; index += 1) {
    const waitMs = WAKE_TIMES_MS[index]! - (Date.now() - startedAt);
    if (waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    wake();
    if (index >= 3) {
      // The screen has drawn nothing for over two seconds. One question to the
      // emulator settles which of the two black screens this is: a game that has
      // nothing to show yet (Busytown inflating its CD, ADR 0017 — keep waiting),
      // or a picture that exists and never reaches the canvas — the deaf painter,
      // which no further waiting helps (ADR 0028's addendum). Exactly one readback
      // per session, so this is not the once-a-second hammering that ADR 0028's
      // step 2b retired.
      if (!asked && restored && Date.now() - startedAt >= EARLY_WEDGE_PROBE_MS && frameProofOf(host) === 0) {
        asked = true;
        if (await pictureIsLit(ci)) return 'wedged';
      }
      const verdict = await frameVerdict(wake, ci, host, startedAt, until);
      if (verdict !== 'waiting') return verdict;
    }
  }
  for (;;) {
    const verdict = await frameVerdict(wake, ci, host, startedAt, until);
    if (verdict !== 'waiting') return verdict;
    wake();
    const pauseMs = Date.now() < fastUntil ? 1_000 : 5_000;
    await new Promise((resolve) => window.setTimeout(resolve, pauseMs));
  }
}

/** One round of the wake loop's question: the emulator's buffer and the child's screen. */
async function frameVerdict(
  wake: () => void,
  ci: CommandInterfaceLike,
  host: HTMLElement,
  startedAt: number,
  until: number,
): Promise<WakeVerdict> {
  const verdict = wakeDecision(await frameSignals(ci, host, startedAt, until));
  // ADR 0014's settle tail stays, but it has to survive itself now: after the tail's
  // wakes the picture must *still* be on the screen, or what we had was a frame in the
  // emulator's buffer and nothing on the child's canvas.
  if (verdict !== 'on-screen') return verdict;
  await settle(wake, host);
  return wakeDecision(await frameSignals(ci, host, startedAt, until, true));
}

/** The two signals `wakeDecision` works from, read once. */
async function frameSignals(
  ci: CommandInterfaceLike,
  host: HTMLElement,
  startedAt: number,
  until: number,
  budgetOver = false,
): Promise<{ bufferLit: boolean; draws: number; msSinceCiReady: number; wedgeAfterMs: number; budgetOver: boolean }> {
  const draws = frameProofOf(host);
  return {
    // Ask the emulator for a frame **only once the canvas has started drawing**. Ordering
    // this the other way round (read the buffer, then look at the canvas) is what made the
    // wedge worse instead of better: `ci.screenshot()` is a `readPixels`, the wedge *is* a
    // stalled software-GL pipeline (`GPU stall due to ReadPixels` in the page console of
    // every wedged session of 2026-12-09), and a wake loop that hammers readbacks at a
    // stalled GPU once a second for two minutes is pouring on the fire. A session with no
    // draws is decided on the clock; a session that has drawn is asked what it has.
    bufferLit: draws > 0 && (await pictureIsLit(ci)),
    draws: frameProofOf(host),
    msSinceCiReady: Date.now() - startedAt,
    wedgeAfterMs: WEDGE_AFTER_MS,
    budgetOver: budgetOver || Date.now() > until,
  };
}

/**
 * The emulator having a frame is not the child seeing it: js-dos sizes its canvas
 * (and draws the frame it holds) on the wake's `resize`. A frame that arrives just
 * after the last wake — a static restored screen sends no further frames — stayed
 * black for good (play-dos e2e, session 2), so keep waking for a few seconds once
 * it exists: two wakes 400 ms apart still left it black in about half the runs on
 * a loaded machine (2026-12-08, swap full), so the tail now reaches 3.5 s.
 */
async function settle(wake: () => void, host: HTMLElement): Promise<boolean> {
  console.debug('js-dos: first lit frame, settling the picture');
  const before = frameProofOf(host);
  let previous = 0;
  for (const atMs of SETTLE_WAKES_MS) {
    const pauseMs = atMs - previous;
    previous = atMs;
    if (pauseMs > 0) await new Promise((resolve) => window.setTimeout(resolve, pauseMs));
    wake();
  }
  // The settle tail exists to give js-dos the resize it needs to *show* a frame it holds;
  // if it never drew during all of that, the picture is still only in the buffer.
  return frameProofOf(host) > before || before > 0;
}

/** True once the emulator hands out a frame that is not black. */
async function pictureIsLit(ci: CommandInterfaceLike): Promise<boolean> {
  try {
    const frame = await ci.screenshot();
    let sum = 0;
    const step = 4 * 37;
    for (let i = 0; i < frame.data.length; i += step) sum += frame.data[i]! + frame.data[i + 1]! + frame.data[i + 2]!;
    return sum / (Math.max(1, Math.ceil(frame.data.length / step)) * 3) > 8;
  } catch {
    return false; // "No frame received" yet
  }
}

// ---------------------------------------------------------------------------
// pointer input (ADR 0014, extended by docs/adr/0018-win31-relative-pointer.md)
// ---------------------------------------------------------------------------

/** One relative move for `CommandInterface.sendMouseRelativeMotion`, in mickeys. */
export interface PointerMickeyMove {
  x: number;
  y: number;
}

/**
 * Where we believe the guest cursor is, in guest pixels. `synced: false` means
 * "we have never anchored it", which is not the same as (0,0).
 */
export interface PointerBelief {
  x: number;
  y: number;
  synced: boolean;
}

/** Input to {@link planRelativePointer}; every number comes from a measurement. */
export interface RelativePointerPlan {
  /** Picture size in guest pixels (`CommandInterface.width()`/`height()`). */
  width: number;
  height: number;
  /** Guest pixels one mickey moves the cursor (`pointerScale`, ADR 0018). */
  scale: number;
  /** Vertical ratio; falls back to `scale` (measured 1:1 on the Win 3.1 guest). */
  scaleY?: number;
  /** Largest mickeys in one move: the emulated PS/2 packet saturates at ±127. */
  chunkMickeys?: number;
  /** Safety factor on the homing distance, so rounding can never leave it short. */
  homeFactor?: number;
}

/**
 * A relative pointing plan: batches of mickey moves to send **in order, one
 * batch per guest poll interval** (see `pointerFlushMs` at the call site), plus
 * the position that leaves us believing the cursor is at.
 *
 * Pure and exported for `tests/unit/jsdos-pointer.test.ts`: the whole risk of
 * this mode is the arithmetic, so it is tested without an emulator.
 */
export function planRelativePointer(
  targetGuestPx: { x: number; y: number },
  belief: PointerBelief,
  plan: RelativePointerPlan,
): { batches: PointerMickeyMove[][]; belief: PointerBelief } {
  const chunk = Math.max(1, Math.trunc(plan.chunkMickeys ?? POINTER_DEFAULTS.chunkMickeys));
  const scaleX = plan.scale > 0 ? plan.scale : 1;
  const scaleY = (plan.scaleY ?? plan.scale) > 0 ? (plan.scaleY ?? plan.scale) : 1;
  const width = Math.max(1, Math.trunc(plan.width));
  const height = Math.max(1, Math.trunc(plan.height));
  const target = {
    x: Math.min(width, Math.max(0, Math.round(targetGuestPx.x))),
    y: Math.min(height, Math.max(0, Math.round(targetGuestPx.y))),
  };

  const batches: PointerMickeyMove[][] = [];
  let from = belief;

  // Anchor first: a huge negative move, which every mouse driver clamps to the
  // top-left corner, so the cursor position is known again. The pieces may all
  // go in one batch — they add up to a huge negative either way.
  if (!from.synced) {
    const overscan = Math.max(width / scaleX, height / scaleY) * (plan.homeFactor ?? 3) + 8;
    const moves: PointerMickeyMove[] = [];
    let left = Math.ceil(overscan);
    while (left > 0) {
      const step = Math.min(chunk, left);
      moves.push({ x: -step, y: -step });
      left -= step;
    }
    batches.push(moves);
    from = { x: 0, y: 0, synced: true };
  }

  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const moves = mickeySteps(dx, dy, scaleX, scaleY, chunk);
  if (moves.length > 0) batches.push(moves);
  return {
    batches,
    // What the driver *actually* got: the quantised destination, so a fractional
    // ratio does not accumulate a drift over a long session.
    belief: { x: from.x + moves.reduce((s, m) => s + m.x, 0) * scaleX, y: from.y + moves.reduce((s, m) => s + m.y, 0) * scaleY, synced: true },
  };
}

/** Split a guest-pixel move into mickey steps of at most `chunk`, rounded. */
function mickeySteps(
  dxPx: number,
  dyPx: number,
  scaleX: number,
  scaleY: number,
  chunk: number,
): PointerMickeyMove[] {
  let mx = Math.round(dxPx / scaleX);
  let my = Math.round(dyPx / scaleY);
  if (mx === 0 && my === 0) return [];
  const out: PointerMickeyMove[] = [];
  while (mx !== 0 || my !== 0) {
    const sx = Math.abs(mx) > chunk ? Math.sign(mx) * chunk : mx;
    const sy = Math.abs(my) > chunk ? Math.sign(my) * chunk : my;
    out.push({ x: sx, y: sy });
    mx -= sx;
    my -= sy;
  }
  return out;
}

/**
 * Send taps and clicks to the guest as *absolute* pointing.
 *
 * js-dos' own non-captured mouse plugin (`mc` in
 * `public/vendor/js-dos/js-dos.js`) does this too, but it throws away every
 * event whose `target` is not the canvas — and it is the canvas element that
 * js-dos itself sizes, so any parent-side overlay or a re-layout between the tap
 * and the frame loses the click. Own handler on our own host element, capture
 * phase, `stopPropagation()` so the guest is driven exactly once:
 *
 *  * the canvas box *is* the picture (js-dos fits the frame into its parent with
 *    an inline style, so `object-fit`-style letterboxing happens outside the
 *    element), so the mapping is linear over `getBoundingClientRect()`;
 *  * `pointerdown`/`pointerup` map to INT 33h button press/release, `pointermove`
 *    to motion — no pointer lock, so the child keeps a normal visible cursor and
 *    the round Home button (a sibling of the stage, never part of this host) is
 *    always tappable;
 *  * only the first pointer of a multitouch pair is tracked, and a pointer that
 *    vanishes releases the button, so the guest never sees a stuck click.
 *
 * Measured with `fixtures/dos-mouse/` in `spikes/jsdos-mouse/measure.mjs`:
 * clicks at three known points come back as painted blocks 1 px away from them.
 */
/**
 * How {@link attachPointerInput} feeds the guest. Every default here is a
 * measurement off a real Windows 3.1 guest (`spikes/win31-pointer/measure.mjs`,
 * docs/adr/0018-win31-relative-pointer.md) — in this mode a guessed number is a
 * cursor that lands somewhere else, so none of them is a guess.
 */
export interface PointerInputOptions {
  mode: 'absolute' | 'relative';
  /**
   * Guest pixels per mickey (`pointerScale`), measured 1.90 … 2.01 over walks of
   * 60 to 480 guest px, both axes, with the guest's mouse acceleration turned off
   * by the builder — so 2, and 2 in both axes: no `MOUSE.DRV` callback doubling.
   */
  scale?: number;
  /** Vertical ratio; defaults to `scale` (`pointerScaleY`). */
  scaleY?: number;
  /**
   * Largest mickeys in one move (`pointerChunkMickeys`): the emulated PS/2 packet
   * carries a signed byte, and one packet of 1000 mickeys measured 0.46 px/mickey
   * instead of 2 — past ±127 the delta is lost, so 120.
   */
  chunkMickeys?: number;
  /**
   * How long to leave between two batches of mickey moves, in ms
   * (`pointerFlushMs`). The guest consumes mickeys once per poll, and one poll
   * adds every mickey it was handed, so an anchor and a move sent back to back
   * arrive as *one sum*: measured, the same walk to (320,240) landed 246 px away
   * from the aim with no pause and within 2 px of it one poll later.
   */
  flushMs?: number;
  /**
   * ms to wait after the FIRST press of a session before replaying that tap
   * gesture exactly once (ADR 0023, Update 2026-12-08 busytown-aim). `undefined`
   * or 0 turns the replay off. It is set from the recipe key
   * `pointerFirstTapRetryMs` on a relative wire only; today only
   * `busytown-1993` declares it.
   *
   * The measurement (this task, twelve fresh boots through the app): a first tap
   * into a freshly-changed screen is eaten at 2-3 % of the picture at screen
   * ages 2 s, 8 s and 20 s, at either aim; the same tap at age 45 s opens a
   * place (94.8-97.3 % with 12/12 row bands); and the second tap exactly 16 s
   * after an eaten one opened in six of six boots (94.81-97.30 %, 12/12).
   * The game ignores input until its screen has settled — the eaten tap is a
   * wake-up, and the child's own follow-up tap sixteen seconds later is what
   * opens the place. The replay is that working second tap, sent by the app so
   * the child's one tap opens a place.
   */
  retryFirstTapMs?: number;
  /**
   * ms to wait between the single moves of one walk and of its anchor (`pointerStepMs`), 0 = send the
   * walk as one batch. A Windows 95 guest adds up every move it receives between
   * two polls, and a sum past the PS/2 packet's range lands the cursor short: DK
   * My Amazing Human Body, 2026-12-19, a 274-mickey walk in three moves landed
   * 360 px short of its aim, every time, with any `flushMs`.
   */
  stepMs?: number;
}

/** Measured defaults of `pointerForward: 'relative'` (ADR 0018). */
export const POINTER_DEFAULTS = {
  scale: 2,
  chunkMickeys: 120,
  flushMs: 150,
} as const;

/**
 * The measured shape of the first-tap replay (`retryFirstTapMs`): 16 s after
 * the child's first press — the gap at which their own second tap measured
 * 94.81-97.30 % with 12/12 row bands in six of six boots — and a 450 ms press,
 * which is what `spikes/busytown-native` §2 calibrated (a 12 ms synthetic press
 * registered 0 of 1 on this title; 450 ms registered every one).
 */
export const POINTER_FIRST_TAP = {
  retryMs: 16_000,
  holdMs: 450,
} as const;

/**
 * As {@link planRelativePointer} but with the guest's live picture size, which
 * only the CommandInterface knows (a Win 3.1 guest is 640x480 on the desktop and
 * 720x400 while it boots to DOS).
 */
function guestPicture(ci: CommandInterfaceLike): { width: number; height: number } {
  let width = 0;
  let height = 0;
  try {
    width = ci.width();
    height = ci.height();
  } catch {
    /* not measured yet */
  }
  return { width: width > 0 ? width : 640, height: height > 0 ? height : 480 };
}

/**
 * Install the forwarder on our own host element. Exported for
 * `tests/unit/jsdos-pointer.test.ts`, which drives it through a fake host that
 * records its listeners: the guest is only ever moved for a *trusted* event, and
 * no test can forge `isTrusted`, so the test calls the recorded handler itself.
 */
export function attachPointerInput(
  host: HTMLElement,
  ci: CommandInterfaceLike,
  options: PointerInputOptions = { mode: 'absolute' },
): () => void {
  let activeId: number | null = null;
  let pressed = false;

  const canvasOf = (): HTMLCanvasElement | null => host.querySelector('canvas');

  const pointOf = (event: PointerEvent): { x: number; y: number } | null => {
    const canvas = canvasOf();
    if (canvas === null) return null;
    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const snap = (value: number): number => (value <= 0.01 ? 0 : value >= 0.99 ? 1 : value);
    const x = snap(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
    const y = snap(Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)));
    return { x, y };
  };

  // --- relative mode state (ADR 0018) ---------------------------------------
  // The cursor's position is a *belief*, not a fact: the guest may clamp it, the
  // driver may round it, and a window move can change the picture size. Every
  // batch we send therefore goes through one queue, so a burst of `pointermove`
  // events becomes one walk to the newest target rather than a stampede.
  let belief: PointerBelief = { x: 0, y: 0, synced: false };
  let queued: { x: number; y: number } | null = null;
  let anchorQueued = false;
  let detached = false;
  let chain: Promise<void> = Promise.resolve();
  const flushMs = Math.max(0, options.flushMs ?? POINTER_DEFAULTS.flushMs);
  const stepMs = Math.max(0, options.stepMs ?? 0);

  // --- first-tap replay (ADR 0023, Update 2026-12-08 busytown-aim) ----------
  // One deferred, exact copy of the first tap gesture, armed only while the
  // session's first press has not been followed by another one.
  const retryFirstTapMs = Math.max(0, options.retryFirstTapMs ?? 0);
  let replayTimer: number | null = null;
  let firstTapArmed = retryFirstTapMs > 0;
  const cancelReplay = (): void => {
    if (replayTimer !== null) {
      window.clearTimeout(replayTimer);
      replayTimer = null;
    }
  };
  /** Replay the first tap once: re-anchor, walk, press, hold, release. */
  const replayTap = (target: { x: number; y: number }): void => {
    replayTimer = null;
    if (detached) return;
    queued = target;
    anchorQueued = true;
    chain = chain
      .then(walk)
      .then(() => {
        // A newer event queued while the walk ran: that event owns the wire now.
        if (detached || queued !== null) return;
        pressed = true;
        ci.sendMouseButton?.(0, true);
      })
      .catch(() => undefined)
      .then(() => sleep(POINTER_FIRST_TAP.holdMs))
      .then(() => {
        if (detached) return;
        pressed = false;
        ci.sendMouseButton?.(0, false);
      })
      .catch(() => undefined);
  };

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      window.setTimeout(resolve, ms);
    });

  const sendBatch = (moves: readonly PointerMickeyMove[]): void => {
    for (const move of moves) ci.sendMouseRelativeMotion?.(move.x, move.y);
  };

  /** Drain {@link queued}: anchor if asked, then walk to the newest target. */
  const walk = async (): Promise<void> => {
    while (!detached && queued !== null) {
      const target = queued;
      const reanchor = anchorQueued;
      queued = null;
      anchorQueued = false;
      const picture = guestPicture(ci);
      const step = planRelativePointer(
        target,
        reanchor ? { ...belief, synced: false } : belief,
        { width: picture.width, height: picture.height, scale: options.scale ?? POINTER_DEFAULTS.scale, scaleY: options.scaleY, chunkMickeys: options.chunkMickeys },
      );
      const [anchor, ...rest] = step.batches;
      if (reanchor && anchor !== undefined) {
        // The anchor is paced too: the Windows 95 guest drops or scrambles mickey packets sent
        // back to back once a burst reaches three, so an unpaced anchor ends at a chaotic spot
        // instead of (0,0) and every tap past x≈400 landed wrong (docs/research/win95-pointer.md).
        if (stepMs > 0) {
          for (const move of anchor) {
            ci.sendMouseRelativeMotion?.(move.x, move.y);
            await sleep(stepMs);
            if (detached) return;
          }
        } else {
          sendBatch(anchor);
        }
        belief = { ...step.belief, x: 0, y: 0 };
        await sleep(flushMs);
        if (detached) return;
      }
      for (const batch of reanchor ? rest : step.batches) {
        if (stepMs > 0) {
          for (const move of batch) {
            ci.sendMouseRelativeMotion?.(move.x, move.y);
            await sleep(stepMs);
            if (detached) return;
          }
        } else {
          sendBatch(batch);
        }
      }
      belief = step.belief;
      // Let the guest consume the walk before a button event rides along.
      if (flushMs > 0) await sleep(flushMs);
    }
  };

  const sendRelative = (event: PointerEvent, kind: 'move' | 'down' | 'up'): void => {
    if (!event.isTrusted) return;
    if (document.pointerLockElement !== null) return;
    if (typeof ci.sendMouseRelativeMotion !== 'function' || typeof ci.sendMouseButton !== 'function') return;
    const point = pointOf(event);
    if (point === null) return;
    if (kind !== 'up' && activeId !== null && activeId !== event.pointerId) return;
    if (kind === 'down') {
      activeId = event.pointerId;
      pressed = true;
    } else if (kind === 'up') {
      if (activeId !== null && activeId !== event.pointerId) return;
      activeId = null;
    }
    event.stopPropagation();
    const picture = guestPicture(ci);
    queued = { x: point.x * picture.width, y: point.y * picture.height };
    if (kind === 'down') anchorQueued = true; // a tap must land, so re-anchor first
    const walking = chain;
    chain = walking.then(walk).catch(() => undefined);
    if (kind === 'down') {
      chain = chain.then(() => {
        if (detached) return;
        pressed = true;
        ci.sendMouseButton?.(0, true);
      }).catch(() => undefined);
    }
    if (kind === 'up') {
      chain = chain.then(() => {
        if (detached) return;
        pressed = false;
        ci.sendMouseButton?.(0, false);
      }).catch(() => undefined);
    }
    if (kind === 'down') {
      if (replayTimer !== null) {
        // The child tapped again: their own gesture owns the guest now and the
        // screen has been woken — no replay (a ghost tap 16 s after a tap that
        // already worked would be the app clicking on its own).
        cancelReplay();
      } else if (firstTapArmed) {
        firstTapArmed = false;
        const target = { ...queued };
        replayTimer = window.setTimeout(() => replayTap(target), retryFirstTapMs);
      }
    }
  };

  const send = (event: PointerEvent, kind: 'move' | 'down' | 'up'): void => {
    if (options.mode === 'relative') {
      sendRelative(event, kind);
      return;
    }
    if (!event.isTrusted) return; // a synthetic wake event must not reach the guest
    if (document.pointerLockElement !== null) return; // js-dos drives the locked path
    if (typeof ci.sendMouseMotion !== 'function' || typeof ci.sendMouseButton !== 'function') return;
    const point = pointOf(event);
    if (point === null) return;
    if (kind !== 'up' && activeId !== null && activeId !== event.pointerId) return;
    if (kind === 'down') {
      activeId = event.pointerId;
      pressed = true;
    } else if (kind === 'up') {
      if (activeId !== null && activeId !== event.pointerId) return;
      activeId = null;
    }
    // A move with the active finger still down is a drag: the guest follows it.
    event.stopPropagation();
    ci.sendMouseMotion(point.x, point.y);
    if (kind === 'down') {
      ci.sendMouseButton?.(0, true);
      // Press positions are repeated (docs/adr/0019-win31-int33-pointer.md,
      // "Next experiment" step 2): an integration-mode guest saw a *single*
      // motion per aim move the picture at all in only 9 of 22 tries, where
      // three motions per aim moved 19 of 21 — one event can be swallowed by
      // the emulator's poll race, two stacked ones in the same queue are a
      // different matter. Three per tap total — the motion above, this one
      // right after the press, and the `pointerup` motion that rides in front
      // of the release — reproduces the measured shape; a drag overwrites them
      // for free, and relative mode — ADR 0018's route — is untouched.
      ci.sendMouseMotion(point.x, point.y);
    }
    if (kind === 'up') {
      pressed = false;
      ci.sendMouseButton?.(0, false);
    }
  };

  const onDown = (event: PointerEvent): void => send(event, 'down');
  const onMove = (event: PointerEvent): void => send(event, 'move');
  const onUp = (event: PointerEvent): void => send(event, 'up');
  const release = (): void => {
    if (!pressed) return;
    pressed = false;
    activeId = null;
    ci.sendMouseButton?.(0, false);
  };
  const onBlur = (): void => {
    release();
    // A pointer that left and came back tells us nothing about where the guest
    // cursor ended up (the child may have dragged it, the guest may have warped
    // it): distrust the belief, so the next tap re-anchors.
    belief = { ...belief, synced: false };
  };

  const capture = { capture: true } as const;
  // Same reasoning as the blur handler: while the tab was hidden the emulator
  // consumed nothing, so nothing we queued can be trusted any more.
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') belief = { ...belief, synced: false };
  };
  host.addEventListener('pointerdown', onDown, capture);
  host.addEventListener('pointermove', onMove, capture);
  host.addEventListener('pointerup', onUp, capture);
  host.addEventListener('pointercancel', onUp, capture);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    detached = true;
    cancelReplay();
    host.removeEventListener('pointerdown', onDown, capture);
    host.removeEventListener('pointermove', onMove, capture);
    host.removeEventListener('pointerup', onUp, capture);
    host.removeEventListener('pointercancel', onUp, capture);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/**
 * How long a synthesized key press is held, and what follows it. A held key the
 * guest cannot see is worse than no key at all: DOSBox-X delivers INT 9 by poll,
 * so a press released inside one tick can vanish. 120 ms is above the 16 ms the
 * vendored soft keyboard gives itself and below the 250 ms at which a held
 * keyboard repeat starts typing `ffffff`; the same figure after a tap covers its
 * release. Not measured on this title — the measured cold run below reached the
 * roster with them (`spikes/mb69-launchsteps`).
 */
export const LAUNCH_STEP = {
  keyHoldMs: 120,
  keyGapMs: 120,
  tapHoldMs: 120,
  /**
   * How often a long wait asks again whether the session is still there. A child's
   * own key or tap is seen instantly (the listeners below); this is the other half —
   * the Stop-playing card can arrive without any input at all, from the five-minute
   * idle timer, and a key held for 250 ms into a paused emulator is a key the guest
   * may deliver when the child comes back.
   */
  checkMs: 250,
} as const;

/**
 * One thing the `launchSteps` runner does. A step expands into a short run of
 * these so a wait can be interrupted the moment the child touches something,
 * instead of only at the next step.
 */
export type LaunchStepOp =
  | { step: number; last: boolean; kind: 'wait'; ms: number }
  | { step: number; last: boolean; kind: 'down'; codes: number[] }
  | { step: number; last: boolean; kind: 'up'; codes: number[] }
  | { step: number; last: boolean; kind: 'move'; x: number; y: number }
  | { step: number; last: boolean; kind: 'button'; pressed: boolean };

/**
 * Flatten validated steps into the ops to perform, in order (exported for
 * `tests/unit/jsdos-launch-steps.test.ts`). A `click` is sent in the same shape a
 * child's own tap takes on the absolute wire — motion, press, motion, hold, motion,
 * release — because that is the one measured to move a Win 3.1 guest
 * (docs/adr/0019-win31-int33-pointer.md), and a chord is modifiers first, base key
 * last, released in reverse so the modifier is never lifted under the letter.
 */
export function launchStepOps(
  steps: readonly JsdosLaunchStep[],
  timings: typeof LAUNCH_STEP = LAUNCH_STEP,
): LaunchStepOp[] {
  const ops: LaunchStepOp[] = [];
  const wait = (step: number, ms: number): LaunchStepOp => ({ step, last: false, kind: 'wait', ms });
  steps.forEach((entry, index) => {
    if (entry.waitMs > 0) ops.push(wait(index, entry.waitMs));
    const action: LaunchStepOp[] = [];
    if (entry.key !== undefined) {
      // Validated by the builder, so `null` here means stored data went strange.
      for (const codes of launchStepKeys(entry.key) ?? []) {
        action.push({ step: index, last: false, kind: 'down', codes });
        action.push(wait(index, timings.keyHoldMs));
        action.push({ step: index, last: false, kind: 'up', codes: [...codes].reverse() });
      }
    } else if (entry.click !== undefined) {
      const { x, y } = entry.click;
      action.push({ step: index, last: false, kind: 'move', x, y });
      action.push({ step: index, last: false, kind: 'button', pressed: true });
      action.push({ step: index, last: false, kind: 'move', x, y });
      action.push(wait(index, timings.tapHoldMs));
      action.push({ step: index, last: false, kind: 'move', x, y });
      action.push({ step: index, last: false, kind: 'button', pressed: false });
    }
    if (action.length === 0) {
      // A step with no action is a pure wait: how a boot longer than one allowed
      // wait is crossed. Its wait is the only op it owns, and is the last one.
      const owned = ops[ops.length - 1];
      if (owned !== undefined && owned.step === index) ops[ops.length - 1] = { ...owned, last: true };
    } else {
      action.push(wait(index, timings.keyGapMs));
      action[action.length - 1] = { ...action[action.length - 1]!, last: true };
      ops.push(...action);
    }
  });
  return ops;
}

/** What the runner needs of the guest: the three wires a child's input uses. */
export interface LaunchStepIo {
  sendKeyEvent?(code: number, pressed: boolean): void;
  sendMouseMotion?(x: number, y: number): void;
  sendMouseButton?(button: number, pressed: boolean): void;
}

/** Why a `launchSteps` script stopped early; `null` means it finished. */
export type LaunchStepAbort = 'child-input' | 'halted' | 'stopped' | null;

export interface LaunchStepOutcome {
  /** Steps carried out in full. */
  ran: number;
  of: number;
  aborted: LaunchStepAbort;
}

export interface LaunchStepRun {
  readonly done: Promise<LaunchStepOutcome>;
  /** Stand the script down: the session went away. */
  cancel(): void;
}

export interface LaunchStepOptions {
  /**
   * Watched for a trusted `keydown` / `pointerdown`. Any real input means the
   * child took over, and the script stops at once — a tap on the round Home
   * button counts, which is the point: the card is on its way. Pass `window`.
   * Not trusted events do not count, so neither does the runtime's own synthetic
   * audio wake (`wake()` below dispatches one on `document`).
   */
  inputTarget?: EventTarget | null;
  /** True while the session is paused or stopped — i.e. the Stop-playing card. */
  halted?: () => boolean;
  /**
   * True = the child's screen has the picture covered (docs/adr/0025's cover
   * update): a trusted key or tap is then a tap on a *loading screen*, which is
   * neither the child taking over the guest nor a reason to strand them on the
   * launcher, so it stands nothing down. Read once per event.
   */
  ignoreInput?: () => boolean;
  /** A step was carried out in full: how far the script got, and how long it is. */
  onStep?: (ran: number, of: number) => void;
  timings?: typeof LAUNCH_STEP;
}

/**
 * Play a recipe's `launchSteps` script to the guest once (docs/adr/0025-recipe-launch-steps.md).
 *
 * Timers are one wait at a time, never one per step, so cancelling lands during a
 * two-minute boot rather than at its end; `vi.useFakeTimers()` drives it in tests.
 * The caller owns when this starts (after the first painted frame) and why it may
 * not (`restore.kind === 'snapshot'`).
 */
export function runLaunchSteps(
  steps: readonly JsdosLaunchStep[],
  io: LaunchStepIo,
  options: LaunchStepOptions = {},
): LaunchStepRun {
  const timings = options.timings ?? LAUNCH_STEP;
  const ops = launchStepOps(steps, timings);
  let settle: (value: LaunchStepOutcome) => void = () => undefined;
  const done = new Promise<LaunchStepOutcome>((resolve) => {
    settle = resolve;
  });
  let cursor = 0;
  let ran = 0;
  let timer: number | null = null;
  let finished = false;
  let waiting: LaunchStepOp | null = null;
  let waitLeft = 0;

  const detachInput = options.inputTarget === undefined || options.inputTarget === null
    ? (): void => undefined
    : watchTrustedInput(options.inputTarget, () => {
      // Covered by the child's loading screen: their tap is not them taking over
      // the guest, so the script presses on (docs/adr/0025, the cover update).
      if (options.ignoreInput?.() === true) return;
      finish('child-input');
    });

  /** One step carried out in full — the cover's progress bar hangs on this. */
  function advance(count: number): void {
    options.onStep?.(count, steps.length);
  }

  function finish(aborted: LaunchStepAbort): void {
    if (finished) return;
    finished = true;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    detachInput();
    settle({ ran, of: steps.length, aborted });
  }

  function apply(op: LaunchStepOp): void {
    switch (op.kind) {
      case 'wait':
        return;
      case 'down':
        for (const code of op.codes) io.sendKeyEvent?.(code, true);
        return;
      case 'up':
        for (const code of op.codes) io.sendKeyEvent?.(code, false);
        return;
      case 'move':
        io.sendMouseMotion?.(op.x, op.y);
        return;
      case 'button':
        io.sendMouseButton?.(0, op.pressed);
        return;
    }
  }

  /** Run ops until the next wait; a wait is sliced and re-enters through the timer. */
  function pump(): void {
    timer = null;
    if (finished) return;
    if (options.halted?.() === true) {
      finish('halted');
      return;
    }
    for (;;) {
      const op = ops[cursor];
      if (op === undefined) {
        finish(null);
        return;
      }
      cursor += 1;
      if (op.kind === 'wait') {
        waiting = op;
        waitLeft = op.ms;
        armWait();
        return;
      }
      apply(op);
      if (op.last) {
        ran = op.step + 1;
        advance(ran);
      }
    }
  }

  /**
   * A wait is never one timer: `LAUNCH_STEP.checkMs` at a time, so a boot wait of a
   * minute and a half can stop on the first tap the child sends into it instead of
   * at its end.
   */
  function armWait(): void {
    timer = window.setTimeout(onWait, Math.min(waitLeft, timings.checkMs));
  }

  function onWait(): void {
    timer = null;
    if (finished) return;
    if (options.halted?.() === true) {
      // The Stop-playing card is up (or the session has stopped): nothing more is
      // ever sent, and the script is not resumed when the child says "Keep playing"
      // — the pause was them, whatever started it.
      finish('halted');
      return;
    }
    waitLeft -= timings.checkMs;
    if (waitLeft > 0) {
      armWait();
      return;
    }
    if (waiting?.last) {
      ran = waiting.step + 1;
      advance(ran);
    }
    waiting = null;
    pump();
  }

  pump();
  return { done, cancel: () => finish('stopped') };
}

/** Which of the two wires a child's input travels on; see {@link watchTrustedInput}. */
type InputWire = 'key' | 'pointer';

/**
 * Watch `target` for input that came from the child themself; returns the detach.
 * `wires` narrows it to one of the two (default: both) — the launch script watches
 * both on `window`, a session watches its keys on `window` and its pointers on the
 * game surface (docs/adr/0030).
 */
function watchTrustedInput(
  target: EventTarget,
  onInput: () => void,
  wires: readonly InputWire[] = ['key', 'pointer'],
): () => void {
  const note = (event: Event): void => {
    if (event.isTrusted) onInput();
  };
  const capture = { capture: true } as const;
  const names: InputWire[] = [];
  if (wires.includes('key')) names.push('key');
  if (wires.includes('pointer')) names.push('pointer');
  for (const wire of names) target.addEventListener(wire === 'key' ? 'keydown' : 'pointerdown', note, capture);
  return () => {
    for (const wire of names) target.removeEventListener(wire === 'key' ? 'keydown' : 'pointerdown', note, capture);
  };
}

/**
 * `launch.launchSteps` back into steps, or `null` when there is no script or the
 * stored one no longer passes the builder's bounds. A launch config is data on
 * disk written by whichever version installed the game, so it is re-validated
 * here rather than trusted — and a script with one bad step is not run at all
 * rather than run half way. Exported for `tests/unit/jsdos-launch-steps.test.ts`.
 */
export function readLaunchSteps(value: unknown): JsdosLaunchStep[] | null {
  if (!Array.isArray(value)) return null;
  try {
    return parseLaunchSteps(value);
  } catch {
    return null;
  }
}

/**
 * The launcher script of one session, as the child's screen sees it
 * (docs/adr/0025 and the cover update in that file).
 *
 * It exists from the moment `start()` knows there is a script to press — which is
 * *before* the script runs, because a script waits for the first painted frame and
 * on Math Blaster 6-9 that is two minutes of copy-install. That gap is precisely
 * what the child must not be left looking at, so the watch is handed out with the
 * running game and the cover goes up at once.
 *
 * Two rules keep the cover honest:
 *  * `done` settles whatever happens — the script finishing, the session stopping,
 *    or a first frame that never arrives — because a cover that cannot come down
 *    is the dead end this whole change exists to avoid;
 *  * `setCovered(false)` puts ADR 0025's original rule back: not covered, so a
 *    child's key is a child taking over, and the script stands down.
 */
export class LaunchScriptWatch implements RunningLaunchScript {
  readonly of: number;
  private ranValue = 0;
  private coveredValue = true;
  private ended = false;
  private readonly listeners = new Set<(ran: number, of: number) => void>();
  private settle!: (outcome: LaunchScriptOutcome) => void;
  readonly done: Promise<LaunchScriptOutcome>;

  constructor(of: number) {
    this.of = of;
    this.done = new Promise<LaunchScriptOutcome>((resolve) => {
      this.settle = resolve;
    });
  }

  ran(): number {
    return this.ranValue;
  }

  /** True while the child's screen has the picture covered. */
  get covered(): boolean {
    return this.coveredValue;
  }

  setCovered(covered: boolean): void {
    this.coveredValue = covered;
  }

  onStep(listener: (ran: number, of: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The runner carried out step `ran`; only ever moves forwards. */
  step(ran: number): void {
    if (this.ended || ran <= this.ranValue) return;
    this.ranValue = ran;
    for (const listener of [...this.listeners]) listener(ran, this.of);
  }

  /** The script is over, however it got there. The first one to say so wins. */
  end(outcome: LaunchScriptOutcome): void {
    if (this.ended) return;
    this.ended = true;
    this.ranValue = outcome.ran;
    this.settle(outcome);
  }
}

class JsdosGame implements RunningGame {
  private stopped = false;
  private paused = false;
  /**
   * The guest ended the session by itself (docs/adr/0029-game-ended.md): the
   * emulator is gone, js-dos tears its worker down on `ws-exit` without persisting
   * the filesystem first, so there is nothing left to diff and nothing to wait for.
   */
  private exited = false;

  constructor(
    private readonly props: DosPropsLike,
    private readonly ci: CommandInterfaceLike,
    private readonly host: HTMLElement,
    private readonly gameId: string,
    private readonly url: string,
    private readonly detachProgress: () => void,
    private readonly detachPointer: () => void,
    private readonly launchWatch: LaunchScriptWatch | null = null,
  ) {}

  /**
   * The launcher script this session is playing for the child, or nothing for the
   * great majority of games, which declare no script (docs/adr/0025).
   */
  get launchScript(): RunningLaunchScript | undefined {
    return this.launchWatch ?? undefined;
  }

  /** Stopped, or paused behind the "Stop playing?" card: the boot wake must leave it alone. */
  get halted(): boolean {
    return this.stopped || this.paused;
  }

  /**
   * Only the child's own way out (Home, an unmount) sets this. A session that is
   * merely *paused* behind the card is still a session: if the guest ends while the
   * card is up, the screen is told — the done card replaces the pause card rather
   * than leaving "Keep playing" in front of an emulator that has gone (ADR 0029).
   */
  get stopping(): boolean {
    return this.stopped;
  }

  /**
   * The screen calls this when the guest ended its own session, before it tells
   * anyone: `save()` and `stop()` after that moment talk to an emulator that is
   * already being torn down, and a child who finished a game must not be left
   * looking at "Saving…" for the length of a deadline.
   */
  markExited(): void {
    this.exited = true;
  }

  pause(): void {
    if (this.stopped || this.paused) return;
    this.paused = true;
    this.ci.pause();
    this.props.setPaused?.(true);
  }

  resume(): void {
    if (this.stopped || !this.paused) return;
    this.paused = false;
    this.ci.resume();
    this.props.setPaused?.(false);
    this.focus();
  }

  async screenshot(): Promise<Blob | null> {
    if (this.stopped) return null;
    return await grabFrame(this.ci);
  }

  /**
   * Native persistence first (`props.save()` → changes ZIP in OPFS, which is
   * what makes "Keep going" work), then a copy of that ZIP as our own save
   * generation so the parent can export it.
   *
   * The diff is capped by `SAVE_DEADLINE_MS`: measured on Richard Scarry's
   * Busytown 1993 (a 354 MB bundle whose CD image is one 440 MB file),
   * `props.save()` was still running after five minutes, and PlayScreen waits
   * for `save()` before it leaves the "Saving…" screen. A child must never be
   * stuck there, so the save is abandoned after the deadline and the reason
   * lands in the activity log instead (ADR 0007).
   */
  async save(): Promise<SaveRecord | null> {
    if (this.stopped || this.exited) return null;
    // A Windows 95 disk session keeps nothing (docs/adr/0033).
    if (this.url.startsWith('disks:')) return null;
    const deadline = deadlineError(SAVE_DEADLINE_MS, 'the filesystem diff took too long');
    let changes: Uint8Array | null;
    try {
      // Both halves walk the mounted filesystem: `save()` asks the worker to
      // write the diff, `getLocalChanges()` reads it back out.
      await Promise.race([this.props.save(), deadline.promise]);
      changes = await Promise.race([
        this.props.getLocalChanges(changesKey(this.url)),
        deadline.promise,
      ]);
    } catch (err) {
      if (err instanceof SaveTimeout) {
        void logEvent('warn', 'js-dos: no save taken — the filesystem diff did not finish in time', {
          gameId: this.gameId,
          detail: `capped at ${Math.round(SAVE_DEADLINE_MS / 1000)}s (ADR 0007)`,
        });
        return null;
      }
      throw err;
    } finally {
      deadline.cancel();
    }
    if (changes === null || changes.byteLength === 0) return null;
    const thumb = await this.screenshot();
    if (changes.byteLength > SAVE_COPY_LIMIT) {
      // js-dos keeps the progress natively either way; record a marker generation so
      // the child still gets "Keep going" (math-blaster-6-9: a 78.6 MB diff).
      void logEvent('info', 'js-dos: save kept in the game\'s own storage (too large to copy for backup)', {
        gameId: this.gameId,
        detail: `${(changes.byteLength / 1048576).toFixed(1)} MB (limit ${SAVE_COPY_LIMIT / 1048576} MB)`,
      });
      return await addSave(this.gameId, 'native', new Blob([]), thumb ?? undefined);
    }
    const blob = new Blob([changes as unknown as ArrayBuffer], { type: 'application/zip' });
    return await addSave(this.gameId, 'fs', blob, thumb ?? undefined);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    // The child left. A script that had not started yet has no other way to say
    // so, and the cover is waiting on that sentence (docs/adr/0025, cover update).
    this.launchWatch?.end({ ran: this.launchWatch.ran(), of: this.launchWatch.of, aborted: 'stopped' });
    this.detachPointer();
    this.detachProgress();
    disarmAudioContext();
    try {
      // A guest that ended its own session already took its worker with it: there
      // is nobody left to answer `stop`, and waiting for one is 10 s of a child
      // staring at a screen that has nothing to say (docs/adr/0029).
      if (!this.exited) {
        // A crashed emulator thread may never answer `stop`; the child must still
        // reach Trouble or the shelf, so the wait is capped.
        await Promise.race([
          this.props.stop(),
          new Promise<void>((resolve) => window.setTimeout(resolve, STOP_TIMEOUT_MS)),
        ]);
      }
    } finally {
      // ADR 0028's addendum: the canvas going out of the document does not give
      // its WebGL context back, so ask for that explicitly before tearing it down.
      releaseGlContexts(this.host);
      this.host.replaceChildren();
      this.host.remove();
    }
  }

  /**
   * Give the keyboard to the game by focusing the canvas.
   *
   * js-dos 8.5.4 never focuses anything itself — there is no `focus(` call in
   * public/vendor/js-dos/js-dos.js — it hangs `keydown`/`keyup`/`blur` listeners
   * off `window` and forwards `sendKeyEvent` to the worker. What the *guest*
   * does with those keys depends on the game having the DOM focus: with focus on
   * `<body>` (a loading screen or a pause overlay just went away, and the button
   * that had the focus was unmounted with it) `research/ci-test-game.md`
   * measured nine keys and a 0.00 % picture change; one click on the canvas and
   * the same key moved the screen. A click leaves the focus on this canvas, so
   * this is the element to focus — js-dos gives it no tabindex, so it is not in
   * the tab order (`-1`: click- and script-focusable only), which keeps a child's
   * Tab key out of the emulator.
   */
  focus(): void {
    const canvas = this.host.querySelector('canvas');
    if (canvas === null) return;
    canvas.tabIndex = -1;
    try {
      canvas.focus({ preventScroll: true });
    } catch {
      /* older browsers: focus is a nicety, js-dos listens on window regardless */
    }
  }
}


/** How long `stop()` waits for js-dos before tearing the surface down anyway. */
const STOP_TIMEOUT_MS = 10_000;

async function start(options: StartOptions): Promise<RunningGame> {
  const { game, container, restore, onProgress, onTrouble, onGameEnded } = options;
  const stored = game.launch ?? {};
  // A Windows 95 game (the only disk-mode DOSBox-X session, ADR 0033) plays with today's pointer
  // keys and Sound Blaster IRQ, not the ones stored when it was installed.
  const win95 = disksOf(stored) !== null && stored['backend'] === 'dosboxX';
  const launch = win95
    ? { ...stored, ...WIN95_POINTER_KEYS, dosboxConf: withWin95SoundIrq(stored['dosboxConf'] as string) }
    : stored;
  const disks = disksOf(launch);
  // A disk session has no bundle URL; the pseudo URL keys nothing (save() is off for it).
  const url = disks !== null ? `disks:${game.id}` : bundleUrlOf(launch);
  if (url === null) throw new Error(`game ${game.id} has no js-dos bundle in its launch config`);
  const backend = launch['backend'] === 'dosboxX' ? 'dosboxX' : 'dosbox';
  // ADR 0028's addendum: a session whose canvas never drew is not revived by
  // another try at the same painter, so the retry paints with the CPU backend.
  const painter: 'webgl' | 'canvas' = wedgedGames.has(game.id) ? 'canvas' : 'webgl';
  if (painter === 'canvas') {
    void logEvent('info', 'js-dos: the last session of this game never drew, so this one paints on the CPU', { gameId: game.id });
  }

  await waitForController();
  const Dos = await loadJsDos();
  // A bundle that is gone (storage cleared, a half-finished install) would make
  // js-dos paint its own "Oops… Resource not avalible (404)" page under the loading
  // screen until the watchdog fires. Ask first, and hand the child Trouble at once.
  let initFs: { path: string; contents: Uint8Array }[] | null = null;
  if (disks !== null) {
    // Read the disks first: a missing image is the same "Trouble" as a missing bundle.
    try {
      initFs = [];
      for (const [i, f] of disks.files.entries()) {
        const file = await readFile(f.path);
        initFs.push({ path: f.name, contents: new Uint8Array(await file.arrayBuffer()) });
        onProgress?.(0.05 + (0.3 * (i + 1)) / disks.files.length);
      }
    } catch (err) {
      const error = new Error(`a disk of ${game.id} is missing: ${err instanceof Error ? err.message : String(err)}`);
      onTrouble?.(error);
      throw error;
    }
  } else {
    await assertBundleReachable(url);
  }
  onProgress?.(0.15);

  // Only replay our own generation when js-dos has nothing of its own.
  if (disks === null && restore !== undefined && restore.kind === 'fs' && (await hasNativeChanges(url)) === false) {
    try {
      const file = await readSave(restore);
      await putNativeChanges(url, new Uint8Array(await file.arrayBuffer()));
    } catch {
      /* a missing/corrupt generation must not stop the game from booting */
    }
  }

  const host = document.createElement('div');
  host.dataset.runtime = 'jsdos';
  host.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;background:#000;touch-action:none';
  // Hidden until the emulator is up: js-dos' own error and loader UI is grown-up
  // text, and the child already has our Get Ready screen.
  host.style.visibility = 'hidden';
  container.appendChild(host);

  // A child's tap is already a user activation by the time we get here (PlayScreen
  // starts the runtime from the tile / "Keep going" handler), which is exactly what
  // js-dos needs in order to run the AudioContext it is about to build. Arm now so
  // the context we create inside this start() is resumed on the spot.
  armAudioContext();
  // ADR 0028: count what the canvas receives, so the wake loop can tell a picture on the
  // screen from a frame sitting in the emulator's buffer. Patched before `Dos()` exists.
  installFrameProof();

  let settled = false;
  const forwardProgress = progressListener(url, onProgress ?? (() => undefined));
  navigator.serviceWorker.addEventListener('message', forwardProgress);
  let settleReady: (value: CommandInterfaceLike) => void = () => undefined;
  let rejectReady: (reason: Error) => void = () => undefined;
  const ciReady = new Promise<CommandInterfaceLike>((resolve, reject) => {
    settleReady = resolve;
    rejectReady = reject;
  });
  const bootTimer = window.setTimeout(() => {
    if (settled) return;
    rejectReady(new Error(`the game did not start within ${Math.round(BOOT_TIMEOUT_MS / 1000)} s`));
  }, BOOT_TIMEOUT_MS);

  watchWorkerErrors();
  // Which emulator worker belongs to this session: `watchWorkerErrors` stamps the
  // moment each one was built, and the exit watcher compares (docs/adr/0029).
  const sessionBeginsAtMs = Date.now();
  /**
   * Has the child's own input reached the guest yet (docs/adr/0030)? Keys are watched on
   * `window` because that is where js-dos 8.5.4 hangs its keydown handler (see
   * `JsdosGame.focus`); pointers on the game surface, because that is where our own
   * forwarder and js-dos' mouse plugin pick them up — a tap on the round Home button or
   * on a loading screen is not the child steering the guest. Untrusted events do not
   * count, so neither does the audio wake's synthetic `pointerdown` below. Cheap: two
   * capture listeners, one boolean, detached with the session.
   */
  let guestTookInput = false;
  const detachKeyWatch = watchTrustedInput(window, () => {
    guestTookInput = true;
  }, ['key']);
  const detachGuestPointerWatch = watchTrustedInput(host, () => {
    guestTookInput = true;
  }, ['pointer']);
  const props = Dos(host, {
    ...(initFs !== null && disks !== null
      ? { dosboxConf: disks.dosboxConf, initFs }
      : { url }),
    pathPrefix: `${VENDOR_BASE}/emulators/`,
    pathSuffix: '',
    backend,
    backendLocked: true,
    workerThread: true,
    renderBackend: supportsWebGl() && painter === 'webgl' ? 'webgl' : 'canvas',
    offscreenCanvas: false,
    autoStart: true,
    kiosk: true,
    volume: 1,
    opfsRoot: OPFS_ROOT,
    onEvent: (name: string, arg: unknown) => {
      if (name === 'emu-ready') onProgress?.(0.4);
      if (name === 'ci-ready') {
        settled = true;
        window.clearTimeout(bootTimer);
        settleReady(arg as CommandInterfaceLike);
      }
    },
  });
  // Pointer capture (pointer lock + relative mickeys) is the *opt-in*: it is what a
  // Windows guest needs, and what a seven-year-old must not be handed blind, because
  // while the pointer is locked the round Home button is unreachable except through
  // Escape. Absolute pointing (below) is the default. js-dos itself sets this flag
  // from `[sdl] autolock=true` in the bundle, so ask for it through the recipe.
  props.setMouseCapture?.(launch['mouseCapture'] === true);

  // ADR 0025, cover update: the script is read *here*, before the emulator
  // answers, because a session that has one is still loading until the last step
  // has run — and a loading screen over a picture of somebody else's launcher is
  // not a loading screen. `launchWatch` is null for every game that declares no
  // script, which is all but one, and for those the session behaves exactly as it
  // did before this key existed.
  const launchSteps = readLaunchSteps(launch['launchSteps']);
  const launchWatch = launchSteps === null || restore?.kind === 'snapshot'
    ? null
    : new LaunchScriptWatch(launchSteps.length);
  /** Take the picture out of the dark; the cover is what it was under. */
  const revealPicture = (): void => {
    host.style.visibility = '';
  };

  let command: CommandInterfaceLike;
  try {
    command = await ciReady;
    // A session with a script to press stays in the dark until the script is
    // over; everything else is revealed as soon as the emulator is up, as before.
    if (launchWatch === null) revealPicture();
  } catch (err) {
    navigator.serviceWorker.removeEventListener('message', forwardProgress);
    // The session is over before it had a `running` to hang its detachers on.
    detachKeyWatch();
    detachGuestPointerWatch();
    try {
      await props.stop();
    } catch {
      /* nothing running */
    }
    host.remove();
    const error = err instanceof Error ? err : new Error(String(err));
    onTrouble?.(error);
    throw error;
  }

  // Pointer forwarding, unless the recipe opted into js-dos' captured path or
  // turned the forwarder off. `pointerForward: 'jsdos'` is the escape hatch for a
  // guest that only reacts to js-dos' own mouse plugin; `relative` is the Windows
  // 3.1 route (ADR 0018): mickey deltas, no pointer lock, the child keeps Home.
  const forward = launch['pointerForward'];
  const pointerMode: PointerInputOptions['mode'] = forward === 'relative' ? 'relative' : 'absolute';
  const wantsOwnForwarding = forward !== 'jsdos' && launch['mouseCapture'] !== true;
  const scale = Number(launch['pointerScale']);
  const scaleY = Number(launch['pointerScaleY']);
  const flushMs = Number(launch['pointerFlushMs']);
  const chunk = Number(launch['pointerChunkMickeys']);
  const stepMsRaw = Number(launch['pointerStepMs']);
  // The first-tap replay is recipe data (ADR 0023): only a recipe that says
  // `pointerFirstTapRetryMs` gets it, and only on the relative wire. Every
  // other game keeps the wire it was measured with, byte for byte.
  const explicitScaleY = Number.isFinite(scaleY) && scaleY > 0 ? scaleY : undefined;
  const firstTapRetry = Number(launch['pointerFirstTapRetryMs']);
  const retryFirstTapMs = pointerMode === 'relative' && Number.isFinite(firstTapRetry) && firstTapRetry > 0
    ? firstTapRetry
    : undefined;
  const detachPointer = wantsOwnForwarding
    ? attachPointerInput(host, command, {
      mode: pointerMode,
      scale: Number.isFinite(scale) && scale > 0 ? scale : POINTER_DEFAULTS.scale,
      scaleY: explicitScaleY,
      flushMs: Number.isFinite(flushMs) && flushMs >= 0 ? flushMs : POINTER_DEFAULTS.flushMs,
      chunkMickeys: Number.isFinite(chunk) && chunk > 0 ? chunk : POINTER_DEFAULTS.chunkMickeys,
      retryFirstTapMs,
      stepMs: Number.isFinite(stepMsRaw) && stepMsRaw > 0 ? stepMsRaw : undefined,
    })
    : () => undefined;

  // ADR 0025: a recipe may ask the app to play its launcher once. Recipe data read
  // back out of the launch config, so it went through `parseLaunchSteps` at build
  // time; `launchRun` stays null for the great majority of games, which declare no
  // script at all.
  let launchRun: LaunchStepRun | null = null;
  /** What `stop()` unhooks from `window` besides the pointer wire. */
  let detachExitWatch: () => void = () => undefined;

  // The rescue for a session whose emulator has a picture and whose canvas never
  // receives one (ADR 0028's addendum). Created here, started only by the wake
  // loop's wedged verdict, and stopped with the session.
  const rescue = new AppPainter(command, host);
  const running = new JsdosGame(props, command, host, game.id, url, () => {
    navigator.serviceWorker.removeEventListener('message', forwardProgress);
  }, () => {
    rescue.stop();
    detachPointer?.();
    detachExitWatch();
    detachKeyWatch();
    detachGuestPointerWatch();
    // ADR 0025: stopping the session stops the script with it, whatever step it
    // had reached.
    launchRun?.cancel();
    launchRun = null;
  }, launchWatch);
  running.focus();
  // A second session in the same document is the case this guards (ADR 0014):
  // without it the child taps "Keep going" and the screen stays black. One wake is
  // not enough — js-dos creates its AudioContext in an effect, at a time we do not
  // control — so the wake repeats, quickly at first and then every few seconds.
  const wake = (): void => {
    if (running.halted || !host.isConnected) return;
    for (const context of pendingContexts) resumeQuietly(context);
    try {
      props.setPaused?.(false);
      command.resume();
    } catch {
      /* the emulator is not up to be told yet */
    }
    try {
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      // js-dos sizes the canvas against its parent (`rc`) on `resize` too, and the
      // second session in a document mounts the host while the letterbox is still
      // settling; without a size the renderer has nowhere to put the first frame.
      window.dispatchEvent(new Event('resize'));
    } catch {
      /* an environment without Event: the constructor resume already ran */
    }
  };
  // In the background: start() must not hold the loading screen for a title that
  // opens on a deliberate black fade, and the wake goes quiet once the game is
  // paused or stopped (see `wake` above).
  //
  // The launcher script waits for the same moment the wake stops: the first
  // painted frame. Before that the guest has no screen to press keys at (ADR 0025:
  // "Timing: run ONCE per session after the first painted frame").
  const startLaunchSteps = (): void => {
    if (launchSteps === null || launchRun !== null) return;
    // Both a fresh session and a resumed one boot the guest from its own autoexec,
    // so both are standing at the launcher when the first frame lands — that is the
    // rule ADR 0025 states, and a snapshot-style restore is the one case it does
    // not hold: that would land wherever the child left the game, mid-level, and
    // typing into it. js-dos has no such state today; the check is the rule written
    // down rather than assumed away.
    if (restore?.kind === 'snapshot') return;
    launchRun = runLaunchSteps(launchSteps, command, {
      inputTarget: window,
      halted: () => running.halted,
      // ADR 0025's cover update: behind the cover the child's input is a tap on a
      // loading screen, so it stands the script down nowhere. Take the gate away
      // (`setCovered(false)`) and the ADR's original rule is exactly what happens.
      ignoreInput: () => launchWatch?.covered === true,
      onStep: (ran) => launchWatch?.step(ran),
    });
    void launchRun.done.then((outcome) => {
      // The cover is watching this too: it is what tells the child's screen the
      // launcher is done being pressed and the game is theirs. The picture comes
      // out of the dark at the same moment, whichever way the script ended — the
      // screen has its own answer for a guest that died, and a black cover is not
      // an improvement on a black game.
      launchWatch?.end(outcome);
      revealPicture();
      if (outcome.aborted === null) return;
      // A script the child cut short needs no log line — they were here. One that
      // stopped because the guest froze does.
      if (outcome.aborted !== 'child-input') {
        void logEvent('info', 'js-dos: the launcher script stopped early', {
          gameId: game.id,
          detail: `${outcome.aborted} after ${outcome.ran}/${outcome.of} steps`,
        });
      }
    });
  };
  let painted = false;
  const startedAtMs = Date.now();
  void wakeUntilPainted(wake, command, host, restore !== undefined).then(async (outcome) => {
    const lit = outcome === 'on-screen';
    painted = lit;
    if (lit) {
      startLaunchSteps();
    } else if (launchWatch !== null) {
      // The script never started, because the guest never got a picture to press
      // at. The cover cannot stay up for a game that is not there: say so, in the
      // one language the screen listens for, and let the child see what they have
      // (the warning below is the grown-up half of the same sentence).
      launchWatch.end({ ran: 0, of: launchWatch.of, aborted: 'never-painted' });
      revealPicture();
    }
    if (lit) wedgedGames.delete(game.id);
    if (outcome === 'wedged') wedgedGames.add(game.id);
    if (outcome === 'wedged' && await rescue.start()) {
      // The emulator is holding a picture and js-dos' painter will not put it on
      // the screen. Say so — in the parent's log, where a grown-up can read it —
      // and paint it ourselves instead of handing the child a black stage.
      void logEvent('warn', 'js-dos: the game never drew on its canvas, so the app is painting its frames', {
        gameId: game.id,
        detail: `${Math.round((Date.now() - startedAtMs) / 1000)} s of waking, ${frameProofOf(host)} draws on the canvas`
          + ` — the app paints the emulator's own picture until the game's painter comes back`,
      });
      painted = true;
      // No `startLaunchSteps()` here. A session that needed this had already been
      // answered by the branch above — its cover is down and its script stands
      // down as `never-painted` — and a launcher press driven at 4 frames a second
      // is a script the child cannot trust. The picture is theirs to tap.
      revealPicture();
      return;
    }
    if (lit || running.halted) return;
    // Wedged: the emulator had a picture, the child's screen never got one. Say so in
    // the parent's log, and hand the child the screen that has a way out — PlayScreen
    // relaunches the session once for this error (ADR 0028) and shows Trouble if the
    // second session is black too. A black stage with no Home is not an outcome.
    void logEvent('warn', outcome === 'wedged'
      ? 'js-dos: the emulator was ready and the screen stayed black'
      : 'js-dos: the picture was still black after the wake', {
      gameId: game.id,
      detail: `${Math.round((Date.now() - startedAtMs) / 1000)} s of waking, ${frameProofOf(host)} draws on the canvas`
        + (outcome === 'wedged' ? ' — wedged, the app will start the game again' : ' — the guest is drawing a black screen'),
    });
    if (outcome === 'dark') return; // a live renderer holding a black screen: the child's own clocks decide
    onTrouble?.(new PictureNeverReachedScreenError());
  });
  // -------------------------------------------------------------------------
  // The game ended by itself (docs/adr/0029-game-ended.md).
  // -------------------------------------------------------------------------

  /** Set when a worker error arrived first: a trap is not a game finishing. */
  let workerFailed = false;
  /** The end is told once — `events().onExit` and `ws-exit` are the same moment. */
  let gameEndedShown = false;
  /**
   * The end of a session the child was *looking at* is the done card; the end of
   * one that never got a picture on their screen is the Trouble screen, which is
   * what this file did with an early exit before ADR 0029 and stays right.
   */
  const noteGameEnded = (source: string): void => {
    if (gameEndedShown || running.stopping || workerFailed) return;
    gameEndedShown = true;
    if (!painted && frameProofOf(host) === 0) {
      const error = new Error('the game ended before it started');
      void logEvent('error', 'js-dos: the emulator exited before the first picture', {
        gameId: game.id,
        detail: source,
      });
      onTrouble?.(error);
      return;
    }
    // The game is over, so the emulator's filesystem goes with it: say so in the
    // parent's log as the ordinary thing it is, and hand the screen the card.
    running.markExited();
    void logEvent('info', 'js-dos: the game ended itself', { gameId: game.id, detail: source });
    onGameEnded?.();
  };
  const onWorkerExit = (event: Event): void => {
    const detail = (event as CustomEvent<WorkerExitDetail>).detail ?? { createdAt: 0, crashed: false };
    // The worker that ended has to be this session's (ADR 0022): a session that is
    // already gone tears its worker down, and that must not end the new one.
    if (detail.createdAt < sessionBeginsAtMs) return;
    noteGameEnded(detail.crashed ? 'ws-exit after a worker error' : 'ws-exit on the emulator worker');
  };
  window.addEventListener(WORKER_EXIT_EVENT, onWorkerExit);
  detachExitWatch = () => window.removeEventListener(WORKER_EXIT_EVENT, onWorkerExit);

  // The emulator thread can die mid-game (a wasm trap: `RuntimeError: unreachable`,
  // `null function`), measured on msb-ocean and math-blaster-6-9 under load. js-dos
  // only freezes the canvas then: no exit, no overlay. Hand the child the Trouble
  // screen instead of a black picture with no way to tell what happened. (Not via
  // `events().onMessage`: js-dos replays its queued early messages to the *first*
  // subscriber only, and taking them broke the second session in the same page.)
  const onWorkerError = (event: Event): void => {
    window.removeEventListener(WORKER_ERROR_EVENT, onWorkerError);
    // A stopped or replaced session only unhooks itself (one listener per session).
    if (running.halted || !host.isConnected) return;
    const text = (event as CustomEvent<string>).detail ?? '';
    // The trap takes the worker with it, and the transport reports that as a
    // `ws-exit`: without this flag the card would read "all done" about a game
    // that fell over (docs/adr/0029).
    workerFailed = true;
    void logEvent('error', 'js-dos: the emulator crashed', { gameId: game.id, detail: text.slice(0, 500) });
    // The emulator's own words travel with it, so the grown-up's "Play:" row says what
    // broke instead of only our stack (seen on a TV: two rows, the useful one separate).
    // The error is marked, because PlayScreen gives an early crash ADR 0030's one
    // automatic relaunch and a late one the Trouble screen it has always shown.
    onTrouble?.(new EmulatorCrashError(text, {
      msSinceStart: Date.now() - sessionBeginsAtMs,
      guestTookInput,
      paintedBefore: painted,
    }));
  };
  window.addEventListener(WORKER_ERROR_EVENT, onWorkerError);
  command.events().onExit?.(() => {
    // The documented handle on "the emulator ended". js-dos 8.5.4's own protocol
    // fires it when its *host* asked the session to leave; the transport watcher
    // above is the one that also hears a guest-initiated `exit` — see
    // {@link watchWorkerErrors} and docs/adr/0029-game-ended.md. Both say the same
    // sentence, and `noteGameEnded` tells it once.
    noteGameEnded('events().onExit');
  });
  onProgress?.(1);
  return running;
}

/** Window event carrying an emulator worker's uncaught error (see `watchWorkerErrors`). */
export const WORKER_ERROR_EVENT = 'rl-emulator-worker-error';

/**
 * Window event carrying an emulator worker's `ws-exit` — the transport's own
 * sentence for "this DOSBox session is over" (see {@link watchWorkerErrors}).
 */
export const WORKER_EXIT_EVENT = 'rl-emulator-worker-exit';

/** What `watchWorkerErrors` puts in {@link WORKER_EXIT_EVENT}'s `detail`. */
export interface WorkerExitDetail {
  /** `Date.now()` when this worker was constructed — how a session claims the event. */
  readonly createdAt: number;
  /** True when the worker had already sent `ws-err`: the session died, it did not finish. */
  readonly crashed: boolean;
}

/**
 * js-dos runs DOSBox in a dedicated Worker it builds itself. A wasm trap in it
 * surfaces as that Worker's `error` event, and the end of the session — whichever
 * way it came — surfaces as the `ws-exit` message the worker posts before it is
 * terminated. Wrap the constructor once so both reach the runtime as window events.
 * The wrapper only adds listeners: construction, messaging and js-dos' own
 * `onmessage` handler are untouched.
 *
 * Why the message and not just `CommandInterface.events().onExit`: read from
 * `node_modules/js-dos/dist/emulators/{types/protocol/protocol.d.ts,emulators.js.map}`
 * (js-dos 8.5.4, 2026-12-09), `fireExit()` — the function that calls the `onExit`
 * consumers — is only wired into the promise chain of a host-side `exit()` call
 * ("this.exitPromise.then(() => { this.events().fireExit(); })"), and the handler
 * for the backend's own `ws-exit` sets `exited` and closes the transport *without*
 * resolving it when nobody called `exit()`. A game that quits by itself is exactly
 * that case, so on a guest-initiated end `events().onExit` can stay silent — while
 * `ws-exit` is always sent, by `emsc_exit_runtime` / `Module.uncaught` in
 * `public/vendor/js-dos/emulators/wdosbox{-x}.js`. Both are wired here; the runtime
 * takes the first one that speaks. Docs read: https://js-dos.com/player-api.html
 */
export function watchWorkerErrors(target: { Worker?: typeof Worker } & EventTarget = window): void {
  const Native = target.Worker;
  if (Native === undefined || (Native as unknown as { __rlWatched?: boolean }).__rlWatched === true) return;
  class WatchedWorker extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      const createdAt = Date.now();
      let failure = '';
      this.addEventListener('error', (event: ErrorEvent) => {
        target.dispatchEvent(new CustomEvent<string>(WORKER_ERROR_EVENT, { detail: String(event.message ?? 'worker error') }));
      });
      this.addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { name?: unknown; props?: { tag?: unknown; message?: unknown } } | null;
        if (data === null || typeof data !== 'object' || typeof data.name !== 'string') return; // a frame, a pcm buffer
        if (data.name === 'ws-exit') {
          const crashed = /^\s*(backend crashed|panic)/i.test(String(data.props?.message ?? failure))
            || failure !== '';
          target.dispatchEvent(new CustomEvent<WorkerExitDetail>(WORKER_EXIT_EVENT, {
            detail: { createdAt, crashed },
          }));
          return;
        }
        // The crash sentence the worker glue sends before it exits (`Module.err
        // ("Backend crashed, cause: …")`); remembered so an exit that follows one
        // is reported as a crash rather than as a game that finished.
        if (data.name === 'ws-err' && /crash|unreachable|null function|panic/i.test(String(data.props?.message ?? ''))) {
          failure = String(data.props?.message ?? '');
        }
      });
    }
  }
  (WatchedWorker as unknown as { __rlWatched: boolean }).__rlWatched = true;
  target.Worker = WatchedWorker;
}

/** Throw at once when the bundle cannot be fetched (a HEAD our service worker answers). */
async function assertBundleReachable(url: string): Promise<void> {
  let status: number;
  try {
    status = (await fetch(url, { method: 'HEAD', cache: 'no-store' })).status;
  } catch {
    return; // no answer at all: let js-dos try, the boot timeout still covers it
  }
  if (status === 404 || status === 410) {
    throw new Error(`the game files are missing (${status})`);
  }
}

/** Turn our service worker's byte progress into a 0.15 … 0.95 fraction. */
function progressListener(url: string, onProgress: Progress): (event: MessageEvent) => void {
  return (event: MessageEvent) => {
    const data = event.data as { type?: string; url?: string; loaded?: number; total?: number };
    if (data?.type !== 'opfs-progress' || data.url === undefined) return;
    if (data.url.split('?')[0] !== url.split('?')[0]) return;
    const total = typeof data.total === 'number' ? data.total : 0;
    const loaded = typeof data.loaded === 'number' ? data.loaded : 0;
    const fraction = total <= 0 ? 0 : loaded / total;
    onProgress(0.15 + Math.min(1, fraction) * 0.8);
  };
}

export const jsdosRuntime: Runtime = { kind: 'jsdos', start };

registerRuntime(jsdosRuntime);

/** Used by the unit tests and the shelf's "can this run here?" check. */
export function jsdosSupportedHere(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof WebAssembly === 'object'
  );
}

/** Exported for tests: the persistence key js-dos derives from a bundle URL. */
export function __changesKey(url: string): string {
  return changesKey(url);
}

export type { RunningGame };
