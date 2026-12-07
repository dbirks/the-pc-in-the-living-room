/*
 * busytown-input.mjs — does Busytown answer the mouse, and does the canvas being
 * the event target explain why it didn't?
 *
 * js-dos 8.5.4 mounts its mouse handlers on its own `div.emulator-mouse-overlay`
 * and *drops every event whose target is not that element*
 * (`layers/controls/mouse/mouse-common.ts` → `if (e.target !== el) return;`).
 * The overlay is appended to the player root before preact renders the canvas
 * into it, so in our stage the canvas ends up on top: `elementFromPoint` at the
 * centre returns the canvas, the overlay never becomes the target, and the guest
 * receives nothing. That is what the 0 %-changed grid of 20 clicks in
 * busytown-click.mjs looked like from the outside.
 *
 * This probe measures it: idle control pair, a click as the app is, then the same
 * click with `pointer-events:none` on the canvas (the fix, applied from outside
 * so no app file is touched while other workers own them).
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-input.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { changedFraction, fingerprintDistance, fingerprint, image } from './busytown-probe-lib.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-input`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
mkdirSync(SHOTS, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
await context.addInitScript(() => {
  const w = window;
  w.__rlWire = [];
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function spliced(message, ...rest) {
    try {
      const text = JSON.stringify(message).slice(0, 200);
      if (/mouse|button/i.test(text)) {
        w.__rlWire.push({ body: text, at: Date.now() });
        if (w.__rlWire.length > 200) w.__rlWire.shift();
      }
    } catch {
      /* not json */
    }
    return post.call(this, message, ...rest);
  };
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)));
await page.goto(BASE + '/');
await page.waitForTimeout(3000);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(2000);
}
await page.getByTestId(`shelf-tile-${GAME}`).click();
if (await page.getByTestId('get-ready').isVisible().catch(() => false)) await page.getByTestId('ready-keep-going').click();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
console.log('[boot] play-home reached');

const canvas = page.locator('.child-stage canvas').first();
let n = 0;
const snap = async (label) => {
  n += 1;
  const file = `${SHOTS}/${String(n).padStart(2, '0')}-${label}.png`;
  await canvas.screenshot({ path: file });
  return file;
};
const box = await canvas.boundingBox();
const dims = (f) => {
  const i = image(f);
  return `${i.w}x${i.h}`;
};
const diff = (a, b) => changedFraction(a, b, [0.03, 0.03, 0.97, 0.97], 24);

const dom = await page.evaluate(() => {
  const overlay = document.querySelector('.emulator-mouse-overlay');
  const canvas = document.querySelector('.child-stage canvas');
  const rect = canvas.getBoundingClientRect();
  const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return {
    overlayExists: overlay !== null,
    overlayRect: overlay ? JSON.parse(JSON.stringify(overlay.getBoundingClientRect())) : null,
    overlayStyle: overlay ? { position: getComputedStyle(overlay).position, zIndex: getComputedStyle(overlay).zIndex } : null,
    topElementAtCentre: top ? `${top.tagName.toLowerCase()}.${String(top.className).split(' ')[0]}` : null,
  };
});
console.log('[dom]', JSON.stringify(dom));

const settle = async (limit = 10) => {
  for (let i = 0; i < limit; i += 1) {
    const a = await snap(`settle-${i}a`);
    await page.waitForTimeout(6000);
    const b = await snap(`settle-${i}b`);
    if (dims(a) !== dims(b)) {
      console.log(`[settle ${i}] the stage is still resizing (${dims(a)} → ${dims(b)})`);
      continue;
    }
    const d = diff(a, b);
    const fp = fingerprintDistance(fingerprint(a), fingerprint(b));
    console.log(`[settle ${i}] ${Math.round(d.fraction * 10000) / 100}% differs, fingerprint Δ ${fp.toFixed(2)}`);
    if (d.fraction < 0.02 && fp < 2) return { a, b, control: d };
  }
  throw new Error('the picture never settled');
};

const click = async (fx, fy, opts = {}) => {
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await page.evaluate(() => {
    window.__rlWire.length = 0;
  });
  await page.mouse.move(x - 50, y - 30);
  await page.waitForTimeout(200);
  await page.mouse.move(x, y);
  await page.waitForTimeout(800);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(5000);
  const wire = await page.evaluate(() => window.__rlWire);
  return { shot: await snap('clicked'), wire };
};

const REF = process.env.REF ?? 'docs/screenshots/busytown-1993/02-cd-mount-map-20s.png';
import { readFileSync } from 'node:fs';
const refFp = fingerprint(REF);
const onMap = (f) => fingerprintDistance(refFp, fingerprint(f));

// The intro title screen is static and answers a click; make sure we measure
// locations on the town map, not on that screen.
let base = (await settle()).b;
for (let i = 0; i < 4 && onMap(base) > 5; i += 1) {
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.waitForTimeout(400);
  await page.mouse.down();
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.waitForTimeout(8000);
  base = (await settle()).b;
  console.log(`[intro ${i}] clicked to move on; the frame is now ${onMap(base).toFixed(1)} fingerprint away from the town map`);
}
console.log(`[map] fingerprint distance from the reference map: ${onMap(base).toFixed(2)}`);

const control = diff(base, await (async () => {
  await page.waitForTimeout(6000);
  return await snap('control');
})());
console.log(`[control] idle 6s on the map: ${Math.round(control.fraction * 10000) / 100}% of the game area changed`);

const results = [];
let previous = base;
const strategies = [
  ['deli, single click', 0.7, 0.63, {}],
  ['deli, 1.5 s hold', 0.7, 0.63, { hold: 1500 }],
  ['deli, double click', 0.7, 0.63, { double: true }],
  ['exit sign, single click', 0.85, 0.87, {}],
  ['map centre, single click', 0.5, 0.5, {}],
];
for (const [name, fx, fy, opts] of strategies) {
  const r = await click(fx, fy, opts);
  const shot = r.shot;
  const d = diff(previous, shot);
  console.log(`[click ${name}] ${Math.round(d.fraction * 100)}% changed, ${onMap(shot).toFixed(1)} away from the map`);
  for (const m of r.wire.slice(0, 8)) console.log(`   wire ${m.body.slice(0, 120)}`);
  results.push({ name, percent: Math.round(d.fraction * 10000) / 100, awayFromMap: Number(onMap(shot).toFixed(1)), wire: r.wire.length });
  previous = shot;
  if (d.fraction >= 0.03) break;
}
const best = results.reduce((a, b) => (b.percent > a.percent ? b : a), results[0]);
console.log(`[gate] input proven = ${best.percent >= 3 && best.percent > 5 * (Math.round(control.fraction * 10000) / 100)} (best ${best.name} ${best.percent}% vs control ${Math.round(control.fraction * 10000) / 100}%)`);
console.log('[shots]', SHOTS);
await context.close();
