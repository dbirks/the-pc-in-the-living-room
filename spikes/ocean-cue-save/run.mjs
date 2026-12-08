/*
 * run.mjs — c5-sweep driver (win31-editions2/run.mjs + the timed launch of
 * spikes/solar-zerokey/app-timed.mjs): the app's own loop, plus the measurements this
 * round needs
 * this round needs that spikes/win31/app-play.mjs cannot make:
 *
 *   1. `changes` — read the js-dos filesystem save out of OPFS *inside the page*,
 *      unzip its central directory and print the guest file list. That is the only
 *      way to prove a first-boot copy landed (c:\math1\*) without a DOS shell.
 *   2. `stats` while playing — canvas pixel stats (colours/mean/white) per step, so
 *      "the game painted" is a number, not a vibe.
 *
 * Everything else (setup → add → install → approve → shelf → tap → Home → restart →
 * Keep going) is copied from spikes/win31/app-play.mjs, which was written for the
 * same job; phases stay separate processes on purpose, because a phase boundary IS
 * the browser restart that proves persistence.
 *
 *   node spikes/win31-editions2/run.mjs --game dk-human-body --phase install \
 *        --profile ~/.cache/rl-work/win31-editions2/p-dk --shots docs/screenshots/dk-human-body
 *   node spikes/win31-editions2/run.mjs --game dk-human-body --phase play --steps steps/dk-play.json …
 *
 *   --base http://127.0.0.1:8758   the served production build
 *   --fresh                        wipe the profile (install phase always does)
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pngjs from 'pngjs';
import zlib from 'node:zlib';

const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(`--${n}`);

const BASE = flag('base', 'http://127.0.0.1:8758');
const GAME = flag('game', '');
const PHASE = flag('phase', 'play');
const PROFILE = resolve(flag('profile', `~/.cache/rl-work/win31-editions2/p-${GAME}`.replace(/^~/, process.env.HOME ?? '')));
const SHOTS = resolve(flag('shots', `docs/screenshots/${GAME}`));
const STEPS = flag('steps', '') ? JSON.parse(readFileSync(resolve(flag('steps')), 'utf8')) : [];
const PASSWORD = flag('password', 'c5-sweep');
if (!GAME) { console.error('--game is required'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });

const resultFile = resolve(flag('shots', `docs/screenshots/${GAME}`), `result-${flag('phase', 'play')}.json`);
const out = { game: GAME, phase: PHASE, at: new Date().toISOString(), steps: [], shots: [], errors: [], pageerrors: [], install: null, notes: [] };
/**
 * Hard watchdog: every phase gets --timeout ms (default 6 min). On expiry the driver
 * screenshots what it can see, records WHY it stopped and exits non-zero — an hour of
 * silence at 0 % CPU is a harness bug, not a slow boot, and it cost this round a phase.
 */
const TIMEOUT_MS = Number(flag('timeout', '360000'));
let watchdogFired = false;
const watchdog = setTimeout(async () => {
  watchdogFired = true;
  out.failure = `WATCHDOG: phase ${PHASE} made no progress for ${TIMEOUT_MS / 60000} min`;
  log(out.failure);
  try {
    if (page) {
      await page.screenshot({ path: resolve(SHOTS, `watchdog-${PHASE}.png`), timeout: 15_000 });
      log('watchdog screenshot taken');
    }
  } catch (e) { log(`watchdog screenshot failed: ${String(e).slice(0, 80)}`); }
  try {
    writeFileSync(resultFile, existsSync(resultFile) ? JSON.stringify({ ...JSON.parse(readFileSync(resultFile, 'utf8')), ...out }, null, 2) : JSON.stringify(out, null, 2));
  } catch { /* nothing left to do */ }
  process.exit(1);
}, TIMEOUT_MS);
watchdog.unref();
/** Seconds-since-the-tap clock: T0 is the moment the child taps the tile / Keep going. */
let T0 = 0;
const counters = { keys: 0, clicks: 0, pauseCards: 0 };
const log = (...a) => console.log(`[${GAME}:${PHASE}]`, ...a);

let context = null;
let page = null;

async function launch() {
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required'],
  });
  // OPFS eviction took this round's first DK install (profile 646 MB → 102 MB, the app
  // answered the missing bundle with an empty shelf). Ask for persistent storage BEFORE
  // anything is written; the app itself only ever asks from the parent Storage screen.
  await context.grantPermissions(['persistent-storage']).catch((e) => log(`grant persistent-storage refused: ${String(e).slice(0, 70)}`));
  page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /ErrnoError|imgmount|Mounting|zip_to_fs|install/i.test(t)) {
      if (!/favicon/.test(t)) log(`[${m.type()}] ${t.slice(0, 180)}`);
      if (m.type() === 'error') out.errors.push(t.slice(0, 200));
    }
  });
  page.on('pageerror', (e) => {
    const s = String(e).slice(0, 250);
    out.pageerrors.push(s);
    log('[pageerror]', s.slice(0, 180));
  });
}

