/**
 * Shared e2e helpers (owned by the archive-flow work).
 *
 * Why these live here instead of in one spec: two specs need the same four
 * things — a **persistent profile on real disk** (OPFS + the precache must
 * survive a full browser restart, which Playwright's throwaway context does
 * not give us), the parent setup/unlock/approve walk, pixel assertions on the
 * game area, and reads of the app's own state (IndexedDB + OPFS through the
 * service worker) that a black-box test otherwise has no handle on.
 *
 * Docs relied on:
 *   https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context
 *   https://playwright.dev/docs/service-workers-experimental (route + SW interplay)
 *   https://playwright.dev/docs/api/class-response#response-from-service-worker
 *   https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/getDirectory
 *   https://github.com/101arrowz/fflate (unzipSync, already a repo dependency)
 */
import { chromium, expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { PNG } from 'pngjs';
import { unzipSync } from 'fflate';

/** Every spec uses the same parent password; it never leaves the test profile. */
export const PASSWORD = 'sunflower-lantern';

/** Where the built app is served from (mirrors playwright.config.ts). */
export const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4173';

/** 8×8×3 mean colours of a screenshot; the unit every pixel assertion uses. */
export type Grid = number[];

// ---------------------------------------------------------------------------
// persistent profile: launch, restart, trace
// ---------------------------------------------------------------------------

export interface ProfileOptions {
  /** Directory that holds the profile; it must live on a real disk (not tmpfs). */
  dir: string;
  /** Emulate "no network at all" (Chromium blocks localhost too — that is the point). */
  offline?: boolean;
  /**
   * Abort every request whose URL is not this origin. Belt and braces next to
   * `offline`: Playwright does not see requests a service worker answers from
   * cache, so this only ever records what actually tries to leave the box.
   */
  blockExternal?: boolean;
}

export interface Profile {
  /** Absolute path of the user-data-dir this profile lives in. */
  readonly dir: string;
  readonly context: BrowserContext;
  readonly page: Page;
  /** Non-localhost URLs the context tried to fetch while blocked. */
  readonly externalAttempts: string[];
  close(): Promise<void>;
}

const CHROMIUM_ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];

/**
 * Launch (or relaunch) a persistent context. `fresh: true` wipes the profile
 * first — a restart for the offline leg must NOT wipe it, that is the test.
 */
export async function openProfile(options: ProfileOptions, fresh = false): Promise<Profile> {
  if (fresh) rmSync(options.dir, { recursive: true, force: true });
  mkdirSync(options.dir, { recursive: true });
  const context = await chromium.launchPersistentContext(options.dir, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: CHROMIUM_ARGS,
    baseURL: BASE,
    ...(options.offline === true ? { offline: true } : {}),
  });
  const externalAttempts: string[] = [];
  if (options.blockExternal === true) {
    const origin = new URL(BASE).origin;
    await context.route((url) => url.origin !== origin, (route) => {
      externalAttempts.push(route.request().url());
      return route.abort('internetdisconnected');
    });
  }
  const page = context.pages()[0] ?? (await context.newPage());
  return { dir: options.dir, context, page, externalAttempts, close: () => context.close() };
}

/** Start a trace on a context we launched ourselves (config traces cover fixtures only). */
export async function startTracing(context: BrowserContext): Promise<void> {
  try {
    await context.tracing.start({ screenshots: true, snapshots: true, name: 'archive-flow' });
  } catch {
    // A retry can find tracing still on for this context: turn it off, then on.
    await context.tracing.stop().catch(() => undefined);
    await context.tracing.start({ screenshots: true, snapshots: true, name: 'archive-flow' });
  }
}

/**
 * Stop the trace. Keep it on disk when the test failed (or when `keep` says so)
 * and attach it to the report, otherwise cancel so the run stays small.
 */
export async function stopTracing(
  context: BrowserContext,
  testInfo: TestInfo,
  keep: boolean | 'on-failure' = 'on-failure',
  name = 'trace.zip',
): Promise<void> {
  const failed = testInfo.status !== testInfo.expectedStatus;
  const want = keep === true || (keep === 'on-failure' && failed);
  if (!want) {
    await context.tracing.stop().catch(() => undefined);
    return;
  }
  const path = testInfo.outputPath(name);
  await context.tracing.stop({ path }).catch(() => undefined);
  await attachFile(testInfo, 'trace.zip', path, 'application/zip');
}

