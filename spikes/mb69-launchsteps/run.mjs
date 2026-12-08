/*
 * run.mjs — spikes/mb69-launchsteps: does ADR 0025's `launchSteps` key get a seven
 * year old to the Math Blaster 6-9 player roster with nothing to press?
 *
 * The title is C5 and stays C5 either way; what this measures is the *number of
 * things a grown-up has to do first*. `spikes/c5-sweep` measured six keys and six
 * clicks. `spikes/mb69-handsfree` tried two shorter chords and both failed. This one
 * asks the app to press the launcher for the child, from recipe data, and drives it
 * exactly the way the child would: tap the tile, then wait.
 *
 * Phases (separate processes — a phase boundary IS the browser restart that proves
 * persistence):
 *
 *   install  admin setup → add by digest → approve → download+build. No browser.
 *   play     tap the tile and touch NOTHING. Timed shots until the roster.
 *   create   the child picks a name: New Player, ZOE, Enter, then the round Home.
 *   restart  fresh browser process, Keep going (the one click C5's rule allows), then
 *            touch NOTHING again: does the cold launch reach the roster by itself?
 *   cancel   tap the tile, press one key at --interrupt seconds, and watch the script
 *            stand down: the guest must sit at the same screen forever after.
 *
 * The driver counts every key and click it sends, per phase, and prints the count;
 * `play` and `restart` must both report keys=0, clicks=0 (besides the Keep going
 * click in `restart`). A run that reaches its deadline without the roster is recorded
 * as such and exits non-zero — this harness's whole job is to make that loud.
 *
 *   node spikes/mb69-launchsteps/run.mjs --phase install \
 *        --profile ~/.cache/rl-work/mb69-launchsteps/p1 --shots docs/screenshots/math-blaster-6-9
 *   node spikes/mb69-launchsteps/run.mjs --phase play --timeout 360000 …
 *
 *   --base http://127.0.0.1:8773      the served production build
 *   --fresh                           wipe the profile first (install always does)
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pngjs from 'pngjs';

const { PNG } = pngjs;
const HOME = process.env.HOME ?? '';
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(`--${n}`);

const BASE = flag('base', 'http://127.0.0.1:8773');
const GAME = flag('game', 'math-blaster-6-9');
const PHASE = flag('phase', 'play');
const PROFILE = resolve(flag('profile', '~/.cache/rl-work/mb69-launchsteps/p1').replace(/^~/, HOME));
const SHOTS = resolve(flag('shots', 'docs/screenshots/math-blaster-6-9'));
const PASSWORD = flag('password', 'mb69-launchsteps');
const TIMEOUT_MS = Number(flag('timeout', '360000'));
/** Timed shots for the hands-free phases: the recipe's waits, plus the intro. */
const TIMELINE = (flag('timeline', '20,40,60,80,100,110,116,120,125,135,150,170,180,200,215,225,240,260')
  .split(',').map(Number).filter((x) => Number.isFinite(x)).sort((a, b) => a - b));
/**
 * The player roster's signature. `spikes/c5-sweep/steps/mb69-zoe.json` shot 302 read
 * colours 16 / mean 53.1 / white 0 % — a flat grey window, which is a LOW colour count
 * — and that is what separates it from everything the boot passes through: the DOS
 * prompt (near black, mean < 20), `atMenu` over the desktop (colours 20, mean 160.8),
 * the open File menu (colours 21, mean 168) and a Cinepak transition frame
 * (colours 109, mean 34). Measured the hard way on the first run of this spike, which
 * called a 109-colour intro frame "the roster" at 170 s.
 */
const ROSTER = {
  meanLow: Number(flag('mean-low', '40')),
  meanHigh: Number(flag('mean-high', '70')),
  colors: Number(flag('colors-min', '10')),
  colorsMax: Number(flag('colors-max', '40')),
};

if (!GAME) { console.error('--game is required'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });
if (PHASE === 'install' || has('fresh')) rmSync(PROFILE, { recursive: true, force: true });

