/*
 * app-timed.mjs (solar-zerokey copy of spikes/win31/app-play.mjs) — drive the four Windows 3.1 titles through the *app* (not a
 * hand-rolled player page): parent setup → Add games → Recommended → Install →
 * approve → shelf → play → click into gameplay → Home (saves) → close the
 * browser process → reopen → Keep going.
 *
 *   node spikes/win31/app-play.mjs --game msb-solar-system --phase install
 *   node spikes/win31/app-play.mjs --game msb-solar-system --phase play --steps spikes/win31/steps/solar-system.json
 *   node spikes/win31/app-play.mjs --game msb-solar-system --phase restart --steps …
 *
 * Phases are separate so a failed click does not cost a second 140 MB install.
 * The profile (spikes/win31/.p-<game>, gitignored) is what carries OPFS + IndexedDB
 * between phases — the same thing a real restart of the browser does.
 *
 *   --base       origin to drive (default http://localhost:9631)
 *   --shots      directory for screenshots (docs/screenshots/<gameId> for real runs)
 *   --fresh      wipe the profile first (install phase)
 *   --keep-open  do not close the browser at the end (debugging)
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import pngjs from 'pngjs';

const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes(`--${name}`);

const BASE = flag('base', 'http://localhost:9631');
const GAME = flag('game', '');
const PHASE = flag('phase', 'play');
const PROFILE = resolve(import.meta.dirname, flag('profile', `.p-${GAME || 'app'}`));
const SHOTS = resolve(flag('shots', resolve(import.meta.dirname, 'shots')));
const STEPS = flag('steps', '') ? JSON.parse(readFileSync(resolve(flag('steps')), 'utf8')) : [];
const PASSWORD = flag('password', 'win31-playtest');
if (!GAME) {
  console.error('--game is required');
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const out = { game: GAME, phase: PHASE, steps: [], shots: [], errors: [], install: null, notes: [] };
/** Set the moment the child taps; every shot then carries elapsed seconds (solar-zerokey). */
let TAP_MS = 0;
export {};
const log = (...a) => console.log(`[app:${PHASE}]`, ...a);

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
  page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /ErrnoError|imgmount|Mounting|zip_to_fs|install/i.test(t)) {
      if (!/favicon/.test(t)) log(`[${m.type()}] ${t.slice(0, 180)}`);
      if (m.type() === 'error') out.errors.push(t.slice(0, 200));
    }
  });
  page.on('pageerror', (e) => {
    out.errors.push(String(e).slice(0, 250));
    log('[pageerror]', String(e).slice(0, 180));
  });
}

async function goto(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'load', timeout: 60_000 });
}

/** First visit sets the password; later visits just unlock. */
async function unlock() {
  await goto('/');
  await page.waitForTimeout(600);
  if (await page.getByTestId('setup-screen').isVisible().catch(() => false)) {
    log('first run: setting the parent password');
    if (await page.getByTestId('setup-start').isVisible().catch(() => false)) {
      await page.getByTestId('setup-start').click();
    }
    await page.getByTestId('setup-password').fill(PASSWORD);
    await page.getByTestId('setup-password2').fill(PASSWORD);
    await page.getByTestId('setup-submit').click();
    await page.waitForURL('**/admin/add', { timeout: 30_000 });
    return;
  }
  if (await page.getByTestId('admin-login').isVisible().catch(() => false)) {
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
    return;
  }
  // on the shelf: open the parent area
  if (await page.getByTestId('parent-gear').isVisible().catch(() => false)) {
    await page.getByTestId('parent-gear').click();
    await page.waitForURL('**/admin/login', { timeout: 15_000 });
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
  }
}

/* ---------- canvas + guest coordinates ---------- */
async function canvasBox() {
  return page.evaluate(() => {
    const canvas = document.querySelector('.child-stage canvas') ?? document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: canvas.width, ih: canvas.height };
  });
}

