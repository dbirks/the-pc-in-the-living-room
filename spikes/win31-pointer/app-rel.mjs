/*
 * app-rel.mjs — does the *runtime's* `pointerForward: 'relative'` work, through the
 * app, with trusted clicks? (docs/adr/0018-win31-relative-pointer.md)
 *
 *   pnpm build
 *   node server/serve.mjs --port 8743 --dir dist            # the app
 *   node spikes/win31-pointer/app-rel.mjs --base http://127.0.0.1:8743
 *
 * `measure.mjs` measures the guest: it drives `sendMouseRelativeMotion` with the
 * same plan the runtime computes, and it is where the numbers came from. What that
 * leaves unproven is the code path a child actually walks down — `attachPointerInput`
 * in relative mode, its queue, its anchor, its button pairing. So this drives the
 * real app: password → install our own `public/fixtures/dos-mouse.zip` from this
 * computer → patch the installed game's launch config the way the builder would
 * have written it → play → tap → read the guest's own picture.
 *
 * The guest is the DOS fixture, not a Windows title, on purpose: `fixtures/dos-mouse`
 * answers `INT 33h/05h` by painting a block at the coordinate the *guest* received,
 * which is the only pointer read-out this machine can install without breaking the
 * 4 GB free-space floor (see the ADR's "What is not measured"). For a DOS guest the
 * mickey→picture ratio is 0.5 in both axes (`X_MICKEY/px` = 8/8 = 1 column per
 * mickey, and the fixture paints a column every *two* pixels; `Y_MICKEY/py` = 8/16),
 * so `pointerScale: 0.5` is what that guest's recipe would carry.
 *
 * Every tap is a real `page.mouse` event: `attachPointerInput` ignores anything
 * without `isTrusted`, which is the point of the forwarder.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const BASE = flag('base', 'http://127.0.0.1:8743');
const PROFILE = resolve(`${homedir()}/.cache/rl-work/win31-pointer/${flag('profile', 'p-app')}`);
const OUT = resolve(flag('out', 'spikes/win31-pointer/evidence/app-rel.json'));
const PASSWORD = flag('password', 'win31-pointer-app');
const GAME = flag('game', 'local-mouse-fixture');
const ZIP = resolve('public/fixtures/dos-mouse.zip');
const TAPS = [[80, 60], [160, 100], [240, 150]]; // guest pixels, as e2e/play-dos.spec.ts aims

const report = { base: BASE, launchKeys: { pointerForward: 'relative', pointerScale: 0.5, pointerScaleY: 0.5 }, taps: [], notes: [], errors: [] };
const log = (...a) => console.log('[app-rel]', ...a);

/**
 * The fixture's own read-out, from a screenshot of the *canvas element*: js-dos
 * sizes that element to the picture (ADR 0014), so its box is the picture scaled,
 * and the guest's answer is read from the guest's pixels — not from the DOM. The
 * app exposes no CommandInterface to the page, and this test must not add one.
 */
import { PNG } from 'pngjs';

const GUEST = [320, 200]; // the fixture's mode 13h picture

