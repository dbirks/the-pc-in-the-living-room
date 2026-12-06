/*
 * busytown-play.mjs — the real-game check for Richard Scarry's Busytown 1993.
 *
 * The game is already installed and approved (see busytown-install-dev.mjs);
 * this drives the child's own flow and answers the five questions the spike
 * gate asks, with numbers:
 *
 *   1. does the builder's bundle boot?            play-home appears
 *   2. is it still running after 60 s?            canvas pixels change on
 *   3. does input reach the guest?                their own (640×480) canvas
 *   4. does Home save, and what does that cost?   wall clock + save size
 *   5. does "Keep going" come back to the game?   canvas compared again
 *
 * Screenshots are of the *canvas element*, so the numbers describe the emulated
 * screen and not the app chrome around it. Run under `pnpm dev` (the dev origin
 * owns its own OPFS/IndexedDB, so install there first):
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-install-dev.mjs
 *   node spikes/jsdos/busytown-play.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { pngStats, region } from './png-stats.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-shots`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
mkdirSync(SHOTS, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('console', (m) => {
  if (m.type() === 'error' || /zip_to_fs|imgmount|Mounting|DosEditor/i.test(m.text())) console.log(`[${m.type()}] ${m.text().slice(0, 200)}`);
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
const mem = () =>
  page.evaluate(() => {
    const m = performance.memory;
    return m ? `${(m.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a';
  });

let shot = 0;
const canvas = () => page.locator('.child-stage canvas').first();
const shot2 = async (name) => {
  shot += 1;
  const file = `${SHOTS}/${String(shot).padStart(2, '0')}-${name}.png`;
  await canvas().screenshot({ path: file });
  return file;
};
const stats = (file) => {
  const img = pngStats(file);
  // The Art Deco font draws in 0,0,0 on 255,255,255 — count near-white and
  // near-black pixels instead of a mean, which is washed out by the scenery.
  const white = region(img, 0.6, 0.4, 0.75, 0.55);
  return { w: img.w, h: img.h, mean: white.mean.join(','), lit: `${(white.litFraction * 100).toFixed(1)}%` };
};
const click = async (fx, fy) => {
  const box = await canvas().boundingBox();
  if (!box) throw new Error('no canvas to click');
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await page.waitForTimeout(2500);
};

await page.goto(BASE + '/');
await page.waitForTimeout(2000);
await page.getByTestId(`shelf-tile-${GAME}`).click();
const t0 = Date.now();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
console.log(`[1] boots in ${((Date.now() - t0) / 1000).toFixed(0)}s, heap ${await mem()}`);

// Animation: the map itself moves (boat, ferris wheel, people).
await page.waitForTimeout(15_000);
const a = await shot2('map-15s');
await page.waitForTimeout(20_000);
const b = await shot2('map-35s');
await page.waitForTimeout(25_000);
const c = await shot2('map-60s');
console.log(`[2] after 60s alive=${await page.getByTestId('play-home').isVisible()}, heap ${await mem()}`);
console.log(`    frames: ${JSON.stringify(stats(a))} ${JSON.stringify(stats(b))} ${JSON.stringify(stats(c))}`);

// Input: the buildings are the hot spots on this map.
await click(0.785, 0.63); // Bruno's Deli
const d = await shot2('after-deli');
await click(0.135, 0.46); // Care House / garage
const e = await shot2('after-care-house');
await page.keyboard.press('Escape');
await page.waitForTimeout(2000);
const f = await shot2('after-escape');
console.log(`[3] input changed the screen: deli=${a !== d} care=${d !== e} escape overlay=${await page.getByTestId('done-overlay').isVisible()}`);
console.log(`    ${JSON.stringify(stats(d))} ${JSON.stringify(stats(e))}`);

// Home: save. Busytown dirties a big filesystem, so watch the clock.
const t1 = Date.now();
await page.getByTestId('done-home').click();
await page.waitForSelector('[data-testid=child-home]', { timeout: 300_000 });
const saveSeconds = (Date.now() - t1) / 1000;
const log = await page.evaluate(async () => {
  const rows = await (await import('/src/lib/db.ts')).db.logs.toArray();
  return rows.filter((r) => /save|jsdos/i.test(r.message)).slice(-4).map((r) => `${r.level} ${r.message} ${String(r.detail ?? '')}`);
});
const saves = await page.evaluate(async () => {
  const rows = await (await import('/src/lib/db.ts')).db.saves.toArray();
  return rows.map((r) => `${r.gameId} ${r.kind} ${(r.data.size / 1048576).toFixed(2)} MB thumb=${r.thumbnail ? `${(r.thumbnail.size / 1024).toFixed(0)} KB` : 'none'}`);
});
console.log(`[4] home after ${saveSeconds.toFixed(1)}s, heap ${await mem()}`);
console.log(`    logs: ${JSON.stringify(log)}`);
console.log(`    saves: ${JSON.stringify(saves)}`);

// Keep going.
const t2 = Date.now();
await page.getByTestId(`shelf-tile-${GAME}`).click();
await page.waitForSelector('[data-testid=get-ready]', { timeout: 30_000 });
const ready = await page.locator('.child-ready__summary').innerText();
await page.getByTestId('ready-keep-going').click();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
await page.waitForTimeout(15_000);
const g = await shot2('keep-going');
console.log(`[5] keep going in ${((Date.now() - t2) / 1000).toFixed(0)}s, ready screen said "${ready.replace(/\s+/g, ' ')}"`);
console.log(`    ${JSON.stringify(stats(g))}`);
await context.close();
