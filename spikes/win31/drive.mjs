/*
 * drive.mjs — Playwright driver for the Win 3.1 spike *and* for the app.
 *
 *   node spikes/win31/drive.mjs --target spike --bundle spikes/win31/out/x.jsdos \
 *        --steps spikes/win31/steps/foo.json --port 9613 --profile .p-spike --shots DIR
 *   node spikes/win31/drive.mjs --target app --base http://127.0.0.1:9612 --game msb-solar-system \
 *        --steps spikes/win31/steps/foo.json --profile .p-app --shots DIR
 *
 * A steps file is a JSON array of:
 *   {"wait": 4000}                       sleep
 *   {"until": "canvas"}                  wait for the game canvas
 *   {"click": [x, y]}                    click guest coordinates (0-639, 0-479)
 *   {"drag": [[x1,y1],[x2,y2]]}
 *   {"key": "Enter"}                     keyboard chord (Playwright syntax)
 *   {"type": "ABC"}                      type text
 *   {"shot": "01-title", "desc": "…"}     full-canvas screenshot into --shots
 *   {"fs": "d/windows/system.ini"}        dump a guest file (spike target only)
 *   {"eval": "window.__probe?.()"}        run JS in the page, print the result
 *   {"restart": true}                     close the browser *process*, reopen the same
 *                                         profile → the persistence question
 *   {"require": "canvas-pixels-changed"}  fail the run if the last two shots match
 * Prints one `STEP …` line per step and `RESULT {json}` at the end. Exits non-zero on failure.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import pngjs from 'pngjs';

const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const TARGET = flag('target', 'spike');
const PORT = Number(flag('port', 9613));
const PROFILE = resolve(import.meta.dirname, flag('profile', '.p-spike'));
const SHOTS = resolve(flag('shots', resolve(import.meta.dirname, 'shots')));
const STEPS = JSON.parse(readFileSync(resolve(flag('steps', '')), 'utf8'));
const BUNDLE = flag('bundle', '');
const BASE = flag('base', `http://127.0.0.1:${PORT}`);
const GAME = flag('game', '');
const SERVE_ROOT = flag('serve-root', resolve(import.meta.dirname, '../..'));
mkdirSync(SHOTS, { recursive: true });

const results = { steps: [], shots: [], errors: [], console: [] };
const log = (...a) => console.log('[drive]', ...a);

/* ---------- browser ---------- */
let browser = null;
let context = null;
let page = null;

async function launch() {
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /player\]|ErrnoError|imgmount|Mounting|zip_to_fs/i.test(t)) {
      results.console.push(`${m.type()} ${t.slice(0, 220)}`);
      log(`[${m.type()}] ${t.slice(0, 200)}`);
    }
  });
  page.on('pageerror', (e) => {
    results.errors.push(String(e).slice(0, 300));
    log('[pageerror]', String(e).slice(0, 200));
  });
  const url = TARGET === 'app'
    ? `${BASE}/play/${GAME}`
    : `${BASE}/spikes/win31/player.html?bundle=${encodeURIComponent(`/spikes/win31/${BUNDLE}`)}&backend=dosboxX${process.env.CAPTURE ? `&capture=${process.env.CAPTURE}` : ''}${process.env.KIOSK ? `&kiosk=${process.env.KIOSK}` : ''}`;
  log('goto', url);
  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
  if (TARGET === 'spike') {
    await page.waitForFunction(() => window.__ready === true || window.__error !== null, null, { timeout: 180_000 });
    const err = await page.evaluate(() => window.__error);
    if (err) throw new Error(`player failed: ${err}`);
  }
}

async function close() {
  if (context) await context.close().catch(() => undefined);
  context = null;
  page = null;
}

/* ---------- guest coordinates ---------- */
async function canvasBox() {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: canvas.width, ih: canvas.height };
  });
}

/** Map guest pixel → page pixel, honouring the letterboxing of a contained canvas. */
async function toPage(gx, gy) {
  const b = await canvasBox();
  if (!b) throw new Error('no canvas');
  const scale = Math.min(b.w / b.iw, b.h / b.ih);
  const dw = b.iw * scale;
  const dh = b.ih * scale;
  return { x: b.x + (b.w - dw) / 2 + (gx / b.iw) * dw, y: b.y + (b.h - dh) / 2 + (gy / b.ih) * dh };
}

