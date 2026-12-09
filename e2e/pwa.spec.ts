/**
 * e2e: the PWA promise, end to end.
 *
 *  1. Chromium finds the app installable (`Page.getInstallabilityErrors` is empty).
 *  2. One online session (parent password, DOS fixture + ScummVM demo installed,
 *     worker active, caches warm) survives a full browser shutdown.
 *  3. The relaunch is offline (`context.setOffline(true)` — Chromium blocks
 *     localhost too — plus a route that aborts anything not this origin): the
 *     shelf paints from the service worker, Counter Test plays and its picture
 *     reacts to Space, and the ScummVM engine boots the demo. Every byte of
 *     engine code (scummvm.wasm, libscumm.so, the *.dat files — the set
 *     docs/adr/0008 knew gap 3 was missing) answers with `transferSize === 0`.
 *  4. An update that arrives while a game is on screen waits: the page is not
 *     reloaded and `registration.waiting` appears; only a deliberate
 *     `SKIP_WAITING` (what the app does from a non-play screen) activates it.
 *
 * Why one serial file with one profile: the point is the *sequence* — online →
 * close the browser → offline — and a throwaway context cannot show it. The
 * profile lives under `profiles/` (gitignored) on real disk, not tmpfs (see
 * docs/testing.md: tmpfs quota kills the caches). The ScummVM demo install
 * reaches downloads.scummvm.org through the relay, hence the `@network` tag.
 *
 * Docs relied on:
 *   https://playwright.dev/docs/api/class-response#response-from-service-worker
 *   https://chromedevtools.github.io/devtools-protocol/tot/Page/#method-getInstallabilityErrors
 *   https://vite-pwa-org.netlify.app/guide/ (injectManifest + a waiting worker)
 */
import { expect, test, type Page } from '@playwright/test';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BASE,
  approveGame,
  attachShot,
  changedPixelsPct,
  gameAreaPng,
  openProfile,
  resourceTransfers,
  setUpParentPassword,
  SHOT_TIMEOUT_MS,
  tapCanvas,
  waitInstallDone,
  type Profile,
} from './helpers';

const DOS_GAME = 'dos-counter';
const SCS_GAME = 'putt-putt-moon-demo';
const PROFILE = join(process.cwd(), 'profiles', 'pwa');
const SW_FILE = join(process.cwd(), 'dist', 'sw.js');
/** Everything src/sw.ts ENGINE_WARM caches; the offline leg asserts each one. */
const ENGINE_URLS = [
  '/vendor/scummvm/scummvm.js',
  '/vendor/scummvm/scummvm.wasm',
  '/vendor/scummvm/data/plugins/libscumm.so',
  '/vendor/scummvm/data/access.dat',
  '/vendor/scummvm/data/encoding.dat',
  '/vendor/scummvm/data/fonts-imgui.dat',
  '/vendor/scummvm/data/gui-icons.dat',
  '/vendor/scummvm/data/shaders.dat',
];
/** The shell pieces the offline boot needs, hashed asset covered by /assets/. */
const SHELL_URLS = [
  '/index.html',
  '/manifest.webmanifest',
  '/registerSW.js',
  '/scummvm-host.html',
  '/scummvm-host.js',
  '/vendor/js-dos/js-dos.js',
  '/vendor/js-dos/emulators/wdosbox.wasm',
];

test.describe.configure({ mode: 'serial' });

let profile: Profile;

test.beforeAll(async () => {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
});

test.afterAll(async () => {
  await profile?.close().catch(() => undefined);
});

// ---------------------------------------------------------------------------
// 1 · the online session: installability, installs, warm caches
// ---------------------------------------------------------------------------

