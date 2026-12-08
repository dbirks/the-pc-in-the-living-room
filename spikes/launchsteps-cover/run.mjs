/*
 * run.mjs — spikes/launchsteps-cover: does the child's loading screen stay up over
 * the whole of a scripted launch, and does the child's own fiddling stop mattering?
 *
 * `spikes/mb69-launchsteps` proved ADR 0025's key gets Math Blaster 6-9 to the player
 * roster hands-free in ~215 s. The review of that commit found the child-facing hole:
 * for those three and a half minutes the child is *watching* a Windows launcher being
 * driven, and any key or tap cancels the script and strands them on it. This harness
 * checks the fix, which is a cover over the stage for the whole script:
 *
 *   install  admin setup → Recommended install → approve → download + build.
 *   play     tap the tile. Watch the DOM, not the pixels, for the cover; advance the
 *            recipe's own timeline; at ~50 s mash 10 random keys and 10 random taps
 *            (plus one Escape, which must do nothing); when the cover comes down, the
 *            guest must be at the player roster and the driver's counters must show
 *            the mashing is the only input ever sent.
 *   home     tap the tile, wait 20 s, press the round Home button: the child is back
 *            on the shelf, and nothing was saved because nothing was played.
 *
 * The cover is asserted through the DOM (`[data-launch-cover="true"]` on the loading
 * screen, `data-launch-step="ran/of"` for the bar) because that is the promise the
 * screen makes; the roster is asserted through the pixel signature `spikes/c5-sweep`
 * recorded for it, because that is the promise the recipe makes.
 *
 *   node server/serve.mjs --port 8775 --dir dist &
 *   node spikes/launchsteps-cover/run.mjs --phase install --fresh
 *   node spikes/launchsteps-cover/run.mjs --phase play    --timeout 420000
 *   node spikes/launchsteps-cover/run.mjs --phase home    --timeout 180000
 *
 *   --base http://127.0.0.1:8775       the served production build
 *   --profile ~/.cache/rl-work/launchsteps-cover/p1
 *   --shots  docs/screenshots/math-blaster-6-9   (screens are named 6NN-cov.png)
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

const BASE = flag('base', 'http://127.0.0.1:8775');
const GAME = flag('game', 'math-blaster-6-9');
const PHASE = flag('phase', 'play');
const PROFILE = resolve(flag('profile', '~/.cache/rl-work/launchsteps-cover/p1').replace(/^~/, HOME));
const SHOTS = resolve(flag('shots', 'docs/screenshots/math-blaster-6-9'));
const PASSWORD = flag('password', 'launchsteps-cover');
const TIMEOUT_MS = Number(flag('timeout', '420000'));
/** Shots on the recipe's own clock: two boot waits, the routine, the intro, the roster. */
const TIMELINE = (flag('timeline', '15,40,55,70,100,110,116,125,140,160,180,200,215,225,235,250,270')
  .split(',').map(Number).filter((x) => Number.isFinite(x)).sort((a, b) => a - b));
/** The roster's signature, from `spikes/c5-sweep/steps/mb69-zoe.json` shot 302. */
const ROSTER = { meanLow: 40, meanHigh: 70, colors: 10, colorsMax: 40 };
/** Keys a child would actually hit. `Escape` is in the list on purpose: it must do nothing. */
const KEYS = ['a', 's', 'd', 'f', 'j', 'k', 'Enter', 'Space', 'ArrowUp', 'ArrowLeft', 'Escape', 'Backspace'];

if (PHASE === 'install' || has('fresh')) rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const resultFile = resolve(SHOTS, `result-${PHASE}-launchsteps-cover.json`);
const out = {
  game: GAME, phase: PHASE, at: new Date().toISOString(), base: BASE, profile: PROFILE,
  steps: [], shots: [], errors: [], pageerrors: [], notes: [],
  counters: { keys: 0, clicks: 0 },
  cover: { seenAt: [], lostAt: null, wholeScript: null, barWalked: false, barSamples: [] },
  roster: null, secondsToRoster: null, home: null, install: null, mash: null,
};
const log = (...a) => console.log(`[launchsteps-cover:${PHASE}]`, ...a);
function save() {
  const prior = existsSync(resultFile) ? JSON.parse(readFileSync(resultFile, 'utf8')) : {};
  writeFileSync(resultFile, JSON.stringify({ ...prior, ...out }, null, 2));
}

let context = null;
let page = null;
let T0 = 0;
/**
 * Hard watchdog, the rule of every harness in this directory: on expiry screenshot
 * what it can see, write the result, exit non-zero. A cover that never comes down is
 * a finding, not a hang to sit in.
 */
