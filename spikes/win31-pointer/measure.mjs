/*
 * measure.mjs — what does a *relative* mickey do to a real Windows 3.1 cursor?
 * (docs/adr/0018-win31-relative-pointer.md)
 *
 *   python3 -m http.server 9681 --bind 127.0.0.1        # rooted at the repo
 *   node spikes/win31-pointer/measure.mjs --port 9681 --bundle spikes/win31-pointer/out/rel.jsdos \
 *       --out spikes/win31-pointer/out/measure-rel.json
 *
 * The guest is the real thing: `emularity_win31` on C:, booting to Program
 * Manager, the layout the Win 3.1 recipes use (INIBACK restore, RAM-drive paging
 * file, WIN.INI with the mouse keys baked in). The route is the one the runtime
 * takes for `pointerForward: 'relative'`: `CommandInterface.sendMouseRelativeMotion`
 * with the pointer *not* locked, plus `sendMouseButton`.
 *
 * Everything is measured in the guest's own framebuffer (`CommandInterface
 * .screenshot()`), so the numbers are guest pixels. The cursor is located as the
 * white-with-black-outline blob; the picture is otherwise still (Program Manager
 * draws nothing on its own), so `__diff` against a reference shows exactly what
 * the pointer did: one blob where the arrow was, one where it is now.
 *
 * Experiments, in the order the script runs them:
 *   anchor        a burst of negative mickeys → does the arrow sit at (0,0)?
 *   one/many      +120 east in one packet vs in eight, same place?
 *   y             +120 south, for the vertical ratio
 *   oversize      +1000 in one packet, past the ±127 a PS/2 packet carries
 *   walk          chunked batches, one poll apart, to three points
 *   no flush      the same walk with the anchor in the same poll
 *   click         File menu (one click) and the Main group (double-click)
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
const BUNDLE = flag('bundle', 'spikes/win31-pointer/out/rel.jsdos');
const PROFILE = resolve(`${homedir()}/.cache/rl-work/win31-pointer/${flag('profile', 'p-measure')}`);
const CHUNK = Number(flag('chunk', 120));
const FLUSH = Number(flag('flush', 160));
const SETTLE = Number(flag('settle', 2200));
const HOME = Number(flag('home', 6000)); // mickeys of negative overscan in one anchor
const SCALE = Number(flag('scale', 2));  // guest px per mickey, measured: 1.90 … 2.01
const SCALE_Y = Number(flag('scaleY', SCALE));

const OUT = resolve(flag('out', 'spikes/win31-pointer/out/measure.json'));
const SHOTS = resolve(flag('shots', 'spikes/win31-pointer/out/shots'));
const PLAYER = flag('player', '/spikes/win31/player.html');

const report = { bundle: BUNDLE, chunkMickeys: CHUNK, flushMs: FLUSH, experiments: [], errors: [] };
const log = (...a) => console.log('[rel]', ...a);
mkdirSync(PROFILE, { recursive: true });

/** Lives in the page: a 640x480 RGBA frame is 1.2 MB and the analysis wants it whole. */
const INSTALL = () => {
  const w = window;
  w.__box = () => {
    const c = document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  w.__grab = async () => {
    w.__ref = await w.__ci.screenshot();
    return { w: w.__ref.width, h: w.__ref.height };
  };
  w.__mean = async () => {
    const img = await w.__ci.screenshot();
    let sum = 0;
    for (let i = 0; i < img.data.length; i += 148) sum += img.data[i] + img.data[i + 1] + img.data[i + 2];
    return Number((sum / (Math.ceil(img.data.length / 148) * 3)).toFixed(1));
  };
  const SCAN = (img, test) => {
    const wd = img.width;
    const ht = img.height;
    const at = (x, y) => {
      const i = (y * wd + x) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const white = (x, y) => {
      const c = at(x, y);
      return c[0] > 190 && c[1] > 190 && c[2] > 190;
    };
    const black = (x, y) => {
      const c = at(x, y);
      return c[0] < 70 && c[1] < 70 && c[2] < 70;
    };
    const seen = new Uint8Array(wd * ht);
    const found = [];
    for (let y = 1; y < ht - 1; y += 1) {
      for (let x = 1; x < wd - 1; x += 1) {
        const start = y * wd + x;
        if (seen[start] || !white(x, y)) continue;
        let n = 0, minX = x, maxX = x, minY = y, maxY = y;
        const stack = [[x, y]];
        while (stack.length) {
          const [px, py] = stack.pop();
          if (px < 1 || py < 1 || px >= wd - 1 || py >= ht - 1) continue;
          const k = py * wd + px;
          if (seen[k] || !white(px, py)) { seen[k] = 1; continue; }
          seen[k] = 1;
          n += 1;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (n > 3000) break;
          stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
        }
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (!test(n, bw, bh)) continue;
        let edge = 0;
        for (let px = minX - 2; px <= maxX + 2; px += 1) {
          if (black(px, minY - 1) || black(px, minY - 2)) edge += 1;
          if (black(px, maxY + 1) || black(px, maxY + 2)) edge += 1;
        }
        for (let py = minY; py <= maxY; py += 1) {
          if (black(minX - 1, py) || black(minX - 2, py)) edge += 1;
          if (black(maxX + 1, py) || black(maxX + 2, py)) edge += 1;
        }
        found.push({ x: minX, y: minY, w: bw, h: bh, n, edge });
      }
    }
    return found;
  };
  /** Small white blobs ringed in black: the arrow, and little else on this desktop. */
  w.__arrows = async () => {
    const img = await w.__ci.screenshot();
    const found = SCAN(img, (n, bw, bh) => n >= 12 && n <= 400 && bw >= 5 && bw <= 22 && bh >= 9 && bh <= 34)
      .filter((c) => c.edge >= 8)
      .sort((a, b) => b.edge - a.edge)
      .slice(0, 10);
    return { size: [img.width, img.height], found };
  };
  /** Blobs of pixels that differ from the last __grab: the arrow, twice, plus nothing. */
  w.__diff = async (minPx) => {
    const ref = w.__ref;
    if (!ref) return null;
    const img = await w.__ci.screenshot();
    const wd = img.width;
    const ht = img.height;
    const changed = new Uint8Array(wd * ht);
    for (let p = 0; p < wd * ht; p += 1) {
      const i = p * 4;
      if (Math.abs(img.data[i] - ref.data[i]) + Math.abs(img.data[i + 1] - ref.data[i + 1]) + Math.abs(img.data[i + 2] - ref.data[i + 2]) > 40) changed[p] = 1;
    }
    const seen = new Uint8Array(wd * ht);
    const blobs = [];
    for (let y = 0; y < ht; y += 1) {
      for (let x = 0; x < wd; x += 1) {
        const start = y * wd + x;
        if (!changed[start] || seen[start]) continue;
        let n = 0, minX = x, maxX = x, minY = y, maxY = y;
        const stack = [[x, y]];
        while (stack.length) {
          const [px, py] = stack.pop();
          if (px < 0 || py < 0 || px >= wd || py >= ht) continue;
          const k = py * wd + px;
          if (seen[k] || !changed[k]) { seen[k] = 1; continue; }
          seen[k] = 1;
          n += 1;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
        }
        if (n >= minPx) blobs.push({ n, box: [minX, minY, maxX, maxY] });
      }
    }
    return { size: [wd, ht], blobs: blobs.sort((a, b) => b.n - a.n).slice(0, 8) };
  };
  w.__moves = (moves, gapMs) => moves.reduce(
    (chain, m) => chain.then(() => {
      w.__ci.sendMouseRelativeMotion(m[0], m[1]);
      return new Promise((r) => setTimeout(r, gapMs));
    }),
    Promise.resolve(),
  );
};

/** Split a mickey count into pieces the PS/2 packet can carry; [] for 0. */
function split(mickeys, chunk = CHUNK) {
  const parts = [];
  let left = Math.abs(Math.round(mickeys));
  while (left > 0) {
    const step = Math.min(chunk, left);
    parts.push(Math.sign(mickeys) * step);
    left -= step;
  }
  return parts;
}

/** An anchor burst: more negative mickeys than the picture can hold. */
const anchorMoves = () => split(-HOME).map((m) => [m, m]);

/** A walk from the anchored corner to a guest-pixel point, in pieces ≤ chunk. */
function walkMoves(guestX, guestY, chunk = CHUNK) {
  const xs = split(Math.round(guestX / SCALE), chunk);
  const ys = split(Math.round(guestY / SCALE_Y), chunk);
  const moves = [];
  for (let i = 0; i < Math.max(xs.length, ys.length); i += 1) moves.push([xs[i] ?? 0, ys[i] ?? 0]);
  return moves;
}

const sum = (moves, which) => moves.reduce((s, m) => s + m[which], 0);
/** The arrow's white body, inset from its hotspot by this much (measured at the anchor). */
const OFFSET = [1, 2];

let page = null;
let context = null;
let shotN = 0;

async function anchor(gapMs = 30) {
  await page.evaluate(([m, gap]) => window.__moves(m, gap), [anchorMoves(), gapMs]);
  await page.waitForTimeout(SETTLE);
}

async function send(moves, gapMs) {
  await page.evaluate(([m, gap]) => window.__moves(m, gap), [moves, gapMs]);
  await page.waitForTimeout(SETTLE);
}

async function shot(name) {
  const box = await page.evaluate(() => window.__box());
  if (box === null) return null;
  const file = resolve(SHOTS, `${String(shotN).padStart(2, '0')}-${name}.png`);
  mkdirSync(dirname(file), { recursive: true });
  shotN += 1;
  await page.screenshot({ path: file, clip: { x: box.x, y: box.y, width: box.w, height: box.h } });
  return file;
}

const arrows = () => page.evaluate(() => window.__arrows());
const seen = (a) => (a?.found ?? []).map((c) => ({ ...c }));
const compact = (a) => a.map((c) => [c.x, c.y, c.n, c.edge]);

function pick(list, x, y, tol = 20) {
  let best = null;
  for (const c of list ?? []) {
    const d = Math.max(Math.abs(c.x - x), Math.abs(c.y - y));
    if (d <= tol && (best === null || d < best.d)) best = { ...c, d };
  }
  return best;
}

async function step(name, aim, extra = {}) {
  const list = seen(await arrows());
  const at = aim === null ? null : pick(list, aim[0], aim[1]);
  const row = {
    name,
    aimed: aim,
    arrow: at === null ? null : { at: [at.x, at.y], size: [at.w, at.h], white: at.n, offPx: at.d },
    saw: compact(list),
    ...extra,
  };
  report.experiments.push(row);
  log(`${name}: aim ${JSON.stringify(aim)} → ${at === null ? 'no arrow there' : `arrow at ${at.x},${at.y} (${at.d} px off)`}; saw ${JSON.stringify(list)}`);
  return row;
}

async function diffPct(minPx) {
  const d = await page.evaluate((min) => window.__diff(min), minPx);
  const px = (d?.blobs ?? []).reduce((s, b) => s + b.n, 0);
  return { pct: Number((100 * px / (d.size[0] * d.size[1])).toFixed(2)), blobs: (d?.blobs ?? []).map((b) => ({ n: b.n, box: b.box })) };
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
  // Program Manager is grey, DOS is black: wait for the desktop, then let it settle.
  await page.waitForFunction(() => window.__mean().then((m) => m > 120), null, { timeout: 300_000 });
  await page.waitForTimeout(12_000);
  report.mean = await page.evaluate(() => window.__mean());
  const size = await page.evaluate(() => window.__grab());
  report.size = [size.w, size.h];
  log(`guest ${size.w}x${size.h}, mean ${report.mean}`);
  await shot('boot');

  // 1. The anchor.
  await anchor();
  await step('anchor', [0, 0], { note: 'after a burst of negative mickeys the arrow should be at the top-left' });
  await shot('anchor');
  await anchor();
  await step('anchor again', [0, 0], { note: 'twice in a row, one poll apart' });

  // 2. The ratio, the chunk size and the flush, all measured off the *diff*: the
  //    picture is otherwise still, so a changed blob is the arrow — once where it
  //    was erased (the corner), once where it is now. `pointerScale` is the answer.
  // (OFFSET: see the module-level definition below `walkMoves`)
  const trial = async (name, aim, mickeys, extra = {}) => {
    const d = await diffPct(25);
    const drawn = d.blobs
      .filter((b) => !(b.box[0] < 26 && b.box[1] < 32) && b.box[2] - b.box[0] <= 30 && b.box[3] - b.box[1] <= 38)
      .map((b) => ({ x: b.box[0] - OFFSET[0], y: b.box[1] - OFFSET[1], n: b.n }))[0] ?? null;
    const row = {
      name,
      aimed: aim,
      mickeys,
      cursor: drawn === null ? null : [drawn.x, drawn.y],
      errorPx: drawn === null ? null : [drawn.x - aim[0], drawn.y - aim[1]],
      pxPerMickey: [
        drawn !== null && mickeys[0] !== 0 ? Number((drawn.x / mickeys[0]).toFixed(3)) : null,
        drawn !== null && mickeys[1] !== 0 ? Number((drawn.y / mickeys[1]).toFixed(3)) : null,
      ],
      changedPct: d.pct,
      changedBoxes: d.blobs.slice(0, 4).map((b) => b.box),
      saw: compact(seen(await arrows())),
      ...extra,
    };
    report.experiments.push(row);
    log(`${name}: aim ${JSON.stringify(aim)} sent ${JSON.stringify(mickeys)} → ${drawn === null ? 'NOT FOUND' : `cursor ${drawn.x},${drawn.y}, error ${row.errorPx.join(',')} px, px/mickey ${JSON.stringify(row.pxPerMickey)}`} (${d.pct}% changed)`);
    return row;
  };

  // Each trial: anchor, photograph, walk, photograph again.
  const TRIALS = eval(flag('trials', '[[60,0,60],[120,0,120],[120,0,20],[240,0,120],[0,60,60],[0,120,120],[0,240,20],[160,120,120],[250,200,50]]'));
  for (const [gx, gy, chunk] of TRIALS) {
    await anchor();
    await page.evaluate(() => window.__grab());
    const moves = walkMoves(gx, gy, chunk);
    await send(moves, FLUSH);
    trial(`walk to ${gx},${gy} in ≤${chunk}`, [gx, gy], [sum(moves, 0), sum(moves, 1)], { batches: moves.length, chunkMickeys: chunk });
  }
  // One packet past the ±127 a PS/2 packet carries.
  await anchor();
  await page.evaluate(() => window.__grab());
  await send([[1000, 0]], FLUSH);
  trial('one packet of 1000 mickeys', [640, 0], [1000, 0], { note: 'past what one packet carries: chunking is not decoration' });
  // And the same walk with no pause after the anchor.
  for (const [gx, gy] of [[320, 240], [200, 80]]) {
    await anchor();
    await page.evaluate(() => window.__grab());
    await send([...anchorMoves(), ...walkMoves(gx, gy, CHUNK)], 0);
    trial(`no flush to ${gx},${gy}`, [gx, gy], [gx / SCALE, gy / SCALE_Y], { note: 'anchor and walk in one poll: the guest adds them' });
  }
  report.scale = { x: SCALE, y: SCALE_Y, chunkMickeys: CHUNK, flushMs: FLUSH };

  await anchor();
  await step('anchor after the trials', [0, 0], { note: 'the belief is recoverable: a fresh anchor finds the corner again' });

  // 6. Idle control, then clicks.
  await anchor();
  await page.evaluate(() => window.__grab());
  await page.waitForTimeout(3000);
  const idle = await diffPct(200);
  report.idleControl = idle;
  log(`idle control: ${idle.pct}% changed with no input at all`);

  // Real hotspots of this guest, on a fresh desktop: the menu bar (each click
  // drops a menu, Escape closes it again) and the group window's restore box.
  const HOTSPOTS = eval(flag('hotspots', '[["file-menu",22,30,1],["options-menu",78,30,1],["window-menu",150,30,1],["help-menu",204,30,1],["restore-box",595,5,1]]'));
  for (const [name, gx, gy, taps] of HOTSPOTS) {
    await anchor();
    await page.evaluate(() => window.__grab());
    await send(walkMoves(gx, gy, CHUNK), 60);
    const at = pick(seen(await arrows()), gx, gy);
    for (let tap = 0; tap < taps; tap += 1) {
      await page.evaluate(() => {
        window.__ci.sendMouseButton(0, true);
        setTimeout(() => window.__ci.sendMouseButton(0, false), 70);
      });
      await page.waitForTimeout(taps > 1 ? 140 : 0);
    }
    await page.waitForTimeout(2500);
    const d = await diffPct(200);
    report.experiments.push({
      name: `click ${name}`,
      aim: [gx, gy],
      taps,
      arrow: at === null ? null : [at.x, at.y],
      errorPx: at === null ? null : [at.x - OFFSET[0] - gx, at.y - OFFSET[1] - gy],
      changedPct: d.pct,
      overIdle: Number((d.pct - idle.pct).toFixed(2)),
      blobs: d.blobs.slice(0, 3),
    });
    log(`click ${name} at ${gx},${gy}: arrow ${JSON.stringify(at === null ? null : [at.x, at.y])}, ${d.pct}% changed vs idle ${idle.pct}%`);
    await shot(`click-${name}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  }
} catch (err) {
  ok = false;
  report.failure = String(err).split('\n')[0];
  log('FAILED', report.failure);
  if (page) await page.screenshot({ path: resolve(SHOTS, 'failure.png') }).catch(() => undefined);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
if (context) await context.close();
console.log(`RESULT ${JSON.stringify({ ok, failure: report.failure, experiments: report.experiments.length, idle: report.idleControl?.pct })}`);
process.exit(ok ? 0 : 1);
