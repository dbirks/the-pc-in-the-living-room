/*
 * run.mjs — Busytown (1993) through the real app: does a child's tap do anything?
 *
 * Commit f105d1f (docs/adr/0014-jsdos-mouse.md) proved with our own DOS fixture that
 * `src/runtime/jsdos.ts` `attachPointerInput` delivers INT 33h position *and* button at
 * the aimed pixel. Busytown is the guest that has never answered, so this asks the
 * question at the far end, through the shipped UI on a production build.
 *
 *   node server/serve.mjs --port 8742 --dir dist
 *   node spikes/busytown-mouse/run.mjs --phase=install
 *   node spikes/busytown-mouse/run.mjs --phase=play        # title card + map + hotspots
 *   node spikes/busytown-mouse/run.mjs --phase=sweep       # keys + 4x3 grid + hold + double
 *   RL_LAUNCH='{"pointerForward":"jsdos"}' RL_TAG=jsdos node … --phase=keytest
 *   node spikes/busytown-mouse/run.mjs --phase=control     # our dos-mouse fixture, same build
 *   node spikes/busytown-mouse/run.mjs --phase=restart     # Home → Keep going → browser restart
 *
 * What this script learned the hard way (all of it is in the measurement path):
 *
 *   * Clip to the CANVAS box, not the viewport. `.child-stage` is 4:3 (src/child/
 *     child.css), so in a 1280x800 window the picture is 1067x800 at x=107 and the
 *     bars are the page behind it. Aiming at fractions of the viewport misses by up to
 *     8 % — the first version did, and the wire caught it: an aim of 0.70 arrived at
 *     the emulator as `wc-mouse-move x=0.7400`, because the *runtime* used the canvas
 *     box. Clicking fractions of the canvas box is what a child's tap means.
 *   * Identify the screen by colour, not by brightness. The boot parks on the
 *     version-1.3 title card, which is ~65 % warm yellow; the town map is ~8 % yellow,
 *     ~16 % green, ~30 % blue; the Paramount Interactive splash that comes first is
 *     bright with no green at all, and a "not yellow and bright" test mistook it for
 *     the map once.
 *   * A screenshot can be caught mid-paint on this five-worker box: five grabs of one
 *     still map measured mean 205, 165, 20, 178, 178. Every measurement frame here is
 *     therefore the *brightest* of four grabs 450 ms apart, and the four means are
 *     kept so a fade (one way) can be told from a torn frame (bouncing).
 *   * The guest fades between screens and the map animates alone, so every probe is
 *     compared with a no-input run of the same 3 s window measured on the same screen,
 *     and reported at 3 s / 8 s / 15 s.
 *   * Clicks are `page.mouse.*` — trusted. The forwarder ignores synthetic events on
 *     purpose (ADR 0014).
 *
 * Profiles and out/ live under ~/.cache/rl-work/busytown-mouse (never /tmp: a small
 * RAM disk). Read:
 *   https://playwright.dev/docs/api/class-browsertype#browser-type-launch-persistent-context
 *   https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/getDirectory
 *   pngjs (a repo devDependency)
 */
/* global process, console, Buffer, window, Worker, navigator, btoa, indexedDB, document */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { chromium } from '@playwright/test';

const REPO = path.resolve(import.meta.dirname, '../..');
const BASE = process.env.RL_BASE ?? 'http://127.0.0.1:8742';
const WORK = path.join(homedir(), '.cache/rl-work/busytown-mouse');
const PROFILE = path.join(WORK, 'profile');
const OUT = path.join(WORK, 'out');
const SHOTS = process.env.RL_SHOTS ?? path.join(REPO, 'docs/screenshots/busytown-1993');
const PASSWORD = 'sunflower-lantern';
const GAME = process.env.RL_GAME ?? 'busytown-1993';
const IDENTIFIER = 'msdos_Richard_Scarrys_Busytown_1993';
const BUNDLE_URL = `/opfs/games/${GAME}/bundle/game.jsdos`;
const TOLERANCE = 24; // the channel-sum tolerance every diff here uses

const PHASES = ['install', 'play', 'sweep', 'keytest', 'control', 'restart'];
const phase = (process.argv.find((a) => a.startsWith('--phase=')) ?? '').split('=')[1];
if (!PHASES.includes(String(phase))) throw new Error(`--phase=${PHASES.join('|')}, got ${String(phase)}`);

mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const CHROME_ARGS = [
  '--use-gl=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-dev-shm-usage',
  '--autoplay-policy=no-user-gesture-required',
];

const result = { phase, base: BASE, game: GAME, at: new Date().toISOString(), steps: [], shots: [], notes: [], errors: [] };
function step(line) {
  result.steps.push(line);
  console.log(`  · ${line}`);
}

// ---------------------------------------------------------------------------
// browser
// ---------------------------------------------------------------------------

