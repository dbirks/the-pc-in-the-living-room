/**
 * e2e: the child is never stuck.
 *
 * The bug this spec exists for (`docs/screenshots/walk/before/02-loading-stuck-no-home.png`):
 * an engine that fails to load left "Getting your game ready…" on screen with a
 * 0 % bar, no Home button and no Trouble screen — no way out except closing the
 * browser. Here that failure is injected on purpose, and the child has to come
 * back out of it.
 *
 * What is injected, and why it is honest:
 *
 *  * The game is our own `dos-counter` fixture, installed through the real parent
 *    flow (no internet needed) and the fault is the js-dos **emulator wasm** — the
 *    task allowed `/vendor/scummvm/scummvm.wasm` *or* the js-dos wasm, and the
 *    DOSBox one keeps this spec offline. The runtime adapters and the ScummVM host
 *    page are another worker's files, so the injection stays in the network layer,
 *    where any runtime's engine can be broken.
 *  * Killing that URL is trickier than it looks, and the reason belongs in the
 *    test: the file is **precached** by the service worker, and Playwright does not
 *    see requests a worker answers from a cache (`e2e/helpers.ts` records the same
 *    finding). Aborting it *before* the worker installs instead rejects workbox'
 *    install event, so no worker ever controls the page — measured while writing
 *    this spec, and not the failure to simulate. So the sabotage is armed the way a
 *    broken cache breaks for real: the entries are deleted out of CacheStorage
 *    (`cache.delete(request)` with the enumerated Request, because workbox keys
 *    entries with `?__WB_REVISION__=…` and `{ ignoreSearch: true }` is not a delete
 *    option), the HTTP cache is cleared over CDP, and only then is the request
 *    aborted or slowed down. Both tests then assert their own route really fired:
 *    a fault that never landed fails the test instead of proving nothing.
 *  * Test one shortens the watchdog through `window.__RL_WATCHDOG_MS`
 *    (`src/child/PlayScreen.tsx`, honoured only when set): 90 s with 45 s of
 *    silence is played as 8 s with 4 s — same code path, same both-clocks rule.
 *    Test two deliberately runs on the production clocks: twelve seconds of
 *    waiting is normal, must stay calm, and pressing Home there is a choice rather
 *    than a failure.
 *  * Orphans are counted three ways. `iframe` is the one the task names, and for
 *    this runtime it is trivially 0 (the vendor bundle contains no iframe); the
 *    honest version here is the adapter's own `<div data-runtime="jsdos">` and its
 *    canvas, plus — over CDP — that no dedicated `worker` target survives, because
 *    js-dos runs DOSBox in a worker thread. All of them are asserted.
 *  * The last step plays the same game *successfully*, which is what proves the
 *    abandoned sessions released the `runtime` Web Lock rather than stranding the
 *    next one on "another game is already open".
 *
 * Two full-viewport screenshots are written to `docs/screenshots/walk/after/`
 * (04: the loading screen with its Home button, 05: the Trouble screen). Those are
 * the design walk's after-shots, produced by the test that fixed the walk, so
 * re-running the spec refreshes them instead of letting them drift.
 */
