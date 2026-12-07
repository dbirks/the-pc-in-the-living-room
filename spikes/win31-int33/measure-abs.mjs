/*
 * measure-abs.mjs — can a Windows 3.1 guest fitted with VBMOUSE.DRV be pointed with
 * the runtime's *absolute* route (docs/adr/0014-jsdos-mouse.md), and if the guest's
 * own coordinate conversion warps the aim, can we pre-warp it back?
 *
 *   python3 -m http.server 9681 --bind 127.0.0.1        # rooted at the repo
 *   node spikes/win31-int33/mk-spec.mjs spikes/win31-int33/out/spec-vb.json \
 *        --drv ~/retro-media/_drivers/vbados/VBMOUSE.DRV
 *   node spikes/win31/mk-bundle.mjs spikes/win31-int33/out/vb.jsdos spikes/win31-int33/out/spec-vb.json
 *   node spikes/win31-int33/measure-abs.mjs --port 9681 --bundle spikes/win31-int33/out/vb.jsdos \
 *        --out spikes/win31-int33/out/abs-vb.json --profile p-vb5
 *
 * The guest is real Windows 3.1 in 386 enhanced mode on C: (SVGA256 640x480, Program
 * Manager), booted from the tree `mk-spec.mjs` built — the same layout the Win 3.1
 * recipes use, with `mouse.drv=vbmouse.drv` in `[boot]` and the .DRV delivered by the
 * `copy c:\iniback\*.* c:\windows\` line that W31APP.BAT already runs at every boot.
 *
 * Input is what `attachPointerInput` mode 'absolute' sends and nothing else:
 * `CommandInterface.sendMouseMotion(x, y)` with normalised 0..1, plus
 * `sendMouseButton` — no pointer lock, no relative mickeys.
 *
 * Measurement is the guest's own framebuffer. The cursor is found by the black pixels
 * a changed blob *gained* (`frame.mjs` __moved): on the grey desktop the old
 * white-body test works, over a white client area it is blind, and ADR 0018's
 * NOT-FOUND rows were exactly that blindness, not a missing pointer.
 *
 * Experiments, in order:
 *   sweep x   a row of aims across the picture at one height → the horizontal map
 *   sweep y   a column of aims at one x → the vertical map
 *   fit       least squares landed = a·aim + b per axis, and the residual spread
 *   corners   the four corners, where Windows clamps: the mapping's ends
 *   idle      3 s with no input: the control every click % is judged against
 *   menu      Program Manager's own menus, aimed *through the fit* (inverse map):
 *             the question a child cares about — does the tap open the menu?
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { INSTALL } from './frame.mjs';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const num = (name, dflt) => Number(flag(name, dflt));
const PORT = num('port', 9681);
const BASE = flag('base', `http://127.0.0.1:${PORT}`);
// Kept relative: the harness serves the repo root, so the URL is /<this path>.
const BUNDLE = flag('bundle', 'spikes/win31-int33/out/vb.jsdos');
const LABEL = flag('label', BUNDLE.split('/').pop().replace(/\.jsdos$/, ''));
const PROFILE = resolve(`${homedir()}/.cache/rl-work/win31-int33/${flag('profile', 'p-abs')}`);
const SETTLE = num('settle', 2200);
/** How many times to repeat one aim. A child's tap is never one motion: the app's
 *  handler fires on pointermove too, so `--sends 3` is what the runtime really does. */
