/*
 * run.mjs — drive the INT 33h probe inside the js-dos harness.
 *
 * Copied from spikes/busytown-int33log/run.mjs and extended for this spike:
 *   --backend dosbox|dosboxX   (put on the player URL; player.html forwards it
 *                               to Dos(), exactly like src/runtime/jsdos.ts does
 *                               from the launch config)
 *   --opfs <root>              (a fresh OPFS root per run: js-dos caches a
 *                               bundle by URL, so a rebuilt bundle served at an
 *                               old name is silently the old one)
 *   --profile <name>           (a fresh browser profile dir per run, same reason)
 *   --tst-wait-ms              (poll for the guest's own 'TST wait' line instead
 *                               of sleeping blind)
 *
 *
 *   node spikes/busytown-int33log/serve.mjs --port 9187 &
 *   node spikes/busytown-int33log/run.mjs --port 9187 --phase try --bundle game-m33 \
 *        --shot 64
 *
 * Phases
 *   try   boot, wait for the town map, read the M33 lines out of the guest's
 *         stdout, then measure the three things that matter and print the log
 *         again: does a *move* paint a cursor, does a *tap* open something, and
 *         did either of them change what the game asks the driver.
 *   ctl   positive control for the logger itself: our own fixtures/dos-mouse
 *         guest behind the same hook. If its calls do not show up here, the
 *         logger is broken and every reading below is worthless.
 *
 * Frames are `ci.screenshot()` — the guest's own picture, no DOM scaling in the
 * numbers. `--shot NN` writes docs/screenshots/busytown-1993/NN-<label>.png.
 */
/* global process, console, Buffer, window */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', 9187));
const PHASE = flag('phase', 'try');
const BUNDLE = flag('bundle', 'game-m33');
const BOOT_MS = Number(flag('boot-ms', 40000));
const HOLD_MS = Number(flag('hold-ms', 140));
const SHOT = flag('shot', '');
const TAPS = (flag('taps', '') || '').split(';').filter(Boolean).map((s) => s.split(':').map(Number));
const BASE = `http://127.0.0.1:${PORT}`;
const BACKEND = flag('backend', 'dosbox');
const OPFS = flag('opfs', `btwx-${BUNDLE}`);
const CACHE = flag('cache', '~/.cache/rl-work/busytown-x').replace(/^~/, os.homedir());
const PROFILE = path.join(CACHE, 'profile', flag('profile', BUNDLE));
const OUT = path.join(CACHE, 'out');
const SHOTS = path.join(OUT, 'shots');
const REPO = path.resolve(import.meta.dirname, '../..');
mkdirSync(SHOTS, { recursive: true });

const report = { phase: PHASE, bundle: BUNDLE, base: BASE, steps: [] };
const log = (label, v) => console.log(`[${label}] ${typeof v === 'string' ? v : JSON.stringify(v)}`);