// eslint-disable-next-line no-empty-pattern
test('online: installable, games installed, worker active, caches warm @network', async ({}, testInfo) => {
  test.setTimeout(600_000);
  profile = await openProfile({ dir: PROFILE });
  const page = profile.page;

  await setUpParentPassword(page);
  await installRecipe(page, DOS_GAME, 'Counter Test');
  await approveGame(page, DOS_GAME);
  await installRecipe(page, SCS_GAME, 'Putt-Putt Moon');
  await approveGame(page, SCS_GAME);
  await page.goto(`${BASE}/`);
  await expect(page.getByTestId(`shelf-tile-${DOS_GAME}`)).toBeVisible();

  // The worker must *control* the page, and both caches must be complete. The
  // precache fills during the first load; the engine warm-up runs inside the
  // worker's install event (src/sw.ts), so a reload is only needed to let a
  // worker installed during this visit take control.
  const state = await settleCaches(page);
  expect(state.controlled, 'the service worker controls the page').toBe(true);
  expect(state.missing, 'every offline-critical URL is in a Cache').toEqual([]);
  // The Cache API drops content-length headers, so the size comes from bodies.
  const engineBytes = await page.evaluate(engineCacheSize, ENGINE_URLS);
  expect(engineBytes, 'the engine warm cache holds ~68 MB of bodies').toBeGreaterThan(60_000_000);

  // Chromium's own verdict, not ours: DevTools → Application → Manifest.
  const session = await profile.context.newCDPSession(page);
  await session.send('Page.enable');
  const report = (await session.send('Page.getInstallabilityErrors')) as {
    errors?: Array<{ errorId?: string; message?: string }>;
  };
  expect(
    (report.errors ?? []).map((error) => error.errorId ?? error.message ?? JSON.stringify(error)),
    'Chromium reports no installability errors',
  ).toEqual([]);

  await attachShot(page, testInfo, '01-shelf-online.png');
});

// ---------------------------------------------------------------------------
// 2 · close the browser, relaunch offline
// ---------------------------------------------------------------------------

// eslint-disable-next-line no-empty-pattern
test('offline: cold boot, DOS fixture plays, ScummVM engine boots @network', async ({}, testInfo) => {
  test.setTimeout(600_000);
  // A real shutdown: the online context is closed, a *new* context on the same
  // profile comes back with offline set before a single request is made.
  await profile.close();
  profile = await openProfile({ dir: PROFILE, offline: true, blockExternal: true });
  const page = profile.page;

  const response = await page.goto(`${BASE}/`);
  expect(response, 'the shelf navigation happened').not.toBeNull();
  expect(response!.fromServiceWorker(), 'the document itself came from the service worker').toBe(true);
  await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => navigator.onLine), 'the browser believes it is offline').toBe(false);
  await expect(page.getByTestId(`shelf-tile-${DOS_GAME}`)).toBeVisible();
  await expect(page.getByTestId(`shelf-tile-${SCS_GAME}`)).toBeVisible();
  await attachShot(page, testInfo, '02-shelf-offline.png');

  // Nothing left the box for the shell: every recorded transfer is 0 bytes.
  const leaked = (await resourceTransfers(page)).filter((r) => r.url.startsWith('/') && r.transferSize > 0);
  expect(leaked, 'no same-origin resource crossed the wire').toEqual([]);

  // ---------------------------------------------------- play the DOS fixture
  await page.getByTestId(`shelf-tile-${DOS_GAME}`).click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
  await page.waitForTimeout(2500); // guest boot + first paint
  await attachShot(page, testInfo, '03-dos-offline-booted.png');
  await tapCanvas(page);
  const before = await gameAreaPng(page);
  for (let press = 0; press < 3; press += 1) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(800);
  }
  const after = await gameAreaPng(page);
  expect(changedPixelsPct(before, after), 'three presses of Space moved the picture offline').toBeGreaterThan(1.5);
  await attachShot(page, testInfo, '04-dos-offline-after-input.png');
  await page.getByTestId('play-home').click();
  await expect(page.getByTestId('done-home')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });

  // ------------------------------------- engine assets answer from the cache
  for (const entry of await fetchHeadsOffline(page, ENGINE_URLS)) {
    expect(entry.status, `${entry.url} answered 200 offline`).toBe(200);
    expect(entry.transferSize, `${entry.url} did not cross the wire`).toBe(0);
    expect(entry.byteSize, `${entry.url} carried its full body`).toBeGreaterThan(10_000);
  }

  // ------------------------------------------------- boot the ScummVM engine
  await page.getByTestId(`shelf-tile-${SCS_GAME}`).click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 300_000 });
  await attachShot(page, testInfo, '05-scummvm-offline-booted.png');
  const frame = await page.screenshot({ timeout: SHOT_TIMEOUT_MS });
  expect(frame.length, 'the offline ScummVM stage has pixels').toBeGreaterThan(1000);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible();

  expect(profile.externalAttempts, `nothing tried to leave the box: ${profile.externalAttempts.join(', ')}`).toEqual([]);
});