// ---------------------------------------------------------------------------
// attachments
// ---------------------------------------------------------------------------

/**
 * Full-viewport screenshot — thin element shots hide what the child sees.
 *
 * Written into the test's own output directory *and* attached, so the run leaves
 * the pictures on disk (test-results/<test>/) for whoever has to read a failure
 * the next morning, not only inside the HTML report.
 */
/**
 * A ceiling on every screenshot in the suite. `page.screenshot()` has no timeout of its
 * own, and a stalled software-GL frame then waits forever: two full-suite runs died with
 * the whole test budget gone and no failing assertion at all (`e2e-runs/final3.log`,
 * `green1.log` — 7.0 m and 10.0 m timeouts on `play-dos.spec.ts`). A stalled renderer
 * should report itself as one, not swallow the run.
 */
export const SHOT_TIMEOUT_MS = 30_000;

export async function attachShot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const file = testInfo.outputPath(name);
  await page.screenshot({ path: file, timeout: SHOT_TIMEOUT_MS });
  await testInfo.attach(name, { path: file, contentType: 'image/png' });
}

/** Attach a file that already exists on disk (trace, save blob, …). */
export async function attachFile(testInfo: TestInfo, name: string, path: string, contentType: string): Promise<void> {
  const { readFile } = await import('node:fs/promises');
  await testInfo.attach(name, { body: await readFile(path), contentType }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// parent walk: setup, unlock, approve
// ---------------------------------------------------------------------------

/**
 * First visit: `/` redirects to `/setup`; creating the password also unlocks
 * the admin session and lands on a grown-ups page (which one is the setup
 * screen's business, so the wait below is for "any /admin page" rather than for
 * Add games by name).
 */
export async function setUpParentPassword(page: Page): Promise<void> {
  await page.goto(`${BASE}/`);
  await page.waitForURL('**/setup', { timeout: 30_000 });
  // Setup renders nothing until it has read whether a password exists, so a one-shot
  // isVisible() could run before either step was there, skip Start, and then wait the
  // whole test out for a password field step 1 never shows (measured under load,
  // pwa.spec.ts, 600 s). Wait for one of the two steps first, then decide.
  const start = page.getByTestId('setup-start');
  await expect(start.or(page.getByTestId('setup-password'))).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  await page.getByTestId('setup-password').fill(PASSWORD);
  await page.getByTestId('setup-password2').fill(PASSWORD);
  await page.getByTestId('setup-submit').click();
  await page.waitForURL(/\/admin\//, { timeout: 30_000 });
}

/**
 * Open the parent area from the shelf through the boring grey "Grown-ups" word
 * and unlock. After a browser restart the session is gone (sessionStorage), so
 * this is also how we prove the *stored* password still works offline.
 */
export async function unlockParent(page: Page): Promise<void> {
  await page.goto(`${BASE}/`);
  await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('parent-gear').click();
  await page.waitForURL('**/admin/login', { timeout: 15_000 });
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('admin-screen')).toBeVisible({ timeout: 30_000 });
}

/**
 * Wait for an install job to finish, and prove the answer is about *this* game.
 *
 * Why not `expect(getByTestId('install-state')).toHaveText('done')` any more: the
 * parent-area redesign (`design/handoff/README.md` §03 "Installing / done") moved
 * `install-state` into the in-progress card's Details box and replaced the done
 * line with a done card, so the span is **removed** when the job completes. Measured
 * with a probe against this build: `downloading` at +2.3 s, the span gone at +32.7 s
 * with the page reading "Ready!" — an assertion on its text then waits forever for a
 * node that will never come back (that one selector failed four specs at once in a
 * full run, while the installs themselves finished in half a minute).
 *
 * `install-done` is the card `src/admin/InstallProgress.tsx` renders exactly when the
 * row's state is `done` (its `const done = state === 'done' || …`), so this proves the
 * same fact the old text proved — and the title check proves it is our game's card.
 */
export async function waitInstallDone(page: Page, title: string | RegExp, timeoutMs = 300_000): Promise<void> {
  await expect(page.getByTestId('install-done'), 'the install finished (the done card is up)').toBeVisible({ timeout: timeoutMs });
  await expect(page.getByTestId('install-shelf-line')).toContainText(title);
}

/** The Library "Show to kids" switch is a Dexie-backed controlled input. */
export async function approveGame(page: Page, gameId: string): Promise<void> {
  await page.goto(`${BASE}/admin/library`);
  await expect(page.getByTestId(`library-row-${gameId}`)).toBeVisible({ timeout: 30_000 });
  await switchOn(page, `library-approve-${gameId}`);
}

/**
 * Click a checkbox until it reads as checked: the approval switches write to
 * Dexie and flip when the live query comes back, which `check()` is too strict
 * about. Returns nothing; throws when the switch never moves.
 */
export async function switchOn(page: Page, testId: string): Promise<void> {
  const box = page.getByTestId(testId);
  await expect(box).toBeVisible();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await box.isChecked()) return;
    await box.click();
    await expect(box).toBeChecked({ timeout: 5_000 }).catch(() => undefined);
  }
  expect(await box.isChecked(), `${testId} never turned on`).toBe(true);
}