async function goto(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'load', timeout: 60_000 });
}

async function unlock() {
  await goto('/');
  await page.waitForTimeout(800);
  if (await page.getByTestId('setup-screen').isVisible().catch(() => false)) {
    if (await page.getByTestId('setup-start').isVisible().catch(() => false)) await page.getByTestId('setup-start').click();
    await page.getByTestId('setup-password').fill(PASSWORD);
    await page.getByTestId('setup-password2').fill(PASSWORD);
    await page.getByTestId('setup-submit').click();
    await page.waitForURL('**/admin/add', { timeout: 30_000 });
    return 'setup';
  }
  if (await page.getByTestId('admin-login').isVisible().catch(() => false)) {
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
    return 'login';
  }
  if (await page.getByTestId('parent-gear').isVisible().catch(() => false)) {
    await page.getByTestId('parent-gear').click();
    await page.waitForURL('**/admin/login', { timeout: 15_000 });
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
    return 'gear';
  }
  return 'already';
}

/* ---------- canvas + guest coordinates ---------- */
/**
 * The REAL picture canvas. js-dos keeps a 300x150 helper `<canvas>` inside
 * `.child-stage` next to the one it renders into, and `querySelector` picks the
 * helper — every guest click then gets mapped against a 1280x800 box and lands
 * one third off. Measured through the app 2026-12-08: with the helper canvas the
 * DK setup's Install button (guest 275,270) was hit at guest (164,270) and the
 * wizard went back to page 1 instead.
 */
async function canvasBox() {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll('canvas')];
    if (!all.length) return null;
    const canvas = all.map((c) => {
      const r = c.getBoundingClientRect();
      return { c, area: r.width * r.height };
    }).sort((a, b) => b.area - a.area)[0].c;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: canvas.width, ih: canvas.height };
  });
}

/**
 * Guest → page coordinates. `canvasBox()` alone is NOT enough here: the stage's
 * `<canvas>` is stretched to 1067x800 while DOSBox-X is in a 640x480 video mode,
 * so the real picture is a smaller rect inside it with its own offsets — measured
 * through the app 2026-12-08, where clicking the DK setup's Install button at the
 * geometric guest position went back to page 1 instead. `measurePicture()` reads
 * the picture's own bounding box out of a screenshot (the blue desktop gradient
 * reaches the screen edges in every guest screen we drive) and every guest click
 * is then aimed through that box.
 */
let picture = null;
async function measurePicture(pngFile) {
  const png = PNG.sync.read(readFileSync(pngFile));
  const { width, height, data } = png;
  const at = (x, y) => ((y * width + x) * 4);
  const isBlue = (i) => data[i] < 90 && data[i + 1] < 90 && data[i + 2] > 110;
  let minx = 1e9;
  let maxx = -1;
  let miny = 1e9;
  let maxy = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (isBlue(at(x, y))) {
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
      }
    }
  }
  if (maxx < 0) throw new Error('no blue desktop pixels to measure the picture box from');
  // The gradient bleeds a little past the picture; clamp the top to the canvas box
  // and derive the width from the 4:3 mode, which is what DOSBox-X programmed.
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  const w = maxx - minx + 1;
  const scale = w / 640;
  const h = 480 * scale;
  const top = Math.max(0, miny);
  picture = { left: minx, top, scale, w, h };
  log(`picture box: left=${minx} top=${top} scale=${scale.toFixed(3)} (${w}x${h.toFixed(0)} for a 640x480 guest)`);
  return picture;
}

async function toPage(gx, gy) {
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  if (picture === null) {
    const scale = Math.min(b.w / b.iw, b.h / b.ih);
    const dw = b.iw * scale;
    const dh = b.ih * scale;
    return { x: b.x + (b.w - dw) / 2 + (gx / b.iw) * dw, y: b.y + (b.h - dh) / 2 + (gy / b.ih) * dh };
  }
  return { x: picture.left + gx * picture.scale, y: picture.top + gy * picture.scale };
}

async function clickGuest(gx, gy, opts = {}) {
  const p = await toPage(gx, gy);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(opts.slow ? 400 : 80);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  return p;
}

async function shot(name, desc) {
  const file = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: file });
  const png = PNG.sync.read(readFileSync(file));
  const st = pngStats(png);
  const secs = T0 ? Math.round((Date.now() - T0) / 1000) : null;
  out.shots.push({ name, desc: desc ?? null, file, secs, bytes: readFileSync(file).length, ...st });
  log(`shot ${name}@${secs === null ? '-' : secs + 's'}: colours=${st.colors} mean=${st.mean} white=${st.white}% bytes=${readFileSync(file).length}${desc ? ` — ${desc}` : ''}`);
  return file;
}

function pngStats(png) {
  const { width, height, data } = png;
  const hist = new Set();
  let sum = 0;
  let white = 0;
  let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 30000)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      hist.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
      sum += data[i] + data[i + 1] + data[i + 2];
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) white += 1;
      n += 1;
    }
  }
  return { colors: hist.size, mean: Number((sum / (n * 3)).toFixed(1)), white: Number(((100 * white) / n).toFixed(1)) };
}

