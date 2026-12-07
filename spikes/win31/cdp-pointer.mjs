/*
 * cdp-pointer.mjs — drive the guest pointer through the *browser protocol* level
 * (Playwright's mouse with explicit steps) and compare it with events dispatched
 * straight onto js-dos' mouse overlay, so we can tell "the browser never told
 * js-dos" from "DOSBox-X ignored it". Measures pixels, like every other check here.
 *
 *   node spikes/win31/cdp-pointer.mjs --game msb-solar-system --port 9631 --target setup-next
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pngjs from 'pngjs';
const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const BASE = `http://localhost:${flag('port', 9631)}`;
const GAME = flag('game', 'msb-solar-system');
const PROFILE = resolve(import.meta.dirname, `.p-${GAME}`);
const SHOTS = resolve(flag('shots', '/tmp/w31/cdp'));
mkdirSync(SHOTS, { recursive: true });
const GX = Number(flag('x', 450));
const GY = Number(flag('y', 378));

const context = await chromium.launchPersistentContext(PROFILE, { headless: true, viewport: { width: 1280, height: 800 }, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? (await context.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await page.goto(`${BASE}/`, { waitUntil: 'load' });
await page.waitForTimeout(1200);
await page.getByTestId('child-home').waitFor({ timeout: 20_000 });
await page.getByTestId(`shelf-tile-${GAME}`).click();
await page.waitForTimeout(3000);
for (const id of ['ready-keep-going', 'ready-start-over']) {
  if (await page.getByTestId(id).isVisible().catch(() => false)) { console.log('ready overlay →', id); await page.getByTestId(id).click(); break; }
}
await page.waitForFunction(() => Boolean(document.querySelector('.child-stage canvas')), null, { timeout: 300_000 });
await page.waitForTimeout(45_000);
const shot = async (n) => {
  const b = await page.evaluate(() => {
    const c = document.querySelector('.child-stage canvas');
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const file = resolve(SHOTS, `${n}.png`);
  await page.screenshot({ path: file, clip: { x: b.x, y: b.y, width: b.w, height: b.h } });
  return { file, b };
};
const diffPct = (a, b) => {
  const pa = PNG.sync.read(readFileSync(a));
  const pb = PNG.sync.read(readFileSync(b));
  let c = 0, n = 0;
  for (let i = 0; i < pa.data.length; i += 8) {
    n += 1;
    if (Math.abs(pa.data[i] - pb.data[i]) + Math.abs(pa.data[i + 1] - pb.data[i + 1]) + Math.abs(pa.data[i + 2] - pb.data[i + 2]) > 24) c += 1;
  }
  return Number(((100 * c) / n).toFixed(2));
};

const { file: s0 } = await shot('00-before');

// A. what does js-dos' DOM look like, and who is on top?
const dom = await page.evaluate(() => {
  const canvas = document.querySelector('.child-stage canvas');
  const chain = [];
  for (let n = canvas; n && chain.length < 10; n = n.parentElement) {
    chain.push({ tag: n.tagName, cls: String(n.className).slice(0, 40), kids: n.children.length });
  }
  const siblings = canvas.parentElement ? [...canvas.parentElement.children].map((k) => `${k.tagName}.${String(k.className).slice(0, 30)}`) : [];
  const overlay = [...document.querySelectorAll('div')].filter((d) => String(d.className).includes('overlay')).map((d) => ({ cls: String(d.className), pe: getComputedStyle(d).pointerEvents, rect: d.getBoundingClientRect().toJSON() }));
  return { chain, siblings, overlay };
});
writeFileSync(resolve(SHOTS, 'dom.json'), JSON.stringify(dom, null, 1));
console.log('DOM chain', JSON.stringify(dom.chain));
console.log('canvas siblings', JSON.stringify(dom.siblings));
console.log('overlays', JSON.stringify(dom.overlay));

// B. synthetic pointer events dispatched at the canvas, in guest coordinates
const synthetic = await page.evaluate(async ({ gx, gy }) => {
  const canvas = document.querySelector('.child-stage canvas');
  const r = canvas.getBoundingClientRect();
  const x = r.x + (gx / 640) * r.width;
  const y = r.y + (gy / 480) * r.height;
  const send = (type, extra = {}) => canvas.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: 'mouse',
    buttons: type.includes('down') ? 1 : 0, button: 0, clientX: x, clientY: y, ...extra,
  }));
  send('pointerover'); send('pointermove'); send('pointerdown');
  await new Promise((res) => setTimeout(res, 60));
  send('pointerup');
  return `dispatched at ${Math.round(x)},${Math.round(y)}`;
}, { gx: GX, gy: GY });
console.log('synthetic', synthetic);
await page.waitForTimeout(6000);
const { file: s1 } = await shot('01-synthetic-pointer');
console.log(`PROBE synthetic pointer events on canvas: ${diffPct(s0, s1)}% changed`);

// C. Playwright's own mouse, small steps this time (20 px each)
const box = await page.evaluate(() => {
  const c = document.querySelector('.child-stage canvas');
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
});
const toGuest = (gx, gy) => ({ x: box.x + (gx / 640) * box.w, y: box.y + (gy / 480) * box.h });
let cur = { x: box.x + 5, y: box.y + 5 };
await page.mouse.move(cur.x, cur.y);
for (let i = 1; i <= 24; i += 1) {
  const t = toGuest((5 + ((GX - 5) * i) / 24), (5 + ((GY - 5) * i) / 24));
  await page.mouse.move(t.x, t.y);
  await page.waitForTimeout(40);
}
cur = toGuest(GX, GY);
await page.mouse.down();
await page.waitForTimeout(80);
await page.mouse.up();
await page.waitForTimeout(6000);
const { file: s2 } = await shot('02-walked-click');
console.log(`PROBE playwright stepped move + click: ${diffPct(s1, s2)}% changed`);
writeFileSync(resolve(SHOTS, 'cdp-result.json'), JSON.stringify({ dom, errors }, null, 1));
await context.close();