// ---------------------------------------------------------------------------
// service worker: control, precache, offline proof, OPFS reads
// ---------------------------------------------------------------------------

/** Wait until the worker both controls the page and has finished precaching. */
export async function waitOfflineReady(page: Page, timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let reloaded = false;
  for (;;) {
    const state = await page
      .evaluate(precacheState, { needed: PRECACHED_BELOW })
      .catch(() => ({ controlled: false, precached: [], missing: ['(page not up)'] }));
    if (state.controlled && state.missing.length === 0) return;
    if (Date.now() > deadline) {
      throw new Error(`offline setup incomplete (controlled=${String(state.controlled)} missing=${state.missing.join(', ')})`);
    }
    // A worker installed during this visit only takes over after a reload.
    if (!state.controlled && !reloaded) {
      reloaded = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    await page.waitForTimeout(750);
  }
}

/**
 * URLs the offline leg is worthless without; every one of them is in the
 * precache manifest vite-plugin-pwa injects into `dist/sw.js` (relative keys,
 * workbox matches them ignore the `?__WB_REVISION__` it adds).
 */
const PRECACHED_BELOW = [
  '/index.html',
  '/vendor/js-dos/js-dos.js',
  '/vendor/js-dos/js-dos.css',
  '/vendor/js-dos/emulators/emulators.js',
  '/vendor/js-dos/emulators/wdosbox.js',
  '/vendor/js-dos/emulators/wdosbox.wasm',
];

interface PrecacheState {
  controlled: boolean;
  precached: string[];
  missing: string[];
}

/** Runs in the page: does the worker control us, and does the precache hold these? */
async function precacheState(input: { needed: string[] }): Promise<PrecacheState> {
  const controlled = navigator.serviceWorker !== undefined && navigator.serviceWorker.controller !== null;
  if (typeof caches === 'undefined') return { controlled, precached: [], missing: input.needed };
  const names = await caches.keys();
  const found: string[] = [];
  for (const name of names) {
    const cache = await caches.open(name);
    for (const key of input.needed) {
      if (found.includes(key)) continue;
      const hit = await cache.match(new URL(key, location.origin).toString(), { ignoreSearch: true });
      if (hit !== undefined) found.push(key);
    }
  }
  return { controlled, precached: found, missing: input.needed.filter((k) => !found.includes(k)) };
}

export interface PageFetch {
  status: number;
  /** Bytes moved over the wire: 0 means the answer came from the worker/cache. */
  transferSize: number;
  encodedBodySize: number;
  bytes: string; // base64
  size: number;
}

/**
 * Fetch a same-origin URL from inside the page and report what the browser
 * recorded about it. `transferSize === 0` is the performance timeline's own
 * answer to "did this cross the wire?" — `cache: 'no-store'` rules out the
 * HTTP cache, so a 0 can only mean "the service worker answered".
 */
export async function fetchInPage(page: Page, path: string): Promise<PageFetch> {
  return await page.evaluate(async (target) => {
    const response = await fetch(target, { cache: 'no-store' });
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const entry = performance
      .getEntriesByName(new URL(target, location.origin).toString(), 'resource')
      .pop() as PerformanceResourceTiming | undefined;
    return {
      status: response.status,
      transferSize: entry?.transferSize ?? -1,
      encodedBodySize: entry?.encodedBodySize ?? -1,
      bytes: btoa(binary),
      size: bytes.length,
    };
  }, path);
}

/** Every same-origin resource load of the current document, with its transferSize. */
export async function resourceTransfers(page: Page): Promise<Array<{ url: string; transferSize: number }>> {
  return await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => ({
        url: entry.name.replace(location.origin, ''),
        transferSize: (entry as PerformanceResourceTiming).transferSize,
      })),
  );
}

