/*
 * run.mjs — drive REARM.COM through the shipped js-dos player.
 *
 * Forked from spikes/busytown-irq12/run.mjs: the same player.html, the same
 * ci.screenshot measurement, the same map fingerprint and the same "fresh
 * OPFS root per run" rule (js-dos caches a bundle by URL, so a rebuilt bundle
 * served under an old name is silently the old one).  What changes is the
 * sequence around the click: REARM only touches the driver inside a window in
 * which the mouse interrupt has been silent, so the harness has to give it one
 * — a jiggle and a settle pause between "sitting on the map" and "tap the
 * centre" — and the read-out is a `PICR` line.
 *
 *   node spikes/busytown-x/serve.mjs --port 8759 --bundles ~/.cache/rl-work/busytown-rearm/out &
 *   node spikes/busytown-rearm/run.mjs --port 8759 --phase tst  --bundle rearm-tst
 *   node spikes/busytown-rearm/run.mjs --port 8759 --phase game --bundle rearm-game --shot 120
 *
 * Phases
 *   tst   the positive control: DOS prompt, REARM loaded, spikes/busytown-int33log's
 *         own m33tst.com behind the hook.  It must still report
 *         `TST done events=000C presses=0003` for three taps.  If it does not,
 *         REARM is the thing that breaks dispatch and no in-game line it prints
 *         can be believed.
 *   game  boot to the town map, idle control, jiggle + settle (the window REARM
 *         needs), one aimed press at the centre, the location test.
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
const BUNDLE = flag('bundle', 'rearm-game');
const BOOT_MS = num('boot-ms', 30000);
const HOLD_MS = num('hold-ms', 450);
const SHOT = flag('shot', '');
const TAPS = (flag('taps', '0.5:0.5') || '').split(';').filter(Boolean).map((s) => s.split(':').map(Number));
const BASE = `http://127.0.0.1:${PORT}`;
const BACKEND = flag('backend', 'dosbox');
const OPFS = flag('opfs', `rearm-${BUNDLE}`);
const CACHE = flag('cache', '~/.cache/rl-work/busytown-rearm').replace(/^~/, os.homedir());
const PROFILE = path.join(CACHE, 'profile', 'run');
const OUT = path.join(CACHE, 'out');
const REPO = path.resolve(import.meta.dirname, '../..');

const report = { phase: PHASE, bundle: BUNDLE, backend: BACKEND, holdMs: HOLD_MS, opfs: OPFS };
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
const lines = async (prefix) => (await page.evaluate((p0) => (window.__stdout ?? []).filter((l) => l.startsWith(p0)), prefix));
const picr = () => lines('PICR');
const tst = () => lines('TST');
const tap = (x, y, hold) => page.evaluate(([a, b, h]) => window.__tap(a, b, h), [x, y, hold]);
/* REARM's telemetry channel: C:\RARM.TXT, one PICR record per W driver calls,
 * read back through ci.fsReadFile.  Nothing of it touches the game picture. */
/* An fsReadFile miss throws inside the page and takes the player down with it,
 * so the path is taken from fsTree and only ever read when it is really there. */
const recs = async () => {
  const flat = (n, pre) => [{ p: pre + n.name }, ...(n.nodes ?? []).flatMap((k) => flat(k, pre + n.name + '/'))];
  let tree = null;
  try { tree = await page.evaluate(() => window.__tree()); } catch { return null; }
  const want = flat(tree, '').filter((e) => /rarm\.txt$/i.test(e.p)).map((e) => e.p);
  for (const f of want) {
    try {
      const b = await page.evaluate((p0) => window.__read(p0), f);
      if (b && b.length) {
        const text = Buffer.from(b).toString('latin1');
        return { file: f, bytes: b.length, all: text.split('\r\n').filter((l) => l.startsWith('PICR')) };
      }
    } catch { return null; }
  }
  return null;
};
const lastRec = async () => (await recs())?.all?.at(-1) ?? null;
const move = (x, y) => page.evaluate(([a, b]) => window.__move(a, b), [x, y]);
const saveShot = async (name) => {
  const s = await shotRaw();
  const dir = SHOT !== '' ? path.join(REPO, 'docs/screenshots/busytown-1993') : path.join(OUT, 'shots');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${SHOT !== '' ? `${SHOT}-${name}` : `${BUNDLE}-${name}`}.png`);
  writeFileSync(file, toPng(s));
  return { name, file, ...stats(s) };
};

/* The window REARM waits for: driver traffic, no dispatch.  Motion is what
 * makes the driver produce that traffic in the first place, so move around a
 * little before asking the map to react.                                    */
const jiggle = async (ms) => {
  const pts = [[0.42, 0.44], [0.5, 0.5], [0.58, 0.56], [0.5, 0.5], [0.46, 0.52], [0.52, 0.48]];
  const t0 = Date.now();
  let i = 0;
  while (Date.now() - t0 < ms) {
    await move(...pts[i++ % pts.length]);
    await page.waitForTimeout(140);
  }
};

if (PHASE === 'tst') {
  /* positive control: three taps must still hand m33tst.com twelve callbacks */
  await page.waitForTimeout(num('settle-ms', 8000));
  report.banner = await picr();
  log('banner', report.banner);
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
  report.log = await picr();
  log('tst', report.tst);
  log('tstDone', report.tstDone);
  log('picr', report.log);
  report.frame = await saveShot('self');
} else {
  /* game: settle on the map, idle control, give REARM a window, then the tap */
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
  report.log0 = await picr();
  log('log0', report.log0.slice(-4));

  const i1 = await shotRaw();
  await page.waitForTimeout(3000);
  const i2 = await shotRaw();
  report.idle = changedFraction(i1, i2);
  log('idle', report.idle);

  await jiggle(num('jiggle-ms', 6000));
  await page.waitForTimeout(num('settle-after-jiggle-ms', 3000));
  report.logJiggle = (await picr()).slice(-4);
  log('logJiggle', report.logJiggle);
  report.recsBefore = await recs();
  log('recsBefore', report.recsBefore);

  report.clicks = [];
  for (const [cx, cy] of TAPS) {
    const before = await shotRaw();
    await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(4000);
    const after4 = await shotRaw();
    await page.waitForTimeout(5000);
    const after9 = await shotRaw();
    const row = {
      aim: [cx, cy],
      click4s: changedFraction(before, after4),
      click9s: changedFraction(before, after9),
      fpBefore: stats(before),
      fpAfter: stats(after9),
      opened: changedFraction(before, after9) > 20 && !isMap(stats(after9)),
      lines: (await picr()).slice(-4),
      rec: await lastRec(),
      recs: (await recs())?.all?.length ?? 0,
    };
    report.clicks.push(row);
    log('click', row);
    if (row === report.clicks[0]) report.tapShot = await saveShot('tap');
    await jiggle(num('between-ms', 2500));
  }
  report.recsEnd = await recs();
  log('recsEnd', report.recsEnd && { file: report.recsEnd.file, bytes: report.recsEnd.bytes, tail: report.recsEnd.all.slice(-4) });
  report.log1 = await picr();
  report.newLines = report.log1.slice(report.log0.length);
  log('log1', report.log1.slice(-8));
  report.mouseSent = await page.evaluate(() => ({
    moves: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseMotion').length,
    buttons: (window.__mouse.log ?? []).filter((e) => e[0] === 'sendMouseButton').length,
  }));
  log('mouseSent', report.mouseSent);
}

writeFileSync(path.join(OUT, `${BUNDLE}-${PHASE}.json`), JSON.stringify(report, null, 2));
log('done', path.join(OUT, `${BUNDLE}-${PHASE}.json`));
await context.close();