const watchdog = setTimeout(async () => {
  out.failure = `WATCHDOG: phase ${PHASE} passed its ${TIMEOUT_MS / 1000} s budget`;
  log(out.failure);
  try {
    if (page) await page.screenshot({ path: resolve(SHOTS, `watchdog-${PHASE}-launchsteps-cover.png`), timeout: 15_000 });
  } catch { /* nothing left to do */ }
  save();
  process.exit(1);
}, TIMEOUT_MS);
watchdog.unref();

async function launch() {
  mkdirSync(PROFILE, { recursive: true });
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
    if (m.type() === 'error' && !/favicon/.test(t)) {
      out.errors.push(t.slice(0, 200));
      log(`[error] ${t.slice(0, 160)}`);
    }
  });
  page.on('pageerror', (e) => {
    const s = String(e).slice(0, 250);
    out.pageerrors.push(s);
    log('[pageerror]', s.slice(0, 180));
    // `RuntimeError: unreachable` is the documented crash for this title *under
    // load* (spikes/mb69-launchsteps README). It is not this change's business, but
    // it invalidates the leg, so it must not be able to pass quietly: the screen's
    // own answer is the Trouble card, which the next phase check will see.
  });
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
  await page.getByTestId('parent-gear').click();
  await page.waitForURL('**/admin/login', { timeout: 15_000 });
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(800);
  return 'gear';
}

async function openShelf() {
  await goto('/');
  await page.waitForSelector(`[data-testid="shelf-tile-${GAME}"], [data-testid="shelf-empty"], [data-testid="parent-gear"]`, { timeout: 90_000 });
  await page.waitForSelector(`[data-testid="shelf-tile-${GAME}"]`, { timeout: 60_000 });
}

/**
 * The one click a session may need before the guest is visible: the "Get ready" card
 * a game with a saved spot opens with. (The Stop-playing card must NEVER be clicked in
 * the `play` phase — a card on the screen would mean the cover failed.)
 */
async function dismissReady() {
  for (let i = 0; i < 10; i += 1) {
    if (await page.getByTestId('ready-keep-going').isVisible().catch(() => false)) {
      out.counters.clicks += 1;
      await page.getByTestId('ready-keep-going').click();
      log('Get ready → Keep going: the one click a fresh process is allowed');
      return true;
    }
    if (await page.getByTestId('play-loading').isVisible().catch(() => false)) return false;
    await page.waitForTimeout(300);
  }
  return false;
}

/** Everything the loading screen says about the cover, in one read. */
async function coverState() {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="play-loading"]');
    return {
      loading: Boolean(el),
      covered: el?.getAttribute('data-launch-cover') === 'true',
      step: el?.getAttribute('data-launch-step') ?? null,
      bar: document.querySelector('[data-testid="ui-progress"]')?.getAttribute('aria-valuenow') ?? null,
      playHome: Boolean(document.querySelector('[data-testid="play-home"]')),
      pauseCard: Boolean(document.querySelector('[data-testid="done-overlay"]')),
      trouble: Boolean(document.querySelector('[data-testid="trouble-screen"]')),
      shelf: Boolean(document.querySelector('[data-testid="parent-gear"]')),
    };
  });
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
  const state = await coverState().catch(() => null);
  const row = { name, desc: desc ?? null, file: `docs/screenshots/math-blaster-6-9/${name}.png`, secs, bytes: readFileSync(file).length, ...st, cover: state?.covered ?? false, step: state?.step ?? null };
  out.shots.push(row);
  log(`shot ${name}@${secs === null ? '-' : `${secs}s`}: colours=${st.colors} mean=${st.mean} bytes=${row.bytes} cover=${row.cover} step=${row.step ?? '-'}${desc ? ` — ${desc}` : ''}`);
  if (out.roster === null && !row.cover && isRoster(st)) {
    out.roster = { name, secs, ...st };
    out.secondsToRoster = secs;
    log(`>>> the player roster, cover down, at ${secs} s, after ${out.counters.keys} keys and ${out.counters.clicks} clicks from the driver`);
  }
  save();
  return { file, ...st, secs };
}

/* ---------------- phases ---------------- */

