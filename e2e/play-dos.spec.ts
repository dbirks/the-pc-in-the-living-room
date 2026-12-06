/**
 * e2e: install the Counter Test fixture and actually play it.
 *
 * The pipeline under test: parent password → Add games → Install (the zip comes
 * from our own origin at /fixtures/dos-counter.zip, is sha1-verified, and is
 * packed into a .jsdos bundle by src/runtime/jsdos-builder.ts) → approve →
 * shelf tile → play → keyboard into the guest → Home (which saves) → shelf →
 * "Keep going" → the *same* screen.
 *
 * Two things about this spec are deliberate:
 *
 *  * It drives its own **persistent context on disk** (`profiles/play-dos`,
 *    gitignored) instead of the `page` fixture. Playwright's throwaway profile
 *    lives under $TMPDIR, and on this machine /tmp is a tmpfs whose cache quota
 *    rejects the 34 MB ScummVM wasm in the precache — `Cache.put()` fails, the
 *    install event rejects and the worker never controls the page, so js-dos
 *    has no /opfs/ URL to load from. A profile on real disk is also what the
 *    product gets on a living-room machine, and it lets the test reopen the
 *    browser if we ever want the full restart proof.
 *  * Assertions are pixel-based: "a canvas exists" is not "the game ran".
 *    fixtures/dos-counter/ paints its counter as five block digits and tints
 *    the background with `counter & 15`, so the screenshot of the game area
 *    *is* the state. Screenshots are decoded in the page (createImageBitmap +
 *    OffscreenCanvas) and reduced to an 8×8 grid of mean colours — comparing
 *    raw PNG bytes would flag encoder noise, comparing a coarse grid does not.
 *
 * Escape is checked too: it must open the menu rather than reach the guest
 * (PlayScreen listens on window in the capture phase, js-dos in the bubble
 * phase), because the fixture quits the moment the guest sees an ESC.
 */
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const PASSWORD = 'sunflower-lantern';
const GAME = 'dos-counter';
const PROFILE = join(process.cwd(), 'profiles', 'play-dos');
const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4173';

type Grid = number[]; // 8×8×3 mean colours

let context: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  page = context.pages()[0] ?? (await context.newPage());
});

test.afterAll(async () => {
  await context?.close();
});

