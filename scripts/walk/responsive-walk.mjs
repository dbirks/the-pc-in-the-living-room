#!/usr/bin/env node
/**
 * Responsive walk: every grown-up and kids' screen at 1366x900, 1024x768 and
 * 600x960. Re-runnable: wipes its own profile, rebuilds nothing (serve a fresh
 * `pnpm exec vite build --outDir ~/.cache/rl-work/responsive-walk/dist` first),
 * takes full-page shots into docs/screenshots/responsive-2026-12-19/<width>/ and
 * logs, per shot:
 *
 *   - horizontal overflow: document.documentElement.scrollWidth > innerWidth
 *   - any element whose box leaves the viewport horizontally
 *   - text clipped inside its own box (scrollWidth > clientWidth under
 *     overflow:hidden/clip) — cropped labels/buttons
 *   - visible text smaller than 11px — unreadable sizes
 *   - interactive elements (button/a/input/select/textarea) rendered smaller
 *     than 8px in either axis — cropped controls
 *   - pairs of visible interactive elements that partially overlap (neither
 *     containing the other) by more than 30% of the smaller box — overlaps
 *
 * Everything above goes into probe.json next to the shots.
 *
 *   node server/serve.mjs --port 8863 --dir ~/.cache/rl-work/responsive-walk/dist &
 *   node scripts/walk/responsive-walk.mjs
 *
 * Env: RL_BASE (default http://127.0.0.1:8863), RL_PROFILE (default
 * ~/.cache/rl-work/responsive-walk/profile), RL_SHOTS (default
 * docs/screenshots/responsive-2026-12-19).
 *
 * Capture order differs from file numbering in one place: the Archive detail
 * (11) and Try it (12) are captured while the search results are still on
 * screen, then the local-file tab (13). Install progress (14) is captured
 * during a first install that is then cancelled, before a second install
 * completes for the shelf/play shots.
 *
 * The Try it panel only renders on detail items the classifier gives templates
 * (try-dos / try-win31-cd / try-win95), so the walk opens search results one
 * by one (up to five, twice) until one shows it; the winning item is remembered
 * by identifier for the other widths. If no result has one, shot 11 is the
 * first result's detail and 12 is logged as skipped.
 */
/* global process, console, document, window, Node, getComputedStyle, sessionStorage */
import { chromium } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const BASE = process.env.RL_BASE ?? 'http://127.0.0.1:8863';
const PROFILE = process.env.RL_PROFILE ?? join(homedir(), '.cache/rl-work/responsive-walk/profile');
const SHOTS = resolve(process.env.RL_SHOTS ?? 'docs/screenshots/responsive-2026-12-19');
const PASSWORD = 'sunflower-lantern';
const GAME = 'dos-counter';
const WIDTHS = [
  { width: 1366, height: 900 },
  { width: 1024, height: 768 },
  { width: 600, height: 960 },
];
/** How many search results to open, per width, looking for a Try it panel. */
const TRYIT_SCAN_MAX = 5;

const probeResults = [];
let context;
let page;
/** Identifier of a search result known to show a Try it panel (stable even if
 *  the search order shifts between runs). */
let tryItResultId = null;

function log(...args) {
  console.log(...args);
}

async function setViewport({ width, height }) {
  // Persistent contexts have no context.setViewportSize; page-level resize works.
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(250);
}

async function waitTestId(testId, timeout = 30_000) {
  await page.getByTestId(testId).waitFor({ state: 'visible', timeout });
}