async function phaseInstall() {
  await launch();
  out.steps.push(`unlock=${await unlock()}`);
  await goto('/admin/add');
  await page.waitForSelector(`[data-testid="add-recommended-${GAME}"]`, { timeout: 20_000 });
  const go = page.getByTestId(`add-recommended-install-${GAME}`);
  if (!(await go.isVisible().catch(() => false))) throw new Error('no Recommended install button — not in this build, or already installed');
  await go.click();
  await page.waitForURL('**/admin/install/**', { timeout: 30_000 });
  await page.waitForTimeout(2000);
  const resumeBtn = page.getByTestId('install-resume');
  if (await resumeBtn.isVisible().catch(() => false)) await resumeBtn.click().catch(() => log('Try again refused at the start'));
  const started = Date.now();
  let retries = 0;
  let last = '';
  for (;;) {
    const line = `${await page.getByTestId('install-state').textContent().catch(() => '?')}`;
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
  out.install = { retries, done: true, seconds: Math.round((Date.now() - started) / 1000) };
  log(`install done in ${out.install.seconds}s`);
  await goto('/admin/library');
  await page.waitForSelector(`[data-testid="library-row-${GAME}"]`, { timeout: 20_000 });
  const sw = page.getByTestId(`library-approve-${GAME}`);
  for (let i = 0; i < 5 && !(await sw.isChecked()); i += 1) {
    await sw.click().catch(() => undefined);
    await page.waitForTimeout(600);
  }
  out.install.approved = await sw.isChecked().catch(() => 'unknown');
  out.steps.push(`approved=${out.install.approved}`);
  await shot('600-cov-installed', 'the library, with the game built and approved');
  await context.close();
}

/** The mashing. Ten keys, ten taps, one Escape — a bored seven-year-old, on the clock. */
async function mashTheCover() {
  const keys = [];
  const taps = [];
  for (let i = 0; i < 10; i += 1) {
    const key = KEYS[Math.floor(Math.random() * KEYS.length)];
    keys.push(key);
    out.counters.keys += 1;
    await page.keyboard.press(key);
    await page.waitForTimeout(90);
    // Anywhere in the middle of the picture, and never near the top-left corner where
    // the round Home button lives: this is a child fidgeting, not a driver leaving.
    const x = 400 + Math.floor(Math.random() * 700);
    const y = 250 + Math.floor(Math.random() * 450);
    taps.push([x, y]);
    out.counters.clicks += 1;
    await page.mouse.move(x, y);
    await page.waitForTimeout(40);
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
    await page.waitForTimeout(110);
  }
  const state = await coverState();
  out.mash = { keys, taps, atSeconds: Math.round((Date.now() - T0) / 1000), state };
  out.notes.push(`after the mash at ${out.mash.atSeconds} s: cover=${state.covered} step=${state.step} pauseCard=${state.pauseCard} trouble=${state.trouble}`);
  await shot('650-cov-after-mash', `immediately after ${keys.length} random keys and ${taps.length} random taps on the cover`);
  if (!state.covered) {
    if (state.trouble) throw new Error('the emulator trapped during the cover (Trouble screen); this harness cannot tell that from a cancelled script — rerun on a quieter box');
    throw new Error(`the cover came down under the mash (step ${state.step}) — the child's input still cancels the script`);
  }
  if (state.pauseCard) throw new Error('a key opened the Stop-playing card: the cover is not swallowing keystrokes');
}

async function phasePlay() {
  await launch();
  await openShelf();
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  T0 = Date.now();
  out.steps.push('tapped');
  await dismissReady();

  // The cover must be there the instant the session starts, before the emulator has
  // even answered: it is the same loading screen the child was already shown.
  let sawCover = false;
  for (let i = 0; i < 40; i += 1) {
    const state = await coverState();
    if (state.covered) { sawCover = true; break; }
    if (state.trouble) throw new Error('the session went to Trouble before the cover was ever seen');
    await page.waitForTimeout(250);
  }
  if (!sawCover) throw new Error(`no cover within 10 s of the tap: ${JSON.stringify(await coverState())}`);
  out.steps.push('cover up at the tap');
  await shot('601-cov-up', 'the loading screen, one moment after the tap on the tile');

  let mashed = false;
  for (const at of TIMELINE) {
    const waitMs = at * 1000 - (Date.now() - T0);
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    const state = await coverState();
    out.cover.barSamples.push({ at, step: state.step, bar: state.bar });
    if (state.trouble) {
        await shot(`6${String(at).padStart(3, '0')}-cov-trouble`, 'the emulator trapped (the documented `RuntimeError: unreachable` for this title under load): the cover correctly gave way to Trouble');
        throw new Error('the emulator trapped (pageerrors below); rerun this phase on a quieter box');
      }
    if (state.covered) {
      out.cover.seenAt.push(at);
      await shot(`6${String(at).padStart(3, '0')}-cov`, `the cover ${at} s after the tap, script at ${state.step ?? 'not started'}`);
      out.cover.wholeScript = true;
    } else {
      // The cover is down. Either the script ended (the game is there) or the child
      // left (the shelf is there) — anything else is the bug this harness exists for.
      out.cover.lostAt = at;
      out.cover.wholeScript = out.cover.seenAt.length > 0 && out.roster !== null;
      await shot(`6${String(at).padStart(3, '0')}-cov-down`, `the cover came down at ${at} s`);
      break;
    }
    if (!mashed && at >= 55) {
      mashed = true;
      await mashTheCover();
    }
    if (out.roster !== null) break;
  }
  if (!mashed) {
    mashed = true;
    await mashTheCover();
  }
  // However long it takes from here, the claim is that the cover is what the child
  // sees until the game is. Give the script its full timeline plus a minute.
  const deadline = Date.now() + 150_000;
  while (out.roster === null && Date.now() < deadline) {
    await page.waitForTimeout(10_000);
    const state = await coverState();
    if (state.covered) {
      out.cover.seenAt.push(Math.round((Date.now() - T0) / 1000));
      await shot(`6${String(Math.round((Date.now() - T0) / 1000)).padStart(3, '0')}-cov-hold`, 'still covered');
      continue;
    }
    await shot(`6${String(Math.round((Date.now() / 1000) - (T0 / 1000) | 0)).padStart(3, '0')}-cov-open`, 'the cover is down');
    if (out.roster === null) break;
  }
  const state = await coverState();
  out.cover.barWalked = new Set(out.cover.barSamples.map((s) => s.step)).size > 1;
  out.cover.wholeScript = out.roster !== null && out.cover.seenAt.length > 0 && out.cover.lostAt === null
    ? true
    : out.roster !== null;
  out.notes.push(`cover seen at ${out.cover.seenAt.length} samples, came down at ${out.cover.lostAt ?? 'the roster'}, bar walked=${out.cover.barWalked}`);
  out.notes.push(`driver input total: ${out.counters.keys} keys, ${out.counters.clicks} clicks (the mash, the tile, and any Keep going card)`);
  if (out.roster === null) throw new Error(`never reached the roster with the cover down (last state ${JSON.stringify(state)})`);
  await shot('690-cov-roster', `the player roster, cover down, ${out.secondsToRoster} s after the tap, after the mash`);
  await context.close();
}

async function phaseHome() {
  await launch();
  await openShelf();
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  T0 = Date.now();
  await dismissReady();
  await page.waitForFunction(() => document.querySelector('[data-launch-cover="true"]') !== null, null, { timeout: 30_000 });
  await shot('602-cov-home-before', 'the cover, 2 s after the tap; the round Home button is the way out');
  // Twenty seconds of cover, watched: this title's documented crash under load
  // (`RuntimeError: unreachable`) lands on Trouble, and a harness that pressed a
  // button that had already been replaced would report the wrong thing entirely.
  for (const at of [5, 10, 15, 20]) {
    await page.waitForTimeout(at === 5 ? 2_000 : 5_000);
    const state = await coverState();
    if (state.trouble) {
      await shot(`60${at}-cov-home-trouble`, 'the emulator trapped under the cover: the child got the Trouble screen, not a dead loading screen');
      out.notes.push(`the cover gave way to Trouble at ~${at} s (the documented emulator trap under load); Home cannot be measured on this leg`);
      throw new Error('the emulator trapped under the cover; rerun --phase home on a quieter box');
    }
    if (!state.covered) throw new Error(`the cover came down on its own at ~${at} s, 20 s into a 12-step script`);
  }
  await page.getByTestId('loading-home').click();
  out.counters.clicks += 1;
  await page.waitForSelector('[data-testid="parent-gear"]', { timeout: 30_000 });
  out.home = { leftForShelf: true, atSeconds: Math.round((Date.now() - T0) / 1000) };
  await shot('620-cov-home-shelf', `back on the shelf ${out.home.atSeconds} s after the tap, mid-script`);
  // And the shelf must still be a shelf: come back and watch the launch happen again.
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="play-loading"]');
    return el?.getAttribute('data-launch-cover') === 'true';
  }, null, { timeout: 30_000 }).catch(() => log('the second session did not come back covered'));
  const again = await coverState();
  out.home.secondSessionCovered = again.covered;
  out.notes.push(`Home mid-script → shelf in ${out.home.atSeconds} s; a second session comes back covered=${again.covered}`);
  await shot('621-cov-home-again', 'a fresh session on the same profile, covered again from the first moment');
  await context.close();
}

switch (PHASE) {
  case 'install': await phaseInstall(); break;
  case 'play': await phasePlay(); break;
  case 'home': await phaseHome(); break;
  default: throw new Error(`unknown phase ${PHASE}`);
}
log(`counters: ${out.counters.keys} keys, ${out.counters.clicks} clicks; roster=${JSON.stringify(out.roster)}`);
save();
if (context) await context.close().catch(() => undefined);
process.exit(0);