async function clickGuest(gx, gy, button = 'left') {
  const p = await toPage(gx, gy);
  // A single *big* motion event is what actually moves the DOSBox-X pointer in
  // integration mode; inching there in small steps produced no motion at all
  // (measured in spikes/win31: 20-step approach = guest cursor frozen, one jump
  // = cursor lands and the click counts).
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(60);
  await page.mouse.down({ button });
  await page.waitForTimeout(60);
  await page.mouse.up({ button });
  return p;
}

/* Steer the *relative* PS/2 pointer: park the guest cursor at (0,0) by pushing
 * it far off-screen, then walk to the target in steps smaller than js-dos'
 * ±50 px per-event clamp, then click. Needs autolock=true so DOSBox-X feeds the
 * deltas to the guest at all (mouseMove → Mouse_CursorMoved is dropped when the
 * mouse is not captured). */
let steerAt = { x: 0, y: 0 };
async function steerGuest(gx, gy, click = true) {
  for (let i = 0; i < 60; i += 1) {
    void i;
    await page.mouse.move(steerAt.x - 60, steerAt.y - 60);
    steerAt = { x: steerAt.x - 60, y: steerAt.y - 60 };
  }
  await page.waitForTimeout(150);
  let x = steerAt.x;
  let y = steerAt.y;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(gx), Math.abs(gy)) / 35));
  for (let i = 1; i <= steps; i += 1) {
    x = steerAt.x + (gx * i) / steps;
    y = steerAt.y + (gy * i) / steps;
    await page.mouse.move(x, y);
    await page.waitForTimeout(20);
  }
  steerAt = { x, y };
  if (click) {
    await page.waitForTimeout(80);
    await page.mouse.down();
    await page.waitForTimeout(70);
    await page.mouse.up();
  }
}

async function dragGuest(a, b) {
  const p1 = await toPage(a[0], a[1]);
  const p2 = await toPage(b[0], b[1]);
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(p1.x + ((p2.x - p1.x) * i) / 12, p1.y + ((p2.y - p1.y) * i) / 12);
    await page.waitForTimeout(25);
  }
  await page.mouse.up();
}

async function shot(name) {
  const b = await canvasBox();
  if (!b) throw new Error(`no canvas for ${name}`);
  const file = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, clip: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.w), height: Math.round(b.h) } });
  const png = PNG.sync.read(readFileSync(file));
  const stats = pixelStats(png);
  results.shots.push({ name, file, ...stats });
  log(`shot ${name} ${stats.colors} colors, mean ${stats.mean}, ${Math.round(stats.std)}`);
  // keep every shot under the 300 KB documentation limit
  const size = readFileSync(file).length;
  if (size > 300 * 1024) log(`WARNING ${name}.png is ${size} bytes (> 300 KB)`);
  return file;
}

function pixelStats(png) {
  const { width, height, data } = png;
  const hist = new Map();
  let sum = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000)));
  let n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      const c = (data[i] >> 4) << 8 | (data[i + 1] >> 4) << 4 | (data[i + 2] >> 4);
      hist.set(c, (hist.get(c) ?? 0) + 1);
      sum += data[i] + data[i + 1] + data[i + 2];
      n += 3;
    }
  }
  const mean = sum / n;
  let v = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      for (let k = 0; k < 3; k += 1) v += (data[i + k] - mean) ** 2;
    }
  }
  return { colors: hist.size, mean: Number(mean.toFixed(1)), std: Math.sqrt(v / n) };
}

async function guestText(path) {
  return page.evaluate(async (p) => {
    const ci = window.__ci;
    if (!ci) return 'no __ci';
    try {
      const bytes = await ci.fsReadFile(p);
      return new TextDecoder('latin1').decode(bytes).slice(0, 3000);
    } catch (e) {
      return `read failed: ${e}`;
    }
  }, path);
}

