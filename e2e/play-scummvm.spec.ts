/**
 * e2e: the ScummVM runtime end to end, with the official Putt-Putt Goes to the
 * Moon demo as the CI game (freely redistributable, 1.2 MB, the same media
 * docs/adr/0004-scummvm.md used for the spike).
 *
 * The flow is the parent's and the child's, not a harness around the adapter:
 * password → Add games → Install → approve → shelf tile → play. Then the two
 * things that decide whether a ScummVM game works for a child: the picture
 * really changes when you click in it, and Esc opens our overlay instead of
 * reaching the game. Then Home and a restart, because "Keep going" is the whole
 * promise: the last step asserts what the generation recorded and what the host
 * page was told — docs/adr/0010 says why the slot is recorded but not (yet)
 * passed to a Humongous engine.
 *
 * Like e2e/play-dos.spec.ts this drives its own **persistent context on disk**
 * (`profiles/play-scummvm`, gitignored) rather than the `page` fixture: the
 * throwaway profile lives under $TMPDIR, /tmp here is a tmpfs, and its quota
 * rejects the 34 MB ScummVM wasm in the precache — the worker's install event
 * then fails and nothing ever answers `/opfs/`, which the game data is read
 * through. A disk profile is also what a living-room machine has.
 *
 * Screenshots are compared in the page (createImageBitmap + a 2D canvas): raw
 * PNG bytes would flag encoder noise, a per-pixel comparison does not.
 *
 * The run also asserts **zero CSP violations** in the app frame and the host
 * iframe: `public/scummvm-host.html` lost its inline `oncontextmenu` handler
 * (and with it the server's `script-src-attr 'unsafe-inline'` exception for
 * that page, docs/security-review.md SEC-HOST-QUERY follow-up), so a CSP
 * regression surfaces here as the directive that broke, not as a quietly
 * right-clickable or unbootable game.
 */
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const RECIPE = 'putt-putt-moon-demo';
const PASSWORD = 'quiet-night';
const PROFILE = join(process.cwd(), 'profiles', 'play-scummvm');
const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4173';
/** The demo downloads through the relay and is unpacked; the wasm is 34 MB. */
const INSTALL_TIMEOUT_MS = 240_000;
/** Engine boot: wasm, plugin, game data, first frame. */
const BOOT_TIMEOUT_MS = 240_000;

let context: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    viewport: { width: 1280, height: 800 },
    headless: true,
  });
  // Record CSP violations in every document, top frame and ScummVM host
  // iframe alike (addInitScript runs in each new frame's world).
  await context.addInitScript(() => {
    const w = window as unknown as { __cspViolations?: string[] };
    w.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      const e = event as SecurityPolicyViolationEvent;
      w.__cspViolations?.push(
        `${e.effectiveDirective} blocked ${String(e.blockedURI).slice(0, 100)} (sample: ${String(e.sample).slice(0, 80)})`,
      );
    });
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.setDefaultTimeout(30_000);
});

test.afterAll(async () => {
  await context?.close();
});

/** A ceiling on screenshots: `page.screenshot()` waits forever on a stalled GL frame. */
const SHOT_TIMEOUT_MS = 30_000;

