/*
 * run.mjs — drive PICMASK.COM through the js-dos player and report what the
 * guest's own 8259 registers say while it runs.
 *
 * Adapted from spikes/busytown-x/run.mjs (same player.html, same ci.screenshot
 * measurement, same "fresh OPFS root + fresh profile per run" rule, because
 * js-dos caches a bundle by URL and a rebuilt bundle served under an old name is
 * silently the old one).  The differences: the log lines are `PICM`, the tap
 * default is the CENTRE at a 450 ms hold (spikes/busytown-native: the deli and
 * the tower are not entrances, the doctor's surgery is, and a 12 ms press is not
 * a press), and the location test is the one that spike defined — the map is
 * mean ~141 / warm-yellow ~9.8 / green ~14.1, a location is not that.
 *
 *   node spikes/busytown-x/serve.mjs --port 8759 --bundles ~/.cache/rl-work/busytown-irq12/out &
 *   node spikes/busytown-irq12/run.mjs --port 8759 --phase obs  --bundle pctl           # control, text mode
 *   node spikes/busytown-irq12/run.mjs --port 8759 --phase game --bundle game-pic --shot 101
 *
 * Phases
 *   obs   text mode: read the PICM lines, then send taps, then read them again.
 *         Answers "does the observer work at all" before it is trusted in game.
 *   game  boot to the town map, idle control, aimed taps, location test, and the
 *         PICM lines before and after.
 */
/* global process, console, window */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const num = (n, d) => Number(flag(n, d));
const PORT = num('port', 8759);
const PHASE = flag('phase', 'game');
const BUNDLE = flag('bundle', 'game-pic');
const BOOT_MS = num('boot-ms', 30000);
const HOLD_MS = num('hold-ms', 450);
const SHOT = flag('shot', '');
const TAPS = (flag('taps', '0.5:0.5') || '').split(';').filter(Boolean).map((s) => s.split(':').map(Number));
const OBS_MS = num('obs-ms', 60000);
const BASE = `http://127.0.0.1:${PORT}`;
const BACKEND = flag('backend', 'dosbox');
const OPFS = flag('opfs', `irq12-${BUNDLE}`);
const CACHE = flag('cache', '~/.cache/rl-work/busytown-irq12').replace(/^~/, os.homedir());
const PROFILE = path.join(CACHE, 'profile', flag('profile', BUNDLE));
const OUT = path.join(CACHE, 'out');
const REPO = path.resolve(import.meta.dirname, '../..');

const report = { phase: PHASE, bundle: BUNDLE, backend: BACKEND, holdMs: HOLD_MS };
const log = (label, v) => console.log(`[${label}] ${typeof v === 'string' ? v : JSON.stringify(v)}`);

rmSync(PROFILE, { recursive: true, force: true });
const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1024, height: 768 },
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('console', (m) => { const t = m.text(); if (/error|Error/.test(t)) log('page', t.slice(0, 200)); });
page.on('pageerror', (e) => log('pageerror', String(e).slice(0, 300)));
await page.goto(`${BASE}/player.html?bundle=/bundles/${encodeURIComponent(BUNDLE)}.jsdos&kiosk=true&nocursor=false&capture=false&backend=${encodeURIComponent(BACKEND)}&opfs=${encodeURIComponent(OPFS)}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240_000 });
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
  return { w: s.width, h: s.height, mean: +(sum / (n * 3)).toFixed(1), warm: +(warm / n * 100).toFixed(2), green: +(green / n * 100).toFixed(2), blue: +(blue / n * 100).toFixed(2) };
};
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
const isMap = (s) => s.green > 8 && s.blue > 15 && s.mean > 100;
const picm = async (prefix) => (await page.evaluate((p0) => (window.__stdout ?? []).filter((l) => l.startsWith(p0)), prefix ?? 'PIC'));
const tst = async () => (await page.evaluate(() => (window.__stdout ?? []).filter((l) => l.startsWith('TST'))));
const tap = (x, y, hold) => page.evaluate(([a, b, h]) => window.__tap(a, b, h), [x, y, hold]);
/* One inert Shift press. spikes/busytown-mouse probed the keys on this map and
 * every one of them sat under its idle control, so a Shift make/break asks the
 * TSR for a register dump without asking anything of the game. */
const key = async (code) => {
  await page.evaluate(([c]) => window.__key(c, true), [code]);
  await page.waitForTimeout(150);
  await page.evaluate(([c]) => window.__key(c, false), [code]);
};
const move = (x, y) => page.evaluate(([a, b]) => window.__move(a, b), [x, y]);
const saveShot = async (name) => {
  const s = await shotRaw();
  const dir = SHOT !== '' ? path.join(REPO, 'docs/screenshots/busytown-1993') : path.join(OUT, 'shots');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${SHOT !== '' ? `${SHOT}-${name}` : `${BUNDLE}-${name}`}.png`);
  writeFileSync(file, toPng(s));
  return { name, file, ...stats(s) };
};