/** Read a file straight out of OPFS from the page side (no service worker). */
export async function readOpfsFile(page: Page, path: string): Promise<{ size: number; bytes: string } | null> {
  return await page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory();
    const parts = target.split('/').filter((part) => part !== '');
    let dir = root;
    for (let i = 0; i < parts.length - 1; i += 1) dir = await dir.getDirectoryHandle(parts[i]!);
    const file = await (await dir.getFileHandle(parts[parts.length - 1]!)).getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { size: bytes.length, bytes: btoa(binary) };
  }, path).catch(() => null);
}

/** The file name js-dos writes its changes ZIP under (src/host/opfs.ts `keyToDirectory`). */
export function jsdosChangesFile(bundleUrl: string): string {
  return `${bundleUrl}.changes`.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
}

/**
 * The offline session's proof of saved state: read js-dos' own changes ZIP out
 * of OPFS *before* anything can write to it, and list its entries.
 */
export async function readJsdosChanges(page: Page, bundleUrl: string): Promise<{ size: number; entries: string[] } | null> {
  const file = await readOpfsFile(page, `jsdos/saves/${jsdosChangesFile(bundleUrl)}`);
  if (file === null) return null;
  return { size: file.size, entries: zipEntries(file.bytes) };
}

/** Names inside a ZIP (the changes bundle), from base64 bytes. */
/** Names of the files inside a ZIP (directories excluded), from base64 bytes. */
export function zipEntries(base64: string): string[] {
  return Object.keys(unzipSync(base64ToBytes(base64), { filter: (file) => file.name !== '' && !isDir(file.name) })).sort();
}

/** One file out of a ZIP, base64; null when the entry is not there. */
export function zipFileBase64(base64: string, name: string): string | null {
  const entries = unzipSync(base64ToBytes(base64));
  const one = entries[name];
  if (one === undefined || isDir(name)) return null;
  return bytesToBase64(one);
}

/** Directory entries in a ZIP end with a slash. */
function isDir(name: string): boolean {
  return name.endsWith('/');
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// IndexedDB, read from the page (the test has no other handle on the app's data)
// ---------------------------------------------------------------------------

export interface SaveRow {
  id: number;
  gameId: string;
  createdAt: number;
  kind: string;
  opfsPath: string;
  thumbPath?: string;
}

/** All `db.saves` rows for one game, newest first. */
export async function readSaveRows(page: Page, gameId: string): Promise<SaveRow[]> {
  return await page.evaluate(async (target) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('retro-learning');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('cannot open retro-learning'));
    });
    try {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const store = database.transaction('saves', 'readonly').objectStore('saves');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result as unknown[]);
        request.onerror = () => reject(request.error ?? new Error('cannot read saves'));
      });
      const mine = rows.filter((row) => (row as { gameId?: string }).gameId === target) as SaveRow[];
      return mine.sort((x, y) => y.createdAt - x.createdAt);
    } finally {
      database.close();
    }
  }, gameId).catch(() => []);
}