test('play a DOS game end to end: install, play, save, keep going', async () => {
  // A first install downloads, packs and then boots a real emulator.
  test.setTimeout(420_000);
  const trace: string[] = [];
  page.on('console', (message) => trace.push(`[${message.type()}] ${message.text()}`));
  page.on('pageerror', (error) => trace.push(`[pageerror] ${error.message}`));

  await setUpParentPassword(page);
  await installRecommendedGame(page, GAME, 'Counter Test');
  await approveOnShelf(page, GAME);

  // ---------------------------------------------------------------- play one
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
  await expect(page.locator('.child-stage canvas').first()).toBeVisible();
  await page.waitForTimeout(2500); // first frames + the guest's own boot

  const before = await gameGrid(page);
  await attach(page, '01-fresh-game.png');
  expect(mean(before), 'the fresh game paints something, not a blank box').toBeGreaterThan(8);

  for (let press = 0; press < 3; press += 1) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(800);
  }
  const afterThree = await gameGrid(page);
  await attach(page, '02-after-three-spaces.png');
  expect(gridDistance(before, afterThree), 'three spaces changed the screen').toBeGreaterThan(12);

  // Escape opens the menu instead of quitting the guest program.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 5_000 });
  await attach(page, '03-escape-opened-the-menu.png');
  await page.getByTestId('done-keep-playing').click();
  await page.waitForTimeout(600);

  // ------------------------------------------------------------- Home saves
  await page.getByTestId('play-home').click();
  await expect(page.getByTestId('done-home')).toBeVisible();
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible();

  // ------------------------------------------------------------- keep going
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await expect(page.getByTestId('get-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('ready-keep-going').click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
  await page.waitForTimeout(2500);

  const restored = await gameGrid(page);
  await attach(page, '04-keep-going.png');
  expect(gridDistance(restored, afterThree), 'after "Keep going" the counter still shows 3').toBeLessThan(9);
  expect(gridDistance(restored, before), 'and it is still the changed screen, not a fresh one').toBeGreaterThan(12);

  await page.getByTestId('play-home').click();
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible();

  await attach(page, '05-back-on-shelf.png');
  const errors = trace.filter((line) => line.startsWith('[error]') || line.startsWith('[pageerror]'));
  expect(errors, `page errors during play: ${errors.join(' | ')}`).toHaveLength(0);
});

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

/** First visit lands on /setup; a password there also unlocks the admin. */
async function setUpParentPassword(target: Page): Promise<void> {
  await target.goto(BASE + '/');
  await target.waitForURL('**/setup');
  if (await target.getByTestId('setup-start').isVisible().catch(() => false)) {
    await target.getByTestId('setup-start').click();
  }
  await target.getByTestId('setup-password').fill(PASSWORD);
  await target.getByTestId('setup-password2').fill(PASSWORD);
  await target.getByTestId('setup-submit').click();
  await target.waitForURL('**/admin/add', { timeout: 30_000 });
}

async function installRecommendedGame(target: Page, recipeId: string, title: string): Promise<void> {
  const card = target.getByTestId(`add-recommended-${recipeId}`);
  await expect(card).toBeVisible();
  await expect(card).toContainText(title);
  await target.getByTestId(`add-recommended-install-${recipeId}`).click();
  await target.waitForURL(`**/admin/install/${recipeId}`, { timeout: 30_000 });
  await expect(target.getByTestId('install-state')).toHaveText('done', { timeout: 180_000 });
  await switchOn(target, 'install-approved');
}

async function approveOnShelf(target: Page, gameId: string): Promise<void> {
  await target.goto(`${BASE}/admin/library`);
  await expect(target.getByTestId(`library-row-${gameId}`)).toBeVisible({ timeout: 30_000 });
  await switchOn(target, `library-approve-${gameId}`);
  await target.goto(`${BASE}/`);
  await expect(target.getByTestId(`shelf-tile-${gameId}`)).toBeVisible({ timeout: 30_000 });
}

/**
 * Both approval switches are controlled inputs backed by a Dexie live query, so
 * the DOM only follows after the round-trip; `check()` insists the state flips
 * inside the click and gives up.
 */
async function switchOn(target: Page, testId: string): Promise<void> {
  const box = target.getByTestId(testId);
  await expect(box).toBeVisible();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await box.isChecked()) return;
    await box.click();
    await expect(box).toBeChecked({ timeout: 5_000 }).catch(() => undefined);
  }
  expect(await box.isChecked(), `${testId} never turned on`).toBe(true);
}

// ---------------------------------------------------------------------------
// pixels
// ---------------------------------------------------------------------------

/** Clip inside the letterbox and clear of the Home button. */
async function stageClip(target: Page) {
  const box = await target.locator('.child-stage').boundingBox();
  if (box === null) throw new Error('the game stage is not on screen');
  return {
    x: box.x + box.width * 0.16,
    y: box.y + box.height * 0.2,
    width: box.width * 0.68,
    height: box.height * 0.6,
  };
}

async function gameGrid(target: Page): Promise<Grid> {
  const shot = await target.screenshot({ clip: await stageClip(target) });
  return await target.evaluate(pixelsGrid, toBase64(shot));
}

/** Runs in the page: PNG bytes → ImageBitmap → 8×8 grid of mean colours. */
async function pixelsGrid(b64: string): Promise<Grid> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const size = 8;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context in the page');
  context.drawImage(bitmap, 0, 0, size, size);
  const data = context.getImageData(0, 0, size, size).data;
  bitmap.close();
  return Array.from(data).filter((_, index) => index % 4 !== 3);
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function mean(grid: Grid): number {
  return grid.reduce((sum, value) => sum + value, 0) / grid.length;
}

/** Mean absolute difference per sampled channel. */
function gridDistance(a: Grid, b: Grid): number {
  expect(a.length).toBe(b.length);
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += Math.abs(a[i]! - b[i]!);
  return total / a.length;
}

async function attach(target: Page, name: string): Promise<void> {
  // Full viewport, per the project rules.
  await test.info().attach(name, { body: await target.screenshot(), contentType: 'image/png' });
}