async function open({ fresh = false } = {}) {
  if (fresh) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  const context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: CHROME_ARGS,
  });
  // What does the app's forwarder actually post to the emulator worker? Spied from
  // outside, so nothing under src/runtime has to be touched.
  await context.addInitScript(() => {
    const w = window;
    w.__rlWire = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function spliced(message, ...rest) {
      try {
        const text = typeof message === 'object' && message !== null ? JSON.stringify(message).slice(0, 220) : String(message).slice(0, 220);
        if (/mouse/i.test(text)) {
          w.__rlWire.push({ body: text, at: Date.now() });
          if (w.__rlWire.length > 300) w.__rlWire.shift();
        }
      } catch {
        /* not json */
      }
      return post.call(this, message, ...rest);
    };
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror ${String(e).slice(0, 200)}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console.error ${m.text().slice(0, 200)}`);
  });
  return { context, page, errors, wire: () => page.evaluate(() => globalThis.__rlWire ?? []) };
}

// ---------------------------------------------------------------------------
// pixels — full-viewport screenshots, cropped diff
// ---------------------------------------------------------------------------

const shot = (page) => page.screenshot();
const decode = (pngBuffer) => PNG.sync.read(pngBuffer);

/** % of pixels inside `clip` whose channel sum differs by more than TOLERANCE. */
function changedPct(a, b, clip) {
  const pa = decode(a);
  const pb = decode(b);
  const x0 = Math.max(0, Math.round(clip.x));
  const y0 = Math.max(0, Math.round(clip.y));
  const x1 = Math.min(Math.min(pa.width, pb.width), Math.round(clip.x + clip.width));
  const y1 = Math.min(Math.min(pa.height, pb.height), Math.round(clip.y + clip.height));
  let changed = 0;
  let total = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * pa.width + x) * 4;
      const j = (y * pb.width + x) * 4;
      total += 1;
      const d =
        Math.abs(pa.data[i] - pb.data[j]) +
        Math.abs(pa.data[i + 1] - pb.data[j + 1]) +
        Math.abs(pa.data[i + 2] - pb.data[j + 2]);
      if (d > TOLERANCE) changed += 1;
    }
  }
  return { pct: total === 0 ? 0 : (changed / total) * 100, changed, total };
}

/** Where the changed pixels are — a cursor is a small box, an animation is elsewhere. */
function changedBox(a, b, clip) {
  const pa = decode(a);
  const pb = decode(b);
  let minX = 1e9;
  let maxX = -1e9;
  let minY = 1e9;
  let maxY = -1e9;
  let n = 0;
  for (let y = Math.round(clip.y); y < Math.round(clip.y + clip.height); y += 1) {
    for (let x = Math.round(clip.x); x < Math.round(clip.x + clip.width); x += 1) {
      const i = (y * pa.width + x) * 4;
      const j = (y * pb.width + x) * 4;
      const d = Math.abs(pa.data[i] - pb.data[j]) + Math.abs(pa.data[i + 1] - pb.data[j + 1]) + Math.abs(pa.data[i + 2] - pb.data[j + 2]);
      if (d > TOLERANCE) {
        n += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { n, box: n === 0 ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/** 16×12 grid of mean luma: a cheap "which screen is this" key. */
function fingerprint(pngBuffer, clip, cols = 16, rows = 12) {
  const img = decode(pngBuffer);
  const x0 = Math.max(0, Math.round(clip.x));
  const y0 = Math.max(0, Math.round(clip.y));
  const x1 = Math.min(img.width, Math.round(clip.x + clip.width));
  const y1 = Math.min(img.height, Math.round(clip.y + clip.height));
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const xa = x0 + Math.floor((c * (x1 - x0)) / cols);
      const xb = Math.max(xa + 1, x0 + Math.floor(((c + 1) * (x1 - x0)) / cols));
      const ya = y0 + Math.floor((r * (y1 - y0)) / rows);
      const yb = Math.max(ya + 1, y0 + Math.floor(((r + 1) * (y1 - y0)) / rows));
      let n = 0;
      let sum = 0;
      for (let y = ya; y < yb; y += 1) {
        for (let x = xa; x < xb; x += 1) {
          const i = (y * img.width + x) * 4;
          sum += img.data[i] + img.data[i + 1] + img.data[i + 2];
          n += 1;
        }
      }
      out.push(n === 0 ? 0 : Math.round(sum / (n * 3)));
    }
  }
  return out;
}

function fpDistance(a, b) {
  if (a.length === 0 || b.length === 0) return 999;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

const meanLuma = (pngBuffer, clip) => fingerprint(pngBuffer, clip, 1, 1)[0];

/**
 * Colour shares, which is how this script knows what it is looking at. Measured on the
 * committed reference shots: the town map is 8 % warm yellow / 16-20 % green /
 * 28-34 % blue; the version-1.3 title card is 60-72 % yellow; the Paramount splash is
 * 0 % green and 6 % blue — which is why "bright and not yellow" once called the splash
 * the map.
 */
function colourShares(pngBuffer, clip) {
  const img = decode(pngBuffer);
  const x0 = Math.max(0, Math.round(clip.x));
  const y0 = Math.max(0, Math.round(clip.y));
  const x1 = Math.min(img.width, Math.round(clip.x + clip.width));
  const y1 = Math.min(img.height, Math.round(clip.y + clip.height));
  let yellow = 0;
  let green = 0;
  let blue = 0;
  let total = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const i = (y * img.width + x) * 4;
      const r = img.data[i];
      const g = img.data[i + 1];
      const b = img.data[i + 2];
      total += 1;
      if (r > 185 && g > 165 && b < 170 && r + g > 2 * b + 60) yellow += 1;
      if (g > 90 && g > r + 20 && g > b + 5) green += 1;
      if (b > 120 && b > r + 10 && b > g + 10) blue += 1;
    }
  }
  if (total === 0) return { yellow: 0, green: 0, blue: 0 };
  return { yellow: (yellow / total) * 100, green: (green / total) * 100, blue: (blue / total) * 100 };
}

const yellowShare = (pngBuffer, clip) => colourShares(pngBuffer, clip).yellow;

/** The town map: sky-blue and grass-green, which rules out the title card and the splash. */
const onMap = (buffer, clip) => {
  const c = colourShares(buffer, clip);
  return c.yellow < 15 && c.green > 10 && c.blue > 20 && meanLuma(buffer, clip) > 90;
};

/**
 * A screenshot that is not caught mid-paint: the brightest of `tries` grabs.
 * One black frame in the middle of a bright screen with nothing to cause it — see the
 * header — and a mean-based measure would read that as "the game went black".
 */
async function shotStable(page, clip, { tries = 4, gapMs = 450 } = {}) {
  const means = [];
  let best = null;
  for (let i = 0; i < tries; i += 1) {
    const buffer = await shot(page);
    const mean = meanLuma(buffer, clip);
    means.push(mean);
    if (best === null || mean > best.mean) best = { buffer, mean };
    if (i < tries - 1) await page.waitForTimeout(gapMs);
  }
  return { buffer: best.buffer, mean: best.mean, means };
}

function saveShot(name, buffer) {
  writeFileSync(path.join(SHOTS, name), buffer);
  result.shots.push(name);
}

/**
 * The clip every measurement uses: the canvas element's own box. js-dos sizes that
 * element to the picture (ADR 0014, `rc()`) and the runtime forwarder maps page → guest
 * through it, so a fraction of this box is a fraction of the guest picture.
 */
async function gameClip(page) {
  const box = await page.locator('.child-stage canvas').first().boundingBox();
  if (box === null) throw new Error('no .child-stage canvas box');
  return box;
}

// ---------------------------------------------------------------------------
// app walk
// ---------------------------------------------------------------------------

async function setUp(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForURL('**/setup', { timeout: 30_000 });
  if (await page.getByTestId('setup-start').isVisible().catch(() => false)) await page.getByTestId('setup-start').click();
  await page.getByTestId('setup-password').fill(PASSWORD);
  await page.getByTestId('setup-password2').fill(PASSWORD);
  await page.getByTestId('setup-submit').click();
  await page.waitForURL('**/admin/add', { timeout: 30_000 });
}

async function unlockParent(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
  await page.getByTestId('parent-gear').click();
  await page.waitForURL('**/admin/login', { timeout: 15_000 });
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await page.getByTestId('admin-screen').waitFor({ timeout: 30_000 });
}

async function approve(page, gameId) {
  await page.goto(`${BASE}/admin/library`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId(`library-row-${gameId}`).waitFor({ timeout: 30_000 });
  const box = page.getByTestId(`library-approve-${gameId}`);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await box.isChecked().catch(() => false)) return;
    await box.click();
    await page.waitForTimeout(800);
  }
  if (!(await box.isChecked().catch(() => false))) throw new Error('the approve switch never turned on');
}

/**
 * Go in through the shelf. When the app offers "Get ready" this chooses Start over:
 * two probes have to start from the same booted screen, and until a click is proven
 * there is no spot worth keeping.
 */
async function startGame(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  const ready = page.getByTestId('get-ready');
  await Promise.race([ready.waitFor({ timeout: 180_000 }), page.getByTestId('play-home').waitFor({ timeout: 180_000 })]);
  result.readyScreenShown = await ready.isVisible().catch(() => false);
  if (result.readyScreenShown) await ready.getByTestId('ready-start-over').click();
  await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
  const clip = await gameClip(page);
  const stop = Date.now() + 180_000;
  let mean = 0;
  while (Date.now() < stop) {
    mean = meanLuma(await shot(page), clip);
    if (mean > 40) return clip;
    await page.waitForTimeout(1000);
  }
  throw new Error(`busytown never painted a picture (last mean ${mean})`);
}

/** Never measure the app's own overlay by accident. */
async function clearOverlays(page) {
  if (await page.getByTestId('done-overlay').isVisible().catch(() => false)) {
    await page.getByTestId('done-keep-playing').click();
    step('recovered: the app Done overlay was open; pressed "Keep playing"');
    await page.waitForTimeout(2000);
  }
}

async function goHome(page) {
  await page.getByTestId('play-home').click();
  await page.getByTestId('done-overlay').waitFor({ timeout: 15_000 });
  await page.getByTestId('done-home').click();
  await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
}

// ---------------------------------------------------------------------------
// screens and probes
// ---------------------------------------------------------------------------

/** Wait for the boot to park on a bright, still screen (whatever it is). */
async function waitStable(page, clip, { timeoutMs = 240_000 } = {}) {
  const started = Date.now();
  let buffer = (await shotStable(page, clip)).buffer;
  while (Date.now() - started < timeoutMs) {
    await clearOverlays(page);
    buffer = (await shotStable(page, clip)).buffer;
    if (meanLuma(buffer, clip) > 60) {
      await page.waitForTimeout(4000);
      const next = (await shotStable(page, clip)).buffer;
      const drift = changedPct(buffer, next, clip).pct;
      if (drift < 3) return { buffer: next, mean: meanLuma(next, clip), yellow: yellowShare(next, clip), drift, waitedMs: Date.now() - started };
      buffer = next;
    } else {
      await page.waitForTimeout(2000);
    }
  }
  return { buffer, mean: meanLuma(buffer, clip), yellow: yellowShare(buffer, clip), drift: -1, waitedMs: Date.now() - started, timeout: true };
}

/** Wait for the town map specifically. */
async function waitMap(page, clip, { timeoutMs = 240_000 } = {}) {
  const started = Date.now();
  let buffer = (await shotStable(page, clip)).buffer;
  while (Date.now() - started < timeoutMs) {
    await clearOverlays(page);
    buffer = (await shotStable(page, clip)).buffer;
    if (onMap(buffer, clip)) {
      await page.waitForTimeout(4000);
      const next = (await shotStable(page, clip)).buffer;
      const drift = changedPct(buffer, next, clip).pct;
      if (onMap(next, clip) && drift < 3) {
        return { buffer: next, mean: meanLuma(next, clip), yellow: yellowShare(next, clip), drift, waitedMs: Date.now() - started };
      }
      buffer = next;
    } else {
      await page.waitForTimeout(2000);
    }
  }
  return { buffer, mean: meanLuma(buffer, clip), yellow: yellowShare(buffer, clip), drift: -1, waitedMs: Date.now() - started, timeout: true };
}

/**
 * Get to the town map from wherever the guest is: a click turns the title card, a
 * location has its own way out, and if neither works the honest reset is Home →
 * Start over, which boots the guest again.
 */
async function ensureMap(page, clip, { clickTitle = true, file = null } = {}) {
  await clearOverlays(page);
  let buffer = (await shotStable(page, clip)).buffer;
  if (onMap(buffer, clip)) return okMap(buffer, page);
  if (file !== null) saveShot(file, buffer);
  if (yellowShare(buffer, clip) > 30) {
    if (!clickTitle) return failMap(buffer, 'the title card is up');
    await page.mouse.click(clip.x + 0.5 * clip.width, clip.y + 0.5 * clip.height);
    const map = await waitMap(page, clip, { timeoutMs: 120_000 });
    return onMap(map.buffer, clip) ? okMap(map.buffer, page) : failMap(map.buffer, 'a click on the title card did not bring the map');
  }
  for (const point of [{ fx: 0.93, fy: 0.9 }, { fx: 0.96, fy: 0.94 }, { fx: 0.5, fy: 0.04 }, { fx: 0.04, fy: 0.94 }]) {
    await page.mouse.click(clip.x + point.fx * clip.width, clip.y + point.fy * clip.height);
    await page.waitForTimeout(4000);
    buffer = (await shotStable(page, clip)).buffer;
    if (onMap(buffer, clip)) return okMap(buffer, page);
  }
  await goHome(page);
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  const ready = page.getByTestId('get-ready');
  await Promise.race([ready.waitFor({ timeout: 180_000 }), page.getByTestId('play-home').waitFor({ timeout: 180_000 })]);
  if (await ready.isVisible().catch(() => false)) await ready.getByTestId('ready-start-over').click();
  await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
  const map = await waitMap(page, clip, { timeoutMs: 240_000 });
  return onMap(map.buffer, clip) ? { ...(await okMap(map.buffer, page)), restarted: true } : failMap(map.buffer, 'nothing brought the map back');
}

async function okMap(buffer, page) {
  const clip = await gameClip(page);
  return { ok: true, buffer, clip, mean: meanLuma(buffer, clip), yellow: yellowShare(buffer, clip), drift: 0 };
}

function failMap(buffer, reason) {
  const whole = { x: 0, y: 0, width: 1280, height: 800 };
  return { ok: false, reason, buffer, mean: meanLuma(buffer, whole), yellow: yellowShare(buffer, whole), drift: -1 };
}

/** Sample the picture every `everyMs` for `forMs` with nobody touching the mouse. */
async function idleRun(page, clip, { forMs = 30_000, everyMs = 3000 } = {}) {
  const first = (await shotStable(page, clip)).buffer;
  const samples = [];
  const started = Date.now();
  while (Date.now() - started < forMs) {
    await page.waitForTimeout(everyMs);
    const grab = await shotStable(page, clip);
    samples.push({
      atS: Math.round((Date.now() - started) / 1000),
      mean: grab.mean,
      yellow: Number(yellowShare(grab.buffer, clip).toFixed(1)),
      vsPrev: Number(changedPct(samples.length === 0 ? first : samples[samples.length - 1].buffer, grab.buffer, clip).pct.toFixed(2)),
      vsFirst: Number(changedPct(first, grab.buffer, clip).pct.toFixed(2)),
      buffer: grab.buffer,
    });
  }
  let maxStep = 0;
  for (const sample of samples) maxStep = Math.max(maxStep, sample.vsPrev);
  return { first, samples, maxStep, total: samples.length === 0 ? 0 : samples[samples.length - 1].vsFirst };
}

/** Playwright's move with the numbers checked: CDP answers NaN with bare "Invalid parameters". */
async function moveMouse(page, clip, point, steps = 1) {
  const x = clip.x + point.fx * clip.width;
  const y = clip.y + point.fy * clip.height;
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`bad aim ${JSON.stringify({ clip, point })}`);
  await page.mouse.move(x, y, { steps });
}

/** One real (trusted) mouse click on the picture, measured at 3 s, 8 s and 15 s. */
async function clickSpot(page, clip, spot) {
  const beforeGrab = await shotStable(page, clip);
  const before = beforeGrab.buffer;
  await moveMouse(page, clip, spot, 6);
  await page.waitForTimeout(300);
  await page.mouse.down();
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(3000);
  const afterGrab = await shotStable(page, clip);
  const file = spot.file ?? `3${spot.index + 1}-click-${spot.name}.png`;
  saveShot(file, afterGrab.buffer);
  const later = [];
  const marks = { 0: 'b', 1: 'c' };
  const entries = [[5000, '8s'], [7000, '15s']];
  for (const [i, [waitMs, atLabel]] of entries.entries()) {
    await page.waitForTimeout(waitMs);
    const buffer = (await shotStable(page, clip)).buffer;
    const name = i === 0 ? spot.fileLater ?? `3${spot.index + 1}${marks[i]}-${spot.name}-${atLabel}.png` : `3${spot.index + 1}${marks[i]}-${spot.name}-${atLabel}.png`;
    saveShot(name, buffer);
    later.push({ at: atLabel, file: name, mean: meanLuma(buffer, clip), yellow: Number(yellowShare(buffer, clip).toFixed(1)), vsBefore: Number(changedPct(before, buffer, clip).pct.toFixed(2)) });
  }
  return {
    spot: spot.name,
    expect: spot.expect ?? '',
    pictureFraction: [spot.fx, spot.fy],
    page: { x: Math.round(clip.x + spot.fx * clip.width), y: Math.round(clip.y + spot.fy * clip.height) },
    changedPct: Number(changedPct(before, afterGrab.buffer, clip).pct.toFixed(2)),
    meanBefore: beforeGrab.mean,
    meansBefore: beforeGrab.means,
    meanAfter: afterGrab.mean,
    meansAfter: afterGrab.means,
    yellowAfter: Number(yellowShare(afterGrab.buffer, clip).toFixed(1)),
    shot: file,
    later,
  };
}

const DEFAULT_HOTSPOTS = [
  { name: 'exit', fx: 0.845, fy: 0.85, expect: 'the EXIT board' },
  { name: 'deli', fx: 0.695, fy: 0.635, expect: "Bruno's Deli" },
  { name: 'fire', fx: 0.765, fy: 0.42, expect: 'Fire Station' },
  { name: 'tower', fx: 0.36, fy: 0.38, expect: 'the Busytown tower' },
];

function hotspots() {
  return process.env.RL_HOTSPOTS ? JSON.parse(process.env.RL_HOTSPOTS) : DEFAULT_HOTSPOTS;
}

function reportClick(row, idle, tag = '') {
  row.idlePct = Number(idle.toFixed(2));
  row.overIdlePp = Number((row.changedPct - idle).toFixed(2));
  row.counts = row.changedPct - idle >= 3;
  step(`${tag}click @${row.spot} picture(${row.pictureFraction}) → page(${row.page.x},${row.page.y}): ${row.changedPct} % at 3 s vs idle ${idle.toFixed(2)} % = ${row.overIdlePp} pp → ${row.counts ? 'ANSWERED' : 'no answer'} · means ${row.meansBefore.join('/')}→${row.meansAfter.join('/')} · yellow ${row.yellowAfter} % · ${row.shot}`);
  for (const l of row.later) step(`   ${l.at}: mean ${l.mean}, yellow ${l.yellow} %, ${l.vsBefore} % from the pre-click frame (${l.file})`);
}

// ---------------------------------------------------------------------------
// OPFS and saves
// ---------------------------------------------------------------------------

/** js-dos' changes-file name for a bundle URL (same rule as e2e/helpers.ts). */
function changesKey(bundleUrl) {
  return `${bundleUrl}.changes`.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
}

async function opfsList(page, dir) {
  return await page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory();
    const parts = target.split('/').filter((p) => p !== '');
    let d = root;
    try {
      for (const part of parts) d = await d.getDirectoryHandle(part);
    } catch {
      return null;
    }
    const out = [];
    for await (const [name, handle] of d.entries()) {
      out.push({ name, kind: handle.kind, size: handle.kind === 'file' ? (await handle.getFile()).size : -1 });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, dir).catch(() => null);
}

async function opfsRead(page, file) {
  return await page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory();
    const parts = target.split('/').filter((p) => p !== '');
    let d = root;
    for (let i = 0; i < parts.length - 1; i += 1) d = await d.getDirectoryHandle(parts[i]);
    const f = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
    const bytes = new Uint8Array(await f.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { size: bytes.length, bytes: btoa(binary) };
  }, file).catch(() => null);
}

/** Entry names of an in-memory ZIP, central directory only, directories included. */
function zipNames(base64) {
  const buf = Buffer.from(base64, 'base64');
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count && at + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const nlen = buf.readUInt16LE(at + 28);
    const xlen = buf.readUInt16LE(at + 30);
    const clen = buf.readUInt16LE(at + 32);
    out.push(buf.subarray(at + 46, at + 46 + nlen).toString('latin1'));
    at += 46 + nlen + xlen + clen;
  }
  return out.sort();
}

// ---------------------------------------------------------------------------
// phases
// ---------------------------------------------------------------------------

/** The parent's walk: search, install the curated recipe, approve, shelf. */
async function phaseInstall() {
  const { context, page, errors } = await open({ fresh: true });
  try {
    await setUp(page);
    step('setup: password set, landed on /admin/add');
    saveShot('20-setup-admin.png', await shot(page));
    await page.getByTestId('add-tab-search').click();
    await page.getByTestId('add-search-input').fill('Busytown');
    await page.getByTestId('add-search-submit').click();
    await page.getByTestId('add-search-results').waitFor({ timeout: 60_000 });
    const hit = page.getByTestId(`add-search-result-${IDENTIFIER}`);
    const found = await hit.isVisible().catch(() => false);
    step(`search "Busytown": the curated item ${found ? 'is in the first 30 hits' : 'is NOT in the first 30 hits — Archive ranks a Genesis soundtrack and VHS ads above it'}`);
    saveShot('21-search-busytown.png', await shot(page));
    if (found) {
      await hit.click();
      await page.getByTestId(`add-detail-${IDENTIFIER}`).waitFor({ timeout: 30_000 });
      saveShot('22-search-detail.png', await shot(page));
      step('the search detail offers Install — that path makes game id ia-…, not the curated recipe');
    }
    await page.getByTestId('add-tab-recommended').click();
    await page.getByTestId(`add-recommended-${GAME}`).waitFor({ timeout: 30_000 });
    saveShot('23-recommended-card.png', await shot(page));
    const started = Date.now();
    await page.getByTestId(`add-recommended-install-${GAME}`).click();
    await page.getByTestId('install-state').waitFor({ timeout: 30_000 });
    try {
      await page.getByTestId('install-state').filter({ hasText: 'done' }).waitFor({ timeout: 1_800_000 });
    } catch {
      const state = await page.getByTestId('install-state').textContent().catch(() => '?');
      const err = await page.getByTestId('install-error').textContent().catch(() => '');
      throw new Error(`install did not finish (state ${String(state)} ${String(err).slice(0, 300)})`);
    }
    step(`install: done in ${Math.round((Date.now() - started) / 1000)} s (371 MB through the relay, sha1-checked)`);
    saveShot('24-install-done.png', await shot(page));
    await approve(page, GAME);
    step('approve: "Show to kids" is on');
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
    await page.getByTestId(`shelf-tile-${GAME}`).waitFor({ timeout: 30_000 });
    saveShot('25-shelf-tile.png', await shot(page));
    step('the tile is on the child shelf');
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, 'install.json'), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
  }
}

/** Title card control, the map, an idle control on the map, then the hotspots. */
async function phasePlay() {
  const { context, page, errors, wire } = await open();
  try {
    const clip0 = await startGame(page);
    let clip = clip0;
    step(`game area ${clip.width}x${clip.height} at (${clip.x.toFixed(0)},${clip.y.toFixed(0)})`);
    const first = await waitStable(page, clip);
    saveShot('28-boot-screen.png', first.buffer);
    step(`screen 1 after ${(first.waitedMs / 1000).toFixed(0)} s: mean ${first.mean}, warm-yellow share ${first.yellow.toFixed(1)} % → ${first.yellow > 30 ? 'the version-1.3 title card' : 'not the title card'}`);
    if (first.yellow > 30) {
      // Last round wrote that this title "also changes with no click at all". Measure it:
      // a click on a screen that advances by itself is worth nothing.
      const idleTitle = await idleRun(page, clip, { forMs: 60_000 });
      result.titleIdle = { maxStepPct: idleTitle.maxStep, totalPct: idleTitle.total, yellowEnd: idleTitle.samples.at(-1)?.yellow ?? null };
      step(`title card, 60 s with no input: biggest 3 s step ${idleTitle.maxStep.toFixed(2)} %, total ${idleTitle.total.toFixed(2)} % → ${idleTitle.total > 50 ? 'IT ADVANCES BY ITSELF, so a click here proves nothing' : 'it sits still, so a click here would be evidence'}`);
    }
    const map = await ensureMap(page, clip);
    if (!map.ok) throw new Error(`no town map: ${map.reason}`);
    clip = map.clip;
    saveShot('30-map.png', map.buffer);
    result.mapFp = fingerprint(map.buffer, clip);
    step(`town map: mean ${map.mean}, yellow ${map.yellow.toFixed(1)} %, 4 s drift ${map.drift.toFixed(2)} % (30-map.png)`);

    const idleMap = await idleRun(page, clip, { forMs: 21_000 });
    const idle = idleMap.maxStep;
    result.idlePct = Number(idle.toFixed(2));
    step(`town map, 21 s no input: biggest 3 s step ${idle.toFixed(2)} %, total ${idleMap.total.toFixed(2)} % → a probe has to beat ${(idle + 3).toFixed(2)} %`);

    // Does the guest draw a pointer that follows the mouse?
    result.hovers = [];
    let prev = map.buffer;
    for (const [i, point] of [{ fx: 0.3, fy: 0.35 }, { fx: 0.7, fy: 0.65 }, { fx: 0.45, fy: 0.2 }].entries()) {
      await moveMouse(page, clip, point, 8);
      await page.waitForTimeout(1000);
      const grab = await shotStable(page, clip);
      const diff = changedBox(prev, grab.buffer, clip);
      const name = `6${i + 1}-hover.png`;
      saveShot(name, grab.buffer);
      const row = { point, changed: diff.n, means: grab.means, box: diff.box };
      result.hovers.push(row);
      step(`hover (${point.fx},${point.fy}): ${diff.n} px changed${diff.box ? ` in a ${diff.box.w}x${diff.box.h} box at (${diff.box.x},${diff.box.y})` : ''} · means ${grab.means.join('/')} · ${name}`);
      prev = grab.buffer;
    }

    result.clicks = [];
    for (const [index, spot] of hotspots().entries()) {
      const ready = await ensureMap(page, clip, { file: `39-not-on-map-before-${spot.name}.png` });
      if (!ready.ok) {
        step(`click ${index + 1} (${spot.name}) skipped: ${ready.reason}`);
        continue;
      }
      clip = ready.clip;
      const row = await clickSpot(page, clip, { ...spot, index });
      row.wire = (await wire()).slice(-4).map((m) => m.body);
      reportClick(row, idle);
      result.clicks.push(row);
    }
    result.wireTotal = (await wire()).length;
    const answered = result.clicks.filter((row) => row.counts).length;
    step(`verdict: ${answered} of ${result.clicks.length} hotspots beat idle+3 pp; ${result.wireTotal} mouse messages reached the emulator worker`);
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, 'play.json'), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
  }
}

/** Keys, a 4x3 grid, a hold and a double click: does ANY input reach this guest? */
async function phaseSweep() {
  const { context, page, errors, wire } = await open();
  try {
    const clip0 = await startGame(page);
    const map0 = await ensureMap(page, clip0, { file: '70-sweep-screen.png' });
    if (!map0.ok) throw new Error(`no map: ${map0.reason}`);
    let clip = map0.clip;
    saveShot('70-sweep-map.png', map0.buffer);
    const idleRun1 = await idleRun(page, clip, { forMs: 21_000 });
    const idle = idleRun1.maxStep;
    result.idlePct = Number(idle.toFixed(2));
    step(`idle control, 21 s no input: biggest 3 s step ${idle.toFixed(2)} % → a probe has to beat ${(idle + 3).toFixed(2)} %`);

    result.keys = [];
    for (const key of ['Enter', 'Space', 'Escape', 'ArrowLeft', 'ArrowRight', 'm', 's', 'f']) {
      await moveMouse(page, clip, { fx: 0.5, fy: 0.985 }, 4); // focus the stage on a bare strip
      await page.waitForTimeout(600);
      const before = (await shotStable(page, clip)).buffer;
      const wireBefore = (await wire()).length;
      await page.keyboard.press(key);
      await page.waitForTimeout(3000);
      const grab = await shotStable(page, clip);
      const pct = changedPct(before, grab.buffer, clip).pct;
      const row = { key, changedPct: Number(pct.toFixed(2)), overIdlePp: Number((pct - idle).toFixed(2)), stillMap: onMap(grab.buffer, clip), mean: grab.mean, wireAdded: (await wire()).length - wireBefore, counts: pct - idle >= 3 };
      result.keys.push(row);
      step(`key ${key}: ${pct.toFixed(2)} % (over idle ${row.overIdlePp} pp) → ${row.counts ? 'ANSWERED' : 'nothing'} · still on the map: ${row.stillMap}`);
      if (!row.stillMap) {
        saveShot(`71-key-${key}-screen.png`, grab.buffer);
        const back = await ensureMap(page, clip, { file: `72-key-${key}-offmap.png` });
        if (back.ok) clip = back.clip;
      }
    }

    result.grid = [];
    for (const fy of [0.3, 0.52, 0.7, 0.88]) {
      for (const fx of [0.16, 0.4, 0.62, 0.86]) {
        const ready = await ensureMap(page, clip, { file: '73-sweep-lost-map.png' });
        if (!ready.ok) {
          step(`grid (${fx},${fy}) skipped: ${ready.reason}`);
          continue;
        }
        clip = ready.clip;
        const before = (await shotStable(page, clip)).buffer;
        await moveMouse(page, clip, { fx, fy }, 4);
        await page.waitForTimeout(250);
        await page.mouse.down();
        await page.waitForTimeout(120);
        await page.mouse.up();
        await page.waitForTimeout(3000);
        const grab = await shotStable(page, clip);
        const pct = changedPct(before, grab.buffer, clip).pct;
        const row = { at: [fx, fy], changedPct: Number(pct.toFixed(2)), overIdlePp: Number((pct - idle).toFixed(2)), onMap: onMap(grab.buffer, clip), counts: pct - idle >= 3 };
        result.grid.push(row);
        step(`grid click (${fx},${fy}) → page(${Math.round(clip.x + fx * clip.width)},${Math.round(clip.y + fy * clip.height)}): ${pct.toFixed(2)} % = ${row.overIdlePp} pp over idle → ${row.counts ? 'ANSWERED' : 'nothing'} · still the map: ${row.onMap}`);
        if (row.counts && !row.onMap) saveShot(`74-grid-${fx}-${fy}-screen.png`, grab.buffer);
      }
    }

    result.press = [];
    for (const mode of ['hold', 'double']) {
      const ready = await ensureMap(page, clip, { file: '75-press-lost-map.png' });
      if (!ready.ok) break;
      clip = ready.clip;
      const before = (await shotStable(page, clip)).buffer;
      const spot = { fx: 0.695, fy: 0.635 };
      await moveMouse(page, clip, spot, 4);
      await page.waitForTimeout(250);
      if (mode === 'hold') {
        await page.mouse.down();
        await page.waitForTimeout(1200);
        await page.mouse.up();
      } else {
        await page.mouse.dblclick(clip.x + spot.fx * clip.width, clip.y + spot.fy * clip.height);
      }
      await page.waitForTimeout(3000);
      const grab = await shotStable(page, clip);
      const pct = changedPct(before, grab.buffer, clip).pct;
      const file = `76-${mode}-deli.png`;
      saveShot(file, grab.buffer);
      result.press.push({ mode, changedPct: Number(pct.toFixed(2)), overIdlePp: Number((pct - idle).toFixed(2)), onMap: onMap(grab.buffer, clip), file });
      step(`${mode} on Bruno's Deli: ${pct.toFixed(2)} % = ${(pct - idle).toFixed(2)} pp over idle → ${pct - idle >= 3 ? 'ANSWERED' : 'nothing'} · ${file}`);
    }
    result.wireTotal = (await wire()).length;
    const probes = [...result.keys, ...result.grid, ...result.press];
    const answered = probes.filter((row) => row.counts);
    step(`sweep verdict: ${answered.length} of ${probes.length} probes beat idle+3 pp${answered.length ? ` (${answered.map((row) => row.key ?? row.mode ?? row.at.join(',')).join('; ')} — check whether that was the guest or our own overlay)` : ''}; ${result.wireTotal} mouse messages on the wire`);
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, `sweep.json`), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
  }
}