function diffPct(aFile, bFile) {
  const a = PNG.sync.read(readFileSync(aFile));
  const b = PNG.sync.read(readFileSync(bFile));
  if (a.width !== b.width || a.height !== b.height) return -1;
  let changed = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4 * 5) {
    n += 1;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 24) changed += 1;
  }
  return Number(((100 * changed) / n).toFixed(2));
}

/** The child's Play screen for this game. */
async function openGame(keepGoing = false) {
  await goto('/');
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  const tile = page.getByTestId(`shelf-tile-${GAME}`);
  await tile.waitFor({ state: 'visible', timeout: 30_000 });
  T0 = Date.now();
  out.tapAt = new Date(T0).toISOString();
  await tile.click();
  await page.waitForFunction(() => {
    const d = (s) => document.querySelector(`[data-testid="${s}"]`);
    return Boolean(d('play-screen') || d('ready-keep-going') || d('ready-start-over') || d('play-loading'));
  }, null, { timeout: 60_000 });
  // The ready overlay is the WHOLE point of a `restart` phase, and it is not up the
  // moment the loading panel appears — the app boots, reads Dexie, then shows it.
  // So wait for one of the two buttons instead of guessing 'none' after 15 s:
  // clicking blind is how a Keep-going test silently becomes a Start-over test.
  let overlay = 'none';
  for (let i = 0; i < 60 && overlay === 'none'; i += 1) {
    if (await page.getByTestId('ready-keep-going').isVisible().catch(() => false)) overlay = 'keep-going';
    else if (await page.getByTestId('ready-start-over').isVisible().catch(() => false)) overlay = 'start-over';
    else await page.waitForTimeout(1000);
  }
  out.notes.push(`ready overlay: ${overlay}`);
  log(`ready overlay: ${overlay}`);
  if (overlay === 'keep-going') await page.getByTestId('ready-keep-going').click();
  else if (overlay === 'start-over') await page.getByTestId('ready-start-over').click();
  await page.waitForFunction(() => Boolean(document.querySelector('.child-stage canvas')), null, { timeout: 300_000 });
  await dismissPauseCard(6);
  await page.locator('.child-stage canvas').first().click({ position: { x: 20, y: 20 }, force: true }).catch(() => undefined);
  await page.waitForTimeout(1500);
  return overlay;
}

async function goHomeAndSave() {
  await page.getByTestId('play-home').click();
  await page.waitForSelector('[data-testid="done-overlay"]', { timeout: 120_000 });
  const saving = await page.getByTestId('play-saving').isVisible().catch(() => false);
  log(`Home pressed (saving overlay visible: ${saving})`);
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  return saving;
}

/* ---------- OPFS: the js-dos filesystem save, listed ---------- */
async function changesFromOpfs() {
  // Both reads race a timeout inside the page: an IndexedDB open can block forever
  // when the app already holds the connection at another version, and that hang cost
  // this round a phase (the driver sat at 0 % CPU for 19 min).
  const withTimeout = (promise, label) => Promise.race([
    promise,
    new Promise((res) => setTimeout(() => res(`TIMEOUT ${label}`), 25_000)),
  ]);
  const files = await withTimeout(page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const jsdos = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves'));
    const names = [];
    for await (const [name, handle] of jsdos.entries()) {
      if (handle.kind === 'file') names.push({ name, size: (await handle.getFile()).size });
    }
    return names;
  }), 'opfs list').catch((e) => `ERROR ${String(e).slice(0, 120)}`);
  const rows = await withTimeout(page.evaluate(async (gameId) => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('retro-learning');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
      req.onblocked = () => rej(new Error('blocked by another connection'));
    });
    const all = await new Promise((r, j) => {
      const t = db.transaction('saves', 'readonly').objectStore('saves').getAll();
      t.onsuccess = () => r(t.result);
      t.onerror = () => j(t.error);
    });
    const games = await new Promise((r) => {
      const t2 = db.transaction('games', 'readonly').objectStore('games').getAll();
      t2.onsuccess = () => r(t2.result.map((g) => `${g.id}:${g.status}`));
      t2.onerror = () => r([]);
    });
    db.close();
    return { saves: all.filter((row) => row.gameId === gameId).map((row) => ({ id: row.id, kind: row.kind, opfsPath: row.opfsPath, createdAt: row.createdAt })), games };
  }, GAME), 'dexie read').catch((e) => `ERROR ${String(e).slice(0, 120)}`);
  return { files, rows };
}