test('the Putt-Putt demo installs, plays, animates and pauses', async () => {
  test.setTimeout(INSTALL_TIMEOUT_MS + BOOT_TIMEOUT_MS + 180_000);
  await test.step('parent setup', () => setUpParent(page));
  await test.step('install the demo', () => installDemo(page));
  await test.step('approve it', () => approve(page));
  await test.step('open it from the shelf', () => playFromShelf(page));

  await test.step('the first frame is drawn', async () => {
    await expect(page.getByTestId('play-home')).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
  });

  await test.step('clicking in the game changes the picture', async () => {
    const box = await page.locator('iframe.runtime-scummvm').boundingBox();
    expect(box, 'the game fills the stage').not.toBeNull();
    const area = box ?? { x: 0, y: 0, width: 800, height: 600 };
    const before = await page.screenshot({ timeout: SHOT_TIMEOUT_MS });
    for (const [fx, fy] of [[0.5, 0.55], [0.3, 0.4], [0.7, 0.62], [0.5, 0.5], [0.45, 0.75]] as const) {
      await page.mouse.click(area.x + area.width * fx, area.y + area.height * fy);
      await page.waitForTimeout(900);
    }
    await page.waitForTimeout(1500);
    const changed = await pixelChange(page, before, await page.screenshot({ timeout: SHOT_TIMEOUT_MS }));
    expect(changed, 'more than 5 % of the pixels changed while the game was played').toBeGreaterThan(0.05);
  });

  await test.step('Escape opens the overlay and Keep playing resumes', async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('done-keep-playing').click();
    await expect(page.getByTestId('done-overlay')).toHaveCount(0);
  });

  await test.step('the tightened CSP runs the demo with zero violations', async () => {
    // /scummvm-host.html now answers under the plain app CSP (no
    // script-src-attr 'unsafe-inline'; the contextmenu guard is a JS listener
    // since the SEC-HOST-QUERY fix). The engine needs wasm-unsafe-eval, the
    // fetch mapping needs connect-src 'self', and none of it may trip: any
    // violation must fail here with the directive name, not look like a
    // broken game to a child.
    await page.waitForTimeout(3000); // a few more engine frames worth of fetches
    for (const frame of page.frames()) {
      if (!frame.url().startsWith(BASE)) continue;
      const violations = await frame.evaluate(() => {
        const w = window as unknown as { __cspViolations?: string[] };
        return Array.isArray(w.__cspViolations) ? w.__cspViolations : ['(recorder missing)'];
      });
      expect(violations, `CSP violations in ${frame.url().slice(0, 90)}`).toEqual([]);
    }
  });

  await test.step('Home goes back to the shelf and stops the game', async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('done-home').click();
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('iframe.runtime-scummvm')).toHaveCount(0);
  });

  await test.step('Keep going continues a slot, if this demo can save at all', async () => {
    // Home already saved: what came back is the fact that matters here. ADR 0004
    // recorded ScummVM's own menu refusing the demo ("This game does not support
    // saving from the menu"), and the demo has no Humongous save panel of its
    // own, so for the demo the honest outcome is "no generation" — asserted
    // below rather than skipped. docs/adr/0010 and screenshots 31..34 carry the
    // keep-going run, which needs a game that can save: the retail one.
    const slot = await newestGenerationSlot(page, RECIPE);
    if (slot === null) {
      test.info().annotations.push({
        type: 'issue',
        description: 'the Putt-Putt demo writes no save file, so keep-going has no slot to continue in CI',
      });
      await page.getByTestId(`shelf-tile-${RECIPE}`).click();
      await expect(page.getByTestId('play-screen')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('ready-keep-going')).toHaveCount(0); // straight into loading
      await page.getByTestId('play-home').click();
      // Home lands on the done overlay first (it is what saves), and the shelf is
      // one big button away.
      await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
      await page.getByTestId('done-home').click();
      await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
      return;
    }

    // A real restart: a new document, the same profile, the same IndexedDB.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId(`shelf-tile-${RECIPE}`).click({ timeout: 60_000 });
    await expect(page.getByTestId('get-ready')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('ready-keep-going').click();
    await expect(page.getByTestId('play-home')).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
    const frame = await page.waitForSelector('iframe.runtime-scummvm');
    const src = (await frame.getAttribute('src')) ?? '';
    // The generation is the durable answer (it names the slot to continue); whether
    // the launch also *tells the engine* that slot is AUTO_RESUME_ON_KEEP_GOING's
    // job, and it is off: docs/adr/0010 measured a Humongous game answering a
    // start-up load with its own "Saveload Error" box. Read straight from the
    // source so this assertion cannot drift away from the flag.
    const autoResume = /AUTO_RESUME_ON_KEEP_GOING = (true|false)/.exec(
      readFileSync('src/runtime/scummvm.ts', 'utf8'),
)?.[1] === 'true';
    expect(src, 'the restore was handed to the host page').toContain('restore=1');
    expect(src.includes(`resumeSlot=${slot}`), 'the slot is passed to the engine exactly when the flag says so').toBe(autoResume);
  });
});

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

async function setUpParent(target: Page): Promise<void> {
  // The redirect to /setup is a client-side decision after the first paint, and
  // the PWA reloads the page once when its worker takes over — so this is a loop
  // that stops when the grown-ups area is really there.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await target.goto(`${BASE}/`);
    if (await target.getByTestId('setup-screen').isVisible().catch(() => false)) {
      await target.getByTestId('setup-start').click();
      await target.getByTestId('setup-password').fill(PASSWORD);
      await target.getByTestId('setup-password2').fill(PASSWORD);
      await target.getByTestId('setup-submit').click();
      // Setup goes straight to /admin/add with the session unlocked.
      try {
        await expect(target.getByTestId('admin-screen')).toBeVisible({ timeout: 30_000 });
        return;
      } catch {
        /* the worker's first reload can land us back at the shelf: loop */
      }
    }
    if (await gotoAdmin(target, '/admin/diagnostics')) return;
  }
  throw new Error('the grown-ups area never came up');
}

/** Go to a grown-ups page, unlocking again if the 15 minute window ran out. */
async function gotoAdmin(target: Page, path: string): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await target.goto(BASE + path).catch(() => undefined);
    if (await target.getByTestId('admin-login').isVisible().catch(() => false)) {
      // The fill/press can be cut short by the worker's first reload; the loop
      // around this function notices and starts over.
      await target
        .getByTestId('login-password')
        .press('ControlOrMeta+a')
        .catch(() => undefined);
      await target.getByTestId('login-password').fill(PASSWORD).catch(() => undefined);
      await target.getByTestId('login-submit').click().catch(() => undefined);
    }
    try {
      await expect(target.getByTestId('admin-screen')).toBeVisible({ timeout: 15_000 });
      return true;
    } catch {
      /* the service worker's first reload can land here: try again */
    }
  }
  return false;
}