import { rmSync } from 'node:fs';
rmSync(PROFILE, { recursive: true, force: true });   // js-dos caches by URL: never reuse a profile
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
const saveShot = async (name) => {
  const s = await shotRaw();
  const file = path.join(SHOT !== '' ? path.join(REPO, 'docs/screenshots/busytown-1993') : SHOTS,
    `${SHOT !== '' ? `${SHOT}-${name}` : `${BUNDLE}-${name}`}.png`);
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
const m33 = async () => (await page.evaluate(() => (window.__stdout ?? []).slice(0, 600))).filter((l) => l.startsWith('M33'));
const stdoutTail = async (n) => (await page.evaluate((c) => (window.__stdout ?? []).slice(-c), n));
const mouseCount = () => page.evaluate(() => ({
  moves: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length,
  buttons: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton').length,
}));

if (PHASE === 'tst') {
  /* Self-test: m33tst.com calls a known list of functions and then waits for
   * events; compare its own TST lines with what the logger recorded. */
  const wantWait = flag('want', 'TST') !== 'none';
  if (wantWait) {
    const t0 = Date.now();
    while (Date.now() - t0 < Number(flag('tst-wait-ms', 90000))) {
      const t = (await stdoutTail(200)).filter((l) => l.startsWith('TST'));
      if (t.some((l) => l.includes('TST wait'))) break;
      await page.waitForTimeout(1500);
    }
    report.tstBefore = (await stdoutTail(400)).filter((l) => l.startsWith('TST'));
    log('tstBefore', report.tstBefore);
  }
  await page.waitForTimeout(Number(flag('settle-ms', 4000)));
  report.log0 = await m33();
  report.tst = (await stdoutTail(400)).filter((l) => l.startsWith('TST'));
  log('tst', report.tst);
  log('log0', report.log0);
  for (const [cx, cy] of [[0.3, 0.35], [0.6, 0.5], [0.7, 0.65]]) {
    await page.evaluate(([x, y]) => window.__move(x, y), [cx, cy]);
    await page.waitForTimeout(600);
    await page.evaluate(([x, y, hold]) => window.__tap(x, y, hold), [cx, cy, HOLD_MS]);
    await page.waitForTimeout(1600);
  }
  report.tstDone = null;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(3000);
    const t = (await stdoutTail(400)).filter((l) => l.startsWith('TST'));
    if (t.some((l) => l.includes('TST done'))) { report.tstDone = t[t.length - 1]; break; }
  }
  log('tstDone', report.tstDone);
  report.log1 = await m33();
  report.tstEnd = (await stdoutTail(400)).filter((l) => l.startsWith('TST'));
  log('log1', report.log1);
  log('tstEnd', report.tstEnd);
  await saveShot('tst-final');
} else if (PHASE === 'watch') {
  /* No input at all: frames and the log, so "the game left the map" can be told
   * apart from "the logger made it leave". */
  const n = Number(flag('frames', 10));
  const every = Number(flag('every-ms', 6000));
  report.frames = [];
  for (let i = 0; i < n; i++) {
    const st = stats(await shotRaw());
    report.frames.push({ at: i * every, ...st, log: (await m33()).length });
    log('frame', report.frames.at(-1));
    if (i + 1 < n) await page.waitForTimeout(every);
  }
  report.log0 = await m33();
  log('log0', report.log0.slice(0, 40));
  report.stdout = await stdoutTail(24);
  log('stdout', report.stdout);
  await saveShot('watch');
} else if (PHASE === 'ctl') {
  /* Positive control for the logger: our own fixture, same hook, same harness. */
  await page.waitForTimeout(Number(flag('settle-ms', 8000)));
  report.log0 = await m33();
  log('log0', report.log0);
  let base2 = await shotRaw();
  report.control = [];
  for (const [cx, cy] of [[0.25, 0.3], [0.5, 0.5], [0.75, 0.7]]) {
    await page.evaluate(([x, y, hold]) => window.__tap(x, y, hold), [cx, cy, HOLD_MS]);
    await page.waitForTimeout(2500);
    const now = await shotRaw();
    report.control.push({ aim: [cx, cy], whole: changedFraction(base2, now), atAim: changedInBox(base2, now, cx, cy).pct });
    base2 = now;
  }
  report.log1 = await m33();
  report.guest = (await stdoutTail(30)).filter((l) => l.includes('MOUSEFIX'));
  log('control', report.control);
  log('log1', report.log1);
  await saveShot('ctl-final');
} else {
  /* try: wait for the map, read the log, probe the cursor, tap, read it again. */
  const seen = [];
  let last = null;
  const t0 = Date.now();
  while (Date.now() - t0 < Number(flag('map-timeout-ms', 150000))) {
    const s = await shotRaw();
    const st = stats(s);
    seen.push({ at: Date.now() - t0, ...st, vsPrev: last ? changedFraction(last, s) : null });
    last = s;
    if (seen.length > 3 && st.green > 8 && st.blue > 15 && seen.at(-1).vsPrev < 1.5 && seen.at(-2).vsPrev < 1.5) break;
    await page.waitForTimeout(2500);
  }
  report.bootFrames = seen.slice(-6);
  report.map = await saveShot('map');
  log('map', report.map);
  report.log0 = await m33();
  log('log0', report.log0);

  /* idle control: two frames, no input */
  const i1 = await shotRaw();
  await page.waitForTimeout(3000);
  const i2 = await shotRaw();
  report.idle = { whole: changedFraction(i1, i2), atDeli: changedInBox(i1, i2, 0.695, 0.635) };
  log('idle', report.idle);

  /* cursor probe: a move and nothing else */
  report.cursor = [];
  for (const [cx, cy] of [[0.5, 0.5], [0.695, 0.635]]) {
    const b1 = await shotRaw();
    await page.waitForTimeout(3000);
    const b2 = await shotRaw();
    const base = changedInBox(b1, b2, cx, cy);
    await page.evaluate(([x, y]) => window.__move(x, y), [cx, cy]);
    await page.waitForTimeout(700);
    const after = await shotRaw();
    report.cursor.push({ aim: [cx, cy], idleBox: base.pct, moveBox: changedInBox(b2, after, cx, cy).pct, whole: changedFraction(b2, after) });
    log('cursor', report.cursor.at(-1));
    if (cy === 0.635) report.cursorShot = await saveShot('hover');
  }

  /* aimed taps: must beat the idle control and stay different */
  const spots = TAPS.length ? TAPS : [[0.695, 0.635], [0.765, 0.42], [0.36, 0.38]];
  report.clicks = [];
  for (const [cx, cy] of spots) {
    const before = await shotRaw();
    const idle1 = await shotRaw();
    await page.waitForTimeout(3000);
    const idle2 = await shotRaw();
    await page.evaluate(([x, y, hold]) => window.__tap(x, y, hold), [cx, cy, HOLD_MS]);
    await page.waitForTimeout(3000);
    const after3 = await shotRaw();
    await page.waitForTimeout(5000);
    const after8 = await shotRaw();
    const row = {
      aim: [cx, cy],
      idleControl: changedFraction(idle1, idle2),
      click3s: changedFraction(before, after3),
      click8s: changedFraction(before, after8),
      box3s: changedInBox(before, after3, cx, cy).pct,
      mean: [stats(before).mean, stats(after8).mean],
      sent: await mouseCount(),
    };
    report.clicks.push(row);
    log('click', row);
    writeFileSync(path.join(SHOTS, `${BUNDLE}-click-${cx}-${cy}-8s.png`), toPng(after8));
    if (row === report.clicks[0]) report.tapShot = await saveShot('tap');
  }
  report.log1 = await m33();
  log('log1', report.log1);
  report.newLines = report.log1.slice(report.log0.length);
  report.stdout = await stdoutTail(12);
}

report.backend = BACKEND;
writeFileSync(path.join(OUT, `${BUNDLE}-${PHASE}.json`), JSON.stringify(report, null, 2));
log('done', path.join(OUT, `${BUNDLE}-${PHASE}.json`));
await context.close();