import { expect, test, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { join } from 'node:path';
import { BASE, approveGame, openProfile, setUpParentPassword, SHOT_TIMEOUT_MS, switchOn, unlockParent, waitInstallDone, type Profile } from './helpers';

const GAME = 'dos-counter';
const PROFILE_BASE = join(process.cwd(), 'profiles', 'child-resilience');
const SHOTS = join(process.cwd(), 'docs', 'screenshots', 'walk', 'after');
/** The emulator binary js-dos needs before it can boot anything. */
const WASM = /vendor\/js-dos\/emulators\/wdosbox\.wasm/;
/** Short watchdog clocks for the fault test: 90 s / 45 s played as 8 s / 4 s. */
/**
 * The start clock must outlast the time it takes the app to even ask for the engine,
 * or the watchdog fires on a slow start and the fault this test injects is never hit.
 * Measured under load (8-core box at load 4–9): the engine request came 1.5–6.4 s after
 * the tap, so the old 8 s left no margin and once fired first ("the injected fault was
 * intercepted", 0). 20 s is three times the worst measured; the silence clock is unchanged.
 */
const WATCHDOG = { startMs: 20_000, silenceMs: 4_000 };
/** How long the slow load in the second test holds the child waiting. */
const SLOW_LOAD_MS = 12_000;

type Sabotage = 'off' | { kind: 'abort' } | { kind: 'delay'; ms: number };
let sabotage: Sabotage = 'off';
/** Requests the route really intercepted while sabotaging: proof the fault landed. */
const killed: string[] = [];
/** When the child tapped, and when each intercepted request arrived (ms since the tap). */
let tappedAt = 0;
const killedAfterTapMs: number[] = [];

/**
 * One worker for the whole file. `fullyParallel: true` in playwright.config.ts otherwise
 * gives each test its own worker, and two workers in one file that shares a user-data-dir
 * and a module-level sabotage switch is a race, not a test — measured: the second worker
 * deleted the profile the first was still installing into. Serial also keeps the two
 * tests in the order they are written, which matters: the second one continues the
 * session the first one left behind.
 */
test.describe.configure({ mode: 'serial', timeout: 420_000 });

let handle: Profile;
let killedBefore = 0;
let context: BrowserContext;
let page: Page;
let cdp: CDPSession;

/**
 * `beforeAll` does not inherit a `test.setTimeout()` from a test body, and the
 * default 30 s hook budget is below the install this hook walks — measured: the
 * first draft timed out with the game already on the shelf.
 */
test.beforeAll(async () => {
  test.setTimeout(420_000); // documented way to widen a beforeAll budget
  // A retry runs this hook again while the failed attempt's Chromium may still be
  // holding its user-data-dir, so every attempt gets its own — and the earlier
  // ones are reclaimed, because ~250 MB of cache per attempt is a lot on a box
  // with 4 GB free.
  const attempt = test.info()?.retry ?? 0;
  const profile = `${PROFILE_BASE}-${attempt}`;
  for (let earlier = 0; earlier < attempt; earlier += 1) {
    rmSync(`${PROFILE_BASE}-${earlier}`, { recursive: true, force: true });
  }
  rmSync(PROFILE_BASE, { recursive: true, force: true });

  handle = await openProfile({ dir: profile }, true);
  context = handle.context;
  page = handle.page;
  cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  page.setDefaultTimeout(60_000);

  await context.route(WASM, (route) => {
    const mode = sabotage; // module-level and mutable: narrow it once
    if (mode === 'off') return route.fallback();
    killed.push(route.request().url().replace(BASE, ''));
    killedAfterTapMs.push(Date.now() - tappedAt);
    if (mode.kind === 'abort') return route.abort('failed');
    return new Promise<void>((resolve) => setTimeout(resolve, mode.ms)).then(() => route.continue());
  });

  await ensureCounterOnShelf(page);
});

test.afterAll(async () => {
  await handle?.close();
});

test('a game whose engine bytes do not arrive goes to Trouble, and Home gets out', async () => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await test.step('the engine wasm cannot be fetched', async () => {
    await setWatchdogHook(page, WATCHDOG);
    // Wait for the cache to actually hold the engine before sabotaging it. The install
    // has finished, but the worker's precache is its own async business, and on the first
    // run after a build — four workers pulling a ~100 MB precache out of one preview
    // server at once — it was measured *not* there yet when this was a single look
    // (`e2e-runs/final2.log`: "the engine was cached at all"). Asserting the precondition
    // by waiting for it is both honest and the stronger check: the fault is only real if
    // there were cached bytes to lose.
    await expect
      .poll(() => engineCacheCount(page), { timeout: 180_000, message: 'the service worker cached the emulator binary we are about to take away' })
      .toBeGreaterThan(0);
    expect((await purgeEngineCache(page)).found, 'the engine was cached at all (a fresh install precaches it)')
      .toBeGreaterThan(0);
    await cdp.send('Network.clearBrowserCache');
  });

  await test.step('the child taps the game', async () => {
    killedBefore = killed.length;
    sabotage = { kind: 'abort' };
    tappedAt = Date.now();
    await page.getByTestId(`shelf-tile-${GAME}`).click();
    await expect(page.getByTestId('play-loading')).toBeVisible({ timeout: 30_000 });
  });

  await test.step('the watchdog lands them on the friendly screen', async () => {
    // 20 s of start plus 4 s of silence, plus the boot around it: well inside a
    // minute, and long enough that a start() which only hesitated would not do.
    await expect(page.getByTestId('trouble-screen')).toBeVisible({ timeout: 90_000 });
    const troubleAfterMs = Date.now() - tappedAt;
    const why = (await readLogRows(page, GAME)).slice(0, 3).map((row) => `${row.message} :: ${String(JSON.stringify(row.detail) ?? "").slice(0, 200)}`);
    test.info().annotations.push({
      type: 'detail',
      description: `engine request intercepted at ${killedAfterTapMs.slice(killedBefore).join(', ') || 'never'} ms after the tap; Trouble at ${troubleAfterMs} ms`,
    });
    expect(
      killed.length,
      `the injected fault was intercepted (otherwise this proves nothing); Trouble came ${troubleAfterMs} ms after the tap, ` +
        `and the app logged: ${why.join(' | ')}`,
    ).toBeGreaterThan(killedBefore);
    const text = (await page.getByTestId('trouble-screen').textContent()) ?? '';
    expect(text).toContain('Uh-oh! This game needs a grown-up.');
    // Same trap one screen later: the one big button a stuck child must find has
    // to be the blue pill, not white text on a white pill.
    const homeBox = await page.getByTestId('trouble-home').boundingBox();
    expect(homeBox).not.toBeNull();
    const pill = await pixelAt(page, homeBox!.x + 12, homeBox!.y + homeBox!.height / 2);
    test.info().annotations.push({ type: 'detail', description: `Trouble Home pixel ${pill.join(',')}` });
    expect(pill[2]!, `the Trouble Home button is still painted blue (${pill.join(',')})`).toBeGreaterThan(pill[0]! + 40);
    expect(text, 'no error codes, no "failed", nothing scary').not.toMatch(/error|fail|wasm|exception|404|abort|timeout/i);
    await shot(page, '05-trouble.png', true);
  });

  await test.step('the reason went to the grown-up log, not to the child', async () => {
    const rows = await readLogRows(page, GAME);
    expect(rows.length, 'the parent has something to read').toBeGreaterThan(0);
    expect(rows[0]!.level).toBe('error');
    expect(rows[0]!.message, 'every play failure is logged as one').toMatch(/^Play: /);
    expect(String(rows[0]!.detail).length, 'with a detail a grown-up can act on').toBeGreaterThan(0);
    test.info().annotations.push({
      type: 'detail',
      description: `diagnostics row: ${rows[0]!.message} :: ${JSON.stringify(rows[0]!.detail).slice(0, 300)}`,
    });
  });

  await test.step('Home on the Trouble screen goes back to the shelf', async () => {
    await page.getByTestId('trouble-home').click();
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
    await expectNoOrphans(page);
  });

  sabotage = 'off';
  await test.step('the crash did not take the page down with it', async () => {
    // js-dos complaining about a wasm it could not fetch is the point of the test;
    // an uncaught exception in our own code is not.
    const ours = pageErrors.filter((line) => !/wdosbox|js-dos|dosbox|Failed to fetch|TypeError|Load failed/i.test(line));
    expect(ours, `uncaught errors: ${ours.join(' | ')}`).toHaveLength(0);
  });
});