async function probe(target) {
  const png = PNG.sync.read(await target.locator('.child-stage canvas').screenshot());
  const { width: w, height: h, data } = png;
  // Sample in the guest's own coordinate space, whatever the element's CSS size is.
  const at = (gx, gy) => {
    const x = Math.min(w - 1, Math.round((gx / GUEST[0]) * w));
    const y = Math.min(h - 1, Math.round((gy / GUEST[1]) * h));
    const i = (y * w + x) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const isRed = (c) => c[0] > 180 && c[1] < 130 && c[2] < 130;
  const isYellow = (c) => c[0] > 180 && c[1] > 180 && c[2] < 130;
  const isGreen = (c) => c[0] < 140 && c[1] > 180 && c[2] < 140;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < h; y += 3) {
    for (let x = 0; x < w; x += 3) {
      const i = (y * w + x) * 4;
      sum += data[i] + data[i + 1] + data[i + 2];
      n += 1;
    }
  }
  const cols = new Set();
  for (let gy = 178; gy < 190; gy += 1) {
    for (let gx = 12; gx < 300; gx += 1) if (isYellow(at(gx, gy))) cols.add(gx);
  }
  const xs = [...cols].sort((a, b) => a - b);
  const clusters = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (last && x - last.max <= 3) { last.max = x; last.n += 1; } else clusters.push({ min: x, max: x, n: 1 });
  }
  const seen = new Uint8Array(GUEST[0] * GUEST[1]);
  const blocks = [];
  for (let gy = 24; gy < GUEST[1]; gy += 2) {
    for (let gx = 0; gx < GUEST[0]; gx += 2) {
      if (seen[gy * GUEST[0] + gx] || !isRed(at(gx, gy))) continue;
      let sx = 0, sy = 0, count = 0;
      const stack = [[gx, gy]];
      while (stack.length) {
        const [px, py] = stack.pop();
        if (px < 0 || py < 24 || px >= GUEST[0] || py >= GUEST[1]) continue;
        const k = py * GUEST[0] + px;
        if (seen[k]) continue;
        if (!isRed(at(px, py))) { seen[k] = 1; continue; }
        seen[k] = 1; sx += px; sy += py; count += 1;
        if (count > 3000) break;
        stack.push([px + 2, py], [px - 2, py], [px, py + 2]);
      }
      if (count > 12) blocks.push({ x: Math.round(sx / count), y: Math.round(sy / count), px: count });
    }
  }
  return { element: [w, h], driver: isGreen(at(7, 28)), ticks: clusters.length, blocks: blocks.sort((a, b) => a.x - b.x), mean: Number((sum / (n * 3)).toFixed(1)) };
}

async function unlock(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForTimeout(800);
  if (await page.getByTestId('setup-screen').isVisible().catch(() => false)) {
    if (await page.getByTestId('setup-start').isVisible().catch(() => false)) await page.getByTestId('setup-start').click();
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
  }
}

/** What the builder would have written, patched onto the installed row. */
async function patchLaunch(page, keys) {
  const before = await page.evaluate(async (gameId) => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('retro-learning');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const row = await new Promise((res) => {
      const all = db.transaction('games', 'readonly').objectStore('games').getAll();
      all.onsuccess = () => res(all.result.find((r) => r.id === gameId) ?? null);
    });
    return row;
  }, GAME);
  if (before === null) throw new Error(`no games row for ${GAME}`);
  report.notes.push(`launch before: ${JSON.stringify(before.launch)}`);
  await page.evaluate(async ([gameId, patch]) => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('retro-learning');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
    const store = db.transaction('games', 'readwrite').objectStore('games');
    const row = await new Promise((res) => {
      const get = store.get(gameId);
      get.onsuccess = () => res(get.result);
    });
    row.launch = { ...row.launch, ...patch };
    await new Promise((res, rej) => {
      const put = store.put(row);
      put.onsuccess = () => res();
      put.onerror = () => rej(put.error);
    });
  }, [GAME, keys]);
  report.notes.push(`launch patched: ${JSON.stringify(keys)}`);
}

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('pageerror', (e) => report.errors.push(String(e).slice(0, 200)));
page.on('console', (m) => {
  if (m.type() === 'error' && !/favicon/.test(m.text())) report.errors.push(m.text().slice(0, 200));
});

