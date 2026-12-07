/*
 * measure.mjs — which pointer route reaches a DOS INT 33h guest in js-dos 8.5.4?
 *
 *   node spikes/jsdos-mouse/measure.mjs --route dom --port 9613
 *   node spikes/jsdos-mouse/measure.mjs --route api --capture false
 *   node spikes/jsdos-mouse/measure.mjs --route locked --capture true
 *
 * It opens spikes/jsdos-mouse/player.html (the same Dos() options as the app),
 * waits for the fixture to paint, clicks at three known guest points through the
 * chosen route, and reads the *guest's own framebuffer* back through
 * `CommandInterface.screenshot()` — so the numbers are what the guest saw, not a
 * scaled DOM picture. Print for every route:
 *
 *   driver   the fixture's INT 33h/00h answer (green box in the picture)
 *   presses  how many left-button presses the guest counted
 *   hits     the red block centres it paints, and how far off they were
 *   idle     the pixel difference with no input at all (the control)
 *
 * A static server rooted at the repository must be running (`python3 -m
 * http.server <port> --bind 127.0.0.1`), because the page loads js-dos from
 * /public/vendor and the bundle from /spikes/jsdos-mouse/out.
 */
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};

const PORT = Number(flag('port', 9613));
const ROUTE = flag('route', 'dom');
const CAPTURE = flag('capture', 'false');
const KIOSK = flag('kiosk', 'true');
const BUNDLE = flag('bundle', '/spikes/jsdos-mouse/out/mouse.jsdos');
const POINTS = [[80, 60], [160, 100], [240, 150]]; // guest pixels (320x200)
const BASE = `http://127.0.0.1:${PORT}`;

/* Read the guest's picture through the emulator, not through the DOM. */
const PROBE = async () => {
  const ci = window.__ci;
  const img = await ci.screenshot();
  const { width: w, height: h, data } = img;
  const at = (x, y) => {
    const i = (Math.round(y) * w + Math.round(x)) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  // the mode 13h default VGA palette, read back off the emulator: 10 =
  // (85,255,85), 12 = (255,85,85), 14 = (255,255,85), 15 = (255,255,255),
  // 1 = (0,0,170), 8 = (85,85,85)
  const isRed = (c) => c[0] > 180 && c[1] < 130 && c[2] < 130;
  const isYellow = (c) => c[0] > 180 && c[1] > 180 && c[2] < 130;
  const isGreen = (c) => c[0] < 140 && c[1] > 180 && c[2] < 140;
  const driver = isGreen(at(7, 28));
  // the tally strip: yellow 6x6 ticks between y=14 and y=19
  const cols = new Set();
  for (let y = Math.floor(h * 0.89); y < Math.floor(h * 0.95); y += 1) {
    for (let x = 12; x < 300; x += 1) if (isYellow(at(x, y))) cols.add(x);
  }
  let xs = [...cols].sort((a, b) => a - b);
  const clusters = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (last && x - last.max <= 2) { last.max = x; last.n += 1; }
    else clusters.push({ min: x, max: x, n: 1 });
  }
  const ticks = clusters.length;
  // red blocks below the strip: centroid of each connected red run region
  const whiteAt = (x, y) => { const c = at(x, y); return c[0] > 200 && c[1] > 200 && c[2] > 200; };
  let whites = 0;
  for (let y = 24; y < h; y += 1) for (let x = 0; x < w; x += 1) if (whiteAt(x, y)) whites += 1;
  const blocks = [];
  const seen = new Uint8Array(w * h);
  for (let y = 24; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const idx = y * w + x;
      if (seen[idx] || !isRed(at(x, y))) continue;
      let sx = 0, sy = 0, n = 0;
      const stack = [[x, y]];
      while (stack.length) {
        const [px, py] = stack.pop();
        if (px < 0 || py < 24 || px >= w || py >= h) continue;
        const k = py * w + px;
        if (seen[k]) continue;
        if (!isRed(at(px, py))) { seen[k] = 1; continue; }
        seen[k] = 1;
        sx += px; sy += py; n += 1;
        if (n > 4000) break;
        stack.push([px + 2, py], [px - 2, py], [px, py + 2]);
      }
      if (n > 40) blocks.push({ x: Math.round(sx / n), y: Math.round(sy / n), px: n });
    }
  }
  let sum = 0;
  for (let i = 0; i < data.length; i += 4 * 37) sum += data[i] + data[i + 1] + data[i + 2];
  const stdout = (window.__stdout ?? []).filter((l) => l.startsWith('MOUSEFIX')).slice(0, 6);
  const clicks = (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton' && e[2] === true).length;
  const moves = (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length;
  return {
    size: [w, h],
    driver,
    ticks,
    blocks: blocks.sort((a, b) => a.x - b.x),
    whites,
    mean: Number((sum / (Math.floor(data.length / (4 * 37)) * 3)).toFixed(1)),
    clicks,
    moves,
    audio: window.__audio.created.map((c) => c.state),
    stdout,
    pointerLocked: document.pointerLockElement !== null,
    overlay: document.querySelector('.emulator-mouse-overlay') !== null,
  };
};

const canvasBox = (page) => page.evaluate(() => {
  const c = document.querySelector('canvas');
  if (!c) return null;
  const r = c.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, iw: c.width, ih: c.height };
});