/**
 * One recipe-level launch-key variant, measured. recipes.ts belongs to another worker
 * right now, so the key is applied to the *stored* launch config of the installed game —
 * which is exactly where the builder writes it (src/runtime/jsdos-builder.ts
 * `launchConfig`), and it is reversible.
 */
async function patchLaunch(page, patch) {
  return await page.evaluate(async ({ gameId, patch }) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('retro-learning');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const row = await new Promise((resolve, reject) => {
      const tx = db.transaction('games', 'readwrite');
      const get = tx.objectStore('games').get(gameId);
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    if (!row) throw new Error(`no games row for ${gameId}`);
    const before = row.launch ?? {};
    row.launch = { ...before, ...patch };
    await new Promise((resolve, reject) => {
      const tx = db.transaction('games', 'readwrite');
      const put = tx.objectStore('games').put(row);
      put.onsuccess = () => resolve();
      put.onerror = () => reject(put.error);
    });
    db.close();
    return { before, after: row.launch };
  }, { gameId: GAME, patch });
}

async function phaseKeytest() {
  const patch = JSON.parse(process.env.RL_LAUNCH ?? '{}');
  const tag = process.env.RL_TAG ?? Object.keys(patch).join('-') ?? 'default';
  const { context, page, errors, wire } = await open();
  result.patch = patch;
  result.tag = tag;
  try {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
    result.patchResult = await patchLaunch(page, patch);
    step(`launch config patched through IndexedDB (what the recipe key writes): ${JSON.stringify(result.patchResult.after)}`);
    const clip0 = await startGame(page);
    const map0 = await ensureMap(page, clip0, { file: `80-screen-${tag}.png` });
    if (!map0.ok) throw new Error(`no map: ${map0.reason}`);
    let clip = map0.clip;
    saveShot(`80-map-${tag}.png`, map0.buffer);
    const idleRun1 = await idleRun(page, clip, { forMs: 21_000 });
    const idle = idleRun1.maxStep;
    result.idlePct = Number(idle.toFixed(2));
    step(`${tag}: idle control 21 s, biggest 3 s step ${idle.toFixed(2)} %`);
    result.clicks = [];
    for (const [index, spot] of hotspots().entries()) {
      const ready = await ensureMap(page, clip, { file: `81-${tag}-lost-map-${spot.name}.png` });
      if (!ready.ok) {
        step(`${tag}: ${spot.name} skipped (${ready.reason})`);
        continue;
      }
      clip = ready.clip;
      const row = await clickSpot(page, clip, { ...spot, index, file: `3${index + 1}-click-${tag}-${spot.name}.png` });
      row.wire = (await wire()).slice(-4).map((m) => m.body);
      row.locked = await page.evaluate(() => document.pointerLockElement?.tagName ?? null);
      reportClick(row, idle, `${tag}: `);
      step(`   pointer lock ${row.locked} · wire ${String(row.wire[0]).slice(0, 90)}`);
      result.clicks.push(row);
    }
    result.wireTotal = (await wire()).length;
    const answered = result.clicks.filter((row) => row.counts);
    step(`${tag}: ${answered.length} of ${result.clicks.length} probes beat idle+3 pp; ${result.wireTotal} mouse messages on the wire`);
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, `keytest-${tag}.json`), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
  }
}

