/*
 * run.mjs — ADR 0018's RELATIVE wire, aimed at the one point that answers, on the
 * backend whose mickey path reports non-zero SI/DI (spikes/busytown-x table: on
 * dosboxX the /0Ch callback is handed SI=0080,DI=0048; on dosbox SI/DI are 0).
 *
 * Adapted from spikes/busytown-irq12/run.mjs (same player.html served by
 * spikes/busytown-x/serve.mjs, same ci.screenshot() measurement, same fresh-OPFS +
 * fresh-profile rule, same default aim of the doctor's surgery at (0.5,0.5) with a
 * 450 ms hold — spikes/busytown-native: a 12 ms press is not a press).  Two things
 * this file adds, both because earlier spikes were burned by them:
 *
 *   1. every measurement frame is the BRIGHTEST of `--tries` grabs (spikes/busytown-mouse:
 *      five grabs of one still map measured mean 205,165,20,178,178 — a near-black frame
 *      with nothing to cause it), and
 *   2. every diff is reported as TWELVE HORIZONTAL BANDS, not one number.  An observer
 *      that prints into the guest picture measures 5-10 % change with the game doing
 *      nothing (spikes/busytown-irq12 §3 bug 2: rows 0-87 only).  A picture that really
 *      left the map changes in every band.
 *
 * Phases
 *   ctl   positive control on our own fixtures/dos-mouse/MOUSE.COM: absolute taps must
 *         print 3x `MOUSEFIX PRESS`, then the relative wire must print its own PRESS with
 *         a col/row that the *mickeys* produced (not the absolute aim), which is the only
 *         way this harness can prove the relative path is alive before it is believed
 *         about a game that answers nothing.
 *   rel   the experiment: boot to the town map, idle control, __walkTap at the centre,
 *         band diff at 4 s / 9 s, fingerprint.
 *   abs   the shipped absolute path on the same bundle/backend, as the in-session
 *         negative baseline (0-0.5 % expected from spikes/busytown-x §2).
 *
 *   node spikes/busytown-x/serve.mjs --port 8763 --bundles ~/.cache/rl-work/busytown-core/out &
 *   node spikes/busytown-core/run.mjs --port 8763 --phase ctl --bundle ctl --backend dosboxX
 *   node spikes/busytown-core/run.mjs --port 8763 --phase rel --bundle game --backend dosboxX --shot 141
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
const PORT = num('port', 8763);
const PHASE = flag('phase', 'rel');
const BUNDLE = flag('bundle', 'game');
const BOOT_MS = num('boot-ms', 30000);
const HOLD_MS = num('hold-ms', 450);
const SHOT = flag('shot', '');
const TAPS = (flag('taps', '0.5:0.5') || '').split(';').filter(Boolean).map((s) => s.split(':').map(Number));
const BASE = `http://127.0.0.1:${PORT}`;
const BACKEND = flag('backend', 'dosboxX');
const OPFS = flag('opfs', `core-${BUNDLE}-${BACKEND}`);
const CACHE = flag('cache', '~/.cache/rl-work/busytown-core').replace(/^~/, os.homedir());
const PROFILE = path.join(CACHE, 'profile', 'one');      /* one profile, per the task rules */
const OUT = path.join(CACHE, 'out');
const REPO = path.resolve(import.meta.dirname, '../..');
const PIXELS = flag('px', '640').split(',').map(Number);  /* guest coordinate space */
const CHUNK = num('chunk', 128);                          /* ADR 0018: >120/packet loses deltas */
const TRIES = num('tries', 4);
/* '0018' = anchor + flush + chunked walk + flush + press (the app's relative
 * forwarder); 'burst' = spikes/busytown-x's one synchronous walk (what
 * spikes/busytown-irq12 --phase walk sent). */
const SHAPE = flag('shape', '0018');
const SX = num('sx', 1);                                  /* guest px per mickey, X */
const SY = num('sy', 0.5);                                /* … and Y (native §2: 0.5) */
const FLUSH = num('flush-ms', 150);                       /* ADR 0018 POINTER_DEFAULTS */