const SENDS = num('sends', 1);
const SEND_GAP = num('sendGap', 140);
const BOOT_TIMEOUT = num('bootTimeout', 300);
const OUT = resolve(flag('out', `spikes/win31-int33/out/abs-${LABEL}.json`));
const SHOTS = resolve(flag('shots', `spikes/win31-int33/out/shots-${LABEL}`));
const PLAYER = flag('player', '/spikes/win31/player.html');
/** White body vs hotspot, measured at the corner by ADR 0018 and re-measured here. */
const OFFSET = [num('offX', 1), num('offY', 2)];
const SWEEP_X = eval(flag('sweepX', '[0,64,128,192,256,320,384,448,512,576,639]'));
const SWEEP_Y = eval(flag('sweepY', '[0,48,96,144,192,240,288,336,384,432,479]'));
const AT_Y = num('atY', 300);
const AT_X = num('atX', 400);
const HOTSPOTS = eval(flag('hotspots', '[["file-menu",22,30,1],["options-menu",78,30,1],["window-menu",150,30,1],["help-menu",204,30,1],["main-group",30,80,2]]'));

const report = {
  label: LABEL,
  bundle: BUNDLE,
  route: 'CommandInterface.sendMouseMotion (absolute, normalised 0..1) + sendMouseButton, pointer not locked',
  offsetGuess: OFFSET,
  sweeps: { x: [], y: [] },
  experiments: [],
  errors: [],
};
const log = (...a) => console.log(`[${LABEL}]`, ...a);
mkdirSync(PROFILE, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

let page = null;
let context = null;
let shotN = 0;
let picture = [640, 480];

async function shot(name) {
  const box = await page.evaluate(() => window.__box());
  if (box === null || box.w === 0) return null;
  const file = resolve(SHOTS, `${String(shotN).padStart(2, '0')}-${name}.png`);
  mkdirSync(dirname(file), { recursive: true });
  shotN += 1;
  await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  return file;
}

/** One absolute aim. Returns the guest pixel the cursor hotspot was drawn at. */
async function aim(gx, gy, name, { settle = SETTLE, warp = null } = {}) {
  // Through the fit when one is known and asked for.
  const sent = warp === null ? [gx, gy] : [warp[0](gx), warp[1](gy)];
  await page.evaluate(() => window.__grab());
  for (let i = 0; i < SENDS; i += 1) {
    await page.evaluate(([x, y]) => window.__abs(x, y), [sent[0] / picture[0], sent[1] / picture[1]]);
    await page.waitForTimeout(SEND_GAP);
  }
  await page.waitForTimeout(settle);
  const d = await page.evaluate((min) => window.__moved(min), 8);
  const a = d.arrived;
  const drawn = a === null || a.newBlack < 12 ? null : [a.box[0], a.box[1]];
  const row = {
    name,
    aimed: [gx, gy],
    aimedThroughWarp: sent.map((v) => Math.round(v)),
    drawnAt: drawn,
    errorPx: drawn === null ? null : [drawn[0] - gx, drawn[1] - gy],
    changedPct: d.pct,
    blobs: (d.blobs ?? []).slice(0, 5).map((b) => ({ box: b.box, n: b.n, newBlack: b.newBlack, lostBlack: b.lostBlack })),
  };
  report.experiments.push(row);
  log(`${name}: sent ${JSON.stringify(row.aimedThroughWarp)} → drawn ${JSON.stringify(drawn)}${row.errorPx ? ` err ${row.errorPx.join(',')}` : ''}; ${d.pct}% changed`);
  return row;
}

/** landed = a·aim + b over the sweep; null when the sweep has nothing to fit. */
function fit(rows) {
  const pts = rows.filter((r) => r.drawnAt !== null).map((r) => [r.aimedThroughWarp[0], r.aimedThroughWarp[1], r.drawnAt]);
  const fitAxis = (which) => {
    const ys = pts.map((p) => p[2][which]);
    if (ys.some((v) => v === 0 || v >= (which === 0 ? picture[0] - 14 : picture[1] - 18))) {
      // clamped at an edge: that point says the cursor ran off, not where the map is
    }
    const keep = pts.map((p) => [p[which], p[2][which]]).filter(([, v]) => v > (which === 0 ? 8 : 8) && v < (which === 0 ? picture[0] - 20 : picture[1] - 24));
    if (keep.length < 3) return null;
    const n = keep.length;
    const sx = keep.reduce((s, p) => s + p[0], 0);
    const sy = keep.reduce((s, p) => s + p[1], 0);
    const sxx = keep.reduce((s, p) => s + p[0] * p[0], 0);
    const sxy = keep.reduce((s, p) => s + p[0] * p[1], 0);
    const den = n * sxx - sx * sx;
    if (den === 0) return null;
    const a = (n * sxy - sx * sy) / den;
    const b = (sy - a * sx) / n;
    const resid = keep.map(([x, y]) => y - (a * x + b));
    return {
      a: Number(a.toFixed(4)),
      b: Number(b.toFixed(2)),
      points: n,
      maxResidPx: Number(Math.max(...resid.map((r) => Math.abs(r))).toFixed(1)),
      spreadPx: Number((Math.max(...keep.map(([, y]) => y)) - Math.min(...keep.map(([, y]) => y))).toFixed(0)),
      note: 'least squares on the unclamped points',
    };
  };
  return { x: fitAxis(0), y: fitAxis(1) };
}

/** The inverse of a fit: guest px we want → guest px to aim at. */
const inverse = (f) => (f === null ? null : (target) => (target - f.b) / f.a);

async function clickAt(name, gx, gy, taps, warp) {
  await aim(gx, gy, `walk for ${name}`, { settle: 1200, warp });
  for (let i = 0; i < taps; i += 1) {
    await page.evaluate((hold) => window.__tap(hold), 70);
    await page.waitForTimeout(taps > 1 ? 160 : 0);
  }
  await page.waitForTimeout(2500);
  const d = await page.evaluate((min) => window.__moved(min), 200);
  const row = { name: `click ${name}`, aimPx: [gx, gy], taps, changedPct: d.pct, blobs: (d.blobs ?? []).slice(0, 3).map((b) => ({ box: b.box, n: b.n })) };
  report.experiments.push(row);
  log(`click ${name} at ${gx},${gy} (${taps} tap${taps > 1 ? 's' : ''}): ${d.pct}% changed`);
  await shot(`click-${name}`);
  return row;
}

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

  await page.goto(`${BASE}${PLAYER}?bundle=/${BUNDLE}&backend=dosboxX&capture=0`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true || Boolean(window.__error), null, { timeout: 240_000 });
  if (await page.evaluate(() => Boolean(window.__error))) throw new Error(`player: ${await page.evaluate(() => window.__error)}`);
  await page.evaluate(INSTALL);
  // Poll the desktop mean here rather than in waitForFunction: a predicate that
  // returns a Promise is *already* truthy, so that form resolves on the first
  // frame and measures the black DOS screen (720x400, mean 0) instead.
  {
    const deadline = Date.now() + BOOT_TIMEOUT * 1000;
    let m = 0;
    for (;;) {
      m = await page.evaluate(() => window.__mean());
      if (m > 120) break;
      if (Date.now() > deadline) {
        await shot('no-desktop');
        throw new Error(`no Windows desktop within ${BOOT_TIMEOUT} s (mean ${m})`);
      }
      await page.waitForTimeout(4000);
    }
    report.bootMean = m;
  }
  await page.waitForTimeout(12_000);
  const size = await page.evaluate(() => window.__grab());
  picture = [size.w, size.h];
  report.size = picture;
  report.canvasBox = await page.evaluate(() => window.__box());
  log(`guest ${size.w}x${size.h}, mean ${report.bootMean}, canvas ${JSON.stringify(report.canvasBox)}`);
  await shot('boot');

  // 0. Where is the cursor before we touch it? Windows parks it at the centre,
  //    which is also the check that the driver loaded at all (no cursor → no driver).
  const before = await page.evaluate((o) => window.__where(o), OFFSET);
  report.cursorBeforeInput = before;
  log(`cursor before any input: ${JSON.stringify(before)}`);

  // 1. The corner first: it pins the offset and it is the one aim that any
  //    monotonic map must get right, because the cursor clamps there.
  await aim(0, 0, 'corner 0,0');

  // 2. The sweeps. One row across, one column down, so the two axes are separate.
  for (const gx of SWEEP_X) report.sweeps.x.push(await aim(gx, AT_Y, `sweep x=${gx}`));
  for (const gy of SWEEP_Y) report.sweeps.y.push(await aim(AT_X, gy, `sweep y=${gy}`));
  const aimed = [...report.sweeps.x, ...report.sweeps.y];
  report.aimStats = {
    sends: SENDS,
    aimed: aimed.length,
    producedNoChange: aimed.filter((r) => r.changedPct === 0).length,
    landed: aimed.filter((r) => r.drawnAt !== null).length,
    worstErrPx: Math.max(0, ...aimed.filter((r) => r.errorPx).map((r) => Math.max(...r.errorPx.map(Math.abs)))),
  };
  log(`sends ×${SENDS}: ${report.aimStats.producedNoChange}/${aimed.length} produced no change at all, ${report.aimStats.landed} located, worst error ${report.aimStats.worstErrPx} px`);
  report.fit = fit(aimed);
  report.fitRows = { x: report.sweeps.x.map((r) => [r.aimedThroughWarp, r.drawnAt]), y: report.sweeps.y.map((r) => [r.aimedThroughWarp, r.drawnAt]) };
  log(`fit: ${JSON.stringify(report.fit)}`);

  // 3. The four corners, where the clamp tells us the map's ends.
  await aim(picture[0] - 1, 0, 'corner top-right');
  await aim(0, picture[1] - 1, 'corner bottom-left');
  await aim(picture[0] - 1, picture[1] - 1, 'corner bottom-right');
  await shot('corners');

  // 4. The control every click is judged against.
  await page.evaluate(() => window.__grab());
  await page.waitForTimeout(3000);
  const idle = await page.evaluate((min) => window.__moved(min), 200);
  report.idleControl = { pct: idle.pct, blobs: (idle.blobs ?? []).slice(0, 3).map((b) => b.box) };
  log(`idle control: ${idle.pct}% changed with no input at all`);

  // 5. The menus, aimed through the fit. A menu that opens changes far more of the
  //    picture than the cursor itself, so the same number says "the tap took".
  const wx = inverse(report.fit?.x ?? null);
  const wy = inverse(report.fit?.y ?? null);
  const warp = wx !== null && wy !== null ? [wx, wy] : null;
  report.usedWarp = warp !== null;
  for (const [name, gx, gy, taps] of HOTSPOTS) {
    const row = await clickAt(name, gx, gy, taps, warp);
    row.overIdle = Number((row.changedPct - idle.pct).toFixed(2));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  }

  // 6. The keyboard does open those menus; that is the calibration for what a
  //    successful click would have measured, with no pointer in the way.
  await page.keyboard.press('Alt+f');
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__grab());
  await page.waitForTimeout(2500);
  const kb = await page.evaluate((min) => window.__moved(min), 200);
  report.keyboardMenuControl = { key: 'Alt+F', pct: kb.pct, blobs: (kb.blobs ?? []).slice(0, 3).map((b) => b.box) };
  log(`keyboard control (Alt+F opens the File menu): ${kb.pct}% changed`);
  await shot('keyboard-menu');
  await page.keyboard.press('Escape');
} catch (err) {
  ok = false;
  report.failure = String(err).split('\n')[0];
  log('FAILED', report.failure);
  if (page) await page.screenshot({ path: resolve(SHOTS, 'failure.png') }).catch(() => undefined);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
if (context) await context.close();
console.log(`RESULT ${JSON.stringify({ label: LABEL, ok, failure: report.failure, fit: report.fit, idle: report.idleControl?.pct })}`);
process.exit(ok ? 0 : 1);
