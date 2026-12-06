/**
 * Measure, per key, what the app's DOS runtime actually does — so the spec's
 * thresholds come from data. Reuses the profile the last spec run left behind
 * (game installed, approved, one save) and drives the Keep going path.
 *
 *   node spikes/jsdos/measure-keys.mjs <profile-dir> [offline]
 */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, rmSync } from 'node:fs';

const dir = process.argv[2];
const offline = process.argv.includes('offline');
const out = '/tmp/probe-keys';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const context = await chromium.launchPersistentContext(dir, {
  channel: 'chromium',
  viewport: { width: 1280, height: 720 },
});
if (offline) await context.setOffline(true);
const page = await context.newPage();
await page.addInitScript(() => {
  window.localStorage.setItem('retro-learning.guardianMode', 'true');
});
await page.goto('http://localhost:4173/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1500);

const tile = page.getByTestId('shelf-tile-ia-msdos-micemen-shareware');
await tile.waitFor({ timeout: 20_000 });
await tile.click();
const ready = page.getByTestId('get-ready');
try {
  await ready.waitFor({ timeout: 15_000 });
  await page.getByTestId('ready-keep-going').click();
  console.log('kept going');
} catch {
  console.log('no get-ready screen (fresh game)');
}
await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
await page.waitForTimeout(2500);

const canvas = page.locator('.child-stage canvas').first();
const box = await canvas.boundingBox();
const home = await page.getByTestId('play-home').boundingBox();
const top = home.y + home.height + 4;
const clip = { x: box.x + 2, y: top, width: box.width - 4, height: box.y + box.height - 2 - top };
console.log('canvas box', JSON.stringify(box), 'clip', JSON.stringify(clip));
await canvas.click({ position: { x: box.width / 2, y: box.height / 2 }, force: true });
await page.waitForTimeout(1500);

const shot = async (name) => {
  const png = await page.screenshot({ clip });
  await page.screenshot({ path: `${out}/${name}-full.png` });
  return png;
};
const diffPct = (a, b, tolerance = 14) => {
  const x = PNG.sync.read(a);
  const y = PNG.sync.read(b);
  let changed = 0;
  const pixels = x.width * x.height;
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    const d = Math.abs(x.data[o] - y.data[o]) + Math.abs(x.data[o + 1] - y.data[o + 1]) + Math.abs(x.data[o + 2] - y.data[o + 2]);
    if (d > tolerance) changed++;
  }
  const px = (img) => {
    let t = 0;
    for (let i = 0; i < img.data.length; i += 4) t += (img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3;
    return (t / (img.width * img.height)).toFixed(1);
  };
  // how wide is the change? a column push touches 1-2 of the 19 bands; a screen
  // flip lights up all of them
  const bands = 19;
  const hit = new Array(bands).fill(0);
  const tot = new Array(bands).fill(0);
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    const d = Math.abs(x.data[o] - y.data[o]) + Math.abs(x.data[o + 1] - y.data[o + 1]) + Math.abs(x.data[o + 2] - y.data[o + 2]);
    const band = Math.min(bands - 1, Math.floor(((i % x.width) / x.width) * bands));
    tot[band]++;
    if (d > tolerance) hit[band]++;
  }
  const hot = hit.map((h, i) => (h / tot[i]) * 100);
  const moved = hot.filter((pct) => pct > 15).length;
  const first = hot.findIndex((pct) => pct > 15);
  let last = -1;
  hot.forEach((pct, i) => { if (pct > 15) last = i; });
  return `${((100 * changed) / pixels).toFixed(2)}% mean=${px(x)}->${px(y)} bands>${15}%: ${moved}/19 span=${first}..${last}`;
};


// what is actually on top of the canvas, and who has focus?
const probe = await page.evaluate(() => {
  const canvas = document.querySelector('.child-stage canvas');
  if (!(canvas instanceof HTMLCanvasElement)) return { error: 'no canvas' };
  const box = canvas.getBoundingClientRect();
  const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  const describe = (el) => (el === null ? null : `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/).join('.')}` : ''}`);
  return {
    canvasTabindex: canvas.tabIndex,
    activeElement: describe(document.activeElement),
    elementAtCanvasCentre: describe(top),
    stageChildren: [...(canvas.closest('.child-stage')?.children ?? [])].map(describe),
    overlayVisible: describe(document.querySelector('.child-stage__tap-catch')),
    overlayDisplay: getComputedStyle(document.querySelector('.child-stage__tap-catch') ?? document.body).display,
  };
});
console.log(JSON.stringify(probe, null, 2));

const seq = (process.env.SEQ ?? 'Space,Space,e,ArrowDown,ArrowUp,ArrowDown,ArrowRight,ArrowDown,ArrowDown,m').split(',');
let prev = await shot('00');
for (const [i, key] of seq.entries()) {
  await page.keyboard.press(key);
  await page.waitForTimeout(Number(process.env.SETTLE ?? 2000));
  const now = await shot(`${String(i + 1).padStart(2, '0')}-${key}`);
  console.log(`#${i + 1} ${key.padEnd(12)} ${diffPct(prev, now)}`);
  prev = now;
}
await page.waitForTimeout(3000);
const idle = await shot('90-idle');
console.log(`idle 3s drift          ${diffPct(prev, idle)}`);
await context.close();