const report = { phase: PHASE, bundle: BUNDLE, backend: BACKEND, holdMs: HOLD_MS, chunk: CHUNK, coordSpace: PIXELS, shape: SHAPE, scaleX: SX, scaleY: SY, flushMs: FLUSH };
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
/* The row-band test: the whole-picture number is the one that lies. */
const bands = (a, b, count = 12, tol = 24) => {
  const x = Uint8ClampedArray.from(a.data), y = Uint8ClampedArray.from(b.data);
  if (x.length !== y.length) return [-1];
  const w = a.width, h = a.height, row = w * 4, out = [];
  for (let k = 0; k < count; k += 1) {
    const r0 = Math.floor((k * h) / count), r1 = Math.floor(((k + 1) * h) / count);
    let diff = 0, n = 0;
    for (let r = r0; r < r1; r += 1) {
      for (let i = r * row; i < (r + 1) * row; i += 4) {
        n += 1;
        if (Math.abs(x[i] - y[i]) > tol || Math.abs(x[i + 1] - y[i + 1]) > tol || Math.abs(x[i + 2] - y[i + 2]) > tol) diff += 1;
      }
    }
    out.push(+(diff / n * 100).toFixed(1));
  }
  return out;
};
const bandSpread = (bs) => bs.filter((v) => v > 3).length;
const isMap = (s) => s.green > 8 && s.blue > 15 && s.mean > 100;
const stdout = (prefix) => page.evaluate((p0) => (window.__stdout ?? []).filter((l) => l.startsWith(p0)), prefix ?? '');
const tap = (x, y, hold) => page.evaluate(([a, b, h]) => window.__tap(a, b, h), [x, y, hold]);
const move = (x, y) => page.evaluate(([a, b]) => window.__move(a, b), [x, y]);
const walkTap = (x, y, pp) => SHAPE === '0018'
  ? page.evaluate(([a, b, px, py, scx, scy, ch, fl, h]) => window.__adr0018(
      { gx: a, gy: b, width: px, height: py, scaleX: scx, scaleY: scy, chunk: ch, flushMs: fl, hold: h }),
    [x, y, PIXELS[0], PIXELS[1], SX, SY, CHUNK, FLUSH, HOLD_MS])
  : page.evaluate(([a, b, px, py, sc, ch, h]) => window.__walkTap(a, b, px, py, sc, ch, h),
      [x, y, PIXELS[0], PIXELS[1], pp ?? 1, CHUNK, HOLD_MS]);