/** Pull a byte range out of OPFS into the node side (base64, chunked). */
async function pullFromOpfs(path, start = 0, end = null) {
  const parts = path.split('/');
  const bytes = await page.evaluate(async ({ segs, s, e }) => {
    let handle = await navigator.storage.getDirectory();
    for (const seg of segs.slice(0, -1)) handle = await handle.getDirectoryHandle(seg);
    let file = await (await handle.getFileHandle(segs[segs.length - 1])).getFile();
    if (s !== null || e !== null) file = file.slice(s ?? 0, e ?? file.size);
    const buf = new Uint8Array(await file.arrayBuffer());
    let str = '';
    for (let i = 0; i < buf.length; i += 0x8000) str += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { size: buf.length, b64: btoa(str) };
  }, { segs: parts, s: start, e: end });
  return Buffer.from(bytes.b64, 'base64');
}

/** Central directory of a zip, no dependency: name + uncompressed size per entry. */
function zipEntriesFromCd(cd, count) {
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i += 1) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const size = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString('latin1');
    entries.push({ name, size, csize: cd.readUInt32LE(p + 20), method: cd.readUInt16LE(p + 10), offset: cd.readUInt32LE(p + 42) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function zipEntries(buf) {
  const eocd = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'binary'));
  if (eocd < 0) throw new Error('not a zip');
  return zipEntriesFromCd(buf.subarray(buf.readUInt32LE(eocd + 16)), buf.readUInt16LE(eocd + 10));
}

/* ---------- phases ---------- */
async function phaseInstall() {
  if (!has('keep-profile')) rmSync(PROFILE, { recursive: true, force: true });
  await launch();
  await unlock();
  // A recipe change must reach the app before it rebuilds anything. This Chromium keeps
  // the precached PWA alive across `vite build`s, so an install run with --keep-profile
  // would re-pack the bundle from the recipe the service worker last cached — measured:
  // the rebuilt c/INIBACK/SYSTEM.INI still carried only the old two keys. Unregister and
  // drop the caches (OPFS, where the sources and the guest save live, is untouched).
  const flushed = await page.evaluate(async () => {
    const rows = [];
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      rows.push(`sw ${reg.scope}:${await reg.unregister() ? 'unregistered' : 'kept'}`);
    }
    for (const key of await caches.keys()) {
      rows.push(`cache ${key}:${await caches.delete(key) ? 'deleted' : 'kept'}`);
    }
    return rows;
  }).catch((e) => [`flush failed: ${String(e).slice(0, 80)}`]);
  log(`stale-asset flush: ${flushed.join(' · ') || 'nothing registered'}`);
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(1500);
  let retries = 0;
  const persisted = await page.evaluate(async () => {
    const before = await navigator.storage.persisted();
    const granted = await navigator.storage.persist();
    return { before, granted, after: await navigator.storage.persisted() };
  }).catch((e) => `ERROR ${String(e).slice(0, 100)}`);
  out.notes.push(`storage persist: ${JSON.stringify(persisted)}`);
  log(`storage persist: ${JSON.stringify(persisted)}`);
  await goto('/admin/add');
  await page.waitForSelector(`[data-testid="add-recommended-${GAME}"]`, { timeout: 20_000 });
  // A half-finished install (a relay 502 took the download down) is resumable from
  // the progress page, so land there straight away when one is on file.
  const resumeBtn = page.getByTestId('install-resume');
  await page.waitForTimeout(500);
  // A card whose install was interrupted reads `Installing…` and links to the progress
  // page, where the download resumes from the bytes it already has.
  const go = page.getByTestId(`add-recommended-install-${GAME}`);
  if (await go.isVisible().catch(() => false)) {
    await go.click();
  } else {
    await goto(`/admin/install/${GAME}`);
    log('took the Installing… link: resuming the interrupted download');
  }
  await page.waitForURL('**/admin/install/**', { timeout: 30_000 });
  await page.waitForTimeout(2000);
  if (await resumeBtn.isVisible().catch(() => false)) {
    await resumeBtn.click({ timeout: 10_000 }).catch((e) => log(`Try again not clickable yet: ${String(e).slice(0, 60)}`));
    retries += 1;
    log('pressed Try again on the progress page');
  }
  const started = Date.now();
  let last = '';
  for (;;) {
    const state = await page.getByTestId('install-state').textContent().catch(() => null);
    const speed = await page.getByTestId('install-speed').textContent().catch(() => '');
    const line = `${state ?? '?'} ${speed ?? ''}`;
    if (line !== last) {
      last = line;
      log(`install ${line.trim()} after ${Math.round((Date.now() - started) / 1000)}s`);
    }
    if (await page.getByTestId('install-done').isVisible().catch(() => false)) break;
    if (await page.getByTestId('install-error').isVisible().catch(() => false)) {
      // The Archive.org relay answers 502 now and then; the app's own resume keeps the
      // bytes it already has, so press its Try again instead of failing the phase.
      if (retries < Number(flag('retries', '6')) && (await resumeBtn.isVisible().catch(() => false))) {
        retries += 1;
        log(`install error (${(await page.getByTestId('install-error').textContent())?.slice(0, 80)}), Try again #${retries}`);
        await page.waitForFunction(() => {
          const b = document.querySelector('[data-testid="install-resume"]');
          return Boolean(b && !b.disabled);
        }, null, { timeout: 20_000 }).catch(() => undefined);
        await resumeBtn.click({ timeout: 15_000 }).catch((e) => log(`Try again click refused: ${String(e).slice(0, 60)}`));
        await page.waitForTimeout(3000);
        continue;
      }
      throw new Error(`install failed: ${await page.getByTestId('install-error').textContent()}`);
    }
    if (Date.now() - started > 25 * 60_000) throw new Error('install did not finish in 25 minutes');
    await page.waitForTimeout(2000);
  }
  const size = await page.locator('.add__done-card').textContent().catch(() => '');
  out.install = { retries, done: true, card: size?.replace(/\s+/g, ' ').slice(0, 200), seconds: Math.round((Date.now() - started) / 1000) };
  log(`install done in ${out.install.seconds}s: ${out.install.card}`);
  await goto('/admin/library');
  await page.waitForSelector(`[data-testid="library-row-${GAME}"]`, { timeout: 20_000 });
  const sw = page.getByTestId(`library-approve-${GAME}`);
  for (let i = 0; i < 5 && !(await sw.isChecked()); i += 1) {
    await sw.click().catch(() => undefined);
    await page.waitForTimeout(600);
  }
  out.notes.push(`approved: ${await sw.isChecked().catch(() => 'unknown')}`);
  await page.screenshot({ path: resolve(SHOTS, '00-library.png') });
  if (!has('keep-open')) await context.close();
}