/** Rows of `db.logs` for one game, newest first: what the parent's Diagnostics screen shows. */
export async function readLogRows(
  page: Page,
  gameId: string,
): Promise<Array<{ message: string; detail: unknown; level: string; at: number }>> {
  return await page.evaluate(async (game) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('retro-learning');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('cannot open retro-learning'));
    });
    try {
      const rows = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const store = database.transaction('logs', 'readonly').objectStore('logs');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>);
        request.onerror = () => reject(request.error ?? new Error('cannot read logs'));
      });
      return rows
        .filter((row) => row['gameId'] === game)
        .sort((a, b) => Number(b['at']) - Number(a['at']))
        .map((row) => ({ message: String(row['message']), detail: row['detail'], level: String(row['level']), at: Number(row['at']) }));
    } finally {
      database.close();
    }
  }, gameId).catch(() => []);
}

// ---------------------------------------------------------------------------
// pixels — "canvas exists" is not "the game ran"
// ---------------------------------------------------------------------------

/**
 * Tight clip: the canvas itself, minus the strip the Home button covers.
 *
 * `stageClip` centres a 68x60 % box on the stage, which is what a coarse
 * "did the picture change at all" check wants. Attributing a *single column* of
 * a 19-column screen to one keypress is not: the box must reach the leftmost
 * columns, so this one follows the canvas and only dodges the overlay button.
 */
export async function gameClip(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const canvas = page.locator('.child-stage canvas').first();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error('the game canvas is not on screen');
  const home = await page.getByTestId('play-home').boundingBox();
  const top = home !== null && home.y + home.height > box.y && home.x < box.x + box.width ? home.y + home.height + 4 : box.y + 2;
  return {
    x: box.x + 2,
    y: Math.min(top, box.y + box.height / 2),
    width: box.width - 4,
    height: Math.max(40, box.y + box.height - 2 - Math.min(top, box.y + box.height / 2)),
  };
}

/** PNG bytes of the tight game area. */
export async function gameAreaTightPng(page: Page): Promise<Buffer> {
  return await page.screenshot({ clip: await gameClip(page), timeout: SHOT_TIMEOUT_MS });
}

/** Clip of the game area, inside the letterbox and clear of the Home button. */
export async function stageClip(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator('.child-stage').boundingBox();
  if (box === null) throw new Error('the game stage is not on screen');
  return {
    x: box.x + box.width * 0.16,
    y: box.y + box.height * 0.2,
    width: box.width * 0.68,
    height: box.height * 0.6,
  };
}

/** PNG bytes of the game area (full colour, for the pngjs diff). */
export async function gameAreaPng(page: Page): Promise<Buffer> {
  return await page.screenshot({ clip: await stageClip(page), timeout: SHOT_TIMEOUT_MS });
}


/**
 * Compare two screenshots of the game area, per pixel *and* per column band.
 *
 * The band split is the part that makes a pixel assertion mean something for
 * this game: Mice Men is a 19-column board and a child's move slides exactly one
 * of them, so a real move lights up one band (measured: 1/19, 2-3 % of pixels)
 * while an intro screen or a difficulty re-roll lights up 17-19 of them. "The
 * picture changed" on its own would pass for either.
 */
export interface BandDiff {
  /** % of pixels that differ by more than `tolerance`. */
  pct: number;
  /** How many of the `bands` vertical bands changed by more than `hotShare` %. */
  hot: number;
  /** Which bands those are, left to right. */
  hotBands: number[];
  /** % of each band that changed, left to right. */
  shares: number[];
  /** Mean brightness of the second picture, 0-255. */
  mean: number;
}

