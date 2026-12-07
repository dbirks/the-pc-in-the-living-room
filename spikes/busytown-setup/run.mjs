/*
 * run.mjs — drive the Busytown setup experiment inside the js-dos player harness.
 *
 *   node spikes/busytown-setup/serve.mjs --port 9421 &            # one server
 *   node spikes/busytown-setup/run.mjs --phase setup --bundle setup   # DOSSETUP walk
 *   node spikes/busytown-setup/run.mjs --phase play  --bundle game    # click measurement
 *
 * Phases
 *   setup   boot a bundle, screenshot the guest picture, walk the installer with
 *           `--keys "enter,down,esc,…"`, then read the files it wrote back out of
 *           the guest filesystem (`ci.fsReadFile`) as hex.
 *   play    boot to the town map, then measure: idle control (two frames, no
 *           input), a cursor probe (mouse *move* only, diff in a box around the
 *           aim vs the same box with no move), and aimed taps at the hotspots
 *           (diff vs the idle control, and whether the screen *state* changed).
 *   files   boot, read the named files, print hex, exit.
 *
 * Everything is measured on `ci.screenshot()` — the guest's own picture — so no
 * DOM scaling or letterbox is in the numbers. Frames are written as PNGs to
 * out/shots/ and a JSON summary to out/<phase>.json.
 */