async function phasePlay() {
  await launch();
  await unlock();
  await openGame(false);
  await runSteps();
  if (!has('keep-open')) await context.close();
}

async function phaseRestart() {
  await launch();
  await unlock();
  await openGame(true);
  await runSteps();
  if (!has('keep-open')) await context.close();
}

async function phaseHome() {
  await launch();
  await unlock();
  await openGame(false);
  await page.waitForTimeout(Number(flag('soak', '8000')));
  await shot(flag('shot', 'home-save'), 'before Home');
  await goHomeAndSave();
  const { files, rows } = await changesFromOpfs();
  out.notes.push(`saves rows: ${JSON.stringify(rows)}`);
  out.notes.push(`jsdos changes files: ${JSON.stringify(files)}`);
  log(`saves rows: ${JSON.stringify(rows)}`);
  log(`changes files: ${JSON.stringify(files)}`);
  if (!has('keep-open')) await context.close();
}

/** Read the guest tree back: download every js-dos changes zip and list it. */
async function phaseChanges() {
  await launch();
  await unlock();
  const { files, rows } = await changesFromOpfs();
  out.notes.push(`saves rows: ${JSON.stringify(rows)}`);
  log(`changes files: ${JSON.stringify(files)}`);
  for (const f of files) {
    // js-dos names the filesystem save `_opfs_…_bundle_game.jsdos.changes`; it is a
    // zip whatever the extension says. Read only the tail (EOCD) and the central
    // directory: an 82 MB base64 round trip through the page would eat the heap.
    if (!/zip|changes/i.test(f.name)) { continue; }
    const tail = await pullFromOpfs(`jsdos/saves/${f.name}`, Math.max(0, f.size - 65557));
    const eocd = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'binary'));
    if (eocd < 0) { log(`${f.name}: no EOCD in the last 64 KB — not a zip?`); continue; }
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    const cd = await pullFromOpfs(`jsdos/saves/${f.name}`, cdOff, cdOff + cdSize);
    const entries = zipEntriesFromCd(cd, count);
    const list = entries.map((e) => `${e.name} ${e.size}`).join('\n');
    writeFileSync(resolve(SHOTS, `guest-tree-${f.name}${flag('tag', '') ? `-${flag('tag', '')}` : ''}.txt`), `${f.name} ${f.size} B, ${entries.length} entries\n${list}\n`);
    out.notes.push(`${f.name}: ${entries.length} entries, ${f.size} B`);
    log(`--- ${f.name} (${f.size} B, ${entries.length} entries)`);
    for (const e of entries.slice(0, 200)) log(`    ${e.name} ${e.size}`);
  }
  if (!has('keep-open')) await context.close();
}

/**
 * The app raises its "Stop playing?" card the moment a session resumes, and again
 * from the five-minute idle timer. While it is up every guest click and key is
 * swallowed, which in a screenshot looks exactly like "the game froze / went black".
 * Dismiss it whenever it is found — checked before every step, not once.
 */
async function dismissPauseCard(max = 3) {
  let n = 0;
  for (let i = 0; i < max; i += 1) {
    const keep = page.getByTestId('done-keep-playing');
    if (!(await keep.isVisible().catch(() => false))) break;
    await keep.click().catch(() => undefined);
    n += 1;
    await page.waitForTimeout(1200);
  }
  if (n) {
    counters.pauseCards += n;
    out.notes.push(`dismissed the app pause card ${n}x`);
    log(`dismissed the app pause card ${n}x`);
  }
  return n;
}