/**
 * The positive control, in the same build and profile: our own INT 33h fixture
 * (`public/fixtures/dos-mouse.zip`, 1.1 KB, no network) installed through the
 * "From this computer" tab. If it paints where it is aimed and Busytown does not move,
 * the difference is the guest and not the app.
 */
async function phaseControl() {
  const FIXTURE = path.join(REPO, 'public/fixtures/dos-mouse.zip');
  const title = process.env.RL_FIX_TITLE ?? 'dos mouse fixture';
  const fixGame = `local-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const { context, page, errors, wire } = await open();
  try {
    await unlockParent(page);
    await page.goto(`${BASE}/admin/add`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('add-tab-local').click();
    await page.getByTestId('add-local-file').setInputFiles(FIXTURE);
    await page.getByTestId('add-local-name').fill(title);
    await page.getByTestId('add-local-start').fill('MOUSE.COM');
    await page.getByTestId('add-local-install').click();
    await page.getByTestId('install-state').waitFor({ timeout: 60_000 });
    await page.getByTestId('install-state').filter({ hasText: 'done' }).waitFor({ timeout: 300_000 });
    step('control: the dos-mouse fixture installed from disk');
    await approve(page, fixGame);
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
    await page.getByTestId(`shelf-tile-${fixGame}`).click();
    await page.getByTestId('play-home').waitFor({ timeout: 180_000 });
    const clip = await gameClip(page);
    await page.waitForTimeout(15_000);
    const idleRun1 = await idleRun(page, clip, { forMs: 9000 });
    step(`control fixture on screen (${clip.width}x${clip.height}); idle ${idleRun1.maxStep.toFixed(2)} % over 3 s`);
    result.controlClicks = [];
    for (const [index, spot] of [{ fx: 0.25, fy: 0.3 }, { fx: 0.5, fy: 0.5 }, { fx: 0.75, fy: 0.7 }].entries()) {
      const before = (await shotStable(page, clip, { tries: 2 })).buffer;
      await moveMouse(page, clip, spot, 4);
      await page.waitForTimeout(250);
      await page.mouse.down();
      await page.waitForTimeout(120);
      await page.mouse.up();
      await page.waitForTimeout(3000);
      const grab = await shotStable(page, clip, { tries: 2 });
      const diff = changedBox(before, grab.buffer, clip);
      const file = `9${index + 1}-control-click.png`;
      saveShot(file, grab.buffer);
      const aim = { x: Math.round(clip.x + spot.fx * clip.width), y: Math.round(clip.y + spot.fy * clip.height) };
      const row = { spot, aim, changed: diff.n, box: diff.box, wire: (await wire()).slice(-2).map((m) => m.body) };
      result.controlClicks.push(row);
      step(`control click (${spot.fx},${spot.fy}) → page(${aim.x},${aim.y}): ${diff.n} px changed${diff.box ? `, box ${diff.box.w}x${diff.box.h} at (${diff.box.x},${diff.box.y})` : ''} · ${file}`);
    }
    step(`control: the guest's own stdout line is in 91-93-control-click.png — MOUSEFIX prints the column and row INT 33h reported`);
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, 'control.json'), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
  }
}