/**
 * Where a guest pixel lands on the page.
 *
 * `fit` reproduces the mapping js-dos' own non-captured handler uses (`mc` in
 * public/vendor/js-dos/js-dos.js): the picture is *aspect-fitted* inside the
 * canvas box, so a 320x200 guest inside a 4:3 canvas gets horizontal bars and a
 * click outside the fitted box cannot happen. `linear` is the mapping the app's
 * CSS implies (the canvas is stretched to the stage), i.e. what a child aims at.
 */
async function pagePoint(page, gx, gy, mode) {
  const b = await canvasBox(page);
  if (b === null) throw new Error('no canvas');
  const ci = await page.evaluate(() => [window.__ci.width(), window.__ci.height()]);
  if (mode === 'linear') {
    return { x: b.x + (gx / ci[0]) * b.w, y: b.y + (gy / ci[1]) * b.h };
  }
  const aspect = ci[0] / ci[1];
  let w = b.w;
  let h = b.w / aspect;
  if (h > b.h) { h = b.h; w = b.h * aspect; }
  const top = (b.h - h) / 2;
  const left = (b.w - w) / 2;
  return { x: b.x + left + (gx / ci[0]) * w, y: b.y + top + (gy / ci[1]) * h };
}

async function clickAt(page, gx, gy, mode) {
  const p = await pagePoint(page, gx, gy, mode);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.waitForTimeout(120);
  await page.mouse.up();
  await page.waitForTimeout(250);
  return p;
}

async function relativeWalk(page, gx, gy, click) {
  // pointer lock is only entered by a real click on the canvas; movementX/Y then
  // feeds sendMouseRelativeMotion. Walk in small steps (js-dos clamps at 50 px).
  const b = await canvasBox(page);
  await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(300);
  const locked = await page.evaluate(() => document.pointerLockElement !== null);
  let x = b.x + b.w / 2;
  let y = b.y + b.h / 2;
  const target = await pagePoint(page, gx, gy, 'linear');
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(target.x - x), Math.abs(target.y - y)) / 30));
  for (let i = 1; i <= steps; i += 1) {
    x += (target.x - x) / (steps - i + 1);
    y += (target.y - y) / (steps - i + 1);
    await page.mouse.move(x, y);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(120);
  if (click) {
    await page.mouse.down();
    await page.waitForTimeout(120);
    await page.mouse.up();
    await page.waitForTimeout(250);
  }
  return locked;
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const console_ = [];
page.on('console', (m) => console_.push(`${m.type()}: ${m.text()}`.slice(0, 200)));
page.on('pageerror', (e) => console_.push(`pageerror: ${String(e)}`.slice(0, 200)));

const url = `${BASE}/spikes/jsdos-mouse/player.html?bundle=${encodeURIComponent(BUNDLE)}&capture=${CAPTURE}&kiosk=${KIOSK}&backend=${flag('backend', 'dosbox')}`;
console.log(`[measure] route=${ROUTE} capture=${CAPTURE} kiosk=${KIOSK}\n[measure] goto ${url}`);
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__ready === true || typeof window.__error === 'string', null, { timeout: 240_000 });
const bootError = await page.evaluate(() => window.__error ?? null);
if (bootError !== null) throw new Error(`player failed: ${bootError}`);
if (console_.length) console.log('[measure] page messages:', console_.join(' | '));