async function installDemo(target: Page): Promise<void> {
  // The demo is a `testOnly` recipe (handoff note 1): Add games hides it, so the
  // card lives on Diagnostics › Test games under the same `add-recommended-*` ids.
  if (!(await gotoAdmin(target, '/admin/diagnostics'))) throw new Error('no grown-ups area to install from');
  const card = target.getByTestId(`add-recommended-${RECIPE}`);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.getByTestId(`add-recommended-install-${RECIPE}`).click();
  await expect(target).toHaveURL(new RegExp(`/admin/install/${RECIPE}`), { timeout: 30_000 });
  await expect(target.getByTestId('install-error')).toHaveCount(0);
  await expect(target.getByTestId('install-done')).toBeVisible({ timeout: INSTALL_TIMEOUT_MS });
}

/**
 * Tick the "show to kids" switch. The checkbox is React controlled and the
 * change goes through Dexie + a live query, so a click only shows up a moment
 * later — Playwright's own `setChecked` gives up on that, hence the loop.
 */
async function approve(target: Page): Promise<void> {
  await checkSwitch(target.getByTestId('install-approved'));
  if (!(await gotoAdmin(target, '/admin/library'))) throw new Error('no grown-ups area to approve in');
  await expect(target.getByTestId(`library-row-${RECIPE}`)).toBeVisible({ timeout: 20_000 });
  await checkSwitch(target.getByTestId(`library-approve-${RECIPE}`));
  await target.goto(`${BASE}/`);
  await expect(target.getByTestId(`shelf-tile-${RECIPE}`)).toBeVisible({ timeout: 30_000 });
}

async function checkSwitch(box: ReturnType<Page['getByTestId']>): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await box.isChecked().catch(() => false)) return;
    await box.click({ timeout: 10_000, force: true }).catch(() => undefined);
    // A beat for Dexie plus the live query, which is what re-renders the switch.
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw new Error('the "show to kids" switch never came on');
}

async function playFromShelf(target: Page): Promise<void> {
  await target.getByTestId(`shelf-tile-${RECIPE}`).click();
  await expect(target).toHaveURL(new RegExp(`/play/${RECIPE}`));
  // The very first visit needs one reload for the worker to take control.
  await expect(target.getByTestId('play-screen')).toBeVisible({ timeout: 60_000 });
}

// ---------------------------------------------------------------------------
// the newest generation's slot, read out of OPFS the way the runtime reads it
// ---------------------------------------------------------------------------

/**
 * `slot` of the newest "SCSV" generation of one game, or null when the child has
 * no save. Read straight from OPFS (`saves/<gameId>/<createdAt>.bin`), because
 * the whole point of the assertion is what the *stored generation* says.
 */
async function newestGenerationSlot(target: Page, gameId: string): Promise<number | null> {
  return await target.evaluate(async (id) => {
    const root = await navigator.storage.getDirectory();
    let saves;
    try {
      saves = await root.getDirectoryHandle('saves');
    } catch {
      return null;
    }
    let game;
    try {
      game = await saves.getDirectoryHandle(id);
    } catch {
      return null;
    }
    let newest: { name: number; bytes: Uint8Array } | null = null;
    for await (const [name, handle] of (game as FileSystemDirectoryHandle & {
      entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    }).entries()) {
      if (!name.endsWith('.bin') || handle.kind !== 'file') continue;
      const file = await (handle as FileSystemFileHandle).getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      const created = Number(name.slice(0, -4));
      if (newest === null || created > newest.name) newest = { name: created, bytes };
    }
    if (newest === null || newest.bytes.byteLength < 8) return null;
    const head = new TextDecoder().decode(newest.bytes.subarray(0, 4));
    if (head !== 'SCSV') return null;
    const view = new DataView(newest.bytes.buffer, newest.bytes.byteOffset, newest.bytes.byteLength);
    const length = view.getUint32(4, false);
    if (8 + length > newest.bytes.byteLength) return null;
    try {
      const manifest = JSON.parse(new TextDecoder().decode(newest.bytes.subarray(8, 8 + length))) as { slot?: number };
      return typeof manifest.slot === 'number' ? manifest.slot : null;
    } catch {
      return null;
    }
  }, gameId);
}

// ---------------------------------------------------------------------------
// pixel comparison, in the page
// ---------------------------------------------------------------------------

/** Fraction of pixels that differ between two PNG screenshots. */
async function pixelChange(target: Page, pngA: Buffer, pngB: Buffer): Promise<number> {
  return await target.evaluate(
    async ([a, b]) => {
      const image = async (base64: string): Promise<ImageData> => {
        const response = await fetch(`data:image/png;base64,${base64}`);
        const bitmap = await createImageBitmap(await response.blob());
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d');
        if (context === null) throw new Error('no 2d canvas');
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [first, second] = [await image(a), await image(b)];
      if (first.width !== second.width || first.height !== second.height) return -1;
      let changed = 0;
      for (let i = 0; i < first.data.length; i += 4) {
        const delta =
          Math.abs(first.data[i]! - second.data[i]!) +
          Math.abs(first.data[i + 1]! - second.data[i + 1]!) +
          Math.abs(first.data[i + 2]! - second.data[i + 2]!);
        if (delta > 24) changed += 1;
      }
      return changed / (first.data.length / 4);
    },
    [pngA.toString('base64'), pngB.toString('base64')],
  );
}