async function probe() {
  return page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const offenders = [];
    const clipped = [];
    const smallText = [];
    const tinyInteractive = [];
    const interactive = [];

    const label = (el) =>
      el.getAttribute('data-testid') ??
      (el.className && typeof el.className === 'string'
        ? `.${el.className.split(' ').slice(0, 2).join('.')}`
        : el.tagName.toLowerCase());
    const textOf = (el) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const directText = (el) => {
      for (const node of el.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== '') return true;
      }
      return false;
    };
    const rectOf = (el) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
    };

    const all = document.querySelectorAll('*');
    for (const el of all) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const rendered = !(r.width === 0 && r.height === 0) && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) !== 0;

      // 1. boxes leaving the viewport horizontally (capped list).
      if (offenders.length < 25 && rendered && (r.left < -1 || r.right > innerWidth + 1)) {
        offenders.push({ tag: el.tagName.toLowerCase(), label: label(el), ...rectOf(el), text: textOf(el) });
      }

      const tag = el.tagName.toLowerCase();
      const isInteractive =
        tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea' ||
        el.getAttribute('role') === 'button';
      // The visually-hidden idiom (clip-path: inset(50%), e.g. the real file input
      // behind the "Restore from a file…" button) is meant to be invisible; it is
      // not a cropped control.
      const visuallyHidden = typeof cs.clipPath === 'string' && cs.clipPath.includes('inset(50');

      if (isInteractive && rendered && !visuallyHidden) {
        interactive.push({ el, rect: r });
        // 2. cropped controls: rendered but effectively no size.
        if (tinyInteractive.length < 25 && (r.width < 8 || r.height < 8)) {
          tinyInteractive.push({ tag, label: label(el), ...rectOf(el), text: textOf(el) });
        }
        // 3. unreadable control labels.
        if (smallText.length < 25) {
          const fs = parseFloat(cs.fontSize);
          if (fs < 11 && directText(el)) {
            smallText.push({ tag, label: label(el), fontSize: fs, ...rectOf(el), text: textOf(el) });
          }
        }
      }

      // 4. text clipped inside its own box (hidden/clip overflow, no room).
      if (clipped.length < 25 && rendered && directText(el)) {
        const ox = cs.overflowX;
        if ((ox === 'hidden' || ox === 'clip') && el.scrollWidth > el.clientWidth + 1) {
          clipped.push({
            tag, label: label(el),
            scrollWidth: el.scrollWidth, clientWidth: el.clientWidth,
            textOverflow: cs.textOverflow, ...rectOf(el), text: textOf(el),
          });
        }
      }

      // 5. small body text (non-interactive elements with direct text).
      if (smallText.length < 25 && rendered && !isInteractive && directText(el) && tag !== 'html' && tag !== 'body') {
        const fs = parseFloat(cs.fontSize);
        if (fs < 11) {
          smallText.push({ tag, label: label(el), fontSize: fs, ...rectOf(el), text: textOf(el) });
        }
      }
    }

    // 6. partial overlaps between interactive elements (containment = nesting,
    // not a visual overlap; a box floating over another is).
    const overlaps = [];
    for (let i = 0; i < interactive.length && overlaps.length < 25; i += 1) {
      for (let j = i + 1; j < interactive.length && overlaps.length < 25; j += 1) {
        const a = interactive[i].rect;
        const b = interactive[j].rect;
        const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (x === 0 || y === 0) continue;
        const inter = x * y;
        const smaller = Math.min(a.width * a.height, b.width * b.height);
        if (smaller <= 0) continue;
        const contains =
          (a.left <= b.left && a.right >= b.right && a.top <= b.top && a.bottom >= b.bottom) ||
          (b.left <= a.left && b.right >= a.right && b.top <= a.top && b.bottom >= a.bottom);
        if (contains) continue;
        if (inter / smaller > 0.3) {
          overlaps.push({
            a: `${label(interactive[i].el)}@${interactive[i].rect.left},${interactive[i].rect.top}`,
            b: `${label(interactive[j].el)}@${interactive[j].rect.left},${interactive[j].rect.top}`,
            interPx: Math.round(inter),
            pct: Math.round((inter / smaller) * 100),
          });
        }
      }
    }

    return { innerWidth, scrollWidth, overflow: scrollWidth > innerWidth, offenders, clipped, smallText, tinyInteractive, overlaps };
  });
}

async function shot(width, nn, name) {
  const dir = join(SHOTS, String(width));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${nn}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  const p = await probe();
  const entry = {
    width,
    file: `${width}/${nn}-${name}.png`,
    url: page.url(),
    innerWidth: p.innerWidth,
    scrollWidth: p.scrollWidth,
    overflow: p.overflow,
    offenders: p.offenders,
    clipped: p.clipped,
    smallText: p.smallText,
    tinyInteractive: p.tinyInteractive,
    overlaps: p.overlaps,
  };
  probeResults.push(entry);
  log(
    `[${width}] ${nn}-${name} overflow=${p.overflow} scrollWidth=${p.scrollWidth} innerWidth=${p.innerWidth}` +
      ` offenders=${p.offenders.length} clipped=${p.clipped.length} smallText=${p.smallText.length}` +
      ` tinyInteractive=${p.tinyInteractive.length} overlaps=${p.overlaps.length}` +
      (p.offenders.length ? ` firstOffender=${JSON.stringify(p.offenders[0])}` : ''),
  );
  return entry;
}

async function tryShot(width, nn, name, fn) {
  try {
    await fn();
  } catch (err) {
    log(`[${width}] ${nn}-${name} FAILED: ${err.message}`);
    probeResults.push({ width, file: `${width}/${nn}-${name}.png`, url: page.url(), error: String(err.message) });
  }
}

