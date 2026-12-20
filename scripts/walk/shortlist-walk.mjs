#!/usr/bin/env node
/* global console, process, setTimeout, document */
/**
 * shortlist-walk — release due diligence for the Add games → Shortlist catalog.
 *
 * Installs the Shortlist cards offered by the add screen (apart from its SKIP
 * ids) through the app in one persistent profile. Cards with a per-game plan
 * are played past their title using research/compatibility/<id>.json; kept
 * full-viewport shots are saved, then the game is removed so the next install
 * starts from a low-water mark. Use a fresh/empty profile at the fixed path
 * below for a genuinely fresh walk.
 *
 * Run from the repo root after building the production app:
 *
 *   node server/serve.mjs --port 8862 --dir ~/.cache/rl-work/shortlist-walk/dist &
 *   server_pid=$!
 *   node scripts/walk/shortlist-walk.mjs --base http://127.0.0.1:8862 \
 *     --shots docs/screenshots/shortlist-walk
 *   kill "$server_pid"
 *
 * The persistent browser profile is ~/.cache/rl-work/shortlist-walk/profile;
 * temporary screenshots go to ~/.cache/rl-work/shortlist-walk/scratch-shots.
 * Both are below the home directory returned by homedir().
 *
 * Options:
 *   --base <url>       app origin (default http://127.0.0.1:8862)
 *   --only <id,...>    comma-separated recipe ids (default: every shortlist card)
 *   --shots <dir>      where kept screenshots go (default docs/screenshots/shortlist-walk)
 *
 * Env: RL_BASE supplies the app origin when --base is omitted; WALK_PW sets the
 * parent password (default walk-walk-walk).
 *
 * This script never runs git or commits anything. It drives the app in the
 * browser profile and writes screenshots and the profile's app data only.
 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const BASE = flag('--base') ?? process.env.RL_BASE ?? 'http://127.0.0.1:8862';
const ONLY = flag('--only')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
const SHOTS = resolve(flag('--shots') ?? 'docs/screenshots/shortlist-walk');
const PROFILE = join(homedir(), '.cache/rl-work/shortlist-walk/profile');
const SCRATCH = join(homedir(), '.cache/rl-work/shortlist-walk/scratch-shots');
const PASSWORD = process.env.WALK_PW ?? 'walk-walk-walk';
const INSTALL_TIMEOUT_MS = 40 * 60 * 1000;
const DISK_FLOOR_BYTES = 4 * 1024 * 1024 * 1024;
const SKIP = new Set(['dk-my-amazing-human-body', 'dos-counter']);

const results = [];
let context;
let page;

function flag(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function diskFreeBytes() {
  // The brief says `df -h ~`; this parses that exact output rather than guessing.
  const out = execFileSync('df', ['-h', homedir()], { encoding: 'utf8' });
  const line = out.trim().split('\n').at(-1);
  const cols = line.split(/\s+/);
  const avail = cols[3];
  const m = /^([\d.]+)([KMGTP]?)i?B$/.exec(avail) ?? /^([\d.]+)([KMGTP]?)$/.exec(avail);
  if (!m) throw new Error(`could not parse df -h output: ${line}`);
  const mult = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 }[m[2]] ?? 1;
  return Math.round(Number(m[1]) * mult);
}

async function takeShot(name) {
  mkdirSync(SHOTS, { recursive: true });
  const file = join(SHOTS, name);
  await page.screenshot({ path: file });
  log('shot', file);
  return file;
}

async function scratchShot(name) {
  mkdirSync(SCRATCH, { recursive: true });
  const file = join(SCRATCH, name);
  await page.screenshot({ path: file });
  return file;
}

async function visible(testId, timeout = 5000) {
  try {
    await page.getByTestId(testId).waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}

async function clickTestId(testId, timeout = 10_000) {
  const target = page.getByTestId(testId);
  await target.waitFor({ state: 'visible', timeout });
  await target.click();
}

async function dismissOverlays() {
  // The 5-minute pause card and the wasm-trap card both swallow guest input.
  if (await visible('done-overlay', 250)) {
    await clickTestId('done-keep-playing', 2000).catch(() => {});
  }
  if (await visible('trouble-screen', 250)) {
    await clickTestId('trouble-home', 2000).catch(() => {});
    return true;
  }
  return false;
}

async function canvasBox() {
  // js-dos can leave a small helper canvas in the stage; the game picture is
  // the largest one. ScummVM runs in a same-origin iframe, so add its box.
  return page.evaluate(() => {
    const pick = (rect) => rect && rect.width > 0 && rect.height > 0 ? rect : null;
    let best = null;
    for (const canvas of document.querySelectorAll('canvas')) {
      const r = pick(canvas.getBoundingClientRect());
      if (r && (!best || r.width * r.height > best.width * best.height)) best = r;
    }
    return best ? { x: best.x, y: best.y, width: best.width, height: best.height } : null;
  });
}

async function iframeCanvasBox() {
  const frame = page.frames().find((f) => f !== page.mainFrame() && f.url().includes('/scummvm-host.html'));
  if (!frame) return null;
  const iframe = page.locator('iframe.runtime-scummvm');
  const box = await iframe.boundingBox();
  const inner = await frame.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  }).catch(() => null);
  if (!box || !inner) return null;
  return { x: box.x + inner.x, y: box.y + inner.y, width: inner.width, height: inner.height };
}

async function pictureBox() {
  return (await canvasBox()) ?? (await iframeCanvasBox());
}

async function waitPicture(timeout = 180_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await visible('trouble-screen', 250)) return null;
    const box = await pictureBox();
    if (box && box.width >= 300) return box;
    await sleep(1000);
  }
  return null;
}

async function guestClick(box, gx, gy, { holdMs = 120 } = {}) {
  const x = box.x + (gx / 640) * box.width;
  const y = box.y + (gy / 480) * box.height;
  await page.mouse.move(x, y);
  await sleep(80);
  await page.mouse.down();
  await sleep(holdMs);
  await page.mouse.up();
  log(`click guest (${gx},${gy}) -> page (${Math.round(x)},${Math.round(y)})`);
}

async function key(k) {
  await page.keyboard.press(k);
  log('key', k);
}

async function holdKey(k, ms) {
  await page.keyboard.down(k);
  await sleep(ms);
  await page.keyboard.up(k);
  log('hold', k, `${ms}ms`);
}

async function typeText(text) {
  await page.keyboard.type(text, { delay: 80 });
  log('type', text);
}

async function runMoves(box, moves, label) {
  const t0 = Date.now();
  for (const move of moves) {
    const wait = (move.at ?? 0) * 1000 - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    if (await dismissOverlays()) {
      log(label, 'trouble screen; stopping moves');
      return 'trouble';
    }
    const current = (await pictureBox()) ?? box;
    try {
      if (move.key) await key(move.key);
      else if (move.holdKey) await holdKey(move.holdKey, move.ms ?? 1000);
      else if (move.type) await typeText(move.type);
      else if (move.click) await guestClick(current, move.click[0], move.click[1], { holdMs: move.holdMs ?? 120 });
    } catch (err) {
      log(label, 'move failed', String(err));
    }
  }
  return 'done';
}

async function runTimeline(box, moves, plan, t0) {
  const events = [
    ...moves.map((move) => ({ at: move.at ?? 0, kind: 'move', move })),
    ...plan.times.map((time) => ({ at: time, kind: 'shot', time })),
  ].sort((a, b) => a.at - b.at);
  const taken = [];
  let trouble = false;
  const shootTrouble = async () => {
    // Keep one shot of the stuck screen even when it appears before the first
    // scheduled checkpoint, so the report has evidence.
    const name = `${plan.id}-01-trouble.png`;
    const raw = await scratchShot(`${plan.id}-trouble.png`);
    copyFileSync(raw, join(SHOTS, name));
    log('trouble screen; keeping', name);
  };
  for (const event of events) {
    const wait = event.at * 1000 - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    if (await dismissOverlays()) {
      log('trouble screen; stopping timeline');
      trouble = true;
      await shootTrouble().catch(() => {});
      break;
    }
    const current = (await pictureBox()) ?? box;
    try {
      if (event.kind === 'move') {
        const move = event.move;
        if (move.key) await key(move.key);
        else if (move.holdKey) await holdKey(move.holdKey, move.ms ?? 1000);
        else if (move.type) await typeText(move.type);
        else if (move.click) await guestClick(current, move.click[0], move.click[1], { holdMs: move.holdMs ?? 120 });
      } else {
        const isTrouble = await visible('trouble-screen', 250);
        const name = `${plan.id}-${String(plan.times.indexOf(event.time) + 1).padStart(2, '0')}-${plan.what[event.time] ?? `${event.time}s`}.png`;
        const raw = await scratchShot(`${plan.id}-${event.time}s.png`);
        taken.push({ time: event.time, raw, name, trouble: isTrouble });
        log('shot at', `${event.time}s`, isTrouble ? '(trouble)' : '');
        if (isTrouble) {
          trouble = true;
          break;
        }
      }
    } catch (err) {
      log('timeline event failed', String(err));
    }
  }
  for (const item of taken) {
    if (plan.keep.includes(item.time)) copyFileSync(item.raw, join(SHOTS, item.name));
  }
  return { taken, trouble };
}

async function goHome() {
  if (await visible('trouble-screen', 500)) {
    await clickTestId('trouble-home', 3000).catch(() => {});
  } else {
    for (const id of ['play-home', 'loading-home']) {
      if (await visible(id, 500)) {
        await clickTestId(id, 3000).catch(() => {});
        break;
      }
    }
    if (await visible('done-overlay', 1000)) await clickTestId('done-home', 3000).catch(() => {});
  }
  await page.getByTestId('child-home').waitFor({ state: 'visible', timeout: 60_000 });
}

async function removeGame(id) {
  await ensureAdmin();
  await page.goto(`${BASE}/admin/library`, { waitUntil: 'domcontentloaded' });
  const row = page.getByTestId(`library-row-${id}`);
  // Dexie's live query paints a frame after domcontentloaded; wait for the row
  // (or the empty state) instead of racing it.
  await page.waitForFunction(
    (id) => document.querySelector(`[data-testid="library-row-${id}"]`) || document.querySelector('[data-testid="library-empty"]'),
    id,
    { timeout: 30_000 },
  ).catch(() => {});
  if (!(await row.isVisible().catch(() => false))) {
    log('remove: no row for', id);
    return;
  }
  await clickTestId(`library-menu-${id}`);
  await clickTestId(`library-remove-${id}`);
  await page.getByTestId(`library-row-${id}`).waitFor({ state: 'detached', timeout: 120_000 });
  log('removed', id);
}

async function ensureAdmin() {
  await page.goto(`${BASE}/admin/add`, { waitUntil: 'domcontentloaded' });
  if (await visible('login-password', 3000)) {
    await page.getByTestId('login-password').fill(PASSWORD);
    await clickTestId('login-submit');
    await page.getByTestId('add-recommended-tested').or(page.getByTestId('add-shortlist-tested')).waitFor({ state: 'visible', timeout: 30_000 });
  }
  await page.getByTestId('add-shortlist-tested').waitFor({ state: 'visible', timeout: 30_000 });
}

async function firstRunSetup() {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  if (await visible('setup-start', 5000)) {
    log('first-run setup');
    await clickTestId('setup-start');
    await page.getByTestId('setup-password').fill(PASSWORD);
    await page.getByTestId('setup-password2').fill(PASSWORD);
    await clickTestId('setup-submit');
    await page.getByTestId('add-shortlist-tested').waitFor({ state: 'visible', timeout: 60_000 });
    return;
  }
  if (await visible('parent-gear', 5000)) {
    await clickTestId('parent-gear');
    if (await visible('login-password', 5000)) {
      await page.getByTestId('login-password').fill(PASSWORD);
      await clickTestId('login-submit');
    }
  }
  await page.getByTestId('add-shortlist-tested').waitFor({ state: 'visible', timeout: 30_000 }).catch(async () => {
    await ensureAdmin();
  });
}

async function listShortlist() {
  await ensureAdmin();
  const buttons = await page.locator('[data-testid^="add-recommended-install-"]').all();
  const ids = [];
  for (const button of buttons) {
    const testId = await button.getAttribute('data-testid');
    const id = testId.replace('add-recommended-install-', '');
    if (!SKIP.has(id)) ids.push(id);
  }
  log('shortlist install buttons:', ids.join(', '));
  return ids;
}

async function installGame(id) {
  await ensureAdmin();
  const button = page.getByTestId(`add-recommended-install-${id}`);
  if (!(await button.isVisible().catch(() => false))) {
    throw new Error('install button not offered (already installed?)');
  }
  const size = (await button.textContent())?.replace('Install ·', '').trim() ?? 'unknown';
  const started = Date.now();
  await button.click();
  await page.waitForURL(`**/admin/install/${id}`, { timeout: 30_000 });
  const deadline = Date.now() + INSTALL_TIMEOUT_MS;
  let lastLog = 0;
  while (Date.now() < deadline) {
    if (await visible('install-done', 250)) break;
    if (await visible('install-error', 250)) {
      const error = await page.getByTestId('install-error').textContent();
      throw new Error(`install failed: ${error?.trim()}`);
    }
    if (Date.now() - lastLog > 30_000) {
      const state = (await page.getByTestId('install-state-line').textContent().catch(() => ''))?.trim();
      const steps = (await page.getByTestId('install-steps').textContent().catch(() => ''))?.replace(/\s+/g, ' ').trim();
      log('install progress', id, `${Math.round((Date.now() - started) / 1000)}s`, state, steps);
      lastLog = Date.now();
    }
    await sleep(1000);
  }
  if (!(await visible('install-done', 1000))) throw new Error('install timed out after 40 min');
  const seconds = Math.round((Date.now() - started) / 1000);
  // The current build puts games on the shelf by default; only flip a switch
  // that is actually off. Never toggle an already-approved game.
  if (await visible('install-approved', 500)) {
    const approved = await page.getByTestId('install-approved').getAttribute('aria-checked');
    if (approved !== 'true') await clickTestId('install-approved');
  } else {
    await page.goto(`${BASE}/admin/library`, { waitUntil: 'domcontentloaded' });
    if (await visible(`library-approve-${id}`, 1000)) {
      const approved = await page.getByTestId(`library-approve-${id}`).getAttribute('aria-checked');
      if (approved !== 'true') await clickTestId(`library-approve-${id}`);
    }
  }
  log('installed', id, `${seconds}s`, size);
  return { seconds, size };
}

async function launchAndWalk(id, plan) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('child-home').waitFor({ state: 'visible', timeout: 30_000 });
  await clickTestId(`shelf-tile-${id}`);
  // A save from the setup leg offers Get Ready; the measured launch starts at
  // the same moment for a fresh game and at Keep going for a resumed one.
  if (await visible('get-ready', 10_000)) await clickTestId('ready-keep-going');
  const box = await waitPicture(plan.setup ? 240_000 : 180_000);
  if (!box) {
    await dismissOverlays();
    // Keep one shot of the failed boot so the report has evidence even when no
    // picture ever paints (the wasm boot trap lands here).
    await takeShot(`${id}-01-no-picture.png`).catch(() => {});
    throw new Error('no game picture (trouble or timeout)');
  }
  plan.id = id;
  const t0 = Date.now();
  if (plan.setup) {
    log('setup leg', id);
    await runMoves(box, plan.setupMoves, id);
    await sleep(plan.setupTailMs ?? 10_000);
    await goHome();
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('child-home').waitFor({ state: 'visible', timeout: 30_000 });
    await clickTestId(`shelf-tile-${id}`);
    if (await visible('get-ready', 10_000)) await clickTestId('ready-keep-going');
    const second = await waitPicture(240_000);
    if (!second) throw new Error('second launch never painted');
    const secondT0 = Date.now();
    return await runTimeline(second, plan.playMoves, plan, secondT0);
  }
  return await runTimeline(box, plan.playMoves, plan, t0);
}

// Per-game title-bypass tables. Coordinates are guest pixels in a 640x480
// frame; timings are seconds from the measured launch (Keep going when the
// app offers it). Sources: research/compatibility/<id>.json and the spikes
// named in each entry.
const PLANS = {
  'putt-putt-moon': {
    times: [15, 45, 90, 150],
    what: { 15: 'loading', 45: 'cutscene', 90: 'gameplay', 150: 'gameplay' },
    keep: [45, 90, 150],
    playMoves: [
      { at: 50, click: [320, 240] },
      { at: 60, click: [320, 240] },
      { at: 70, click: [320, 240] },
      { at: 80, click: [320, 240] },
    ],
  },
  'busytown-1993': {
    times: [15, 45, 90, 150],
    what: { 15: 'title', 45: 'map', 90: 'room', 150: 'room' },
    keep: [15, 45, 90],
    playMoves: [{ at: 40, click: [320, 240], holdMs: 450 }],
  },
  'cosmo-cosmic-adventure-part-1': {
    times: [15, 45, 90, 150],
    what: { 15: 'title', 45: 'gameplay', 90: 'gameplay', 150: 'gameplay' },
    keep: [45, 90, 150],
    playMoves: [
      { at: 20, key: 'Enter' },
      { at: 25, key: 'b' },
      { at: 30, holdKey: 'ArrowRight', ms: 2500 },
      { at: 60, holdKey: 'ArrowRight', ms: 1000 },
      { at: 100, holdKey: 'ArrowUp', ms: 1000 },
    ],
  },
  'word-rescue-part-1': {
    times: [15, 45, 90, 150],
    what: { 15: 'title', 45: 'story', 90: 'play-area', 150: 'play-area' },
    keep: [45, 90, 150],
    playMoves: [
      { at: 20, key: 'Enter' },
      { at: 30, key: 'Enter' },
      { at: 40, type: 'ADA' },
      { at: 45, key: 'Enter' },
      { at: 50, key: 'Enter' },
      { at: 55, key: 'Enter' },
      { at: 60, key: 'Enter' },
      { at: 65, key: 'ArrowRight' },
      { at: 67, key: 'ArrowRight' },
      { at: 70, key: 'w' },
      { at: 75, key: 'Enter' },
    ],
  },
  'math-blaster-6-9': {
    // The recipe's launchSteps press the Atlas launcher for the child; any
    // child input cancels them, so this walk deliberately sends nothing.
    times: [15, 45, 90, 150, 240],
    what: { 15: 'boot', 45: 'copy', 90: 'boot', 150: 'at-menu', 240: 'player-roster' },
    keep: [150, 240],
    playMoves: [],
  },
  'msb-solar-system': {
    setup: true,
    setupMoves: [
      { at: 90, click: [467, 378] },
      { at: 110, click: [467, 378] },
      { at: 200, click: [169, 385] },
    ],
    setupTailMs: 30_000,
    times: [15, 45, 90, 150],
    what: { 15: 'loading', 45: 'intro', 90: 'classroom', 150: 'classroom' },
    keep: [90, 150],
    playMoves: [],
  },
  'msb-human-body': {
    setup: true,
    setupMoves: [
      { at: 90, click: [467, 378] },
      { at: 110, click: [467, 378] },
      { at: 300, click: [472, 187] },
      { at: 315, click: [284, 287] },
      { at: 335, click: [472, 187] },
      { at: 350, click: [284, 287] },
      { at: 370, click: [356, 309] },
      { at: 385, click: [317, 278] },
      { at: 410, click: [339, 378] },
    ],
    setupTailMs: 45_000,
    times: [15, 45, 90, 150],
    what: { 15: 'loading', 45: 'intro', 90: 'classroom', 150: 'classroom' },
    keep: [90, 150],
    playMoves: [],
  },
  'msb-ocean': {
    setup: true,
    setupMoves: [
      { at: 100, click: [472, 379] },
      { at: 120, click: [472, 379] },
      { at: 180, key: 'Enter' },
      { at: 220, key: 'Enter' },
    ],
    setupTailMs: 30_000,
    times: [15, 45, 90, 150],
    what: { 15: 'loading', 45: 'desktop', 90: 'error-26', 150: 'beach-hub' },
    keep: [90, 150],
    playMoves: [
      { at: 100, key: 'Enter' },
      { at: 115, key: 'Enter' },
      { at: 140, click: [269, 225] },
    ],
  },
  'dk-human-body': {
    setup: true,
    setupMoves: [
      { at: 45, key: 'Enter' },
      { at: 60, key: 'Enter' },
      { at: 105, key: 'Enter' },
      { at: 135, key: 'Enter' },
      { at: 160, key: 'Enter' },
    ],
    setupTailMs: 45_000,
    times: [15, 45, 90, 150],
    what: { 15: 'loading', 45: 'title-menu', 90: 'body-systems', 150: 'body-systems' },
    keep: [45, 90],
    playMoves: [{ at: 60, click: [507, 300] }],
  },
  'math-blaster-4-6': {
    setup: true,
    // InstallShield is click-only on this guest. Aims come from
    // research/compatibility/math-blaster-4-6.json (registration No at 356,277)
    // and the OCR'd button row of docs/screenshots/math-blaster-4-6/r-01 (Next
    // maps to guest ~(393,352)). If it stalls, the kept shots show where.
    setupMoves: [
      { at: 90, click: [393, 352] },   // Setup Welcome -> Next
      { at: 110, click: [393, 352] },  // Choose Destination -> Next
      { at: 150, click: [356, 277] },  // registration Question -> No
      { at: 170, click: [356, 277] },  // Acrobat Question -> No
      { at: 200, click: [320, 300] },  // 'Setup is complete' -> OK
      { at: 260, key: 'Enter' },       // last-resort advance
    ],
    setupTailMs: 60_000,
    times: [15, 45, 90, 150, 210],
    what: { 15: 'loading', 45: 'boot', 90: 'setup', 150: 'setup', 210: 'name-screen' },
    keep: [150, 210],
    playMoves: [],
  },
};

async function main() {
  mkdirSync(SHOTS, { recursive: true });
  rmSync(SCRATCH, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1366, height: 900 },
    args: [
      '--autoplay-policy=no-user-gesture-required',
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
  page = await context.newPage();
  page.on('dialog', (dialog) => void dialog.accept());
  page.on('pageerror', (err) => log('pageerror', String(err)));

  try {
    await firstRunSetup();
    const ids = await listShortlist();
    const selected = ONLY ? ids.filter((id) => ONLY.includes(id)) : ids;
    for (const id of selected) {
      const plan = PLANS[id];
      if (!plan) {
        results.push({ id, verdict: 'no walk plan', note: 'script has no per-game table for this card' });
        continue;
      }
      const free = diskFreeBytes();
      log('df -h ~ before', id, `${free} bytes free`);
      if (free < DISK_FLOOR_BYTES) {
        results.push({ id, verdict: 'not started: disk floor', note: `df -h ~ showed ${free} bytes` });
        log('disk floor reached; stopping');
        break;
      }
      try {
        const install = await installGame(id);
        const walk = await launchAndWalk(id, plan);
        results.push({ id, ...install, verdict: walk?.trouble ? 'stuck at trouble screen' : 'walked', trouble: !!walk?.trouble });
      } catch (err) {
        results.push({ id, verdict: 'failed', note: String(err?.message ?? err) });
        log('game failed', id, String(err?.message ?? err));
      } finally {
        try {
          await goHome();
        } catch {
          /* already home or nowhere to go */
        }
        try {
          await removeGame(id);
        } catch (err) {
          log('remove failed', id, String(err?.message ?? err));
        }
      }
    }
  } finally {
    log('results', JSON.stringify(results, null, 2));
    await context.close();
    rmSync(SCRATCH, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});