/* Wait for the emulator to hand out a frame, then for the fixture's status box.
 * `probe()` is also how this spike measures "when did the picture arrive". */
async function probe(where) {
  const startedAt = Date.now();
  for (;;) {
    try {
      const out = await page.evaluate(PROBE);
      if (out.driver) return { ...out, paintedIn: Date.now() - startedAt };
    } catch { /* "No frame received" for the first moments after ci-ready */ }
    if (Date.now() - startedAt > 60_000) {
      return { ...(await page.evaluate(PROBE).catch(() => ({ driver: false, ticks: 0, blocks: [], mean: 0 }))), paintedIn: -1, where };
    }
    await page.waitForTimeout(400);
  }
}
const first = await probe('boot');
if (first.paintedIn < 0) throw new Error(`the fixture never painted (route ${ROUTE})`);
console.log(`[measure] guest picture up with driver=${first.driver} after ${first.paintedIn} ms`);

const idleA = first;
await page.waitForTimeout(1200);
const idleB = await page.evaluate(PROBE);
const idleDelta = Math.abs(idleA.mean - idleB.mean);

const hits = [];
for (const [gx, gy] of POINTS) {
  if (ROUTE === 'api') {
    // absolute: exactly what an app-side pointer handler must send
    const ci = await page.evaluate(([x, y]) => {
      const c = window.__ci;
      const w = c.width();
      const h = c.height();
      c.sendMouseMotion(x / w, y / h);
      c.sendMouseButton(0, true);
      return [x / w, y / h];
    }, [gx, gy]);
    void ci;
    await page.waitForTimeout(140);
    await page.evaluate(() => window.__ci.sendMouseButton(0, false));
    await page.waitForTimeout(300);
  } else if (ROUTE === 'locked') {
    await relativeWalk(page, gx, gy, true);
  } else {
    await clickAt(page, gx, gy, ROUTE === 'dom-linear' ? 'linear' : 'fit');
  }
  const after = await probe(`after click ${gx},${gy}`);
  const block = after.blocks.reduce((best, b) => (
    Math.hypot(b.x - gx, b.y - gy) < Math.hypot(best.x - gx, best.y - gy) ? b : best
  ), { x: 9999, y: 9999, px: 0 });
  hits.push({
    want: [gx, gy],
    got: [block.x, block.y],
    off: Math.round(Math.hypot(block.x - gx, block.y - gy)),
    ticks: after.ticks,
  });
}

const end = await probe('end');
console.log(JSON.stringify({
  route: ROUTE,
  capture: CAPTURE,
  kiosk: KIOSK,
  driver: end.driver,
  presses: end.ticks,
  clicksSent: end.clicks,
  movesSent: end.moves,
  pointerLocked: end.pointerLocked,
  mouseOverlayInDom: end.overlay,
  audio: end.audio,
  guestStdout: end.stdout,
  idleControl: Number(idleDelta.toFixed(2)),
  hits,
  console: console_.slice(0, 6),
}, null, 1));
await browser.close();