test('Home is on the slow loading screen, and one tap leaves for good', async () => {
  await test.step('the game takes a long time to come up', async () => {
    // Production watchdog: twelve seconds of waiting is normal and must stay calm.
    //
    // A fresh document first, on purpose: the previous test's failed js-dos
    // instance still lives in this page's window, and a second `Dos()` in the same
    // document does not ask for the emulator binary again (measured), which would
    // leave this test no request to slow down. Reopening the app is also what a
    // child who gave up and came back does.
    await page.goto(`${BASE}/`);
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
    await setWatchdogHook(page, undefined);
    await purgeEngineCache(page);
    await cdp.send('Network.clearBrowserCache');
    killedBefore = killed.length;
    sabotage = { kind: 'delay', ms: SLOW_LOAD_MS };
    await page.getByTestId(`shelf-tile-${GAME}`).click();
    await expect(page.getByTestId('play-loading')).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => killed.length - killedBefore, { timeout: 20_000, message: 'the slow request was the injected one' })
      .toBeGreaterThan(0);
  });

  await test.step('the round Home button is there, top-left, 88 px', async () => {
    const home = page.getByTestId('loading-home');
    await expect(home).toBeVisible();
    const box = await home.boundingBox();
    expect(box, 'the loading Home button is laid out').not.toBeNull();
    expect(box!.width, 'the same 88 px touch target as everywhere else').toBe(88);
    expect(box!.height).toBe(88);
    expect(box!.x, 'top-left: the one place a child learns').toBeLessThan(60);
    expect(box!.y).toBeLessThan(60);
    await expect(page.getByTestId('play-home'), 'still loading: there is no game yet').toHaveCount(0);
    await expect(page.getByTestId('trouble-screen')).toHaveCount(0);

    // A button a child cannot see is not a way out, so this samples pixels and
    // not just the layout box: the disc, left of the house icon. Found by the
    // first version of this check — js-dos' own reset stylesheet (injected when a
    // DOS game starts) flattens `[type=button]` backgrounds, and the round Home
    // button went out as a house floating on the dark overlay with no disc at all.
    const swatch = await pixelAt(page, box!.x + 10, box!.y + box!.height / 2);
    test.info().annotations.push({
      type: 'detail',
      description: `loading Home paint: ${await describeHomeButton(page)}; disc pixel ${swatch.join(',')}`,
    });
    expect(swatch.reduce((sum, c) => sum + c, 0), 'the round button is drawn as a white disc, not just laid out').toBeGreaterThan(600);
    await shot(page, '04-loading-home.png', true);
  });

  await test.step('ten taps, one navigation, no orphan left behind', async () => {
    const home = page.getByTestId('loading-home');
    for (let tap = 0; tap < 10; tap += 1) await home.click({ timeout: 5_000 }).catch(() => undefined);
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 15_000 });
    await expectNoOrphans(page);
    await expect(page.getByTestId('trouble-screen'), 'leaving on purpose is not a problem').toHaveCount(0);
  });

  await test.step('the load that finished after the child left stays gone', async () => {
    // Past the delayed fetch: the runtime would have booted by now, and a session
    // that came back on its own would show its own Home button.
    await page.waitForTimeout(SLOW_LOAD_MS + 5_000);
    await expect(page.getByTestId('child-home')).toBeVisible();
    await expect(page.getByTestId('play-screen')).toHaveCount(0);
    await expectNoOrphans(page);
  });

  await test.step('and with the fault gone, the same game still plays', async () => {
    // The abandoned sessions must have released the 'runtime' Web Lock, or this
    // tap lands on "another game is already open in another window".
    sabotage = 'off';
    await page.getByTestId(`shelf-tile-${GAME}`).click();
    // The previous test's Home saved: "Keep going" is the child's next tap.
    await page.getByTestId('ready-keep-going').click({ timeout: 8_000 }).catch(() => undefined);
    await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
    await expect(page.locator('.child-stage canvas').first()).toBeVisible();
    await page.getByTestId('play-home').click();
    await page.getByTestId('done-home').click();
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 90_000 });
    await expectNoOrphans(page);
  });
});

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

