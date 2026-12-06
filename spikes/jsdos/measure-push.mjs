/**
 * Measure one Mice Men column push through the app, on a board that is provably
 * at rest, and report how wide the change is.
 *
 * The distinction matters: an intro screen flip changes every column of the
 * screen, a child's move changes one or two. A test that only asks "did the
 * picture change?" cannot tell them apart, so this prints both numbers.
 *
 *   node spikes/jsdos/measure-push.mjs <profile-dir> [offline]
 */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, rmSync } from 'node:fs';

const dir = process.argv[2];
const offline = process.argv.includes('offline');
const out = '/tmp/probe-push';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const context = await chromium.launchPersistentContext(dir, {
  channel: 'chromium',
  viewport: { width: 1280, height: 720 },
});
if (offline) await context.setOffline(true);
const page = await context.newPage();
await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);
await page.getByTestId('shelf-tile-ia-msdos-micemen-shareware').waitFor({ timeout: 30_000 });
await page.getByTestId('shelf-tile-ia-msdos-micemen-shareware').click();
try {
  await page.getByTestId('get-ready').waitFor({ timeout: 15_000 });
  await page.getByTestId('ready-keep-going').click();
} catch {
  /* fresh game: straight into the intro */
}
await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
await page.waitForTimeout(2_000);

const canvas = page.locator('.child-stage canvas').first();
const box = await canvas.boundingBox();
const home = await page.getByTestId('play-home').boundingBox();
const clip = {
  x: box.x + 2,
  y: home.y + home.height + 4,
  width: box.width - 4,
  height: box.y + box.height - 2 - (home.y + home.height + 4),
};
await canvas.click({ position: { x: box.width / 2, y: box.height / 2 }, force: true });

const shot = async (name) => {
  const png = await page.screenshot({ clip });
  if (name) await page.screenshot({ path: `${out}/${name}-full.png` });
  return png;
};

const compare = (a, b, tolerance = 14) => {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  const width = x.width;
  const height = x.height;
  const bands = 19;
  const hit = new Array(bands).fill(0);
  const tot = new Array(bands).fill(0);
  let changed = 0;
  let mean = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    mean += (y.data[o] + y.data[o + 1] + y.data[o + 2]) / 3;
    const d = Math.abs(x.data[o] - y.data[o]) + Math.abs(x.data[o + 1] - y.data[o + 1]) + Math.abs(x.data[o + 2] - y.data[o + 2]);
    const band = Math.min(bands - 1, Math.floor(((i % width) / width) * bands));
    tot[band]++;
    if (d > tolerance) {
      hit[band]++;
      changed++;
    }
  }
  const hot = hit.map((h, i) => (h / tot[i]) * 100);
  return {
    pct: Number((((100 * changed) / (width * height))).toFixed(2)),
    hot: hot.filter((p) => p > 15).length,
    hotBands: hot.map((p, i) => (p > 15 ? i : -1)).filter((i) => i >= 0),
    mean: Number((mean / (width * height)).toFixed(1)),
  };
};

// 1. wait for the difficulty prompt: a bright, still picture (the board is drawn
//    behind the question), *then* choose a difficulty. Pressing the key during
//    the intro is useless — it is buffered and eaten by a screen flip.
const brightAndStill = async (tries = 30) => {
  for (let i = 0; i < tries; i += 1) {
    await page.waitForTimeout(2_000);
    const a = await shot(null);
    await page.waitForTimeout(1_800);
    const b = await shot(i % 4 === 0 ? `wait${i}` : null);
    const drift = compare(a, b);
    console.log(`  probe ${i + 1}: mean ${drift.mean} drift ${drift.pct} %`);
    if (drift.mean > 35 && drift.pct < 1) return b;
  }
  return null;
};
let atRest = await brightAndStill();
if (atRest === null) {
  console.log('never reached a still, bright picture');
  await page.screenshot({ path: `${out}/stuck-full.png` });
  await context.close();
  process.exit(0);
}
await page.screenshot({ path: `${out}/prompt-full.png` });

for (const key of (process.env.START_KEYS ?? 'Enter,ArrowLeft,Enter,ArrowRight,Enter,m,Enter,e,Enter').split(',')) {
  await page.keyboard.press(key);
  await page.waitForTimeout(2_500);
  const now = await shot(null);
  console.log(`  start key ${key.padEnd(11)} ${JSON.stringify(compare(atRest, now)).slice(0, 90)}`);
  atRest = now;
}
atRest = (await brightAndStill(10)) ?? atRest;
await page.screenshot({ path: `${out}/started-full.png` });

const who = () => page.evaluate(() => {
  const el = document.activeElement;
  const c = document.querySelector('.child-stage canvas');
  return {
    active: el ? `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${String(el.className).split(' ')[0]}` : ''}` : 'none',
    canvasIsDocumented: c ? `${c.width}x${c.height}` : 'none',
    overlay: !!document.querySelector('.child-stage__paused, [data-testid="play-paused"]'),
    bodyClass: document.body.className,
  };
});
console.log('focus state at the prompt:', JSON.stringify(await who()));
await page.keyboard.press('e');
await page.waitForTimeout(2_500);
console.log('  press e with no refocus:', JSON.stringify(compare(atRest, await shot(null))).slice(0, 70));
await canvas.click({ position: { x: box.width / 2, y: box.height / 2 }, force: true });
await page.waitForTimeout(600);
console.log('focus after refocus:      ', JSON.stringify(await who()));
await page.keyboard.press('e');
await page.waitForTimeout(2_500);
const refocused = await shot('refocus');
console.log('  press e AFTER refocus:    ', JSON.stringify(compare(atRest, refocused)).slice(0, 110));
atRest = refocused;

for (const keys of [['ArrowDown'], ['ArrowDown'], ['ArrowUp'], ['ArrowRight', 'ArrowDown'], ['ArrowLeft', 'ArrowUp'], ['ArrowDown'], ['ArrowRight', 'ArrowUp'], ['ArrowDown']]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(800);
  }
  await page.waitForTimeout(2_500);
  const after = await shot(`push-${keys.join('')}`);
  const r = compare(atRest, after);
  console.log(`${keys.join('+').padEnd(24)} ${String(r.pct).padStart(6)} %  hotBands ${r.hot}/19 [${r.hotBands.join(',')}]  mean ${r.mean}`);
  atRest = after;
}
await page.waitForTimeout(4_000);
console.log(`idle 4s after last      ${compare(atRest, await shot('idle')).pct} %`);
await context.close();