// ---------------------------------------------------------------------------
// 3 · an update while a child is playing must wait
// ---------------------------------------------------------------------------

test('update: a new worker waits while /play is open @network', async () => {
  test.setTimeout(420_000);
  await profile.close();
  profile = await openProfile({ dir: PROFILE }); // online again
  const profile2 = profile;
  const page2 = profile2.page;
  await page2.goto(`${BASE}/`);
  await expect(page2.getByTestId(`shelf-tile-${DOS_GAME}`)).toBeVisible({ timeout: 30_000 });
  // The child's real flow: shelf → tap → Get Ready → Keep going. Note the
  // document URL the worker sees through clients.matchAll stays `/` (measured,
  // docs/adr/0013) — which is why src/App must report routes and why this
  // test reports one too (the message handler lives in src/sw.ts).
  await page2.getByTestId(`shelf-tile-${DOS_GAME}`).click();
  await expect(page2.getByTestId('get-ready')).toBeVisible({ timeout: 30_000 });
  await page2.getByTestId('ready-keep-going').click();
  await expect(page2.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
  await page2.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: 'ROUTE', url: location.href });
  });
  await expect
    .poll(
      async () =>
        page2.evaluate(async () => (await (await caches.open('rl-window-state')).keys()).length),
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(1);

  // Ship a modified worker. The bytes come from the built dist/ (the running
  // preview server reads the file per request), and a comment is appended —
  // Chromium compares the fetched bytes, so this is a real update.
  const original = readFileSync(SW_FILE, 'utf8');
  try {
    appendFileSync(SW_FILE, '\n//# pwa-e2-probe=1\n');
    await page2.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    const waiting = await waitFor(page2, () =>
      page2.evaluate(() =>
        navigator.serviceWorker.getRegistration().then((r) => (r?.waiting ? `${r.waiting.state}` : null)),
      ),
    90_000, 'registration.waiting to appear');
    // A worker parked in registration.waiting reports state "installed" — the
    // registration is what is "waiting", the ServiceWorker state enum stops at
    // installed (verified with a probe against this exact build).
    expect(waiting, 'the new worker is installed and *waiting*').toBe('installed');

    // …and the child never felt it: no reload, the canvas is still up.
    await expect(page2.getByTestId('play-home')).toBeVisible();
    await expect(page2.locator('.child-stage canvas').first()).toBeVisible();

    // The app's own way out: ask politely, then it takes hold.
    await page2.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    });
    const activated = await waitFor(page2, () =>
      page2.evaluate(() =>
        navigator.serviceWorker
          .getRegistration()
          .then((r) => (r && !r.waiting && r.active?.state === 'activated' ? true : null)),
      ),
    60_000, 'the waiting worker to activate after SKIP_WAITING');
    expect(activated).toBe(true);
  } finally {
    writeFileSync(SW_FILE, original);
  }
});

// ---------------------------------------------------------------------------
// spec-local helpers
// ---------------------------------------------------------------------------

const INSTALL_TIMEOUT = 300_000;

/**
 * Diagnostics › Test games → install the recipe (our DOS fixture or the ScummVM
 * demo) → done. Both are `testOnly` recipes (handoff note 1), so Add games hides
 * them; the cards keep the `add-recommended-*` ids and live here instead.
 */
async function installRecipe(page: Page, recipeId: string, title: string): Promise<void> {
  await page.goto(`${BASE}/admin/diagnostics`);
  const card = page.getByTestId(`add-recommended-${recipeId}`);
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText(title);
  await page.getByTestId(`add-recommended-install-${recipeId}`).click();
  await page.waitForURL(`**/admin/install/${recipeId}`, { timeout: 30_000 });
  await waitInstallDone(page, title, INSTALL_TIMEOUT);
}