if (PHASE === 'obs') {
  /* text mode control: the observer must speak, and n74 must climb with taps */
  report.before = await picm('PIC');
  log('before', report.before);
  for (const [cx, cy] of TAPS) {
    await move(cx, cy);
    await page.waitForTimeout(500);
    await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(1500);
  }
  await page.waitForTimeout(OBS_MS);
  for (const code of (flag('keys', '16;77;16').split(';').map(Number))) {
    await key(code);                             /* each press asks the TSR for  */
    await page.waitForTimeout(700);               /* one more read-out line       */
  }
  report.after = await picm('PIC');
  log('after', report.after.slice(report.before.length));
  report.mouseSent = await page.evaluate(() => ({
    moves: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length,
    buttons: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton').length,
  }));
  log('mouseSent', report.mouseSent);
  report.frame = await saveShot('obs');
} else if (PHASE === 'walk') {
  /* The ADR 0018 shape, aimed at the one point measured to answer.
   * spikes/busytown-x tried relative motion, but at Bruno's Deli — which
   * spikes/busytown-native then showed is not an entrance in either engine. */
  const seen = [];
  let last = null;
  const t0 = Date.now();
  while (Date.now() - t0 < num('map-timeout-ms', 180000)) {
    const sh = await shotRaw();
    const st = stats(sh);
    seen.push({ at: Date.now() - t0, ...st, vsPrev: last ? changedFraction(last, sh) : null });
    last = sh;
    if (seen.length > 3 && isMap(st) && seen.at(-1).vsPrev < 1.5 && seen.at(-2).vsPrev < 1.5) break;
    await page.waitForTimeout(2500);
  }
  report.map = await saveShot('map');
  log('map', report.map);
  const i1 = await shotRaw();
  await page.waitForTimeout(3000);
  const i2 = await shotRaw();
  report.idle = changedFraction(i1, i2);
  log('idle', report.idle);
  const perPixel = num('perpixel', 1);
  const chunk = num('chunk', 128);
  for (const [cx, cy] of TAPS) {
    const before = await shotRaw();
    await page.evaluate(([a, b, px, py, pp, ch, hold]) => window.__walkTap(a, b, px, py, pp, ch, hold),
      [cx, cy, num('px', 640), num('py', 960), perPixel, chunk, HOLD_MS]);
    await page.waitForTimeout(4000);
    const after4 = await shotRaw();
    await page.waitForTimeout(5000);
    const after9 = await shotRaw();
    report.walk = {
      aim: [cx, cy], perPixel, chunk,
      click4s: changedFraction(before, after4),
      click9s: changedFraction(before, after9),
      fpBefore: stats(before), fpAfter: stats(after9),
      opened: changedFraction(before, after9) > 20 && !isMap(stats(after9)),
      lines: (await picm('PIC7')).slice(-3),
    };
    log('walk', report.walk);
    report.walkShot = await saveShot('walk');
  }
  report.log = await picm('PIC');
  log('log', report.log.slice(-6));
} else if (PHASE === 'self') {
  /* Transparency control for the T hook: our own /0Ch client must still report
   * 12 callbacks and 3 presses for 3 taps (spikes/busytown-x measured exactly
   * that bare).  Fewer means this observer is the thing that breaks dispatch,
   * and no in-game line it prints can be trusted.                            */
  await page.waitForTimeout(num('settle-ms', 8000));
  report.logBefore = await picm('PIC');
  report.tstBefore = await tst();
  log('tstBefore', report.tstBefore);
  for (const [cx, cy] of TAPS) {
    await move(cx, cy);
    await page.waitForTimeout(600);
    await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(1600);
  }
  report.tstDone = null;
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(3000);
    const t = await tst();
    if (t.some((l) => l.includes('TST done'))) { report.tstDone = t.at(-1); break; }
  }
  report.tst = await tst();
  report.log = await picm('PIC');
  log('tst', report.tst);
  log('tstDone', report.tstDone);
  report.frame = await saveShot('self');
} else {
  /* game: settle on the map, idle control, aimed taps, the PICM lines throughout */
  const seen = [];
  let last = null;
  const t0 = Date.now();
  while (Date.now() - t0 < num('map-timeout-ms', 180000)) {
    const s = await shotRaw();
    const st = stats(s);
    seen.push({ at: Date.now() - t0, ...st, vsPrev: last ? changedFraction(last, s) : null });
    last = s;
    if (seen.length > 3 && isMap(st) && seen.at(-1).vsPrev < 1.5 && seen.at(-2).vsPrev < 1.5) break;
    await page.waitForTimeout(2500);
  }
  report.bootFrames = seen.slice(-4);
  report.map = await saveShot('map');
  log('map', report.map);
  report.log0 = await picm('PIC');
  log('log0', report.log0.slice(-6));

  const i1 = await shotRaw();                     /* no readout before the click   */
  await page.waitForTimeout(3000);
  const i2 = await shotRaw();
  report.idle = { whole: changedFraction(i1, i2), atCentre: stats(i1).mean === stats(i2).mean };
  log('idle', report.idle);

  report.clicks = [];
  for (const [cx, cy] of TAPS) {
    const before = await shotRaw();
    const idle1 = await shotRaw();
    await page.waitForTimeout(3000);
    const idle2 = await shotRaw();
    await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(4000);
    const after4 = await shotRaw();
    await page.waitForTimeout(5000);
    const after9 = await shotRaw();
    const row = {
      aim: [cx, cy],
      idleControl: changedFraction(idle1, idle2),
      click4s: changedFraction(before, after4),
      click9s: changedFraction(before, after9),
      fpBefore: stats(before),
      fpAfter: stats(after9),
      opened: changedFraction(before, after9) > 20 && !isMap(stats(after9)),
      n74: (await picm('PIC')).at(-1) ?? null,
      afterKey: null,
    };
    report.clicks.push(row);
    log('click', row);
    if (row === report.clicks[0]) report.tapShot = await saveShot('tap');
    /* Only now, with the pictures taken, ask the TSR for its registers: the
     * readout is a DOS write, and a DOS write lands on the guest's own screen
     * — a run that printed during its own click window measured its own text
     * as a 9.91 % "click response". */
    await key(16);
    row.afterKey = (await picm('PIC')).at(-1) ?? null;
    log('afterKey', row.afterKey);
  }
  await key(16);
  report.log1 = await picm('PIC');
  report.newLines = report.log1.slice(report.log0.length);
  log('log1', report.log1);
  report.mouseSent = await page.evaluate(() => ({
    moves: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length,
    buttons: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton').length,
  }));
}

writeFileSync(path.join(OUT, `${BUNDLE}-${PHASE}.json`), JSON.stringify(report, null, 2));
log('done', path.join(OUT, `${BUNDLE}-${PHASE}.json`));
await context.close();