const resultFile = resolve(SHOTS, `result-${PHASE}-launchsteps.json`);
const out = {
  game: GAME, phase: PHASE, at: new Date().toISOString(), base: BASE, profile: PROFILE,
  steps: [], shots: [], errors: [], pageerrors: [], notes: [], counters: { keys: 0, clicks: 0 },
  roster: null, secondsToRoster: null, rosterHeld: null, install: null,
};
const log = (...a) => console.log(`[${GAME}:${PHASE}]`, ...a);
function save() {
  const prior = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : {};
  writeFileSync(resultFile, JSON.stringify({ ...prior, ...out }, null, 2));
}

/**
 * Hard watchdog, same rule as `spikes/c5-sweep`: every phase gets --timeout ms (6 min
 * default is too short for a two-minute boot, so the hands-free legs run at 420000).
 * On expiry the driver screenshots what it can see, records why it stopped, writes the
 * result and exits non-zero — silence is a finding, not a hang to sit in.
 */
let watchdogFired = false;
let context = null;
let page = null;
let T0 = 0;
const watchdog = setTimeout(async () => {
  watchdogFired = true;
  out.failure = `WATCHDOG: phase ${PHASE} passed its ${TIMEOUT_MS / 1000} s budget`;
  log(out.failure);
  try {
    if (page) await page.screenshot({ path: resolve(SHOTS, `watchdog-${PHASE}-launchsteps.png`), timeout: 15_000 });
  } catch { /* nothing left to do */ }
  save();
  process.exit(1);
}, TIMEOUT_MS);
watchdog.unref();

async function launch() {
  mkdirSync(PROFILE, { recursive: true });
  // Every phase opens on the shelf: one navigation, one document, one registration.
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 60_000 });
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /ErrnoError|imgmount|Mounting|zip_to_fs|launchSteps/i.test(t)) {
      if (!/favicon/.test(t)) log(`[${m.type()}] ${t.slice(0, 180)}`);
      if (m.type() === 'error') out.errors.push(t.slice(0, 200));
    }
  });
  page.on('pageerror', (e) => {
    const s = String(e).slice(0, 250);
    out.pageerrors.push(s);
    log('[pageerror]', s.slice(0, 180));
  });
  // OPFS eviction ate a DK install once (win31-editions2): ask for persistent storage
  // before the app writes a 178 MB bundle. This is an in-page call — Playwright's
  // grantPermissions does not know the permission, and the app only asks from the
  // parent Storage screen.
  // Asked for once the app is up, and never by navigating a second time: a second
  // `goto` while the first document is still registering the service worker makes that
  // registration fail ("Failed to register a ServiceWorker: The document is in an
  // invalid state") and the shelf then has no games to show.
  await page.waitForLoadState('load', { timeout: 60_000 }).catch(() => undefined);
  await page.evaluate(() => navigator.storage?.persist?.()).catch((e) => log(`persist() refused: ${String(e).slice(0, 70)}`));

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

/* ---------------- canvas stats and guest coordinates ---------------- */

/** The biggest canvas on the page: js-dos' helper canvas is 300x150 (win31-editions2). */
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
 * Guest → page coordinates, through the measured picture box (the canvas element is
 * stretched and the real 640x480 picture is a smaller rect inside it).
 */
let picture = null;
async function measurePicture(pngFile) {
  const png = PNG.sync.read(readFileSync(pngFile));
  const { width, height, data } = png;
  const at = (x, y) => (y * width + x) * 4;
  const isBlue = (i) => data[i] < 90 && data[i + 1] < 90 && data[i + 2] > 110;
  let minx = 1e9, maxx = -1, miny = 1e9, maxy = -1;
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
  if (maxx < 0) return null;
  const b = await canvasBox();
  if (b === null) return null;
  const w = maxx - minx + 1;
  const scale = w / 640;
  picture = { left: minx, top: Math.max(0, miny), scale, w, h: 480 * scale };
  log(`picture box: left=${minx} top=${picture.top} scale=${scale.toFixed(3)} (${w}x${picture.h.toFixed(0)})`);
  return picture;
}

async function toPage(gx, gy) {
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  if (picture === null) {
    const scale = Math.min(b.w / b.iw, b.h / b.ih);
    const dw = b.iw * scale, dh = b.ih * scale;
    return { x: b.x + (b.w - dw) / 2 + (gx / b.iw) * dw, y: b.y + (b.h - dh) / 2 + (gy / b.ih) * dh };
  }
  return { x: picture.left + gx * picture.scale, y: picture.top + gy * picture.scale };
}