/* ---------- step machine ---------- */
let shotsTaken = [];
async function runSteps() {
  for (const step of STEPS) {
    await dismissPauseCard();
    if (step.page) {
      // Straight page pixels: the guest→page mapping is not the canvas-box guess on
      // every stage (see the README), so a measured button position can be clicked
      // directly instead of inverted through a guess.
      await page.mouse.move(step.page[0], step.page[1]);
      await page.waitForTimeout(120);
      await page.mouse.down();
      await page.waitForTimeout(70);
      await page.mouse.up();
      counters.clicks += 1;
      out.steps.push(`page-click ${step.page}`);
      log(`page-click ${step.page}${step.desc ? ` (${step.desc})` : ''}`);
    } else if (step.wait) await page.waitForTimeout(step.wait);
    else if (step.click) {
      const p = await clickGuest(step.click[0], step.click[1], step);
      counters.clicks += 1;
      out.steps.push(`click ${step.click} → page ${Math.round(p.x)},${Math.round(p.y)}${step.desc ? ` (${step.desc})` : ''}`);
      log(out.steps.at(-1));
    } else if (step.dblclick) {
      await clickGuest(step.dblclick[0], step.dblclick[1]);
      await page.waitForTimeout(250);
      await clickGuest(step.dblclick[0], step.dblclick[1]);
    } else if (step.move) {
      const p2 = await toPage(step.move[0], step.move[1]);
      await page.mouse.move(p2.x, p2.y);
      await page.waitForTimeout(1200);
      const f = await shot(step.move[2] ?? `move-${step.move[0]}x${step.move[1]}`, `pointer at guest ${step.move} → page ${Math.round(p2.x)},${Math.round(p2.y)} (read the guest arrow to calibrate)`);
      out.steps.push(`move ${step.move} → page ${Math.round(p2.x)},${Math.round(p2.y)}`);
      log(`move ${step.move} → page ${Math.round(p2.x)},${Math.round(p2.y)} (${f})`);
    } else if (step.key) {
      await page.keyboard.press(step.key);
      counters.keys += 1;
      out.steps.push(`key ${step.key}`);
      log(`key ${step.key}`);
    } else if (step.type) {
      await page.keyboard.type(step.text, { delay: 80 });
      out.steps.push(`type ${step.text}`);
    } else if (step.shot) {
      await shot(step.shot, step.desc);
      shotsTaken.push(resolve(SHOTS, `${step.shot}.png`));
      if (step.measure) {
        try { await measurePicture(resolve(SHOTS, `${step.shot}.png`)); } catch (e) { log(`measure failed: ${e}`); }
      }
    } else if (step.box) {
      // The exact picture box: the bounding rectangle of the NON-black pixels of a
      // shot. The blue-gradient guess (measurePicture) is fooled by artwork that is
      // itself blue (Kids Setup's page is full of blue), and on this round's Ocean
      // screenshots the letterbox is plain black, so the box falls out directly.
      const png = PNG.sync.read(readFileSync(resolve(SHOTS, `${step.box}.png`)));
      const { width, height, data } = png;
      let minx = 1e9; let maxx = -1; let miny = 1e9; let maxy = -1;
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          const i = (y * width + x) * 4;
          if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) {
            if (x < 150 && y < 150) continue;   // the app's own Home button, top-left
            if (x < minx) minx = x;
            if (x > maxx) maxx = x;
            if (y < miny) miny = y;
            if (y > maxy) maxy = y;
          }
        }
      }
      if (maxx < 0) throw new Error(`shot ${step.box} is all black`);
      const w = maxx - minx + 1;
      // The guest mode is NOT always 640x480: msb-ocean's own opening switches to
      // 720x400, which changes the aspect of the letterbox. `guest: [w, h]` on the
      // step says which mode the shot is in.
      const [gw, gh] = step.guest ?? [640, 480];
      const scale = w / gw;
      picture = { left: minx, top: miny, scale, w, h: gh * scale };
      log(`BOX from ${step.box}: left=${minx} top=${miny} scale=${scale.toFixed(3)} (${w}x${(gh * scale).toFixed(0)} for a ${gw}x${gh} guest)`);
      out.notes.push(`picture box from ${step.box}: left=${minx} top=${miny} scale=${scale.toFixed(3)}`);
    } else if (step.changed) {
      const [a, b] = step.changed;
      const pct = diffPct(resolve(SHOTS, `${a}.png`), resolve(SHOTS, `${b}.png`));
      out.steps.push(`changed ${a}→${b}: ${pct}%`);
      log(`changed ${a}→${b}: ${pct}%`);
      if (step.min && pct < step.min) throw new Error(`${a} and ${b} differ by only ${pct}%`);
    } else if (step.note) {
      out.notes.push(step.note);
      log(`note: ${step.note}`);
    } else if (step.eval) {
      const v = await page.evaluate(step.eval);
      log(`eval${step.desc ? ` (${step.desc})` : ''} → ${String(v).slice(0, 400)}`);
      out.steps.push(`eval → ${String(v).slice(0, 400)}`);
    } else if (step.home) await goHomeAndSave();
    else continue;
  }
}


