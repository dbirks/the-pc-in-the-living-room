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
 *
 * Verified against js-dos 8.5.4 (source maps in dist, plus
 * https://js-dos.com/player-api.html and the spike in spikes/jsdos/).
 */
import type { LaunchConfig, SaveRecord } from '../lib/types';
import { addSave, readSave } from '../lib/saves';
import { logEvent } from '../lib/log';
import { registerRuntime } from './index';
import type { RunningGame, Runtime, StartOptions } from './types';

const VENDOR_BASE = '/vendor/js-dos';
const BUNDLE_PREFIX = '/opfs/';
/** js-dos' own OPFS root; `saves/` below it holds the native changes. */
const OPFS_ROOT = 'jsdos';
const SCRIPT_ID = 'retro-learning-jsdos-script';
const STYLE_ID = 'retro-learning-jsdos-style';
/** Boot budget: big bundles are unpacked by the backend before ci-ready. */
const BOOT_TIMEOUT_MS = 5 * 60 * 1000;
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
 * Largest changes ZIP we copy into our own save table. js-dos keeps its native
 * copy either way, so "Keep going" still works; this only bounds what the
 * parent's export carries.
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

interface DosPropsLike {
  save(): Promise<boolean>;
  stop(): Promise<void>;
  getLocalChanges(key: string): Promise<Uint8Array | null>;
  setKiosk?(value: boolean): void;
  setVolume?(value: number): void;
  setPaused?(value: boolean): void;
  setMouseCapture?(value: boolean): void;
  getVersion?(): [string, string];
}

interface CommandInterfaceLike {
  pause(): void;
  resume(): void;
  exit(): Promise<void>;
  screenshot(): Promise<ImageData>;
  width(): number;
  height(): number;
  sendMouseMotion?(x: number, y: number): void;
  sendMouseRelativeMotion?(x: number, y: number): void;
  sendMouseButton?(button: number, pressed: boolean): void;
  events(): { onExit?(consumer: () => void): void };
}

interface DosGlobal {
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
async function loadJsDos(): Promise<DosGlobal> {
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

function supportsWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return (canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl')) !== null;
  } catch {
    return false;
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
 * frame-buffer check could not: js-dos holding a picture it never drew. */
const WAKE_TIMES_MS = [250, 700, 1_500, 3_000, 6_000, 12_000, 30_000, 60_000];

function wakeUntilPainted(wake: () => void, ci: CommandInterfaceLike, timeoutMs = 120_000): Promise<boolean> {
  return wakeAt(wake, ci, Date.now() + timeoutMs, Date.now() + 20_000);
}

/**
 * Every second while the boot is young, every five seconds after that: the first
 * 20 s are when a healthy picture arrives, and the slow tail is there so a child
 * on a slow machine still gets a game instead of a black canvas.
 */
async function wakeAt(wake: () => void, ci: CommandInterfaceLike, until: number, fastUntil: number): Promise<boolean> {
  // The first four scheduled wakes are unconditional (the 250 ms one is what makes
  // js-dos re-measure its letterbox and start drawing). A frame sitting in the emulator's
  // buffer is not a picture on the child's screen — the canvas is sized against
  // its parent by js-dos (`rc`), and the re-measure only happens on the events we
  // send — so stopping at the first buffer frame once left the DOM black forever.
  const startedAt = Date.now();
  for (let index = 0; index < WAKE_TIMES_MS.length; index += 1) {
    const waitMs = WAKE_TIMES_MS[index]! - (Date.now() - startedAt);
    if (waitMs > 0) await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    wake();
    if (index >= 3 && (await pictureIsLit(ci))) return true;
  }
  for (;;) {
    if (await pictureIsLit(ci)) return true;
    if (Date.now() > until) return false;
    wake();
    const pauseMs = Date.now() < fastUntil ? 1_000 : 5_000;
    await new Promise((resolve) => window.setTimeout(resolve, pauseMs));
  }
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
// pointer input (ADR 0014)
// ---------------------------------------------------------------------------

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
function attachPointerInput(host: HTMLElement, ci: CommandInterfaceLike): () => void {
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

  const send = (event: PointerEvent, kind: 'move' | 'down' | 'up'): void => {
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
    if (kind === 'down') ci.sendMouseButton?.(0, true);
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
  const onBlur = (): void => release();

  const options = { capture: true } as const;
  host.addEventListener('pointerdown', onDown, options);
  host.addEventListener('pointermove', onMove, options);
  host.addEventListener('pointerup', onUp, options);
  host.addEventListener('pointercancel', onUp, options);
  window.addEventListener('blur', onBlur);
  return () => {
    host.removeEventListener('pointerdown', onDown, options);
    host.removeEventListener('pointermove', onMove, options);
    host.removeEventListener('pointerup', onUp, options);
    host.removeEventListener('pointercancel', onUp, options);
    window.removeEventListener('blur', onBlur);
  };
}

class JsdosGame implements RunningGame {
  private stopped = false;
  private paused = false;

  constructor(
    private readonly props: DosPropsLike,
    private readonly ci: CommandInterfaceLike,
    private readonly host: HTMLElement,
    private readonly gameId: string,
    private readonly url: string,
    private readonly detachProgress: () => void,
    private readonly detachPointer: () => void,
  ) {}

  /** Stopped, or paused behind the "Stop playing?" card: the boot wake must leave it alone. */
  get halted(): boolean {
    return this.stopped || this.paused;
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
    if (this.stopped) return null;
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
    if (changes.byteLength > SAVE_COPY_LIMIT) {
      void logEvent('warn', 'js-dos: save is too large to copy into the save table', {
        gameId: this.gameId,
        detail: `${(changes.byteLength / 1048576).toFixed(1)} MB (limit ${SAVE_COPY_LIMIT / 1048576} MB)`,
      });
      return null;
    }
    const thumb = await this.screenshot();
    const blob = new Blob([changes as unknown as ArrayBuffer], { type: 'application/zip' });
    return await addSave(this.gameId, 'fs', blob, thumb ?? undefined);
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.detachPointer();
    this.detachProgress();
    disarmAudioContext();
    try {
      await this.props.stop();
    } finally {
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

async function start(options: StartOptions): Promise<RunningGame> {
  const { game, container, restore, onProgress, onTrouble } = options;
  const launch = game.launch ?? {};
  const url = bundleUrlOf(launch);
  if (url === null) throw new Error(`game ${game.id} has no js-dos bundle in its launch config`);
  const backend = launch['backend'] === 'dosboxX' ? 'dosboxX' : 'dosbox';

  await waitForController();
  const Dos = await loadJsDos();
  onProgress?.(0.15);

  // Only replay our own generation when js-dos has nothing of its own.
  if (restore !== undefined && (await hasNativeChanges(url)) === false) {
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
  container.appendChild(host);

  // A child's tap is already a user activation by the time we get here (PlayScreen
  // starts the runtime from the tile / "Keep going" handler), which is exactly what
  // js-dos needs in order to run the AudioContext it is about to build. Arm now so
  // the context we create inside this start() is resumed on the spot.
  armAudioContext();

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

  const props = Dos(host, {
    url,
    pathPrefix: `${VENDOR_BASE}/emulators/`,
    pathSuffix: '',
    backend,
    backendLocked: true,
    workerThread: true,
    renderBackend: supportsWebGl() ? 'webgl' : 'canvas',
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

  let command: CommandInterfaceLike;
  try {
    command = await ciReady;
  } catch (err) {
    navigator.serviceWorker.removeEventListener('message', forwardProgress);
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

  // Absolute pointer forwarding, unless the recipe opted into js-dos' captured
  // path or turned the forwarder off. `pointerForward: 'jsdos'` is the escape hatch
  // for a guest that only reacts to js-dos' own mouse plugin.
  const wantsOwnForwarding = launch['pointerForward'] !== 'jsdos' && launch['mouseCapture'] !== true;
  const detachPointer = wantsOwnForwarding
    ? attachPointerInput(host, command)
    : () => undefined;

  const running = new JsdosGame(props, command, host, game.id, url, () => {
    navigator.serviceWorker.removeEventListener('message', forwardProgress);
  }, detachPointer);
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
  let painted = false;
  void wakeUntilPainted(wake, command).then((lit) => {
    painted = lit;
    if (lit || running.halted) return;
    void logEvent('warn', 'js-dos: the picture was still black after the wake', {
      gameId: game.id,
      detail: 'still black after 2 min of waking',
    });
  });
  command.events().onExit?.(() => {
    // The guest program ended (the counter fixture exits on ESC). After a picture,
    // PlayScreen still owns the session, so Home saves and stops as usual. Before
    // any picture the child would be left on a black stage: hand them the friendly
    // Trouble screen instead.
    if (painted || running.halted) return;
    const error = new Error('the game ended before it started');
    void logEvent('error', 'js-dos: the emulator exited before the first picture', { gameId: game.id });
    onTrouble?.(error);
  });
  onProgress?.(1);
  return running;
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
