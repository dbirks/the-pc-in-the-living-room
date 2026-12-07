/*
 * probe-run.mjs — the emulator's own INT 33h numbers, read off PROBE.COM's stdout.
 *
 *   ./spikes/win31-int33/build.sh
 *   node spikes/win31-int33/mk-probe-spec.mjs spikes/win31-int33/out/spec-probe.json
 *   node spikes/win31/mk-bundle.mjs spikes/win31-int33/out/probe.jsdos spikes/win31-int33/out/spec-probe.json
 *   node spikes/win31-int33/probe-run.mjs --port 9681 --bundle spikes/win31-int33/out/probe.jsdos
 *
 * Why the DOS probe and not just the Windows measurement: VBMOUSE.DRV decides *absolute
 * or relative* from one bit — bit 8 of the event word the INT 33h user callback gets
 * (javispedro's extension, DOSBox-X commit aec29ce2, "set int33 event status bit 8 when
 * passing absolute mouse coordinates"). A Windows cursor that lands somewhere odd is a
 * symptom; AX inside the callback is the cause. This script prints, for each absolute
 * tap the runtime would send: the banner (driver presence, version, max coordinates,
 * window), every callback event (ax/bx/cx/dx/si/di) and the polled position.
 *
 * The guest is DOS in text mode, so its own coordinate space is not the Windows guest's
 * — the *callback protocol* is, and that is the question.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const PORT = Number(flag('port', 9681));
const BASE = flag('base', `http://127.0.0.1:${PORT}`);
const BUNDLE = flag('bundle', 'spikes/win31-int33/out/probe.jsdos');
const PAGE = flag('page', '/spikes/win31-int33/probe.html');
const BACKEND = flag('backend', 'dosboxX');
const CAPTURE = flag('capture', '0');
const PROFILE = resolve(`${homedir()}/.cache/rl-work/win31-int33/${flag('profile', 'p-probe')}`);
const OUT = resolve(flag('out', 'spikes/win31-int33/out/probe.json'));
const SHOTS = resolve(flag('shots', 'spikes/win31-int33/out/shots-probe'));
const SETTLE = Number(flag('settle', 900));
/** Normalised points: what `attachPointerInput` mode 'absolute' would put on the wire. */
const POINTS = eval(flag('points', '[[0,0],[0.25,0.25],[0.5,0.5],[0.75,0.625],[1,1],[0.5,0.5],[0.125,0.875]]'));

const report = { bundle: BUNDLE, backend: BACKEND, capture: CAPTURE, points: POINTS, settleMs: SETTLE, events: [], polls: [], banner: null, raw: '', errors: [] };
const log = (...a) => console.log('[probe]', ...a);
mkdirSync(PROFILE, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

let context = null;
let page = null;
let ok = true;
try {
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => report.errors.push(String(e).slice(0, 200)));
  page.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text().slice(0, 200));
  });
  await page.goto(`${BASE}${PAGE}?bundle=/${BUNDLE}&backend=dosboxX&capture=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true || Boolean(window.__error), null, { timeout: 240_000 });
  if (await page.evaluate(() => Boolean(window.__error))) throw new Error(`player: ${await page.evaluate(() => window.__error)}`);
  // The banner is the probe's first act: driver present, version, range, window.
  await page.waitForFunction(() => window.__out.includes('PROBE '), null, { timeout: Number(flag('bootTimeout', 120)) * 1000 });
  await page.waitForFunction(() => window.__out.includes('HANDLER'), null, { timeout: 30_000 });
  report.banner = (await page.evaluate(() => window.__out)).split('\r\n').find((l) => l.startsWith('PROBE drv')) ?? null;
  log(`banner: ${report.banner}`);

  let seen = await page.evaluate(() => window.__out.length);
  for (const [nx, ny] of POINTS) {
    await page.evaluate(([x, y]) => window.__ci.sendMouseMotion(x, y), [nx, ny]);
    await page.waitForTimeout(SETTLE);
    const txt = await page.evaluate(() => window.__out);
    for (const line of txt.slice(seen).split('\r\n')) {
      if (line.startsWith('CB ')) { report.events.push({ sent: [nx, ny], line }); log(line.trim()); }
      else if (line.startsWith('POLL')) { report.polls.push({ sent: [nx, ny], line }); log(line.trim()); }
    }
    seen = txt.length;
    // One press/release per point: the button events travel the same callback.
    await page.evaluate(() => window.__ci.sendMouseButton(0, true));
    await page.waitForTimeout(90);
    await page.evaluate(() => window.__ci.sendMouseButton(0, false));
    await page.waitForTimeout(SETTLE);
    const txt2 = await page.evaluate(() => window.__out);
    for (const line of txt2.slice(seen).split('\r\n')) {
      if (line.startsWith('CB ')) { report.events.push({ sent: [nx, ny], button: true, line }); log(line.trim()); }
    }
    seen = txt2.length;
  }
  const box = await page.evaluate(() => window.__box?.() ?? null);
  if (box && box.w > 0) await page.screenshot({ path: resolve(SHOTS, 'probe.png'), clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  report.raw = await page.evaluate(() => window.__out);
} catch (err) {
  ok = false;
  report.failure = String(err).split('\n')[0];
  log('FAILED', report.failure);
  if (page) {
    report.raw = await page.evaluate(() => window.__out ?? '').catch(() => '');
    await page.screenshot({ path: resolve(SHOTS, 'failure.png') }).catch(() => undefined);
  }
}
const hex = (line, key) => {
  const m = new RegExp(`${key}=([0-9A-Fa-f]{4})`).exec(line);
  return m === null ? null : parseInt(m[1], 16);
};
report.summary = report.events.map((e) => ({
  sent: e.sent,
  button: e.button === true,
  ax: hex(e.line, 'ax'),
  cx: hex(e.line, 'cx'),
  dx: hex(e.line, 'dx'),
  si: hex(e.line, 'si'),
  di: hex(e.line, 'di'),
  absoluteBit: (hex(e.line, 'ax') ?? 0) & 0x100 ? 1 : 0,
  movedBit: (hex(e.line, 'ax') ?? 0) & 1,
}));
report.pollSummary = report.polls.map((e) => ({ sent: e.sent, cx: hex(e.line, 'cx'), dx: hex(e.line, 'dx') }));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
if (context) await context.close();
log(`events ${report.events.length}, of which with bit 8 set: ${report.summary.filter((s) => s.absoluteBit).length}`);
console.log(`RESULT ${JSON.stringify({ ok, banner: report.banner, events: report.events.length, absoluteBit: report.summary.filter((s) => s.absoluteBit).length, failure: report.failure })}`);
process.exit(ok ? 0 : 1);