/**
 * idle: measure how much the picture moves with NO input for `--ms`, then compare it
 * with the change one guest input produces. 'The canvas exists' is not 'input answers'.
 */
async function phaseIdle() {
  await launch();
  await unlock();
  await openGame(false);
  const ms = Number(flag('ms', '10000'));
  await dismissPauseCard();
  const a = await shot(flag('shot', 'idle-a'), 'idle sample A');
  await page.waitForTimeout(ms);
  const b = await shot(flag('shot', 'idle-b'), `idle sample B, ${ms / 1000} s after A, nothing pressed`);
  const idle = diffPct(a, b);
  out.notes.push(`idle change over ${ms / 1000} s = ${idle} %`);
  log(`IDLE over ${ms / 1000} s: ${idle} % of the picture changed with no input`);
  for (const spec of (flag('clicks', '') || '').split(';').filter(Boolean)) {
    const [xs, ys, name] = spec.split(',');
    const p = await clickGuest(Number(xs), Number(ys));
    await page.waitForTimeout(Number(flag('after', '4000')));
    const f = await shot(name ?? `click-${xs}x${ys}`, `after clicking guest ${xs},${ys} → page ${Math.round(p.x)},${Math.round(p.y)}`);
    log(`CLICK ${xs},${ys}: ${diffPct(b, f)} % of the picture changed (idle was ${idle} %)`);
    out.notes.push(`click ${xs},${ys} → ${diffPct(b, f)} %`);
  }
  if (!has('no-home')) await goHomeAndSave();
  if (!has('keep-open')) await context.close();
}

/** keys: count the keystrokes it takes from the shelf tap to a live game picture. */
async function phaseKeys() {
  await launch();
  await unlock();
  const overlay = await openGame(true);
  await runSteps();
  await shot(flag('shot', 'keys-end'), 'where the session ended');
  out.notes.push(`ready overlay: ${overlay}; keys pressed = ${counters.keys}; clicks = ${counters.clicks}; pause cards = ${counters.pauseCards}`);
  log(`KEYS from the tile tap to here: ${counters.keys} key presses, ${counters.clicks} clicks, ${counters.pauseCards} pause cards dismissed`);
  if (!has('no-home')) await goHomeAndSave();
  if (!has('keep-open')) await context.close();
}

/** save-status: read the app's save rows + js-dos' save files out of a profile without booting. */
async function phaseSaveStatus() {
  await launch();
  await unlock();
  const { files, rows } = await changesFromOpfs();
  out.savesRows = rows;
  out.jsdosFiles = files;
  log(`saves rows: ${JSON.stringify(rows)}`);
  log(`jsdos files: ${JSON.stringify(files)}`);
  if (!has('keep-open')) await context.close();
}

/**
 * member: print ONE member of the js-dos changes zip (the guest tree) by range-pulling
 * it out of OPFS — the cheap way to read c/windows/system.ini before and after a boot.
 *   --phase member --want c/windows/system.ini
 */
async function phaseMember() {
  await launch();
  await unlock();
  const want = (flag('want', '') || '').toLowerCase();
  const { files } = await changesFromOpfs();
  const zips = (Array.isArray(files) ? files : []).filter((f) => /changes|zip/i.test(f.name));
  if (!zips.length) throw new Error(`no changes zip in OPFS (got ${JSON.stringify(files).slice(0, 120)})`);
  const f = zips.sort((a, b) => b.size - a.size)[0];
  const tail = await pullFromOpfs(`jsdos/saves/${f.name}`, Math.max(0, f.size - 65557));
  const eocd = tail.lastIndexOf(Buffer.from('PK\u0005\u0006', 'binary'));
  const cdOff0 = tail.readUInt32LE(eocd + 16);
  const cdSize = tail.readUInt32LE(eocd + 12);
  const cd = await pullFromOpfs(`jsdos/saves/${f.name}`, cdOff0, cdOff0 + cdSize);
  let p = 0;
  const found = [];
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50) {
    const method = cd.readUInt16LE(p + 10);
    const csize = cd.readUInt32LE(p + 20);
    const size = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const lho = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString('latin1');
    p += 46 + nameLen + extraLen + commentLen;
    found.push({ name, size, csize, method, lho });
  }
  const hit = found.find((e) => e.name.toLowerCase() === want);
  if (!hit) { log(`no '${want}' among ${found.length} entries`); for (const e of found.slice(0, 60)) log(`  ${e.name} ${e.size}`); throw new Error(`member '${want}' not found`); }
  const head = await pullFromOpfs(`jsdos/saves/${f.name}`, hit.lho, hit.lho + 30);
  const ln = head.readUInt16LE(26);
  const le = head.readUInt16LE(28);
  const data = await pullFromOpfs(`jsdos/saves/${f.name}`, hit.lho + 30 + ln + le, hit.lho + 30 + ln + le + hit.csize);
  const bytes = hit.method === 8 ? zlib.inflateRawSync(data) : data;
  out.notes.push(`${f.name} :: ${hit.name} ${bytes.length} B (method ${hit.method})`);
  console.log(`;;; ${f.name} (${f.size} B) :: ${hit.name} ${bytes.length} B`);
  process.stdout.write(bytes.toString('latin1'));
  if (!has('keep-open')) await context.close();
}

