/*
 * mouse-probe.mjs — does *any* pointer input reach a Windows 3.1 guest?
 *
 * Three mechanisms, one run each, measured by pixels:
 *
 *   relative  autolock=true: click once to let js-dos take pointer lock, then
 *             walk the host pointer in ≤ 40 px steps (js-dos clamps each event
 *             at ±50) and see whether the *guest* arrow moves.
 *   absolute  the stock conf: mouse_emulation=integration, one jump + click.
 *   ci        call CommandInterface.sendMouseMotion/sendMouseButton directly,
 *             bypassing js-dos' DOM layer entirely.
 *
 * Prints one line per probe with the changed-pixel %. Run against the spike page:
 *   node spikes/win31/mouse-probe.mjs --bundle out/win31-autolock.jsdos --mode relative
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import pngjs from 'pngjs';

const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const PORT = Number(flag('port', 9613));
const BUNDLE = flag('bundle', 'out/win31-autolock.jsdos');
const MODE = flag('mode', 'relative');
const PROFILE = resolve(import.meta.dirname, `.p-mouse-${MODE}`);
const SHOTS = resolve(flag('shots', '/tmp/w31/mouse'));
mkdirSync(SHOTS, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)));
await page.goto(`http://127.0.0.1:${PORT}/spikes/win31/player.html?bundle=${encodeURIComponent(`/spikes/win31/${BUNDLE}`)}&backend=dosboxX`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 180_000 });
await page.waitForTimeout(35_000);

const box = await page.evaluate(() => {
  const c = document.querySelector('canvas');
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, iw: c.width, ih: c.height };
});
const toPage = (gx, gy) => {
  const scale = Math.min(box.w / box.iw, box.h / box.ih);
  return { x: box.x + (box.w - box.iw * scale) / 2 + gx * scale, y: box.y + (box.h - box.ih * scale) / 2 + gy * scale };
};
const shot = async (name) => {
  const file = resolve(SHOTS, `${MODE}-${name}.png`);
  await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  return file;
};
const diff = (a, b) => {
  const pa = PNG.sync.read(readFileSync(a));
  const pb = PNG.sync.read(readFileSync(b));
  let changed = 0;
  let n = 0;
  for (let i = 0; i < pa.data.length; i += 4 * 3) {
    n += 1;
    if (Math.abs(pa.data[i] - pb.data[i]) + Math.abs(pa.data[i + 1] - pb.data[i + 1]) + Math.abs(pa.data[i + 2] - pb.data[i + 2]) > 24) changed += 1;
  }
  return Number(((100 * changed) / n).toFixed(2));
};

const before = await shot('before');
if (MODE === 'relative') {
  // 1. park: a big negative delta clamps the emulated cursor into (0,0), which
  //    is the only way to sync a relative PS/2 pointer without seeing it.
  for (let i = 0; i < 40; i += 1) {
    await page.mouse.move(box.x - 200 + i * 5, box.y - 200 + i * 5);
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(800);
  const parked = await shot('parked');
  console.log(`PROBE park: ${diff(before, parked)}%`);
  const p = toPage(320, 240);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const locked = await page.evaluate(() => document.pointerLockElement ? String(document.pointerLockElement.className) : 'none');
  console.log(`pointerLockElement=${locked}`);
  // 2. walk the host pointer: 40 px per event, down-right, then up-left
  for (let i = 0; i < 30; i += 1) {
    await page.mouse.move(p.x + (i + 1) * 20, p.y + (i + 1) * 12);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(1200);
  const afterWalk = await shot('after-walk');
  console.log(`PROBE relative walk-after-click: ${diff(before, afterWalk)}% (${before} vs ${afterWalk})`);
  for (let i = 30; i > 0; i -= 1) {
    await page.mouse.move(p.x - (30 - i) * 20, p.y - (30 - i) * 12);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(1200);
  const afterBack = await shot('after-back');
  console.log(`PROBE relative walk-back: ${diff(afterWalk, afterBack)}%`);
} else if (MODE === 'absolute') {
  const p = toPage(50, 50);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(200);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(2000);
  const after = await shot('after-click');
  console.log(`PROBE absolute click(50,50): ${diff(before, after)}%`);
} else if (MODE === 'ci') {
  const moved = await page.evaluate(async () => {
    const ci = window.__ci;
    ci.sendMouseMotion(0.08, 0.11);
    await new Promise((r) => setTimeout(r, 300));
    ci.sendMouseButton(0, true);
    await new Promise((r) => setTimeout(r, 120));
    ci.sendMouseButton(0, false);
    return 'done';
  });
  console.log('ci', moved);
  await page.waitForTimeout(2500);
  const after = await shot('after-ci');
  console.log(`PROBE ci sendMouseMotion+button: ${diff(before, after)}%`);
}
writeFileSync(resolve(SHOTS, `probe-${MODE}.txt`), `mode=${MODE} bundle=${BUNDLE}\n`);
await context.close();