async function switchOn(testId) {
  const box = page.getByTestId(testId);
  await box.waitFor({ state: 'visible', timeout: 30_000 });
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await box.isChecked().catch(() => false)) return;
    await box.click();
    await page.waitForTimeout(400);
  }
  if (!(await box.isChecked().catch(() => false))) throw new Error(`${testId} never turned on`);
}

async function loginIfNeeded() {
  const loginVisible = await page
    .getByTestId('login-password')
    .isVisible()
    .catch(() => false);
  if (!loginVisible) return;
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await waitTestId('admin-screen', 30_000);
}

async function gotoAdmin(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await loginIfNeeded();
  // loginIfNeeded navigates to the remembered `from` path; if that is not the
  // target, go again (now unlocked).
  if (!page.url().startsWith(`${BASE}${path}`)) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    await loginIfNeeded();
  }
}

async function startInstallFromDiagnostics(gameId = GAME) {
  await gotoAdmin('/admin/diagnostics');
  await waitTestId(`add-recommended-${gameId}`, 30_000);
  const btn = page.getByTestId(`add-recommended-install-${gameId}`);
  const label = await btn.innerText().catch(() => '');
  if (/Test play/.test(label)) return 'already-ready';
  await btn.click();
  await page.waitForURL(`**/admin/install/${gameId}`, { timeout: 30_000 });
  return 'started';
}

/** Poll tightly for the in-progress steps list; dos-counter finishes in ~1s,
 *  so the demo (download + ScummVM build) is used for the progress shots. */
async function captureInstallProgress(gameId) {
  const deadline = Date.now() + 60_000;
  let seen = false;
  while (Date.now() < deadline) {
    const state = await page
      .evaluate(() => ({
        steps: document.querySelector('[data-testid="install-steps"]') !== null,
        done: document.querySelector('[data-testid="install-done"]') !== null,
      }))
      .catch(() => ({ steps: false, done: false }));
    if (state.steps) { seen = true; break; }
    if (state.done) break;
    await page.waitForTimeout(150);
  }
  log(`install-progress poll for ${gameId}: stepsSeen=${seen}`);
  for (const vp of WIDTHS) {
    await setViewport(vp);
    await tryShot(vp.width, '14', 'install-progress', async () => {
      await shot(vp.width, '14', 'install-progress');
    });
  }
  const cancel = page.getByTestId('install-cancel');
  if (await cancel.isVisible().catch(() => false)) {
    await cancel.click();
    await page.waitForURL('**/admin/add', { timeout: 30_000 });
    log('install cancelled as planned');
  } else {
    log('install-cancel not visible (install finished before cancel); continuing');
  }
}

/**
 * Open search result `idx` and wait until the detail panel shows THAT item.
 * Waiting for "any detail" races the previous panel (measured at 1366: the scan
 * checked the stale panel and missed the Try it), so the panel's own
 * data-testid must change.
 */
async function openDetailAndWait(results, idx) {
  const previous = await page.evaluate(
    () => document.querySelector('[data-testid^="add-detail-"]')?.getAttribute('data-testid') ?? null,
  );
  await results.nth(idx).click();
  await page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid^="add-detail-"]');
      return el !== null && el.getAttribute('data-testid') !== prev;
    },
    previous,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(400);
}

/**
 * Open Archive search results until one shows a Try it panel; shoot the detail
 * (11) and the panel (12) from the same item. Returns true when a Try it panel
 * was captured. When no result has one, the first result's detail is opened
 * again and shot as 11 alone.
 *
 * Two full scans, because the classifier's verdict can need a peek into the
 * item's biggest file (a relay range read, AddGames `classifyArchiveItem`):
 * when that read fails transiently the item classifies as "unknown" and shows
 * no Try it panel at all — measured as a per-run lottery at 600 px. A result
 * found on one pass is targeted first on the next width, by identifier.
 */