/**
 * pull: copy one OPFS file out of the profile to disk (default: the js-dos changes
 * zip), so its members can be read with a real unzip. `--file jsdos/saves/<name>`.
 */
async function phasePull() {
  await launch();
  await unlock();
  const path = flag('file', '');
  if (!path) throw new Error('--file is required for the pull phase');
  const tail = await pullFromOpfs(path);
  const dest = resolve(flag('dest', `${process.env.HOME}/.cache/rl-work/c5-sweep`), path.split('/').pop());
  writeFileSync(dest, tail);
  out.notes.push(`pulled ${path} (${tail.length} B) → ${dest}`);
  log(`pulled ${path} (${tail.length} B) → ${dest}`);
  if (!has('keep-open')) await context.close();
}

/**
 * bundle-member: the same range-pull read as `member`, but pointed at ANY zip in OPFS
 * (`--file games/dk-human-body/bundle/game.jsdos`), so the app's own freshly built
 * bundle can be inspected without launching an emulator. This is how "the bundle
 * carries the patch" is answered with bytes rather than with an assumption.
 */
async function phaseBundleMember() {
  await launch();
  await unlock();
  const want = (flag('want', '') || '').toLowerCase();
  const path = flag('file', `games/${GAME}/bundle/game.jsdos`);
  const bytes = await pullFromOpfs(path, 0, null);
  const eocd = bytes.lastIndexOf(Buffer.from('PK\u0005\u0006', 'binary'));
  if (eocd < 0) throw new Error(`${path} (${bytes.length} B) has no EOCD`);
  const count = bytes.readUInt16LE(eocd + 10);
  const cdOff = bytes.readUInt32LE(eocd + 16);
  const cdSize = bytes.readUInt32LE(eocd + 12);
  const tail = await pullFromOpfs(path, cdOff, cdOff + cdSize);
  const entries = zipEntriesFromCd(tail, count);
  const hit = entries.find((e) => e.name.toLowerCase() === want);
  if (!hit) {
    log(`no '${want}' among ${entries.length} entries; first 40:`);
    for (const e of entries.slice(0, 40)) log(`  ${e.name} ${e.size}`);
    throw new Error(`member '${want}' not in ${path}`);
  }
  const local = await pullFromOpfs(path, hit.offset, hit.offset + 30);
  const ln = local.readUInt32LE(0) === 0x04034b50 ? (local.readUInt16LE(26) + local.readUInt16LE(28)) : 0;
  const data = await pullFromOpfs(path, hit.offset + 30 + ln, hit.offset + 30 + ln + hit.csize);
  const text = hit.method === 8 ? zlib.inflateRawSync(data) : data;
  out.notes.push(`${path} :: ${hit.name} ${text.length} B (bundle ${bytes.length} B, ${entries.length} entries)`);
  console.log(`;;; ${path} (${bytes.length} B, ${entries.length} entries) :: ${hit.name} ${text.length} B`);
  process.stdout.write(text.toString('latin1'));
  if (!has('keep-open')) await context.close();
}

const phases = { 'bundle-member': phaseBundleMember, member: phaseMember, pull: phasePull, install: phaseInstall, play: phasePlay, restart: phaseRestart, home: phaseHome, changes: phaseChanges, idle: phaseIdle, keys: phaseKeys, 'save-status': phaseSaveStatus };
if (!phases[PHASE]) { console.error(`unknown phase ${PHASE}`); process.exit(2); }
let ok = true;
try {
  await phases[PHASE]();
} catch (e) {
  ok = false;
  out.failure = watchdogFired ? out.failure : String(e).split('\n')[0];
  log('FAILED', out.failure);
  if (page) await page.screenshot({ path: resolve(SHOTS, `failure-${PHASE}.png`) }).catch(() => undefined);
}
clearTimeout(watchdog);
if (watchdogFired) process.exit(1);
out.traps = out.pageerrors.filter((e) => /unreachable|RuntimeError/i.test(e)).length;
out.counters = counters;
writeFileSync(resultFile, existsSync(resultFile) ? JSON.stringify({ ...JSON.parse(readFileSync(resultFile, 'utf8')), ...out }, null, 2) : JSON.stringify(out, null, 2));
console.log(`RESULT ${JSON.stringify({ ok, game: GAME, phase: PHASE, failure: out.failure, shots: out.shots.length, errors: out.errors.length, traps: out.traps, keys: counters.keys, clicks: counters.clicks })}`);
process.exit(ok ? 0 : 1);