async function clickGuest(gx, gy) {
  const p = await toPage(gx, gy);
  out.counters.clicks += 1;
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  return p;
}

async function pressKey(key) {
  out.counters.keys += 1;
  await page.keyboard.press(key);
}

function pngStats(png) {
  const { width, height, data } = png;
  const hist = new Set();
  let sum = 0, white = 0, n = 0;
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

/**
 * The player roster: `spikes/c5-sweep/steps/mb69-zoe.json` shot 302 read colours 16 /
 * mean 53 / white 4.4 %, and every other screen this boot passes through is either
 * near-black (the DOS prompt, mean < 20), the blue desktop with a window on it
 * (`atMenu`: colours 20, mean 160) or one dark Cinepak frame (colours 5).
 */
function isRoster(st) {
  return st.mean >= ROSTER.meanLow && st.mean <= ROSTER.meanHigh
    && st.colors >= ROSTER.colors && st.colors <= ROSTER.colorsMax;
}

async function shot(name, desc) {
  const file = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: file });
  const png = PNG.sync.read(readFileSync(file));
  const st = pngStats(png);
  const secs = T0 ? Math.round((Date.now() - T0) / 1000) : null;
  const row = { name, desc: desc ?? null, file: `docs/screenshots/math-blaster-6-9/${name}.png`, secs, bytes: readFileSync(file).length, ...st };
  out.shots.push(row);
  log(`shot ${name}@${secs === null ? '-' : `${secs}s`}: colours=${st.colors} mean=${st.mean} white=${st.white}% bytes=${row.bytes}${desc ? ` — ${desc}` : ''}`);
  if (out.roster === null && isRoster(st)) {
    out.roster = { name, secs, ...st };
    out.secondsToRoster = secs;
    log(`>>> the player roster, at ${secs} s, after ${out.counters.keys} keys and ${out.counters.clicks} clicks from the driver`);
  }
  save();
  return { file, ...st, secs };
}

async function guestFiles() {
  return page.evaluate(async () => {
    const roots = await navigator.storage.getDirectory();
    const jsdos = await roots.getDirectoryHandle('jsdos');
    const opfs = await jsdos.getDirectoryHandle('opfs');
    const list = [];
    const walk = async (dir, path) => {
      for await (const [name, handle] of dir.entries()) {
        if (handle.kind === 'file') list.push(`${path}${name} ${(await handle.getFile()).size}`);
        else await walk(handle, `${path}${name}/`);
      }
    };
    const games = await opfs.getDirectoryHandle('games');
    for await (const [, bundle] of games.entries()) {
      const changes = await bundle.getDirectoryHandle('changes');
      await walk(changes, '');
    }
    return list.sort();
  });
}

async function openShelf() {
  await goto('/');
  // The tile can take a while on a cold service worker; the phases that need it fail
  // loudly later on, so this only waits for the shelf to exist at all.
  await page.waitForSelector(`[data-testid="shelf-tile-${GAME}"], [data-testid="shelf-empty"], [data-testid="parent-gear"]`, { timeout: 90_000 });
  await page.waitForSelector(`[data-testid="shelf-tile-${GAME}"]`, { timeout: 60_000 });
}