const wire = () => page.evaluate(() => (window.__mouse.log ?? []).filter((e) => String(e[0]).startsWith('sendMouse')).length);
/* one measurement frame = brightest of N grabs, all four means kept */
const grab = async () => {
  let best = null; const means = []; const ys = [];
  for (let i = 0; i < TRIES; i += 1) {
    const s = await shotRaw(); const st = stats(s);
    means.push(st.mean); ys.push(st.warm);
    if (best === null || st.mean > best.st.mean) best = { s, st };
    if (i + 1 < TRIES) await page.waitForTimeout(450);
  }
  return { ...best, means, ys };
};
const saveShot = async (name, g) => {
  const dir = SHOT !== '' ? path.join(REPO, 'docs/screenshots/busytown-1993') : path.join(OUT, 'shots');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${SHOT !== '' ? `${SHOT}-${name}` : `${BUNDLE}-${PHASE}-${name}`}.png`);
  writeFileSync(file, toPng(g.s));
  return { name, file, ...g.st, means: g.means, yellow: g.ys };
};
const settleMap = async () => {
  const t0 = Date.now(); let last = null; const seen = [];
  while (Date.now() - t0 < num('map-timeout-ms', 180000)) {
    const g = await grab();
    seen.push({ at: Date.now() - t0, ...g.st, vsPrev: last ? changedFraction(last, g.s) : null });
    last = g.s;
    if (seen.length > 3 && isMap(g.st) && seen.at(-1).vsPrev < 1.5 && seen.at(-2).vsPrev < 1.5) break;
    await page.waitForTimeout(2500);
  }
  return { seen: seen.slice(-4) };
};

if (PHASE === 'wire') {
  /* ---------------- the eaten first tap, measured at the wire ----------------
   * The app's tap is not one shaped walk: `attachPointerInput` sees a trusted
   * `pointermove` ~120 ms before the `pointerdown`, queues a walk for it, and —
   * while the belief is not trusted — sends the anchor batch and the walk batch
   * in the SAME poll (it only pauses after an anchor when the press queued the
   * walk). One guest poll adds every mickey it was handed, so the pair arrives as
   * one sum: a walk from wherever the guest's own pointer happened to be. This
   * phase sends `--mode`'s shape as the FIRST tap into a fresh map and reports the
   * picture diff plus the timed message list, so the fix is chosen by measurement.
   *   as-is   = what the shipped forwarder sends today
   *   paced   = anchor, one poll, walk, one poll, press
   *   double  = paced twice (the first pass sacrificed, the second pressed on)
   *   unpaced = the anchor and the walk in one poll, then press                */
  report.mode = flag('mode', 'as-is');
  const s = await settleMap();
  report.settle = s;
  const map = await grab();
  report.map = await saveShot('map', map);
  log('map', report.map);
  if (!isMap(map.st)) throw new Error(`not on the town map: ${JSON.stringify(map.st)}`);
  report.idle = { pct: changedFraction(map.s, (await grab()).s), atCentre: true };
  log('idle', report.idle);
  const before = await grab();
  report.plan = await page.evaluate((o) => window.__appwire(o), {
    gx: TAPS[0][0], gy: TAPS[0][1], width: PIXELS[0], height: PIXELS[1],
    scaleX: SX, scaleY: SY, chunk: CHUNK, flushMs: FLUSH, hold: HOLD_MS, mode: report.mode,
  });
  log('plan', { mode: report.mode, targetPx: report.plan.targetPx, overscan: report.plan.overscan, pressAfterMs: report.plan.pressAt - report.plan.startAt, timed: report.plan.timed });
  await page.waitForTimeout(4000);
  const a4 = await grab();
  await page.waitForTimeout(5000);
  const a9 = await grab();
  report.tap = {
    aim: TAPS[0], mode: report.mode, idleControl: report.idle.pct,
    click4s: changedFraction(before.s, a4.s), click9s: changedFraction(before.s, a9.s),
    bands: bands(before.s, a9.s), bandsOver3pp: bandSpread(bands(before.s, a9.s)),
    fpAfter: a9.st, isMap: isMap(a9.st),
  };
  report.tap.opened = report.tap.click9s > 50 && report.tap.bandsOver3pp >= 10;
  report.wire = await page.evaluate(() => (window.__mouse.log ?? []).filter((e) => String(e[0]).startsWith('sendMouse')));
  log('tap', report.tap);
  report.shot = await saveShot('after', a9);
} else if (PHASE === 'ctl') {
  /* -------- positive control: fixtures/dos-mouse on this backend -------- */
  await page.waitForTimeout(num('settle-ms', 9000));
  report.banner = (await stdout('MOUSEFIX'))[0] ?? null;
  log('banner', report.banner);
  report.sizes = await page.evaluate(() => window.__size());
  const base = await grab();
  report.idle = changedFraction(base.s, (await grab()).s);
  log('idle', report.idle);
  /* (a) the shipped absolute path: three aimed taps, each must print a PRESS line */
  report.absolute = [];
  for (const [cx, cy] of TAPS) {
    const before = await grab();
    const n0 = (await stdout('MOUSEFIX PRESS')).length;
    await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(2500);
    const after = await grab();
    const lines = (await stdout('MOUSEFIX PRESS')).slice(n0);
    const row = { aim: [cx, cy], press: lines, changed: changedFraction(before.s, after.s), bands: bands(before.s, after.s), bandsOver3pp: bandSpread(bands(before.s, after.s)), yellowAfter: after.st.warm, idle: report.idle };
    report.absolute.push(row); log('absolute', row);
  }
  report.absShot = await saveShot('abs', await grab());
  /* (b) the ADR 0018 relative wire: home to (0,0), walk, press.  The PRESS line
   *     carries the col/row the guest actually got, i.e. the mickey result.     */
  report.relative = [];
  for (const [cx, cy] of TAPS) {
    const before = await grab();
    const n0 = (await stdout('MOUSEFIX PRESS')).length;
    report.lastPlan = await walkTap(cx, cy, num('perpixel', 1));
    await page.waitForTimeout(2500);
    const after = await grab();
    const lines = (await stdout('MOUSEFIX PRESS')).slice(n0);
    const row = { aim: [cx, cy], shape: SHAPE, plan: report.lastPlan, press: lines, changed: changedFraction(before.s, after.s), bands: bands(before.s, after.s), bandsOver3pp: bandSpread(bands(before.s, after.s)), wireMoves: await wire() };
    report.relative.push(row); log('relative', row);
  }
  report.relShot = await saveShot('rel', await grab());
  report.pressCount = (await stdout('MOUSEFIX PRESS')).length;
  report.presses = await stdout('MOUSEFIX PRESS');
  report.mouseLog = await page.evaluate(() => (window.__mouse.log ?? []).filter((e) => String(e[0]).startsWith('sendMouse')).slice(-14));
  report.controlPasses = report.pressCount >= TAPS.length * 2;
  log('controlPasses', `${report.controlPasses} (${report.pressCount} presses)`);
} else if (PHASE === 'press') {
  /* Attribution control: the button, and NOTHING else.  If a bare press on this
   * backend opened a location then the finding would be 'any click on dosboxX',
   * not 'the mickey path', and the recipe/ADR would read differently. */
  const s = await settleMap();
  report.settle = s;
  const map = await grab();
  report.map = await saveShot('map', map);
  log('map', report.map);
  if (!isMap(map.st)) throw new Error(`not on the town map: ${JSON.stringify(map.st)}`);
  report.idle = { pct: changedFraction(map.s, (await grab()).s), atCentre: true };
  log('idle', report.idle);
  const before = await grab();
  await page.evaluate(async (h) => {
    window.__ci.sendMouseButton(0, true);
    await new Promise((r) => setTimeout(r, h));
    window.__ci.sendMouseButton(0, false);
  }, HOLD_MS);
  await page.waitForTimeout(4000);
  const a4 = await grab();
  await page.waitForTimeout(5000);
  const a9 = await grab();
  report.pressOnly = { click4s: changedFraction(before.s, a4.s), click9s: changedFraction(before.s, a9.s), bands: bands(before.s, a9.s), fpAfter: a9.st, idle: report.idle.pct };
  log('pressOnly', report.pressOnly);
  report.shot = await saveShot('press', a9);
  report.opened = false;
} else {
  /* -------- the game -------- */
  const s = await settleMap();
  report.settle = s;
  const map = await grab();
  report.map = await saveShot('map', map);
  log('map', report.map);
  if (!isMap(map.st)) throw new Error(`not on the town map: ${JSON.stringify(map.st)}`);
  report.idle = { pct: changedFraction(map.s, (await grab()).s), atCentre: true };
  log('idle', report.idle);
  const rows = [];
  for (const [cx, cy] of TAPS) {
    const before = await grab();
    const row = { aim: [cx, cy] };
    if (PHASE === 'rel') row.plan = await walkTap(cx, cy, num('perpixel', 1));
    else await tap(cx, cy, HOLD_MS);
    await page.waitForTimeout(4000);
    const a4 = await grab();
    await page.waitForTimeout(5000);
    const a9 = await grab();
    row.idleControl = report.idle.pct;
    row.click4s = changedFraction(before.s, a4.s);
    row.click4sBands = bands(before.s, a4.s);
    row.click9s = changedFraction(before.s, a9.s);
    row.click9sBands = bands(before.s, a9.s);
    row.bandsOver3pp = bandSpread(row.click9sBands);
    row.fpBefore = stats(before.s);
    row.fpAfter = a9.st;
    row.meansAfter = a9.means;
    row.opened = row.click9s > 50 && report.idle.pct < 1 && row.bandsOver3pp >= 10;
    row.wireMoves = await wire();
    rows.push(row);
    log('click', row);
    row.shot = await saveShot('after', a9);
  }
  report.clicks = rows;
  report.opened = rows.some((r) => r.opened);
  log('opened', report.opened);

  /* Follow-ups on the same wire: `--then 0.86:0.90;0.5:0.5` sends the same
   * anchor+walk+press at further aims, which is how this spike checks that one
   * lucky frame is not the story — the EXIT sign at the bottom right of every
   * location (see 141-after.png) must put the town map back, and the next
   * centre press must open a location again.  Measured against the PREVIOUS
   * picture, not the pre-click one. */
  const then = (flag('then', '') || '').split(';').filter(Boolean).map((s) => s.split(':').map(Number));
  report.then = [];
  let prev = rows.length ? (await grab()) : map;
  for (const [cx, cy] of then) {
    await walkTap(cx, cy, num('perpixel', 1));
    await page.waitForTimeout(num('then-ms', 7000));
    const g = await grab();
    const row = { aim: [cx, cy], vsPrev: changedFraction(prev.s, g.s), bands: bands(prev.s, g.s), bandsOver3pp: bandSpread(bands(prev.s, g.s)), fp: g.st, isMap: isMap(g.st) };
    report.then.push(row); log('then', row);
    row.shot = await saveShot(`then${report.then.length}`, g);
    prev = g;
  }
}

writeFileSync(path.join(OUT, `${BUNDLE}-${PHASE}-${BACKEND}${PHASE === 'wire' ? '-' + flag('mode', 'as-is') : ''}.json`), JSON.stringify(report, null, 2));
log('done', path.join(OUT, `${BUNDLE}-${PHASE}-${BACKEND}.json`));
await context.close();