async function captureDetailAndTryIt(width) {
  const results = page.locator('[data-testid^="add-search-result-"]');
  const count = Math.min(await results.count(), TRYIT_SCAN_MAX);
  if (count === 0) {
    log(`[${width}] 11/12 skipped: no search results to open`);
    return false;
  }
  const scanOrder = async () => {
    const ids = await results.evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-testid').replace('add-search-result-', '')),
    );
    const rest = ids.map((_, i) => i).filter((i) => ids[i] !== tryItResultId);
    const known = tryItResultId === null ? [] : [ids.indexOf(tryItResultId)].filter((i) => i >= 0);
    return [...known, ...rest].slice(0, TRYIT_SCAN_MAX);
  };
  let lastIdx = -1;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const order = await scanOrder();
    for (const idx of order) {
      try {
        await openDetailAndWait(results, idx);
      } catch (err) {
        log(`[${width}] scan pass ${attempt + 1}: result #${idx} did not open (${err.message}); next`);
        continue;
      }
      lastIdx = idx;
      const tryitCount = await page.locator('[data-testid^="add-tryit-"]').count().catch(() => 0);
      if (tryitCount > 0) {
        tryItResultId = await page.evaluate(
          () => document.querySelector('[data-testid^="add-detail-"]')?.getAttribute('data-testid')?.replace('add-detail-', '') ?? null,
        );
        await shot(width, '11', 'add-detail');
        await shot(width, '12', 'add-tryit');
        log(`[${width}] try-it captured from search result #${idx}${tryItResultId === null ? '' : ` (${tryItResultId})`}`);
        return true;
      }
      await page.waitForTimeout(250);
    }
  }
  // No panel anywhere: make sure result #0's detail is the one on screen, then
  // shoot it as 11.
  if (lastIdx !== 0) {
    try {
      await openDetailAndWait(results, 0);
    } catch (err) {
      log(`[${width}] fallback detail open failed: ${err.message}`);
    }
  }
  await shot(width, '11', 'add-detail');
  log(`[${width}] 12-add-tryit skipped: none of the first ${count} results has a Try it panel`);
  return false;
}