interface CacheState {
  controlled: boolean;
  missing: string[];
  engineBytes: number;
}

/**
 * Poll until the worker controls the page and every offline-critical URL is in
 * some Cache (precache + src/sw.ts's `rl-engine-v1`). One reload is allowed —
 * a worker installed during this visit only takes control of the next
 * document — and the engine warm-up (68 MB from the local server) is async.
 */
async function settleCaches(page: Page): Promise<CacheState> {
  const wanted = { shell: SHELL_URLS, engine: ENGINE_URLS, engineCache: 'rl-engine-v1' };
  const deadline = Date.now() + 180_000;
  let reloaded = false;
  let last: CacheState = { controlled: false, missing: wanted.shell.concat(wanted.engine), engineBytes: 0 };
  for (;;) {
    last = await page
      .evaluate(cacheProbe, wanted)
      .catch((error: unknown) => ({ ...last, missing: [`probe failed: ${String(error)}`] }));
    if (last.controlled && last.missing.length === 0) return last;
    if (Date.now() > deadline) return last;
    if (!last.controlled && !reloaded) {
      reloaded = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    await page.waitForTimeout(1000);
  }
}

/** Runs in the page: control state, missing URLs, and the engine cache size. */
async function cacheProbe(input: {
  shell: string[];
  engine: string[];
  engineCache: string;
}): Promise<CacheState> {
  const controlled = navigator.serviceWorker?.controller ?? null;
  const missing: string[] = [];
  let engineBytes = 0;
  const names = await caches.keys();
  const cachesWithPath = async (path: string): Promise<boolean> => {
    const url = new URL(path, location.origin).toString();
    for (const name of names) {
      if ((await (await caches.open(name)).match(url, { ignoreSearch: true })) !== undefined) return true;
    }
    return false;
  };
  for (const path of input.shell) {
    if (!(await cachesWithPath(path))) missing.push(path);
  }
  // The JS bundle itself is content-hashed: find it through the precache keys.
  const precacheName = names.find((name) => name.includes('precache'));
  if (precacheName !== undefined) {
    const keys = await (await caches.open(precacheName)).keys();
    if (!keys.some((key) => new URL(key.url).pathname.startsWith('/assets/'))) missing.push('/assets/<hash>.js');
  } else {
    missing.push('(no precache cache)');
  }
  const engine = await caches.open(input.engineCache);
  for (const path of input.engine) {
    const hit = await engine.match(new URL(path, location.origin).toString());
    if (hit === undefined) missing.push(path);
    else engineBytes += Number(hit.headers.get('content-length') ?? 0);
  }
  return { controlled: controlled !== null, missing, engineBytes };
}

/** Runs in the page: total body bytes of the engine cache (blobs, not headers). */
async function engineCacheSize(paths: string[]): Promise<number> {
  const cache = await caches.open('rl-engine-v1');
  let total = 0;
  for (const path of paths) {
    const hit = await cache.match(new URL(path, location.origin).toString());
    if (hit === undefined) continue;
    total += (await hit.blob()).size;
  }
  return total;
}

/** In-page fetches: status, transferSize and body size (bodies stay in-page). */
async function fetchHeadsOffline(page: Page, paths: string[]): Promise<Array<{ url: string; status: number; transferSize: number; byteSize: number }>> {
  return await page.evaluate(async (targets) => {
    const out: Array<{ url: string; status: number; transferSize: number; byteSize: number }> = [];
    for (const target of targets) {
      const response = await fetch(target);
      // Read the body to the end — a cancelled body records no resource-timing
      // entry, and the byte count is itself part of the evidence.
      const byteSize = (await response.arrayBuffer()).byteLength;
      const entry = performance
        .getEntriesByName(new URL(target, location.origin).toString(), 'resource')
        .pop() as PerformanceResourceTiming | undefined;
      out.push({ url: target, status: response.status, transferSize: entry?.transferSize ?? -1, byteSize });
    }
    return out;
  }, paths);
}

/** Poll an in-page probe until it answers truthy, or give up loudly. */
async function waitFor<T>(page: Page, probe: () => Promise<T | null>, timeoutMs: number, what: string): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await page.waitForTimeout(500);
  }
}