/** Guest pixel → page pixel; honours the letterbox the app's CSS draws. */
async function toPage(gx, gy) {
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  // The canvas is stretched to its box; js-dos keeps the 4:3 aspect inside it.
  const scale = Math.min(b.w / b.iw, b.h / b.ih);
  const dw = b.iw * scale;
  const dh = b.ih * scale;
  return { x: b.x + (b.w - dw) / 2 + (gx / b.iw) * dw, y: b.y + (b.h - dh) / 2 + (gy / b.ih) * dh };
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

async function dragGuest(a, b) {
  const p1 = await toPage(a[0], a[1]);
  const p2 = await toPage(b[0], b[1]);
  await page.mouse.move(p1.x, p1.y);
  await page.waitForTimeout(120);
  await page.mouse.down();
  for (let i = 1; i <= 14; i += 1) {
    await page.mouse.move(p1.x + ((p2.x - p1.x) * i) / 14, p1.y + ((p2.y - p1.y) * i) / 14);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(120);
  await page.mouse.up();
}

async function shot(name, desc) {
  const b = await canvasBox();
  if (b === null) throw new Error(`no canvas for shot ${name}`);
  const file = resolve(SHOTS, `${name}.png`);
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({
    path: file,
    clip: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.w), height: Math.round(b.h) },
  });
  const png = PNG.sync.read(readFileSync(file));
  const st = pixelStats(png);
  const bytes = readFileSync(file).length;
  const t = TAP_MS ? Math.round((Date.now() - TAP_MS) / 1000) : null;
  out.shots.push({ name, desc: desc ?? null, file, bytes, t, ...st });
  log(`shot ${name}@${t === null ? '-' : t + 's'}: ${st.colors} colors mean ${st.mean} white ${st.white}% (${bytes} bytes)`);
  if (bytes > 300 * 1024) log(`WARNING ${name}.png is ${bytes} bytes, over the 300 KB limit`);
  return file;
}

function pixelStats(png) {
  const { width, height, data } = png;
  const hist = new Map();
  let sum = 0;
  let white = 0;
  let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 30000)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      hist.set(`${data[i] >> 5},${data[i + 1] >> 5},${data[i + 2] >> 5}`, true);
      sum += data[i] + data[i + 1] + data[i + 2];
      if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) white += 1;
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
  await tile.click();
  await page.waitForFunction(() => {
    const d = (s) => document.querySelector(`[data-testid=\"${s}\"]`);
    return Boolean(d('play-screen') || d('ready-keep-going') || d('ready-start-over') || d('play-loading'));
  }, null, { timeout: 60_000 });
  if (keepGoing && (await page.getByTestId('ready-keep-going').isVisible().catch(() => false))) {
    TAP_MS = Date.now();
    log('ready overlay: Keep going');
    await page.getByTestId('ready-keep-going').click();
    log(`T0 set at the Keep going tap`);
  } else if (await page.getByTestId('ready-start-over').isVisible().catch(() => false)) {
    log('ready overlay: Start over');
    await page.getByTestId('ready-start-over').click();
  }
  await page.waitForFunction(() => Boolean(document.querySelector('.child-stage canvas')), null, { timeout: 300_000 });
  // The first tap hands focus/pointer to the guest (e2e/helpers.ts tapCanvas).
  await page.locator('.child-stage canvas').first().click({ position: { x: 20, y: 20 }, force: true }).catch(() => undefined);
  await page.waitForTimeout(1500);
}

async function goHomeAndSave() {
  await page.getByTestId('play-home').click();
  await page.waitForSelector('[data-testid="done-overlay"]', { timeout: 120_000 });
  const saving = await page.getByTestId('play-saving').isVisible().catch(() => false);
  log(`Home pressed (saving overlay visible: ${saving})`);
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
}

/* ---------- phases ---------- */
async function phaseInstall() {
  rmSync(PROFILE, { recursive: true, force: true });
  await launch();
  await unlock();
  await goto('/admin/add');
  await page.waitForSelector(`[data-testid="add-recommended-${GAME}"]`, { timeout: 20_000 });
  await page.getByTestId(`add-recommended-install-${GAME}`).click();
  await page.waitForURL('**/admin/install/**', { timeout: 30_000 });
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
      const msg = await page.getByTestId('install-error').textContent();
      throw new Error(`install failed: ${msg}`);
    }
    if (Date.now() - started > 25 * 60_000) throw new Error('install did not finish in 25 minutes');
    await page.waitForTimeout(2000);
  }
  const size = await page.locator('.add__done-card').textContent().catch(() => '');
  out.install = { done: true, card: size?.replace(/\s+/g, ' ').slice(0, 200), seconds: Math.round((Date.now() - started) / 1000) };
  log(`install done in ${out.install.seconds}s: ${out.install.card}`);
  // approve for the shelf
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