/** Home → shelf → Keep going, then a full browser close and reopen. */
async function phaseRestart() {
  const { context, page, errors } = await open();
  try {
    const clip0 = await startGame(page);
    const title = await waitStable(page, clip0);
    step(`session 1 first screen: yellow ${title.yellow.toFixed(1)} % (the title card is ~65 %)`);
    const map = await ensureMap(page, clip0, { file: '40-session1-screen.png' });
    if (!map.ok) throw new Error(`no map to leave: ${map.reason}`);
    const clip = map.clip;
    const mapFp = fingerprint(map.buffer, clip);
    saveShot('40-session1-map.png', map.buffer);
    await clickSpot(page, clip, { name: 'where', fx: 0.695, fy: 0.635, index: 4, file: '40b-after-click.png' });
    const atHome = (await shotStable(page, clip)).buffer;
    const leftOffFp = fingerprint(atHome, clip);
    step(`before Home: yellow ${yellowShare(atHome, clip).toFixed(1)} %, mean ${meanLuma(atHome, clip)} — ${onMap(atHome, clip) ? 'still the town map' : 'somewhere else'}`);

    await goHome(page);
    saveShot('40c-done-overlay.png', await shot(page));
    step('Home → done overlay → back on the shelf');
    const opfsSaves = await opfsList(page, 'jsdos/saves');
    result.opfsSaves = opfsSaves;
    step(`OPFS jsdos/saves after Home: ${opfsSaves === null ? '(directory absent)' : JSON.stringify(opfsSaves).slice(0, 400)}`);
    const changes = await opfsRead(page, `jsdos/saves/${changesKey(BUNDLE_URL)}`);
    result.changesFile = changes === null ? null : { size: changes.size, entries: zipNames(changes.bytes) };
    step(`the bundle's changes file: ${changes === null ? 'absent' : `${changes.size} B, entries ${JSON.stringify(result.changesFile.entries)}`}`);

    await page.getByTestId(`shelf-tile-${GAME}`).click();
    const ready = page.getByTestId('get-ready');
    await Promise.race([ready.waitFor({ timeout: 180_000 }), page.getByTestId('play-home').waitFor({ timeout: 180_000 })]);
    const onReady = await ready.isVisible().catch(() => false);
    result.readyScreenShown = onReady;
    step(`second tap shows ${onReady ? 'Get ready (a saved spot exists)' : 'the game directly (no saved spot)'}`);
    if (onReady) {
      saveShot('40d-get-ready.png', await shot(page));
      const thumb = await page.locator('[data-testid="ready-keep-going"] img').count();
      step(`the Keep going card shows ${thumb === 1 ? 'a picture of where the child left off' : 'no thumbnail'}`);
      await page.getByTestId('ready-keep-going').click();
    }
    await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
    const ready2 = await waitStable(page, await gameClip(page));
    saveShot('40a-keep-going-screen.png', ready2.buffer);
    step(`Keep going: the guest first paints ${ready2.yellow > 30 ? `the title card AGAIN (yellow ${ready2.yellow.toFixed(1)} %)` : `a screen at yellow ${ready2.yellow.toFixed(1)} %`}`);
    const clip2 = await gameClip(page);
    await waitMap(page, clip2);
    await page.waitForTimeout(12_000); // the map fades in; measure it once the fade is over
    const back = (await shotStable(page, clip2)).buffer;
    saveShot('40-keep-going.png', back);
    result.session2 = {
      mean: meanLuma(back, clip2),
      fingerprintDistanceVsLeftOff: Number(fpDistance(fingerprint(back, clip2), leftOffFp).toFixed(2)),
      fingerprintDistanceVsMap: Number(fpDistance(fingerprint(back, clip2), mapFp).toFixed(2)),
    };
    step(`Keep going, settled: fingerprint distance from where the child left off ${result.session2.fingerprintDistanceVsLeftOff} (≤ 3 = the same picture), from the map ${result.session2.fingerprintDistanceVsMap}`);

    await context.close();
    const again = await open();
    try {
      await again.page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await again.page.getByTestId('child-home').waitFor({ timeout: 60_000 });
      step('browser closed and reopened on the same profile: the shelf is up and the game is still installed');
      await again.page.getByTestId(`shelf-tile-${GAME}`).click();
      const ready3 = again.page.getByTestId('get-ready');
      await Promise.race([ready3.waitFor({ timeout: 180_000 }), again.page.getByTestId('play-home').waitFor({ timeout: 180_000 })]);
      const onReady3 = await ready3.isVisible().catch(() => false);
      result.readyAfterRestart = onReady3;
      step(`after the restart: ${onReady3 ? 'Get ready again (the saved spot survived the browser)' : 'straight into the game'}`);
      if (onReady3) {
        saveShot('41-get-ready-after-restart.png', await shot(again.page));
        await again.page.getByTestId('ready-keep-going').click();
      }
      await again.page.getByTestId('play-home').waitFor({ timeout: 300_000 });
      const ready4 = await waitStable(again.page, await gameClip(again.page));
      saveShot('41a-after-restart-screen.png', ready4.buffer);
      step(`after the restart: the guest first paints ${ready4.yellow > 30 ? 'the title card again' : `a screen at yellow ${ready4.yellow.toFixed(1)} %`}`);
      const clip3 = await gameClip(again.page);
      await waitMap(again.page, clip3);
      await again.page.waitForTimeout(12_000);
      const back3 = (await shotStable(again.page, clip3)).buffer;
      saveShot('41-after-restart.png', back3);
      result.session3 = {
        mean: meanLuma(back3, clip3),
        fingerprintDistanceVsLeftOff: Number(fpDistance(fingerprint(back3, clip3), leftOffFp).toFixed(2)),
        fingerprintDistanceVsMap: Number(fpDistance(fingerprint(back3, clip3), mapFp).toFixed(2)),
      };
      step(`after the restart, settled: fingerprint distance from where the child left off ${result.session3.fingerprintDistanceVsLeftOff}, from the map ${result.session3.fingerprintDistanceVsMap}`);
      result.errors.push(...again.errors);
    } finally {
      await again.context.close().catch(() => undefined);
    }
  } finally {
    result.errors.push(...errors);
    writeFileSync(path.join(OUT, 'restart.json'), `${JSON.stringify(result, null, 2)}\n`);
    await context.close().catch(() => undefined);
  }
}

if (phase === 'install') await phaseInstall();
if (phase === 'play') await phasePlay();
if (phase === 'sweep') await phaseSweep();
if (phase === 'keytest') await phaseKeytest();
if (phase === 'control') await phaseControl();
if (phase === 'restart') await phaseRestart();
console.log(`wrote ${path.join(OUT, `${phase}.json`)}`);