export function bandDiff(pngA: Buffer, pngB: Buffer, options: { bands?: number; tolerance?: number; hotShare?: number } = {}): BandDiff {
  const bands = options.bands ?? 19;
  const tolerance = options.tolerance ?? 14;
  const hotShare = options.hotShare ?? 15;
  const a = PNG.sync.read(pngA);
  const b = PNG.sync.read(pngB);
  expect(a.width, 'both shots of the game area are the same width').toBe(b.width);
  expect(a.height, 'both shots of the game area are the same height').toBe(b.height);
  const hit = new Array<number>(bands).fill(0);
  const total = new Array<number>(bands).fill(0);
  let changed = 0;
  let brightness = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels; i += 1) {
    const o = i * 4;
    brightness += (b.data[o]! + b.data[o + 1]! + b.data[o + 2]!) / 3;
    const delta =
      Math.abs(a.data[o]! - b.data[o]!) +
      Math.abs(a.data[o + 1]! - b.data[o + 1]!) +
      Math.abs(a.data[o + 2]! - b.data[o + 2]!);
    const band = Math.min(bands - 1, Math.floor((((i % a.width) / a.width) * bands)));
    total[band]! += 1;
    if (delta > tolerance) {
      hit[band]! += 1;
      changed += 1;
    }
  }
  const hotBands: number[] = [];
  for (let band = 0; band < bands; band += 1) {
    if ((hit[band]! / total[band]!) * 100 > hotShare) hotBands.push(band);
  }
  return {
    pct: Number((((100 * changed) / pixels)).toFixed(2)),
    hot: hotBands.length,
    hotBands,
    shares: hit.map((h, i) => Number((((h / total[i]!) * 100)).toFixed(1))),
    mean: Number((brightness / pixels).toFixed(1)),
  };
}

/** % of pixels that differ by more than a whisper between two PNGs. */
export function changedPixelsPct(pngA: Buffer, pngB: Buffer, tolerance = 14): number {
  return bandDiff(pngA, pngB, { tolerance }).pct;
}

/** Reduce a PNG to an 8×8 grid of mean colours (coarse on purpose: encoder noise). */
export function pixelsToGrid(png: Buffer): Grid {
  const image = PNG.sync.read(png);
  const size = 8;
  const out: number[] = [];
  for (let gy = 0; gy < size; gy += 1) {
    for (let gx = 0; gx < size; gx += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      const x0 = Math.floor((gx * image.width) / size);
      const x1 = Math.floor(((gx + 1) * image.width) / size);
      const y0 = Math.floor((gy * image.height) / size);
      const y1 = Math.floor(((gy + 1) * image.height) / size);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const o = (y * image.width + x) * 4;
          r += image.data[o]!;
          g += image.data[o + 1]!;
          b += image.data[o + 2]!;
          n += 1;
        }
      }
      if (n === 0) continue;
      out.push(r / n, g / n, b / n);
    }
  }
  return out;
}

/** Mean absolute difference per sampled channel. */
export function gridDistance(a: Grid, b: Grid): number {
  expect(a.length).toBe(b.length);
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += Math.abs(a[i]! - b[i]!);
  return Number((total / a.length).toFixed(2));
}

/** Mean brightness of a grid — 0 means a black (i.e. dead) picture. */
export function gridMean(grid: Grid): number {
  return Number((grid.reduce((sum, value) => sum + value, 0) / grid.length).toFixed(2));
}

/** Game area → grid, in one step (the pair of calls every play test needs). */
export async function gameGrid(page: Page): Promise<Grid> {
  return pixelsToGrid(await gameAreaPng(page));
}

// ---------------------------------------------------------------------------
// misc
// ---------------------------------------------------------------------------

/** Trust the guest with real key events, like a child hammering the keyboard. */
export async function pressKeys(page: Page, keys: string[], betweenMs = 900): Promise<void> {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(betweenMs);
  }
}

/**
 * Tap the picture, the way a child does before typing on a keyboard they cannot
 * quite reach. js-dos only forwards keys to the guest while the canvas has
 * focus, and the runtime focuses it when the emulator starts — which is *before*
 * the tap-catch overlay goes away, so the first player on a fresh install has to
 * touch the screen. Without this, keys vanish: measured as 0 % change forever.
 */
export async function tapCanvas(page: Page): Promise<void> {
  const canvas = page.locator('.child-stage canvas').first();
  await canvas.click({ position: { x: 300, y: 200 }, force: true });
  await page.waitForTimeout(400);
}

/** The page-level errors worth failing on (favicon 404s and the like excluded). */
export function collectPageErrors(page: Page): string[] {
  const lines: string[] = [];
  page.on('pageerror', (error) => lines.push(`[pageerror] ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') lines.push(`[console] ${message.text()}`);
  });
  return lines;
}