/**
 * The one game this spec needs, on the shelf: parent password → Add games →
 * Install → approve. Tolerant of a profile that already has it, because a retry
 * runs `beforeAll` again.
 */
async function ensureCounterOnShelf(target: Page): Promise<void> {
  await target.goto(`${BASE}/`);
  await expect(target.getByTestId('child-home')).toBeVisible({ timeout: 60_000 });
  if (await target.getByTestId(`shelf-tile-${GAME}`).isVisible().catch(() => false)) return;

  const firstRun = await target.waitForURL('**/setup', { timeout: 10_000 }).then(() => true).catch(() => false);
  if (firstRun) {
    await setUpParentPassword(target); // helpers: /setup, and the same password unlockParent uses
  } else {
    await unlockParent(target);
  }
  await installRecommendedGame(target, GAME, 'Counter Test');
  await approveGame(target, GAME);
  await target.goto(`${BASE}/`);
  await expect(target.getByTestId(`shelf-tile-${GAME}`)).toBeVisible({ timeout: 30_000 });
}

async function installRecommendedGame(target: Page, recipeId: string, title: string): Promise<void> {
  // The counter is a `testOnly` recipe (handoff note 1), so it is not on Add games:
  // its card sits on Diagnostics › Test games with the same `add-recommended-*` ids.
  await target.goto(`${BASE}/admin/diagnostics`);
  const card = target.getByTestId(`add-recommended-${recipeId}`);
  await expect(card).toBeVisible();
  await expect(card).toContainText(title);
  await target.getByTestId(`add-recommended-install-${recipeId}`).click();
  await target.waitForURL(`**/admin/install/${recipeId}`, { timeout: 30_000 });
  await waitInstallDone(target, title, 240_000);
  await switchOn(target, 'install-approved');
}