let ok = true;
try {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  await unlock(page);

  await page.goto(`${BASE}/admin/add`);
  await page.getByTestId('add-tab-local').click();
  await page.getByTestId('add-local-file').setInputFiles(ZIP);
  await page.getByTestId('add-local-name').fill('Mouse Fixture');
  await page.getByTestId('add-local-start').fill('MOUSE.COM');
  await page.getByTestId('add-local-install').click();
  await page.waitForURL(`**/admin/install/${GAME}`, { timeout: 30_000 });
  await page.waitForSelector('[data-testid="install-done"]', { timeout: 180_000 });
  log('installed the fixture from this computer');

  await patchLaunch(page, report.launchKeys);

  await gotoLibraryApprove(page);
  await page.goto(`${BASE}/`);
  await page.waitForSelector(`[data-testid="shelf-tile-${GAME}"]`, { timeout: 30_000 });
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await page.waitForSelector('[data-testid="play-home"]', { timeout: 180_000 });
  await page.waitForFunction(async () => {
    const canvas = document.querySelector('.child-stage canvas');
    return canvas !== null && canvas.getBoundingClientRect().width > 0;
  }, null, { timeout: 120_000 });
  await page.waitForTimeout(4000);
  log('playing; the fixture should be painted');

  const start = await probe(page);
  report.notes.push(`start: ${JSON.stringify({ size: start.size, driver: start.driver, ticks: start.ticks, mean: start.mean })}`);
  if (!start.driver) throw new Error('the guest mouse driver did not answer (no green box)');
  if (start.ticks !== 0 || start.blocks.length !== 0) throw new Error(`something was clicked before the test clicked: ticks ${start.ticks}`);

  // The control: the same wait with no input at all.
  await page.waitForTimeout(1500);
  const idleNow = await probe(page);
  report.idleControlMean = Math.abs(idleNow.mean - start.mean);
  log(`idle control: mean moved ${report.idleControlMean} with no input`);

  const box = await page.evaluate(() => {
    const c = document.querySelector('.child-stage canvas');
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const picture = GUEST;
  for (const [gx, gy] of TAPS) {
    // Guest pixels → page pixels. js-dos sizes the canvas element to the picture,
    // so this mapping is linear over the box (ADR 0014's rule, unchanged by 0018).
    const toPage = { x: box.x + (gx / picture[0]) * box.w, y: box.y + (gy / picture[1]) * box.h };
    await page.mouse.move(toPage.x, toPage.y);
    await page.waitForTimeout(120);
    await page.mouse.down();
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(2200); // two flushes plus the guest's own poll
    const now = await probe(page);
    const block = now.blocks[now.blocks.length - 1] ?? null;
    const row = {
      aimed: [gx, gy],
      atPage: [Math.round(toPage.x), Math.round(toPage.y)],
      ticks: now.ticks,
      block: block === null ? null : [block.x, block.y],
      errorPx: block === null ? null : [block.x - gx, block.y - gy],
      mean: now.mean,
    };
    report.taps.push(row);
    log(`tap ${gx},${gy} → ${row.block === null ? 'NO BLOCK PAINTED' : `block at ${row.block}, error ${row.errorPx.join(',')}`} (tally ${now.ticks})`);
  }

  // Home must still be reachable: the whole reason this mode exists.
  await page.getByTestId('play-home').click();
  await page.waitForSelector('[data-testid="done-overlay"]', { timeout: 60_000 });
  const tallyAfterHome = await probe(page).catch(() => null);
  report.notes.push(`Home opened the Done overlay; the guest still counted ${tallyAfterHome?.ticks ?? '?'} presses`);
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  report.notes.push('back on the shelf');

  await page.screenshot({ path: resolve(dirname(OUT), 'app-rel-final.png') }).catch(() => undefined);
} catch (err) {
  ok = false;
  report.failure = String(err).split('\n')[0];
  log('FAILED', report.failure);
  await page.screenshot({ path: resolve(OUT, '../app-rel-failure.png') }).catch(() => undefined);
}

async function gotoLibraryApprove(target) {
  await target.goto(`${BASE}/admin/library`);
  await target.waitForSelector(`[data-testid="library-row-${GAME}"]`, { timeout: 30_000 });
  const sw = target.getByTestId(`library-approve-${GAME}`);
  for (let i = 0; i < 5 && !(await sw.isChecked().catch(() => false)); i += 1) {
    await sw.click().catch(() => undefined);
    await target.waitForTimeout(500);
  }
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
await context.close();
console.log(`RESULT ${JSON.stringify({ ok, failure: report.failure, taps: report.taps.length, errors: report.errors.length })}`);
process.exit(ok ? 0 : 1);