async function waitForCanvas(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const canvas = await page.evaluate(() => {
      const all = [...document.querySelectorAll('canvas')];
      return all.map((c) => { const r = c.getBoundingClientRect(); return r.width * r.height; }).some((area) => area > 200_000);
    });
    if (canvas) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

/**
 * The two cards that stand between a tap on the tile and a running session on this app:
 * "Get ready" (`get-ready` → `ready-keep-going`) when the game has a stored spot, and
 * the Stop-playing card (`done-overlay` → `done-keep-playing`). Clicking one of them is
 * the single click C5's rule allows a fresh browser process; both are counted.
 */
async function dismissCards(tries = 8) {
  let clicked = false;
  for (let i = 0; i < tries; i += 1) {
    for (const [card, button] of [['ready-keep-going', 'ready-keep-going'], ['done-overlay', 'done-keep-playing']]) {
      if (await page.getByTestId(button).isVisible().catch(() => false)) {
        out.counters.clicks += 1;
        await page.getByTestId(button).click();
        log(`${card === button ? 'Get ready' : 'Stop-playing'} card dismissed — the one click a fresh process is allowed`);
        clicked = true;
      }
    }
    if (clicked) return true;
    await page.waitForTimeout(400);
  }
  return false;
}

/* ---------------- phases ---------------- */

/**
 * Make the guest cold again without re-downloading 178 MB: delete js-dos' own OPFS
 * state (`jsdos/opfs/games/<key>/changes`) out of the page. That is the directory the
 * emulator's filesystem save lives in, so removing it is exactly what a second child on
 * a second machine gets — the autoexec runs, sees no `c:\MATH1`, and does the 39 MB
 * copy-install before Windows ever starts. The bundle in the approved store is
 * untouched, and so is the app's own library row.
 */
async function phaseReset() {
  await launch();
  await goto('/');
  await page.waitForSelector('[data-testid=parent-gear]', { timeout: 90_000 });
  await page.waitForTimeout(3000);
  const done = await page.evaluate(async () => {
    const roots = await navigator.storage.getDirectory();
    const names = [];
    for await (const [name] of roots.entries()) names.push(name);
    const removed = [];
    // `jsdos` is the emulator's own root (js-dos' `opfsRoot`), and it is the whole
    // guest: the copied C:\MATH1, the changes ZIP, everything. The app's own bundle
    // lives under `games/` in a different root and is left alone, which is what makes
    // this a first boot rather than a re-install.
    for (const name of names) {
      if (name !== 'jsdos') continue;
      await roots.removeEntry(name, { recursive: true });
      removed.push(name);
    }
    const after = [];
    for await (const [name] of roots.entries()) after.push(name);
    return { before: names, removed, after };
  });
  out.reset = done;
  log(`OPFS before: ${done.before.join(', ')} → removed ${done.removed.join(', ') || 'NOTHING'} → after: ${done.after.join(', ')}`);
  if (done.removed.length === 0) throw new Error('no js-dos root to remove: the guest was never booted here');
}

async function phaseInstall() {
  if (!has('keep-profile')) rmSync(PROFILE, { recursive: true, force: true });
  await launch();
  out.steps.push(`unlock=${await unlock()}`);
  await goto('/admin/add');
  await page.waitForSelector(`[data-testid="add-recommended-${GAME}"]`, { timeout: 20_000 });
  const go = page.getByTestId(`add-recommended-install-${GAME}`);
  if (!(await go.isVisible().catch(() => false))) throw new Error('no Recommended install button — the recipe is not in this build or is already installed');
  await go.click();
  await page.waitForURL('**/admin/install/**', { timeout: 30_000 });
  await page.waitForTimeout(2000);
  const resumeBtn = page.getByTestId('install-resume');
  if (await resumeBtn.isVisible().catch(() => false)) await resumeBtn.click().catch(() => log('Try again refused at the start'));
  const started = Date.now();
  let retries = 0;
  let last = '';
  for (;;) {
    const state = await page.getByTestId('install-state').textContent().catch(() => null);
    const line = `${state ?? '?'}`;
    if (line !== last) {
      last = line;
      log(`install ${line.trim()} after ${Math.round((Date.now() - started) / 1000)}s`);
    }
    if (await page.getByTestId('install-done').isVisible().catch(() => false)) break;
    if (await page.getByTestId('install-error').isVisible().catch(() => false)) {
      if (retries < Number(flag('retries', '6')) && (await resumeBtn.isVisible().catch(() => false))) {
        retries += 1;
        log(`install error (${(await page.getByTestId('install-error').textContent())?.slice(0, 80)}), Try again #${retries}`);
        await page.waitForFunction(() => {
          const b = document.querySelector('[data-testid="install-resume"]');
          return Boolean(b && !b.disabled);
        }, null, { timeout: 20_000 }).catch(() => undefined);
        await resumeBtn.click({ timeout: 15_000 }).catch(() => undefined);
        await page.waitForTimeout(3000);
        continue;
      }
      throw new Error(`install failed: ${await page.getByTestId('install-error').textContent()}`);
    }
    if (Date.now() - started > 25 * 60_000) throw new Error('install did not finish in 25 minutes');
    await page.waitForTimeout(2000);
  }
  const card = await page.locator('.add__done-card').textContent().catch(() => '');
  out.install = { retries, done: true, card: card?.replace(/\s+/g, ' ').slice(0, 200), seconds: Math.round((Date.now() - started) / 1000) };
  log(`install done in ${out.install.seconds}s: ${out.install.card}`);
  // The library switch: a built game the parent has not approved has no tile.
  await goto('/admin/library');
  await page.waitForSelector(`[data-testid="library-row-${GAME}"]`, { timeout: 20_000 });
  const sw = page.getByTestId(`library-approve-${GAME}`);
  for (let i = 0; i < 5 && !(await sw.isChecked()); i += 1) {
    await sw.click().catch(() => undefined);
    await page.waitForTimeout(600);
  }
  out.install.approved = await sw.isChecked().catch(() => 'unknown');
  out.steps.push(`approved=${out.install.approved}`);
  log(`approved: ${out.install.approved}`);
  if (!has('keep-open')) await context.close();
}

/**
 * The hands-free leg: tap the tile, then nothing. Shots on the recipe's own timeline;
 * the roster is detected by its pixel signature, and the driver's key/click counters
 * must both read zero when it arrives.
 */
async function phaseWaitOnly(prefix) {
  await launch();
  await openShelf();
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  T0 = Date.now();
  out.steps.push('tapped');
  if (!(await waitForCanvas(120_000))) throw new Error('no game canvas 120 s after the tap');
  // A pause card from the *previous* session would sit on top of everything; the app
  // only shows it before the first frame, and dismissing it is the one click C5's
  // rule allows. `mb69-handsfree` proved a forced canvas click at T0 costs 55 s of
  // boot and paints a black frame, so nothing else is touched.
  await dismissCards();
  for (const at of TIMELINE) {
    const waitMs = at * 1000 - (Date.now() - T0);
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    await shot(`${prefix}${String(at).padStart(3, '0')}-ls`, `the app's launcher script in flight, ${at} s after the tap, ${out.counters.keys} keys / ${out.counters.clicks} clicks`);
    if (out.roster !== null) break;
  }
  out.notes.push(`driver input while reaching the roster: ${out.counters.keys} keys, ${out.counters.clicks} clicks`);
  if (out.roster === null) throw new Error(`never reached the player roster within the timeline (last shot ${out.shots.at(-1)?.name})`);
  // The once-per-session half of ADR 0025, measured rather than asserted from the
  // code: sit on the roster for a minute. A script that started again — on a
  // visibility change, a wake, a second paint — would walk the guest back off this
  // screen and into the File Chooser, and the picture would say so.
  const onRoster = out.shots.at(-1);
  if (has('no-hold')) { out.notes.push('the once-per-session hold-off check was skipped (--no-hold)'); }
  for (const at of (has('no-hold') ? [] : [60, 120])) {
    await page.waitForTimeout(at === 60 ? 60_000 : 60_000);
    await shot(`${prefix}9${String(at).padStart(2, '0')}-ls`, `the roster ${at} s after it arrived: the script must not have run again`);
  }
  const held = out.shots.slice(-2).every((row) => isRoster(row) && Math.abs(row.mean - onRoster.mean) <= 6);
  out.rosterHeld = { held, from: onRoster.name, to: out.shots.at(-1).name, means: out.shots.slice(-3).map((r) => r.mean) };
  out.notes.push(`the script ran once: still on the roster two minutes later = ${held}`);
  await shot(`${prefix}900-ls-files`, 'the guest filesystem at the end of the hands-free leg');
  try { out.notes.push(`guest tree: ${(await guestFiles()).join(', ').slice(0, 400)}`); } catch (e) { log(`guest tree failed: ${String(e).slice(0, 90)}`); }
}

/** The child picks a name. Driver input is allowed here — the claim is about *arriving*. */
async function phaseCreate() {
  await launch();
  await openShelf();
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  T0 = Date.now();
  if (!(await waitForCanvas(120_000))) throw new Error('no game canvas 120 s after the tap');
  await dismissCards();
  // The roster should already be up (this phase runs after `play` on the same profile,
  // so the boot is the same length); wait for it instead of assuming it.
  const deadline = Date.now() + 280_000;
  while (out.roster === null && Date.now() < deadline) {
    await page.waitForTimeout(10_000);
    await shot(`4${String(Math.round((Date.now() - T0) / 1000)).padStart(3, '0')}-ls`, 'waiting for the roster before naming a player');
  }
  if (out.roster === null) throw new Error('the roster never arrived, so no player could be named');
  // Measure the picture box BEFORE the first guest click. The first run of this phase
  // clicked through `toPage`'s geometric fallback and the aim was off — the lesson
  // `spikes/win31-editions2` wrote down the hard way, and the reason this phase's ZOE
  // did not come back on the cold roster (`spikes/mb69-launchsteps/README.md`).
  await measurePicture((await shot('409-ls-before-name', 'the roster, before the name')).file);
  // New Player, as `spikes/c5-sweep` measured it: guest (99, 177).
  await clickGuest(99, 177);
  await page.waitForTimeout(4000);
  await shot('410-ls-new-player', 'the New Player name box');
  await page.keyboard.type('ZOE', { delay: 90 });
  out.counters.keys += 3;
  await page.waitForTimeout(1500);
  await shot('411-ls-typed', 'ZOE typed into the name box');
  await pressKey('Enter');
  await page.waitForTimeout(12_000);
  await shot('412-ls-created', 'the roster with the new player on it');
  await page.getByTestId('play-home').click();
  out.counters.clicks += 1;
  // The save is what carries the new player to the next process, and it has a 45 s
  // deadline of its own (SAVE_DEADLINE_MS): give it room before the browser goes away.
  await page.waitForTimeout(20_000);
  await shot('413-ls-home', 'the Stop-playing card after the round Home button');
  out.notes.push(`naming a player took ${out.counters.keys} keys and ${out.counters.clicks} clicks (the round Home button included)`);
}

/** Fresh process: Keep going, then nothing. Same claim as `play`, now with a save. */
async function phaseRestart() {
  await phaseWaitOnly('5');
}

/**
 * The cancellation leg. One key, sent at --interrupt seconds — while the script is
 * still inside its opening boot wait, before it has clicked anything. After that the
 * script must be dead: the guest stays on the same screen for the rest of the phase,
 * because the app never pressed the launcher again.
 */
async function phaseCancel() {
  await launch();
  await openShelf();
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await dismissCards();
  // T0 is the moment the *session* starts, not the tap: the clock the script runs on
  // starts at the first painted frame, and a card in the way would make every number
  // below about the card. (The first run of this phase measured exactly that: the
  // screen it reported as "the guest, doing nothing" was the Get-ready card.)
  T0 = Date.now();
  await waitForCanvas(120_000);
  const at = Number(flag('interrupt', '30'));
  await page.waitForTimeout(at * 1000);
  // A key PlayScreen ignores. `Escape` would open the Stop-playing card, and the card
  // aborts the script for its own reason — this must be the child's keydown, not a pause.
  await pressKey('a');
  log(`one key at ${at} s — the app's script must stop here and never press again`);
  const before = await shot('600-ls-cancelled', 'immediately after the child pressed a key');
  // Whatever the pause card does, the script is over: press Enter, the key that would
  // have opened the File menu's default item, and give the guest the whole rest of
  // its boot. If the script were still alive the screen would change.
  await dismissCards();
  for (const at2 of (flag('cancel-timeline', '60,120,180').split(',').map(Number))) {
    const waitMs = at2 * 1000 - (Date.now() - T0);
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    await shot(`6${String(at2).padStart(3, '0')}-ls`, `${at2} s after the tap, with the script cancelled at ${at} s`);
  }
  const last = out.shots.at(-1);
  out.notes.push(`cancelled at ${at} s; the screen at the end was colours=${last.colors} mean=${last.mean} (the shot after the key read colours=${before.colors} mean=${before.mean})`);
  out.cancelled = {
    interruptSeconds: at,
    reachedRoster: out.roster !== null,
    driverKeys: out.counters.keys,
    driverClicks: out.counters.clicks,
  };
}

switch (PHASE) {
  case 'install': await phaseInstall(); break;
  case 'play': await phaseWaitOnly('3'); break;
  case 'create': await phaseCreate(); break;
  case 'restart': await phaseRestart(); break;
  case 'cancel': await phaseCancel(); break;
  case 'reset': await phaseReset(); break;
  default: throw new Error(`unknown phase ${PHASE}`);
}
log(`counters: ${out.counters.keys} keys, ${out.counters.clicks} clicks; roster=${JSON.stringify(out.roster)}`);
save();
await context.close();