async function phaseHome() {
  await launch();
  await unlock();
  await openGame(false);
  await page.waitForTimeout(3000);
  await goHomeAndSave();
  const rows = await page.evaluate(async (gameId) => {
    const db = await new Promise((resolveDb, rejectDb) => {
      const req = indexedDB.open('retro-learning');
      req.onsuccess = () => resolveDb(req.result);
      req.onerror = () => rejectDb(req.error);
    });
    const rows = await new Promise((r) => {
      const store = db.transaction('saves', 'readonly').objectStore('saves');
      const all = store.getAll();
      all.onsuccess = () => r(all.result);
    });
    return rows.filter((row) => row.gameId === gameId).map((row) => ({ id: row.id, kind: row.kind, opfsPath: row.opfsPath, createdAt: row.createdAt }));
  }, GAME);
  out.notes.push(`saves rows: ${JSON.stringify(rows)}`);
  log(`saves rows: ${JSON.stringify(rows)}`);
  // the js-dos native changes ZIP: its entry list is the installed file tree
  const changes = await page.evaluate(async (gameId) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves'));
    const names = [];
    for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') names.push({ name, size: (await handle.getFile()).size });
    return names;
  }, GAME);
  out.notes.push(`jsdos changes files: ${JSON.stringify(changes)}`);
  log(`jsdos changes: ${JSON.stringify(changes)}`);
  if (!has('keep-open')) await context.close();
}

/** warm: same browser process, Home → tile → Keep going, timed (no process close). */
async function phaseWarm() {
  await launch();
  await unlock();
  await openGame(true);
  await runSteps();
  await goHomeAndSave();
  TAP_MS = 0;
  log('--- warm second launch, same browser process ---');
  await openGame(true);
  TAP_MS = Date.now();
  await runSteps();
  await goHomeAndSave();
  if (!has('keep-open')) await context.close();
}

async function phaseRestart() {
  await launch();
  await unlock();
  await openGame(true);
  await runSteps();
  if (!has('keep-open')) await context.close();
}

/* ---------- the step machine (shared by play/restart) ---------- */
let shotsTaken = [];
async function runSteps() {
  for (const step of STEPS) {
    if (step.wait) await page.waitForTimeout(step.wait);
    else if (step.click) {
      const p = await clickGuest(step.click[0], step.click[1], step);
      out.steps.push(`click ${step.click} → page ${Math.round(p.x)},${Math.round(p.y)}${step.desc ? ` (${step.desc})` : ''}`);
      log(out.steps.at(-1));
    } else if (step.dblclick) {
      await clickGuest(step.dblclick[0], step.dblclick[1]);
      await page.waitForTimeout(250);
      await clickGuest(step.dblclick[0], step.dblclick[1]);
    } else if (step.drag) await dragGuest(step.drag[0], step.drag[1]);
    else if (step.key) {
      await page.keyboard.press(step.key);
      out.steps.push(`key ${step.key}`);
    } else if (step.type) {
      await page.keyboard.type(step.text, { delay: 80 });
    } else if (step.shot) {
      await shot(step.shot, step.desc);
      shotsTaken.push(resolve(SHOTS, `${step.shot}.png`));
    } else if (step.changed) {
      const [a, b] = step.changed;
      const pct = diffPct(resolve(SHOTS, `${a}.png`), resolve(SHOTS, `${b}.png`));
      out.steps.push(`changed ${a}→${b}: ${pct}% of sampled pixels`);
      log(`changed ${a}→${b}: ${pct}%`);
      if (step.min && pct < step.min) throw new Error(`${a} and ${b} differ by only ${pct}%`);
    } else if (step.note) {
      out.notes.push(step.note);
      log(`note: ${step.note}`);
    } else if (step.eval) {
      const v = await page.evaluate(step.eval);
      log(`eval → ${String(v).slice(0, 400)}`);
      out.steps.push(`eval ${step.eval} → ${String(v).slice(0, 300)}`);
    } else if (step.home) await goHomeAndSave();
    else continue;
    out.steps.push(JSON.stringify(step).slice(0, 140));
  }
}

const phases = { install: phaseInstall, play: phasePlay, home: phaseHome, restart: phaseRestart, warm: phaseWarm };
if (!phases[PHASE]) {
  console.error(`unknown phase ${PHASE}`);
  process.exit(2);
}
let ok = true;
try {
  await phases[PHASE]();
} catch (e) {
  ok = false;
  out.failure = String(e).split('\n')[0];
  log('FAILED', out.failure);
  if (page) await page.screenshot({ path: resolve(SHOTS, 'failure.png') }).catch(() => undefined);
}
const resultFile = resolve(SHOTS, `result-${PHASE}.json`);
writeFileSync(resultFile, existsSync(resultFile) ? JSON.stringify({ ...JSON.parse(readFileSync(resultFile, 'utf8')), ...out }, null, 2) : JSON.stringify(out, null, 2));
console.log(`RESULT ${JSON.stringify({ ok, game: GAME, phase: PHASE, failure: out.failure, shots: out.shots.length, errors: out.errors.length })}`);
process.exit(ok ? 0 : 1);