/* global process, console, Buffer, window */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', 9421));
const PHASE = flag('phase', 'setup');
const BUNDLE = flag('bundle', 'setup');
const KEYS = (flag('keys', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const TAPS = (flag('taps', '') || '').split(';').map((s) => s.split(':').map(Number)).filter((a) => a.length === 2);
const READ = (flag('read', '') || '').split(';').filter(Boolean);
const BOOT_MS = Number(flag('boot-ms', 45000));
const SETTLE_MS = Number(flag('settle-ms', 4000));
const WAIT_MS = Number(flag('wait-ms', 2000));
const HOLD_MS = Number(flag('hold-ms', 140));
const BASE = `http://127.0.0.1:${PORT}`;
const CACHE = (flag('out', '~/.cache/rl-work/busytown-setup')).replace(/^~/, os.homedir());
const OUT = path.join(CACHE, 'out');
const SHOTS = path.join(OUT, 'shots');
mkdirSync(SHOTS, { recursive: true });

/* Keys go in as real DOM events (Playwright `press`), because that is what the
 * child's keyboard produces and what js-dos' own key layer consumes; the
 * CommandInterface path is kept for comparison — note its argument is a DOM
 * legacy keyCode, not a PC scancode (32 = space, which is how the counter spike
 * worked). */
const SCAN = {
  Escape: 27, Enter: 13, Space: 32, Tab: 9, Backspace: 8, Delete: 46, Insert: 45,
  ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118, F8: 119, F9: 120, F10: 121,
  Digit0: 48, Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52, Digit5: 53, Digit6: 54, Digit7: 55, Digit8: 56, Digit9: 57,
};
const ciCode = (name) => {
  if (SCAN[name] !== undefined) return SCAN[name];
  if (name.length === 1) return name.toUpperCase().charCodeAt(0);
  return undefined;
};

const report = { phase: PHASE, bundle: BUNDLE, base: BASE, steps: [] };
const log = (label, v) => console.log(`[${label}] ${typeof v === 'string' ? v : JSON.stringify(v)}`);

const context = await chromium.launchPersistentContext(path.join(CACHE, 'profile'), {
  headless: true,
  viewport: { width: 1024, height: 768 },
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('console', (m) => { const t = m.text(); if (/error|Error/.test(t)) log('page', t.slice(0, 200)); });
page.on('pageerror', (e) => log('pageerror', String(e).slice(0, 300)));

await page.goto(`${BASE}/player.html?bundle=/bundles/${encodeURIComponent(BUNDLE)}.jsdos&kiosk=true&nocursor=false&capture=false`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240_000 });
log('boot', `ci-ready after ${BOOT_MS / 1000}s budget`);
await page.waitForTimeout(BOOT_MS);

const shotRaw = () => page.evaluate(() => window.__shot());
const toPng = ({ width, height, data }) => {
  const png = new PNG({ width, height });
  const src = Uint8ClampedArray.from(data);
  for (let i = 0, j = 0; i < src.length; i += 4, j += 4) {
    png.data[j] = src[i]; png.data[j + 1] = src[i + 1]; png.data[j + 2] = src[i + 2]; png.data[j + 3] = 255;
  }
  return PNG.sync.write(png);
};
const saveShot = async (name) => {
  const s = await shotRaw();
  const file = path.join(SHOTS, `${name}.png`);
  writeFileSync(file, toPng(s));
  return { name, file, ...stats(s) };
};
const stats = (s) => {
  const d = Uint8ClampedArray.from(s.data);
  let sum = 0, warm = 0, green = 0, blue = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    sum += r + g + b; n += 1;
    if (r > 140 && g > 100 && b < 110 && r > b + 60) warm += 1;
    if (g > 110 && g > r + 20 && g > b + 20) green += 1;
    if (b > 120 && b > r + 30) blue += 1;
  }
  return { w: s.width, h: s.height, mean: Number((sum / (n * 3)).toFixed(1)), warm: +(warm / n * 100).toFixed(2), green: +(green / n * 100).toFixed(2), blue: +(blue / n * 100).toFixed(2) };
};
/** % of pixels that differ by more than `tol` in any channel. */
const changedFraction = (a, b, tol = 24) => {
  const x = Uint8ClampedArray.from(a.data), y = Uint8ClampedArray.from(b.data);
  if (x.length !== y.length) return -1;
  let diff = 0, n = 0;
  for (let i = 0; i < x.length; i += 4) {
    n += 1;
    if (Math.abs(x[i] - y[i]) > tol || Math.abs(x[i + 1] - y[i + 1]) > tol || Math.abs(x[i + 2] - y[i + 2]) > tol) diff += 1;
  }
  return +(diff / n * 100).toFixed(2);
};
/** Same, inside a box around (cx, cy) in 0…1 picture coordinates. */
const changedInBox = (a, b, cx, cy, r = 0.06, tol = 24) => {
  const x = Uint8ClampedArray.from(a.data), y = Uint8ClampedArray.from(b.data);
  const w = a.width, h = a.height;
  const x0 = Math.max(0, Math.round(cx * w - r * w)), x1 = Math.min(w - 1, Math.round(cx * w + r * w));
  const y0 = Math.max(0, Math.round(cy * h - r * h)), y1 = Math.min(h - 1, Math.round(cy * h + r * h));
  let diff = 0, n = 0;
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const i = (py * w + px) * 4;
      n += 1;
      if (Math.abs(x[i] - y[i]) > tol || Math.abs(x[i + 1] - y[i + 1]) > tol || Math.abs(x[i + 2] - y[i + 2]) > tol) diff += 1;
    }
  }
  return { pct: +(n ? diff / n * 100 : 0).toFixed(2), px: n };
};
const KEY_NAME = {
  esc: 'Escape', enter: 'Enter', space: 'Space', tab: 'Tab', backspace: 'Backspace',
  up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
  home: 'Home', end: 'End', pgup: 'PageUp', pgdn: 'PageDown', ins: 'Insert', del: 'Delete',
  f1: 'F1', f2: 'F2', f3: 'F3', f4: 'F4', f5: 'F5', f6: 'F6', f7: 'F7', f8: 'F8', f9: 'F9', f10: 'F10',
};
const pressKey = async (name) => {
  const code = ciCode(name);
  /* js-dos' key layer listens on the canvas: focus it first, then send a trusted
   * DOM event. If the caller asked for --ci-keys true, use the API path instead. */
  if (flag('ci-keys', 'false') === 'true' && code !== undefined) {
    await page.evaluate(([c]) => window.__key(c, true), [code]);
    await page.waitForTimeout(60);
    await page.evaluate(([c]) => window.__key(c, false), [code]);
    return;
  }
  const key = KEY_NAME[name.toLowerCase()] ?? (name.length === 1 ? name.toUpperCase() : name);
  const canvas = page.locator('canvas').first();
  await canvas.focus().catch(() => undefined);
  await page.keyboard.press(key);
};