/** One pixel of the page, as the compositor drew it. */
async function pixelAt(target: Page, x: number, y: number): Promise<number[]> {
  const png = PNG.sync.read(
    await target.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 }, timeout: SHOT_TIMEOUT_MS }),
  );
  return [png.data[0]!, png.data[1]!, png.data[2]!];
}

/** What the browser makes of the loading Home button, for a failure report. */
async function describeHomeButton(target: Page): Promise<string> {
  return await target.evaluate(() => {
    const b = document.querySelector('[data-testid="loading-home"]');
    if (!b) return '(no such element)';
    const cs = getComputedStyle(b);
    return `class=${b.className} parent=${b.parentElement?.className} background=${cs.backgroundColor} opacity=${cs.opacity} z=${cs.zIndex}`;
  }).catch((err: unknown) => String(err));
}

/**
 * The watchdog reads `window.__RL_WATCHDOG_MS` once per launch, so it is set on the
 * live document (the app is an SPA: a route change is not a new document, so an
 * init script would not re-run). `undefined` puts the production 90 s / 45 s back.
 */
async function setWatchdogHook(target: Page, value: { startMs: number; silenceMs: number } | undefined): Promise<void> {
  await target.evaluate((hook) => {
    Object.defineProperty(window, '__RL_WATCHDOG_MS', { value: hook, configurable: true, writable: true });
  }, value);
}

/** How many cached copies of the engine the worker holds right now (read-only: no deleting). */
async function engineCacheCount(target: Page): Promise<number> {
  return await target.evaluate(async () => {
    const wanted = ['/vendor/js-dos/emulators/wdosbox.wasm', '/vendor/js-dos/emulators/wdosbox.js'];
    let found = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (wanted.some((path) => request.url.includes(path))) found += 1;
      }
    }
    return found;
  }).catch(() => 0);
}

/**
 * Delete every cached copy of the js-dos engine, so the play-time fetch is a real
 * network request the route can kill. Pairs with `Network.clearBrowserCache`:
 * without both, the service worker (or Chromium's HTTP cache) answers and the
 * injection does nothing at all — which is how the first draft of this test passed
 * while proving nothing.
 */
async function purgeEngineCache(target: Page): Promise<{ found: number; deleted: number }> {
  const purged = await target.evaluate(async () => {
    const wanted = ['/vendor/js-dos/emulators/wdosbox.wasm', '/vendor/js-dos/emulators/wdosbox.js'];
    const requests: Request[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        if (wanted.some((path) => request.url.includes(path))) requests.push(request);
      }
    }
    let deleted = 0;
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of requests) if (await cache.delete(request)) deleted += 1;
    }
    return { found: requests.length, deleted };
  });
  test.info().annotations.push({
    type: 'detail',
    description: `engine cache purge: found ${purged.found}, deleted ${purged.deleted}`,
  });
  return purged;
}

/** Nothing of the game may survive the child leaving: not a frame, not a worker. */
async function expectNoOrphans(target: Page): Promise<void> {
  await expect(target.locator('iframe'), 'no orphaned iframe').toHaveCount(0);
  await expect(target.locator('canvas'), 'no orphaned emulator canvas').toHaveCount(0);
  await expect(target.locator('[data-runtime="jsdos"]'), 'no orphaned js-dos host element').toHaveCount(0);
  await expect.poll(workerTargets, { timeout: 20_000, message: 'no orphaned emulator worker' }).toBe(0);
}

/** Dedicated workers of this browser (the service worker reports as another type). */
async function workerTargets(): Promise<number> {
  const { targetInfos } = await cdp.send('Target.getTargets');
  return targetInfos.filter((info) => info.type === 'worker').length;
}

/** Rows of `db.logs` for one game, newest first: the parent's Diagnostics screen. */
async function readLogRows(
  target: Page,
  gameId: string,
): Promise<Array<{ message: string; detail: unknown; level: string; at: number }>> {
  return await target.evaluate(async (game) => {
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

/**
 * Full-viewport screenshot (never a thin element shot). `toWalk` also writes it to
 * docs/screenshots/walk/after/, where the design walk keeps its evidence.
 */
async function shot(target: Page, name: string, toWalk = false): Promise<void> {
  const body = await target.screenshot({ timeout: SHOT_TIMEOUT_MS });
  await test.info().attach(name, { body, contentType: 'image/png' });
  if (toWalk) {
    mkdirSync(SHOTS, { recursive: true });
    writeFileSync(join(SHOTS, name), body);
  }
}