async function guestTree() {
  return page.evaluate(async () => {
    const ci = window.__ci;
    if (!ci) return 'no __ci';
    const out = [];
    const walk = (node, prefix) => {
      if (node.nodes) for (const child of node.nodes) walk(child, `${prefix}/${child.name}`);
      else out.push(`${prefix} ${node.size}`);
    };
    walk(await ci.fsTree(), '');
    return out.slice(0, 400).join('\n');
  });
}

let lastShots = [];

/* ---------- step machine ---------- */
async function run() {
  await launch();
  for (const step of STEPS) {
    const label = JSON.stringify(step).slice(0, 120);
    if (step.wait) await page.waitForTimeout(step.wait);
    else if (step.until === 'canvas') {
      await page.waitForFunction(() => Boolean(document.querySelector('canvas')), null, { timeout: step.timeout ?? 240_000 });
    }
    else if (step.click) {
      const p = await clickGuest(step.click[0], step.click[1], step.button ?? 'left');
      log(`click ${step.click} → page ${Math.round(p.x)},${Math.round(p.y)}`);
    }
    else if (step.drag) await dragGuest(step.drag[0], step.drag[1]);
    else if (step.steer) {
      await steerGuest(step.steer[0], step.steer[1], step.noclick !== true);
      log(`steer → guest ${step.steer}${step.noclick ? ' (no click)' : ' + click'}`);
    }
    else if (step.move) {
      const to = await toPage(step.move[0], step.move[1]);
      const from = await page.evaluate(() => ({ x: window.__mx ?? 10, y: window.__my ?? 10 }));
      for (let i = 1; i <= 20; i += 1) {
        await page.mouse.move(from.x + ((to.x - from.x) * i) / 20, from.y + ((to.y - from.y) * i) / 20);
        await page.waitForTimeout(25);
      }
      await page.evaluate((p) => { window.__mx = p.x; window.__my = p.y; }, to);
      log(`move → guest ${step.move} page ${Math.round(to.x)},${Math.round(to.y)}`);
    }
    else if (step.key) await page.keyboard.press(step.key);
    else if (step.type) await page.keyboard.type(step.text ?? step.type, { delay: 60 });
    else if (step.shot) {
      await shot(step.shot);
      lastShots.push(resolve(SHOTS, `${step.shot}.png`));
      if (lastShots.length > 2) lastShots.shift();
    }
    else if (step.fs) log(`FS ${step.fs}:\n${await guestText(step.fs)}`);
    else if (step.tree) log(`TREE\n${await guestTree()}`);
    else if (step.eval) log(`EVAL ${String(await page.evaluate(step.eval)).slice(0, 400)}`);
    else if (step.audio) log(`AUDIO ${JSON.stringify(await page.evaluate(() => window.__audio))}`);
    else if (step.restart) {
      log('restart: closing browser, same profile');
      await close();
      lastShots = [];
      await new Promise((r) => setTimeout(r, 1500));
      await launch();
    } else if (step.require === 'pixels-changed') {
      const [a, b] = lastShots;
      const pa = PNG.sync.read(readFileSync(a));
      const pb = PNG.sync.read(readFileSync(b));
      let diff = 0;
      const n = Math.min(pa.data.length, pb.data.length);
      for (let i = 0; i < n; i += 4 * 7) if (Math.abs(pa.data[i] - pb.data[i]) > 12) diff += 1;
      log(`pixels-changed: ${diff} sampled bytes differ (${a} vs ${b})`);
      if (diff < 20) throw new Error(`screens did not change between ${a} and ${b}`);
    }
    results.steps.push(label);
  }
  await close();
}

try {
  await run();
  results.ok = true;
} catch (e) {
  results.ok = false;
  results.failure = String(e).split('\n')[0];
  if (page) {
    try {
      const file = resolve(SHOTS, 'failure.png');
      await page.screenshot({ path: file });
      log(`failure screenshot ${file}`);
    } catch { /* page is gone */ }
  }
}
writeFileSync(resolve(SHOTS, 'drive-result.json'), JSON.stringify(results, null, 2));
console.log(`RESULT ${JSON.stringify({ ok: results.ok, failure: results.failure, shots: results.shots.length, errors: results.errors.length })}`);
process.exit(results.ok ? 0 : 1);