async function main() {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  mkdirSync(SHOTS, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1366, height: 900 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('dialog', async (dialog) => {
    log(`dialog: ${dialog.type()}: ${dialog.message()}`);
    await dialog.accept();
  });

  // ---- Phase 1: first-run setup, both steps, at every width (fresh profile).
  for (const vp of WIDTHS) {
    await setViewport(vp);
    await tryShot(vp.width, '01', 'setup-1', async () => {
      await page.goto(`${BASE}/setup`, { waitUntil: 'domcontentloaded' });
      await waitTestId('setup-screen', 30_000);
      await waitTestId('setup-start', 30_000);
      await shot(vp.width, '01', 'setup-1');
    });
    await tryShot(vp.width, '02', 'setup-2', async () => {
      await page.getByTestId('setup-start').click();
      await waitTestId('setup-password', 30_000);
      await shot(vp.width, '02', 'setup-2');
    });
  }
  // Submit the password once (at the last width, 600).
  await page.getByTestId('setup-password').fill(PASSWORD);
  await page.getByTestId('setup-password2').fill(PASSWORD);
  await page.getByTestId('setup-submit').click();
  await page.waitForURL(/\/admin\//, { timeout: 30_000 });
  log('setup complete');

  // ---- Phase 2: empty shelf at every width.
  for (const vp of WIDTHS) {
    await setViewport(vp);
    await tryShot(vp.width, '03', 'shelf-empty', async () => {
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await waitTestId('child-home', 30_000);
      await waitTestId('shelf-empty', 30_000);
      await shot(vp.width, '03', 'shelf-empty');
    });
  }

  // ---- Phase 3: install progress, then cancel (demo: slow enough to catch).
  try {
    const started = await startInstallFromDiagnostics('putt-putt-moon-demo');
    if (started === 'started') await captureInstallProgress('putt-putt-moon-demo');
    else log('demo already installed; skipping progress capture');
  } catch (err) {
    log(`install-progress phase FAILED: ${err.message}`);
    probeResults.push({ width: 'n/a', file: '14-install-progress', error: String(err.message) });
  }

  // ---- Phase 4: install for real, approve, shelf with one game.
  const startedReal = await startInstallFromDiagnostics(GAME);
  if (startedReal === 'started') await waitTestId('install-done', 300_000);
  else {
    log('dos-counter already installed; approving existing install');
    await gotoAdmin(`/admin/install/${GAME}`);
    await waitTestId('install-done', 30_000);
  }
  await switchOn('install-approved');
  await gotoAdmin('/admin/library');
  await waitTestId(`library-row-${GAME}`, 30_000);
  await switchOn(`library-approve-${GAME}`);
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await waitTestId(`shelf-tile-${GAME}`, 30_000);
  log('installed + approved');

  // ---- Phase 5: main walk at every width.
  for (const vp of WIDTHS) {
    await setViewport(vp);

    await tryShot(vp.width, '04', 'shelf-with-game', async () => {
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await waitTestId(`shelf-tile-${GAME}`, 30_000);
      await shot(vp.width, '04', 'shelf-with-game');
    });

    await tryShot(vp.width, '05', 'play-loading', async () => {
      await page.goto(`${BASE}/play/${GAME}`, { waitUntil: 'domcontentloaded' });
      await waitTestId('play-loading', 60_000);
      await page.waitForTimeout(800);
      await shot(vp.width, '05', 'play-loading');
    });

    await tryShot(vp.width, '06', 'play-running', async () => {
      await waitTestId('play-home', 240_000);
      await page.locator('.child-stage canvas').first().waitFor({ state: 'visible', timeout: 30_000 });
      await page.waitForTimeout(2500);
      await shot(vp.width, '06', 'play-running');
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    });

    await tryShot(vp.width, '07', 'login', async () => {
      await page.evaluate(() => sessionStorage.clear());
      await page.goto(`${BASE}/admin/library`, { waitUntil: 'domcontentloaded' });
      await waitTestId('login-password', 15_000);
      await shot(vp.width, '07', 'login');
      await page.getByTestId('login-password').fill(PASSWORD);
      await page.getByTestId('login-submit').click();
      await waitTestId('admin-screen', 30_000);
    });

    await tryShot(vp.width, '08', 'admin-home', async () => {
      await gotoAdmin('/admin');
      await waitTestId('admin-screen', 30_000);
      await waitTestId(`library-row-${GAME}`, 30_000);
      await shot(vp.width, '08', 'admin-home');
    });

    await tryShot(vp.width, '09', 'add-shortlist', async () => {
      await gotoAdmin('/admin/add');
      await waitTestId('add-tab-recommended', 30_000);
      await page.waitForTimeout(500);
      await shot(vp.width, '09', 'add-shortlist');
    });

    // Archive search + detail + Try it (captured while results are live).
    await tryShot(vp.width, '10', 'add-archive-search', async () => {
      await gotoAdmin('/admin/add');
      await page.getByTestId('add-tab-search').click();
      await waitTestId('add-search-input', 30_000);
      await page.getByTestId('add-search-input').fill('magic school bus');
      await page.getByTestId('add-search-submit').click();
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="add-search-results"]') !== null ||
          document.querySelector('[data-testid="add-search-error"]') !== null ||
          document.querySelector('[data-testid="add-search-empty"]') !== null,
        undefined,
        { timeout: 60_000 },
      );
      await page.waitForTimeout(500);
      await shot(vp.width, '10', 'add-archive-search');
    });

    await tryShot(vp.width, '11+12', 'add-detail(+tryit)', async () => {
      await captureDetailAndTryIt(vp.width);
    });

    await tryShot(vp.width, '13', 'add-local', async () => {
      await gotoAdmin('/admin/add');
      await page.getByTestId('add-tab-local').click();
      await waitTestId('add-local-file', 30_000);
      await page.waitForTimeout(300);
      await shot(vp.width, '13', 'add-local');
    });

    await tryShot(vp.width, '15', 'library', async () => {
      await gotoAdmin('/admin/library');
      await waitTestId(`library-row-${GAME}`, 30_000);
      await shot(vp.width, '15', 'library');
    });

    await tryShot(vp.width, '16', 'library-menu', async () => {
      await page.getByTestId(`library-menu-${GAME}`).click();
      await page.locator('.lib__menu').first().waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(300);
      await shot(vp.width, '16', 'library-menu');
      await page.keyboard.press('Escape');
    });

    await tryShot(vp.width, '17', 'diagnostics', async () => {
      await gotoAdmin('/admin/diagnostics');
      await waitTestId('admin-diagnostics', 30_000);
      await shot(vp.width, '17', 'diagnostics');
    });

    await tryShot(vp.width, '18', 'settings', async () => {
      await gotoAdmin('/admin/settings');
      await waitTestId('admin-settings', 30_000);
      await shot(vp.width, '18', 'settings');
    });

    await tryShot(vp.width, '19', 'saves', async () => {
      await gotoAdmin('/admin/saves');
      await waitTestId('admin-saves', 30_000);
      await shot(vp.width, '19', 'saves');
    });

    await tryShot(vp.width, '20', 'storage', async () => {
      await gotoAdmin('/admin/storage');
      await waitTestId('admin-storage', 30_000);
      await shot(vp.width, '20', 'storage');
    });
  }

  writeFileSync(join(SHOTS, 'probe.json'), JSON.stringify(probeResults, null, 2));
  log(`probe.json written with ${probeResults.length} entries`);
}

main()
  .catch((err) => {
    console.error('walk failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await context?.close().catch(() => undefined);
  });