const hexOf = async (p) => {
  try {
    const bytes = await page.evaluate((f) => window.__read(f), p);
    return { path: p, size: bytes.length, hex: Buffer.from(bytes).toString('hex'), head: Buffer.from(bytes).toString('latin1').slice(0, 24) };
  } catch (e) {
    return { path: p, error: String(e).slice(0, 160) };
  }
};
const stdout = () => page.evaluate(() => (window.__stdout ?? []).slice(0, 80));
const mouseCount = () => page.evaluate(() => ({
  moves: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length,
  buttons: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton').length,
}));

if (PHASE === 'setup') {
  report.bootStats = await saveShot('boot');
  report.stdout = await stdout();
  await page.waitForTimeout(SETTLE_MS);
  report.steps.push({ step: 'settled', shot: await saveShot('settled') });
  for (let i = 0; i < KEYS.length; i++) {
    await pressKey(KEYS[i]);
    await page.waitForTimeout(WAIT_MS);
    report.steps.push({ key: KEYS[i], shot: await saveShot(`key${String(i + 1).padStart(2, '0')}-${KEYS[i]}`) });
  }
  report.files = [];
  for (const f of READ) report.files.push(await hexOf(f));
} else if (PHASE === 'files') {
  report.files = [];
  for (const f of READ) report.files.push(await hexOf(f));
} else if (PHASE === 'watch') {
  /* Timed frames with no input at all: what does the guest paint by itself? */
  const n = Number(flag('frames', 8));
  const every = Number(flag('every-ms', 4000));
  report.frames = [];
  for (let i = 0; i < n; i++) {
    report.frames.push({ at: i * every, shot: await saveShot(`watch-${String(i + 1).padStart(2, '0')}`) });
    if (i + 1 < n) await page.waitForTimeout(every);
  }
  report.stdout = await stdout();
  report.files = [];
  for (const f of READ) report.files.push(await hexOf(f));
} else if (PHASE === 'probe') {
  /* Ask the guest's own mouse driver what it reports, in the mode the game uses,
   * and interleave our wire events so the lines say what a guest would see. */
  const lines = async () => (await stdout()).filter((l) => l.includes('MPROBE'));
  const last = async (n) => { const all = await lines(); return [...all.filter((l) => l.includes('drv=')), ...all.slice(-n)]; };
  const step = async (label, act, waitMs = 2200) => {
    if (act) await act();
    await page.waitForTimeout(waitMs);
    const row = { label, lines: await last(3) };
    report.probe.push(row);
    log('probe', row);
  };
  report.probe = [];
  await page.waitForTimeout(3500);
  await step('boot (no input yet)', null);
  await step('absolute move to (0.70,0.62)', () => page.evaluate(() => window.__move(0.7, 0.62)));
  await step('absolute tap at (0.70,0.62)', () => page.evaluate(() => window.__tap(0.7, 0.62, 150)));
  await step('absolute move to (0.20,0.30)', () => page.evaluate(() => window.__move(0.2, 0.3)));
  await step('absolute tap at (0.20,0.30)', () => page.evaluate(() => window.__tap(0.2, 0.3, 150)));
  await step('relative: anchor -6000,-6000 then +1200,+700 mickeys', async () => {
    await page.evaluate(() => { window.__rel(-6000, -6000); window.__rel(-6000, -6000); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.__rel(600, 350); window.__rel(600, 350); });
  });
  await step('tap after the relative walk', () => page.evaluate(() => window.__tap(0.5, 0.5, 150)));
  await saveShot('probe-screen');
} else if (PHASE === 'control') {
  /* Positive control: our own fixtures/dos-mouse guest, same harness, same wire.
   * If this answers, every "the game ignores the mouse" number below is a fact
   * about the game and not about the spike. */
  await page.waitForTimeout(Number(flag('settle-ms', 6000)));
  let base = await shotRaw();
  await saveShot('control-base');
  let base2 = base;
  report.control = [];
  for (const [cx, cy] of [[0.25, 0.3], [0.5, 0.5], [0.75, 0.7]]) {
    await page.evaluate(([x, y, hold]) => window.__tap(x, y, hold), [cx, cy, HOLD_MS]);
    await page.waitForTimeout(1500);
    const now = await shotRaw();
    const row = { aim: [cx, cy], whole: changedFraction(base2, now), atAim: changedInBox(base2, now, cx, cy).pct };
    report.control.push(row);
    log('control', row);
    base2 = now;
  }
  report.controlStdout = (await stdout()).filter((l) => l.includes('MOUSEFIX') || /ver=|driver/i.test(l));
  log('stdout', report.controlStdout);
  await saveShot('control-final');
} else if (PHASE === 'rel') {
  /* ADR 0018's route, walked by hand: anchor at the top-left wall with big
   * negative mickeys, then walk to an aim in chunks, then press. A guest that
   * accumulates relative mickeys (instead of reading an absolute position) only
   * ever sees a pointer if something like this happens. */
  const [pw, ph] = await page.evaluate(() => window.__size());
  const perPixel = Number(flag('per-pixel', 8));
  const chunk = Number(flag('chunk', 100));
  report.picture = [pw, ph];
  report.perPixel = perPixel;
  const aims = (flag('aims', '0.5:0.5;0.695:0.635;0.765:0.42') || '').split(';').map((s) => s.split(':').map(Number));
  report.rel = [];
  for (const [cx, cy] of aims) {
    const before = await shotRaw();
    await page.evaluate(([x, y, w, h, pp, ch]) => window.__walkTap(x, y, w, h, pp, ch, 150), [cx, cy, pw, ph, perPixel, chunk]);
    await page.waitForTimeout(700);
    const now = await shotRaw();
    const row = {
      aim: [cx, cy],
      whole: changedFraction(before, now),
      atAim: changedInBox(before, now, cx, cy).pct,
      topLeft: changedInBox(before, now, 0.04, 0.04).pct,
      mean: [stats(before).mean, stats(now).mean],
      moves: await page.evaluate(() => (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseRelativeMotion').length),
    };
    report.rel.push(row);
    log('rel', row);
    writeFileSync(path.join(SHOTS, `rel-${cx}-${cy}.png`), toPng(now));
  }
  /* and the walk alone, no press: is a pointer drawn at all? */
  const b0 = await shotRaw();
  await page.evaluate(([w, h, pp, ch]) => window.__walk(0.5, 0.5, w, h, pp, ch), [pw, ph, perPixel, chunk]);
  await page.waitForTimeout(700);
  const b1 = await shotRaw();
  report.walkOnly = { whole: changedFraction(b0, b1), centre: changedInBox(b0, b1, 0.5, 0.5).pct };
  log('walk-only', report.walkOnly);
  await saveShot('rel-final');
} else if (PHASE === 'play') {
  /* Keys to press before we look for the map (the game's own first-run dialog). */
  for (const k of (flag('pre-keys', '') || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    await pressKey(k);
    await page.waitForTimeout(Number(flag('pre-key-wait-ms', 3000)));
    report.preKeys = report.preKeys ?? [];
    report.preKeys.push({ key: k, shot: await saveShot(`pre-${report.preKeys.length}`) });
  }
  const seen = [];
  let last = null;
  const t0 = Date.now();
  while (Date.now() - t0 < Number(flag('map-timeout-ms', 150000))) {
    const s = await shotRaw();
    const st = stats(s);
    seen.push({ at: Date.now() - t0, ...st, vsPrev: last ? changedFraction(last, s) : null });
    last = s;
    if (seen.length > 3 && st.green > 8 && st.blue > 15 && seen.at(-1).vsPrev < 1.5 && seen.at(-2).vsPrev < 1.5) break;
    await page.waitForTimeout(2000);
  }
  report.bootFrames = seen.slice(-12);
  report.map = await saveShot('map');
  log('map', report.map);

  /* idle control over one 3 s window */
  const i1 = await shotRaw();
  await page.waitForTimeout(3000);
  const i2 = await shotRaw();
  report.idle = { whole: changedFraction(i1, i2), atDeli: changedInBox(i1, i2, 0.695, 0.635), mean: stats(i2) };
  log('idle', report.idle);

  /* cursor probe: a *move* with no click — a driver that took the mouse paints
     its pointer inside the box around the aim and nowhere else */
  report.cursor = [];
  for (const [cx, cy] of [[0.5, 0.5], [0.695, 0.635], [0.25, 0.35]]) {
    const b1 = await shotRaw();
    await page.waitForTimeout(3000);
    const b2 = await shotRaw();
    const base = changedInBox(b1, b2, cx, cy);
    await page.evaluate(([x, y]) => window.__move(x, y), [cx, cy]);
    await page.waitForTimeout(600);
    const after = await shotRaw();
    report.cursor.push({
      aim: [cx, cy],
      idleBox: base.pct,
      moveBox: changedInBox(b2, after, cx, cy).pct,
      farBox: changedInBox(b2, after, 1 - cx, 1 - cy).pct,
      whole: changedFraction(b2, after),
    });
    log('cursor', report.cursor.at(-1));
  }

  /* aimed taps: the click must beat the idle control, and the screen must *stay*
     different (a state change), not just shimmer */
  const spots = TAPS.length ? TAPS : [[0.695, 0.635], [0.765, 0.42], [0.845, 0.85], [0.36, 0.38]];
  report.clicks = [];
  for (const [cx, cy] of spots) {
    const before = await shotRaw();
    const idle1 = await shotRaw();
    await page.waitForTimeout(3000);
    const idle2 = await shotRaw();
    const idleC = changedFraction(idle1, idle2);
    await page.evaluate(([x, y, hold]) => window.__tap(x, y, hold), [cx, cy, HOLD_MS]);
    await page.waitForTimeout(3000);
    const after3 = await shotRaw();
    await page.waitForTimeout(5000);
    const after8 = await shotRaw();
    const row = {
      aim: [cx, cy],
      idleControl: idleC,
      click3s: changedFraction(before, after3),
      click8s: changedFraction(before, after8),
      box3s: changedInBox(before, after3, cx, cy).pct,
      mean: [stats(before).mean, stats(after8).mean],
      warm: [stats(before).warm, stats(after8).warm],
      green: [stats(before).green, stats(after8).green],
      sent: await mouseCount(),
    };
    report.clicks.push(row);
    log('click', row);
    writeFileSync(path.join(SHOTS, `click-${cx}-${cy}-3s.png`), toPng(after3));
    writeFileSync(path.join(SHOTS, `click-${cx}-${cy}-8s.png`), toPng(after8));
  }
  report.stdout = await stdout();
  report.files = [];
  for (const f of READ) report.files.push(await hexOf(f));
  report.tree = flag('tree', 'false') === 'true' ? await page.evaluate(() => window.__tree()) : undefined;
}

writeFileSync(path.join(OUT, `${PHASE}.json`), JSON.stringify(report, null, 2));
log('done', path.join(OUT, `${PHASE}.json`));
await context.close();
