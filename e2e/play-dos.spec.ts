/**
 * e2e: install the Counter Test fixture and actually play it.
 *
 * The pipeline under test: parent password → Add games → Install (the zip comes
 * from our own origin at /fixtures/dos-counter.zip, is sha1-verified, and is
 * packed into a .jsdos bundle by src/runtime/jsdos-builder.ts) → approve →
 * shelf tile → play → keyboard into the guest → Home (which saves) → shelf →
 * "Keep going" → the *same* screen.
 *
 * Two things about this spec are deliberate:
 *
 *  * It drives its own **persistent context on disk** (`profiles/play-dos`,
 *    gitignored) instead of the `page` fixture. Playwright's throwaway profile
 *    lives under $TMPDIR, and on this machine /tmp is a tmpfs whose cache quota
 *    rejects the 34 MB ScummVM wasm in the precache — `Cache.put()` fails, the
 *    install event rejects and the worker never controls the page, so js-dos
 *    has no /opfs/ URL to load from. A profile on real disk is also what the
 *    product gets on a living-room machine, and it lets the test reopen the
 *    browser if we ever want the full restart proof.
 *  * Assertions are pixel-based: "a canvas exists" is not "the game ran".
 *    fixtures/dos-counter/ paints its counter as five block digits and tints
 *    the background with `counter & 15`, so the screenshot of the game area
 *    *is* the state. Screenshots are decoded in the page (createImageBitmap +
 *    OffscreenCanvas) and reduced to an 8×8 grid of mean colours — comparing
 *    raw PNG bytes would flag encoder noise, comparing a coarse grid does not.
 *    Because the tint comes from the counter, one extra keypress moves the grid
 *    a long way (the whole background changes colour), so every comparison here
 *    says which two pictures it is comparing and what the numbers were.
 *
 * The keyboard half is the child-facing part: the counter must answer **without
 * anybody clicking the picture** — when the game first comes up, right after
 * "Keep playing", and after the window comes back from wherever the child went.
 * (`research/ci-test-game.md` measured that keys did nothing until the canvas was
 * clicked, which is the bug.) Each of those three is checked twice: `document
 * .activeElement` is the canvas, and a space with no click moves the picture.
 *
 * Escape is checked too: it must open the menu rather than reach the guest
 * (PlayScreen listens on window in the capture phase, js-dos in the bubble
 * phase), because the fixture quits the moment the guest sees an ESC.
 *
 * The second test is the mouse (`docs/adr/0014-jsdos-mouse.md`). It installs the
 * other fixture — `public/fixtures/dos-mouse.zip`, our own `fixtures/dos-mouse/`
 * program, through the *local file* route so no curated recipe is needed — and
 * clicks three known points. `MOUSE.COM` paints a red block where the guest's
 * own `INT 33h/05h` says the press happened, so the test reads the guest's
 * picture and measures where the click actually landed: "a `wc-mouse-move` went
 * out" is not "the guest can see the pointer". It also has to answer the child
 * half: the tap has to work on the **first try** (the black-canvas-on-"Keep
 * going" bug), and the round Home button must still be the way out.
 */
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

// One browser, one profile, one worker: this file owns a module-level persistent
// context (see the header), and two tests sharing `profiles/play-dos` across two
// workers deadlocks the profile — the second launch steals the first, installs
// report `error`, and both tests fail while nothing is wrong with the app.
test.describe.configure({ mode: 'serial' });
import { mkdirSync, rmSync } from 'node:fs';
import { readLogRows, SHOT_TIMEOUT_MS } from './helpers';
import { join } from 'node:path';

const PASSWORD = 'sunflower-lantern';
const GAME = 'dos-counter';
const MOUSE_GAME = 'local-mouse-fixture';
const MOUSE_FIXTURE_ZIP = join(process.cwd(), 'public', 'fixtures', 'dos-mouse.zip');
const PROFILE = join(process.cwd(), 'profiles', 'play-dos');
/** A second session that paints inside this is just a normal boot; over it, the app owes an explanation. */
const SLOW_BOOT_OK_MS = 5_000;


/** The same software-GL arguments every other spec uses (`e2e/helpers.ts`). */
const CHROMIUM_ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'];
const BASE = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:4173';

type Grid = number[]; // 8×8×3 mean colours

let context: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: CHROMIUM_ARGS,
  });
  page = context.pages()[0] ?? (await context.newPage());
});

test.afterAll(async () => {
  await context?.close();
});

test('play a DOS game end to end: install, play, save, keep going', async () => {
  // A first install downloads, packs and then boots a real emulator.
  test.setTimeout(420_000);
  const trace: string[] = [];
  page.on('console', (message) => trace.push(`[${message.type()}] ${message.text()}`));
  page.on('pageerror', (error) => trace.push(`[pageerror] ${error.message}`));

  await setUpParentPassword(page);
  await installRecommendedGame(page, GAME, 'Counter Test');
  await approveOnShelf(page, GAME);

  // ---------------------------------------------------------------- play one
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });
  await expect(page.locator('.child-stage canvas').first()).toBeVisible();
  // The focus half of the proof, taken before any pixel waiting: a tap inside
  // waitPainted would otherwise put the focus on the canvas itself.
  await expect
    .poll(() => focusTarget(page), { timeout: 6_000, message: 'after the loading screen, the game canvas has the keyboard' })
    .toBe('canvas');

  // Wait for the guest's own picture rather than sleeping: `play-home` means the
  // emulator is up, not that a frame arrived (see waitPainted).
  const before = (await waitPainted(page, 'session 1, fresh game')).grid;
  await attach(page, '01-fresh-game.png');

  // The child's first key after the loading screen, with no click anywhere:
  // PlayScreen hands the keyboard to the game when the session starts.
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  const afterOne = await gameGrid(page);
  await attach(page, '02-first-space-without-a-click.png');
  expect(
    gridDistance(before, afterOne),
    `the first space (no click, no tap) reached the guest: grid moved ${gridDistance(before, afterOne).toFixed(1)} from the fresh screen`,
  ).toBeGreaterThan(12);

  for (let press = 0; press < 2; press += 1) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(800);
  }
  const afterThree = await gameGrid(page);
  await attach(page, '03-after-three-spaces.png');
  expect(gridDistance(before, afterThree), 'three spaces changed the screen').toBeGreaterThan(12);

  // Escape opens the menu instead of quitting the guest program.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 5_000 });
  await attach(page, '04-escape-opened-the-menu.png');
  await page.getByTestId('done-keep-playing').click();
  await page.waitForTimeout(600);
  await expect
    .poll(() => focusTarget(page), { timeout: 6_000, message: '"Keep playing" hands the keyboard back to the game canvas' })
    .toBe('canvas');

  // …and the key pressed right after "Keep playing", with no click on the
  // picture: the overlay's button had the focus, the game must take it back.
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  const afterResume = await gameGrid(page);
  await attach(page, '05-space-after-keep-playing.png');
  expect(
    gridDistance(afterThree, afterResume),
    `space after "Keep playing" reached the guest without a click: grid moved ${gridDistance(afterThree, afterResume).toFixed(1)}`,
  ).toBeGreaterThan(12);

  // The child tabs away and comes straight back: the keyboard left the game with
  // the window, and PlayScreen gives it back on the window's own focus event.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  expect(await focusTarget(page), 'the game let go of the keyboard with the window').not.toBe('canvas');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await expect
    .poll(() => focusTarget(page), { timeout: 6_000, message: 'a window that comes back gives the keys to the game' })
    .toBe('canvas');
  await page.keyboard.press('Space');
  await page.waitForTimeout(800);
  const afterWindowFocus = await gameGrid(page);
  await attach(page, '06-space-after-the-window-came-back.png');
  expect(
    gridDistance(afterResume, afterWindowFocus),
    `the next space landed too, no click: grid moved ${gridDistance(afterResume, afterWindowFocus).toFixed(1)}`,
  ).toBeGreaterThan(12);

  // ------------------------------------------------------------- Home saves
  await page.getByTestId('play-home').click();
  await expect(page.getByTestId('done-home')).toBeVisible();
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible();

  // ------------------------------------------------------------- keep going
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await expect(page.getByTestId('get-ready')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('ready-keep-going').click();
  await expect(page.getByTestId('play-home')).toBeVisible({ timeout: 240_000 });

  // The last thing the child saw is the comparison, whatever the counter had
  // reached by now (five spaces: the ones after "Keep playing" and after the
  // window came back count too).
  const restored = await paintedAfterLaunch(page, trace, GAME, 'session 2, after "Keep going"');
  // The second session must paint on its own: js-dos 8.5.4 only resumes its
  // AudioContext (and with it the emulation loop) on the next document input, so
  // without the wake in src/runtime/jsdos.ts a child who taps "Keep going" stares
  // at a black canvas. `waitPainted` no longer taps anything, so this number is
  // the honest one.
  // The second session must paint with no input from us: no tap, no click, no second
  // attempt by the test. `paintedAfterKeepGoing` allows for the app's own one relaunch
  // (docs/adr/0028) and demands its log rows when it used it.
  expect(
    restored.ms,
    `"Keep going" put a picture on the screen with no input at all (took ${restored.ms} ms;`
      + `${restored.appRelaunched ? ' the app relaunched the wedged session and said so in the log' : ' no relaunch needed'})`,
  ).toBeLessThan(60_000);
  await attach(page, '07-keep-going.png');
  expect(
    gridDistance(restored.grid, afterWindowFocus),
    `after "Keep going" the counter still shows the same number (restored vs last seen: ${gridDistance(restored.grid, afterWindowFocus).toFixed(1)}, vs the fresh screen: ${gridDistance(restored.grid, before).toFixed(1)})`,
  ).toBeLessThan(9);
  expect(
    gridDistance(restored.grid, before),
    'and it is still the changed screen, not a fresh one',
  ).toBeGreaterThan(12);

  await page.getByTestId('play-home').click();
  await page.getByTestId('done-home').click();
  await expect(page.getByTestId('child-home')).toBeVisible();

  await attach(page, '08-back-on-shelf.png');
  const errors = trace.filter((line) => line.startsWith('[error]') || line.startsWith('[pageerror]'));
  expect(errors, `page errors during play: ${errors.join(' | ')}`).toHaveLength(0);
});

test('the mouse reaches the guest: three taps, three painted blocks', async () => {
  test.setTimeout(420_000);
  // Its own browser profile: the counter test above leaves a game, a save and a
  // service-worker cache behind, and a mouse test that inherits them proves less
  // than one that installs its fixture from scratch.
  const mouseProfile = join(process.cwd(), 'profiles', 'play-dos-mouse');
  rmSync(mouseProfile, { recursive: true, force: true });
  mkdirSync(mouseProfile, { recursive: true });
  const mouseContext = await chromium.launchPersistentContext(mouseProfile, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: CHROMIUM_ARGS,
  });
  const mp = mouseContext.pages()[0] ?? (await mouseContext.newPage());
  const trace: string[] = [];
  // Which element really receives the tap? When a click does not reach the guest
  // this is the whole answer, so record it from the very first event.
  await mp.addInitScript(() => {
    (window as unknown as { __ev: string[] }).__ev = [];
    for (const type of ['pointerdown', 'pointerup']) {
      document.addEventListener(
        type,
        (event0) => {
          const event = event0 as PointerEvent;
          const store = (window as unknown as { __ev: string[] }).__ev;
          const target = event.target as Element | null;
          if (store.length < 40) {
            store.push(
              `${type} ${target?.tagName ?? '?'}.${target?.className || ''} ` +
                `@${Math.round(event.clientX)},${Math.round(event.clientY)}`,
            );
          }
        },
        true,
      );
    }
  });
  try {

  mp.on('console', (message) => trace.push(`[${message.type()}] ${message.text()}`));
  mp.on('pageerror', (error) => trace.push(`[pageerror] ${error.message}`));

  // This test runs on its own too (`-g "mouse"`), so it cannot assume the other
  // test left an unlocked admin behind.
  await ensureParentPassword(mp);

  // Recipe-free: the same pipeline, driven through "From this computer". The zip is
  // our own fixture (`fixtures/dos-mouse/`), so this install needs no network and
  // no curated recipe (`MOUSE.COM` is the start command, one file on C:).
  await mp.goto(`${BASE}/admin/add`);
  await mp.getByTestId('add-tab-local').click();
  await mp.getByTestId('add-local-file').setInputFiles(MOUSE_FIXTURE_ZIP);
  await mp.getByTestId('add-local-name').fill('Mouse Fixture');
  await mp.getByTestId('add-local-start').fill('MOUSE.COM');
  await mp.getByTestId('add-local-install').click();
  await mp.waitForURL(`**/admin/install/${MOUSE_GAME}`, { timeout: 30_000 });
  // 240 s, not 120: this test owns its own profile, so on the first run after a build its
  // service worker is pulling ~80 MB of engine while three other workers pull the same
  // from one freshly started preview server. Two full-suite timeouts (03:36, 04:38) both
  // landed on `green1`/`final3` of a chain — the cold start — with no failing assertion
  // anywhere, and the install row was `downloading` the whole way. A budget has to fit the
  // coldest start the test actually gets; what it proves (three taps, three painted blocks
  // at measured guest coordinates) is untouched.
  await waitInstallDone(mp, 'Mouse Fixture', 240_000);
  await switchOn(mp, 'install-approved');
  await approveOnShelf(mp, MOUSE_GAME);

  await mp.getByTestId(`shelf-tile-${MOUSE_GAME}`).click();
  await expect(mp.getByTestId('play-home')).toBeVisible({ timeout: 120_000 });
  // The fixture's own first picture, with the app's single relaunch allowed and demanded
  // in the log (docs/adr/0028) — the same rule the "Keep going" half of this file applies,
  // for the same reason: a session that needs it is the app's problem, not the test's.
  const painted = await paintedAfterLaunch(mp, trace, MOUSE_GAME, 'mouse fixture, first picture');
  expect(
    painted.ms,
    `the fixture painted within 5 s of the tap${
      painted.appRelaunched
        ? ` — allowed up to 5 s + ${APP_RELAUNCH_GRACE_MS} ms because the app relaunched a wedged session and said so twice in the log`
        : ''
    }`,
  ).toBeLessThan(5_000 + (painted.appRelaunched ? APP_RELAUNCH_GRACE_MS : 0));

  const start = await guestPicture(mp);
  expect(start.driver, 'the guest mouse driver answered INT 33h/00h (green box)').toBe(true);
  expect(start.ticks, 'nothing was clicked yet').toBe(0);
  expect(start.blocks, 'nothing was painted yet').toHaveLength(0);
  await attach(mp, '20-mouse-fixture-ready.png');

  // The control: with no input at all the guest picture does not move.
  await mp.waitForTimeout(1_200);
  const idle = await guestPicture(mp);
  expect(
    Math.abs(idle.mean - start.mean),
    `idle control: mean moved ${Math.abs(idle.mean - start.mean).toFixed(2)} with no input`,
  ).toBeLessThan(1.5);

  // Three taps at three known guest points. MOUSE.COM paints a 20x20 block where
  // INT 33h/05h says the press happened, so the block *is* the coordinate the
  // guest received — measured against the picture, not against the DOM.
  // Inside the picture's centre band: the round Home button lives in the top-left
  // corner over the stage (38 % of its width), and a tap on *it* must not reach
  // the guest — that is asserted separately below.
  const POINTS: Array<[number, number]> = [[160, 100], [224, 70], [112, 130]];
  for (const [index, [gx, gy]] of POINTS.entries()) {
    const at = await guestPointOnPage(mp, gx, gy);
    await mp.mouse.move(at.x, at.y);
    await mp.waitForTimeout(90);
    await mp.mouse.down();
    await mp.waitForTimeout(90);
    await mp.mouse.up();
    await mp.waitForTimeout(450);
    const after = await guestPicture(mp);
    const seen = await mp.evaluate(() => (window as unknown as { __ev?: string[] }).__ev ?? []);
    expect(
      after.ticks,
      `the guest counted ${index + 1} press${index === 0 ? '' : 'es'}; the mp saw ${seen.join(' | ') || 'no pointer events at all'}`,
    ).toBe(index + 1);
    const expected = { x: gx / 320, y: gy / 200 };
    const hit = after.blocks
      .map((block) => ({ block, d: Math.hypot(block.x - expected.x, block.y - expected.y) }))
      .sort((a, b) => a.d - b.d)[0];
    expect(hit, `a painted block appeared near guest pixel (${gx}, ${gy})`).toBeDefined();
    const landed = { x: Number((hit.block.x * 320).toFixed(1)), y: Number((hit.block.y * 200).toFixed(1)) };
    expect(
      hit.d,
      `block for tap ${index + 1} landed at guest pixel ${landed.x},${landed.y} — ${(hit.d * 320).toFixed(1)} px from the aimed (${gx}, ${gy})`,
    ).toBeLessThan(0.05); // 5 % of the picture width; DOSBox quantises rows to 8 px
    await attach(mp, `21-mouse-tap-${index + 1}-at-${gx}-${gy}.png`);
  }

  // The child's way out still works, and the tap on it stays out of the guest:
  // the Home button is not part of the emulator's host element.
  await mp.getByTestId('play-home').click();
  await expect(mp.getByTestId('done-home')).toBeVisible({ timeout: 5_000 });
  await mp.getByTestId('done-keep-playing').click();
  await mp.waitForTimeout(600);
  const afterHome = await guestPicture(mp);
  expect(
    afterHome.ticks,
    `tapping Home did not reach the guest (still ${afterHome.ticks} presses, not ${afterHome.ticks + 1})`,
  ).toBe(3);
  await attach(mp, '22-after-home-tap.png');

  await mp.getByTestId('play-home').click();
  await expect(mp.getByTestId('done-home')).toBeVisible();
  await mp.getByTestId('done-home').click();
  await expect(mp.getByTestId('child-home')).toBeVisible();

  // Page *exceptions* must be gone. A resource 503 is excluded on purpose: the
  // local-install route asks the relay for a cover for a game that has no
  // Archive.org identifier and `server/serve.mjs` answers 503 — the installer
  // ignores that (a missing tile picture must never fail an install), Chrome
  // still logs it, and it is not what this test is about.
  const errors = trace.filter(
    (line) => (line.startsWith('[error]') || line.startsWith('[pageerror]')) && !line.includes('Failed to load resource'),
  );
  expect(errors, `mp errors during play: ${errors.join(' | ')}`).toHaveLength(0);
  } finally {
    await mouseContext.close();
  }
});

// ---------------------------------------------------------------------------
// steps
// ---------------------------------------------------------------------------

/**
 * Wait for an install to finish: the redesign moved the done answer out of
 * `install-state` (now only in the in-progress card's Details box, removed when the
 * job ends) into the `install-done` card, so text on `install-state` waits for a node
 * that never comes back. See `e2e/helpers.ts waitInstallDone` for the measurement.
 */
async function waitInstallDone(target: Page, title: string | RegExp, timeoutMs: number): Promise<void> {
  await expect(target.getByTestId('install-done'), 'the install finished (the done card is up)').toBeVisible({ timeout: timeoutMs });
  await expect(target.getByTestId('install-shelf-line')).toContainText(title);
}

/** Idempotent version of `setUpParentPassword`: set it, or carry on if it is set. */
async function ensureParentPassword(target: Page): Promise<void> {
  await target.goto(`${BASE}/`);
  await target.waitForTimeout(800);
  if (!target.url().endsWith('/setup')) return;
  await setUpParentPassword(target);
}

/** First visit lands on /setup; a password there also unlocks the admin. */
async function setUpParentPassword(target: Page): Promise<void> {
  await target.goto(BASE + '/');
  await target.waitForURL('**/setup');
  if (await target.getByTestId('setup-start').isVisible().catch(() => false)) {
    await target.getByTestId('setup-start').click();
  }
  await target.getByTestId('setup-password').fill(PASSWORD);
  await target.getByTestId('setup-password2').fill(PASSWORD);
  await target.getByTestId('setup-submit').click();
  // Setup lands on a grown-ups page; which one is the setup screen's business,
  // so the wait is for "any admin page", not for Add games by name.
  await target.waitForURL(/\/admin\//, { timeout: 30_000 });
}

/**
 * Install one of the two test fixtures. They are `testOnly` recipes (handoff note
 * 1), so Add games does not list them: the card lives on Diagnostics › Test games
 * under the same `add-recommended-<id>` / `add-recommended-install-<id>` ids.
 */
async function installRecommendedGame(target: Page, recipeId: string, title: string): Promise<void> {
  await target.goto(`${BASE}/admin/diagnostics`);
  const card = target.getByTestId(`add-recommended-${recipeId}`);
  await expect(card).toBeVisible();
  await expect(card).toContainText(title);
  await target.getByTestId(`add-recommended-install-${recipeId}`).click();
  await target.waitForURL(`**/admin/install/${recipeId}`, { timeout: 30_000 });
  await waitInstallDone(target, title, 180_000);
  await switchOn(target, 'install-approved');
}

async function approveOnShelf(target: Page, gameId: string): Promise<void> {
  await target.goto(`${BASE}/admin/library`);
  await expect(target.getByTestId(`library-row-${gameId}`)).toBeVisible({ timeout: 30_000 });
  await switchOn(target, `library-approve-${gameId}`);
  await target.goto(`${BASE}/`);
  await expect(target.getByTestId(`shelf-tile-${gameId}`)).toBeVisible({ timeout: 30_000 });
}

/**
 * Both approval switches are controlled inputs backed by a Dexie live query, so
 * the DOM only follows after the round-trip; `check()` insists the state flips
 * inside the click and gives up.
 */
async function switchOn(target: Page, testId: string): Promise<void> {
  const box = target.getByTestId(testId);
  await expect(box).toBeVisible();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await box.isChecked()) return;
    await box.click();
    await expect(box).toBeChecked({ timeout: 5_000 }).catch(() => undefined);
  }
  expect(await box.isChecked(), `${testId} never turned on`).toBe(true);
}

// ---------------------------------------------------------------------------
// pixels
// ---------------------------------------------------------------------------

/** Mean brightness above which the guest is on screen (a blank canvas is 0). */
const PAINT_MEAN = 8;

/**
 * Wait for the guest to paint, then hand back a settled picture.
 *
 * `play-home` appears at ci-ready — the emulator is up — and that is not "the
 * first frame arrived": this test measured a **black canvas 2.5 s** after
 * "Keep going" while the fresh game had painted inside the same 2.5 s, which is
 * what made the restore assertion look broken when nothing was wrong with the
 * restore. A fixed sleep is a coin toss on a living-room machine as well, so
 * poll the pixels: bright, and still bright a moment later (so what is compared
 * is the guest's own screen, not a mode switch caught half way through).
 */
async function waitPainted(target: Page, label: string, timeoutMs = 120_000): Promise<Painted> {
  const startedAt = Date.now();
  let grid: Grid = [0, 0, 0];
  for (;;) {
    grid = (await pollGrid(target)) ?? grid;
    if (mean(grid) > PAINT_MEAN) {
      await target.waitForTimeout(700);
      const settled = (await pollGrid(target)) ?? grid;
      if (mean(settled) > PAINT_MEAN) {
        const ms = Date.now() - startedAt;
        console.log(`  · ${label}: painted in ${ms} ms, mean ${mean(settled).toFixed(1)}`);
        return { grid: settled, ms };
      }
    }
    if (Date.now() - startedAt > timeoutMs) {
      // No tap-based recovery here any more: it used to tap the canvas after 3 s of
      // black, which is exactly what hid the "Keep going" black screen this file
      // now asserts against (ADR 0014).
      throw new Error(`${label}: the game never painted a picture (waited ${timeoutMs} ms, last mean ${mean(grid).toFixed(1)})`);
    }
    await target.waitForTimeout(500);
  }
}

/** A settled picture and how long the guest took to show it, unaided. */
interface Painted {
  grid: Grid;
  ms: number;
}

/**
 * Session two's picture — and if the app had to earn it, the proof that the app did.
 *
 * The failure this spec kept hitting (`docs/adr/0028`): the second session comes up
 * black (`last mean 0.0`) while js-dos sits on a lit emulator buffer. The fix is in
 * the app (`src/runtime/jsdos.ts` + `src/child/PlayScreen.tsx`): the wake loop stops
 * believing the buffer, and PlayScreen relaunches the wedged session once, out loud,
 * in two log rows. The budget below covers that recovery (a wedge is called at 15 s,
 * the relaunch boots in ~2 s), and when the picture takes longer than a healthy boot
 * this function demands the two rows — so what is asserted is that *the app* put a
 * picture on the screen, not that the test asked twice.
 */
/** The app's own wedge detection (15 s) plus the boot it starts after it. */
const APP_RELAUNCH_GRACE_MS = 35_000;

/** Session two's picture, and the proof of how the app got there (see `paintedAfterLaunch`). */
async function paintedAfterLaunch(
  target: Page,
  trace: string[],
  gameId: string,
  label: string,
  budgetMs = 150_000,
): Promise<Painted & { appRelaunched: boolean }> {
  let painted: Painted;
  try {
    painted = await waitPainted(target, label, budgetMs);
  } catch (error) {
    // If the child is looking at the Trouble screen, say so: the app gave up in the open,
    // which is a different (and much less bad) finding than a silent black stage.
    const trouble = await target.getByTestId('trouble-screen').isVisible().catch(() => false);
    const onScreen = await target
      .evaluate(() => [...document.querySelectorAll('[data-testid]')].map((n) => n.getAttribute('data-testid')).join(','))
      .catch(() => '(no document)');
    throw new Error(
      `${(error as Error).message}\ncanvases: ${await describeCanvases(target)}`
        + `\nchild is on the Trouble screen: ${trouble ? 'YES (the app admitted the failure; the relaunch it already spent did not help)' : 'no'}`
        + `\nscreen test ids: ${onScreen.slice(0, 400)}`
        + `\n--- page console (last 60) ---\n${trace.slice(-60).join('\n')}`,
      { cause: error },
    );
  }
  if (painted.ms <= SLOW_BOOT_OK_MS) return { ...painted, appRelaunched: false };
  // Slower than a healthy boot: the only allowed reason is the app's own recovery.
  const rows = await readLogRows(target, gameId);
  const wedged = rows.find((row) => row.message.includes('the screen stayed black'));
  const relaunched = rows.find((row) => row.message.includes('the app started it again'));
  test.info().annotations.push({
    type: 'app-recovery',
    description: `picture after ${painted.ms} ms; log rows: ${rows.slice(0, 4).map((r) => `${r.level} ${r.message}`).join(' | ')}`,
  });
  expect(
    wedged !== undefined && relaunched !== undefined,
    `${label}: the picture took ${painted.ms} ms (a healthy boot is under ${SLOW_BOOT_OK_MS}) and the app did not say why — `
      + `expected the runtime's wedged-canvas row and PlayScreen's relaunch row, saw: ${rows.map((r) => r.message).join(' | ') || '(no log rows)'}`,
  ).toBe(true);
  console.log(`  · ${label}: the app recovered a wedged session on its own (painted in ${painted.ms} ms, logged as a heads-up)`);
  return { ...painted, appRelaunched: true };
}

/** The canvases on screen, as the page sees them — the witness of a black session. */
async function describeCanvases(target: Page): Promise<string> {
  return await target
    .evaluate(() =>
      [...document.querySelectorAll('.child-stage canvas')]
        .map((c) => {
          const r = c.getBoundingClientRect();
          return `${(c as HTMLCanvasElement).width}x${(c as HTMLCanvasElement).height} @ ${r.width.toFixed(0)}x${r.height.toFixed(0)} vis=${getComputedStyle(c).visibility}`;
        })
        .join(', '),
    )
    .catch(() => '?');
}

/**
 * What has the keyboard: the tag name of `document.activeElement`.
 *
 * The pixel assertions prove a key reached the guest; this proves *why* it did,
 * which is the thing a future refactor of the overlay is likely to break.
 */
async function focusTarget(target: Page): Promise<string> {
  return await target.evaluate(() =>
    document.activeElement === null ? '(none)' : document.activeElement.tagName.toLowerCase(),
  );
}

/** Clip inside the letterbox and clear of the Home button. */
async function stageClip(target: Page) {
  const box = await target.locator('.child-stage').boundingBox();
  if (box === null) throw new Error('the game stage is not on screen');
  return {
    x: box.x + box.width * 0.16,
    y: box.y + box.height * 0.2,
    width: box.width * 0.68,
    height: box.height * 0.6,
  };
}

/**
 * The stage's picture, or null when the app is between sessions.
 *
 * `docs/adr/0028` put a second session inside this test's pixel wait: when the wake
 * loop calls a session wedged, PlayScreen stops it and starts a new one, and between
 * those two there is briefly no canvas at all. A screenshot request that lands there
 * dies on a closed target, so the wait asks first and shrugs when the answer is
 * "nothing on screen yet" — the next poll, a second later, is the app's new session.
 */
async function gameGrid(target: Page): Promise<Grid> {
  const grid = await pollGrid(target);
  // Strict on purpose: only `waitPainted` may treat "no canvas" as an answer, because
  // it is the one call that runs across the app's own relaunch (ADR 0028). Everywhere
  // else a canvas that is gone is a finding, not a black picture to compare against.
  if (grid === null) throw new Error('the game canvas is not on screen to measure');
  return grid;
}

/** `gameGrid`, but "no canvas on screen right now" is an answer rather than an error. */
async function pollGrid(target: Page): Promise<Grid | null> {
  const canvas = target.locator('.child-stage canvas').first();
  if (!(await canvas.isVisible().catch(() => false))) return null;
  const box = await canvas.boundingBox({ timeout: 4_000 }).catch(() => null);
  if (box === null) return null;
  const clip = await stageClip(target).catch(() => null);
  if (clip === null) return null;
  const shot = await target.screenshot({ clip, timeout: SHOT_TIMEOUT_MS }).catch(() => null);
  if (shot === null) return null;
  return await target.evaluate(pixelsGrid, toBase64(shot));
}

/** Runs in the page: PNG bytes → ImageBitmap → 8×8 grid of mean colours. */
async function pixelsGrid(b64: string): Promise<Grid> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const size = 8;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context in the page');
  context.drawImage(bitmap, 0, 0, size, size);
  const data = context.getImageData(0, 0, size, size).data;
  bitmap.close();
  return Array.from(data).filter((_, index) => index % 4 !== 3);
}


// ---------------------------------------------------------------------------
// the guest's own picture
// ---------------------------------------------------------------------------

/**
 * What the guest thinks happened, read out of a screenshot of the *canvas*
 * element (js-dos sizes that element to the picture, so its box is the guest
 * screen and every fraction below is a fraction of the 320x200 frame).
 */
interface Picture {
  driver: boolean;
  ticks: number;
  blocks: Array<{ x: number; y: number }>;
  mean: number;
}

async function guestPicture(target: Page): Promise<Picture> {
  // A *clip* screenshot, not `locator.screenshot()`: the child chrome animates,
  // and an element screenshot waits for the element to stop moving — which never
  // happens, so the test would die on its own timeout instead of on a finding.
  const box = await target.locator('.child-stage canvas').first().boundingBox({ timeout: SHOT_TIMEOUT_MS });
  if (box === null) throw new Error('the game canvas is not on screen');
  const shot = await target.screenshot({ clip: box, timeout: SHOT_TIMEOUT_MS });
  return await target.evaluate(scanPicture, toBase64(shot));
}

/** Guest pixel -> page pixel, for a click at a known point of the picture. */
async function guestPointOnPage(target: Page, gx: number, gy: number): Promise<{ x: number; y: number }> {
  const box = await target.locator('.child-stage canvas').first().boundingBox();
  if (box === null) throw new Error('the game canvas is not on screen');
  return { x: box.x + (gx / 320) * box.width, y: box.y + (gy / 200) * box.height };
}

/**
 * Runs in the page: PNG -> pixels -> {driver, ticks, blocks}.
 *
 * `ticks` counts the yellow marks along the bottom of the fixture's screen (one
 * per press the guest registered); `blocks` are the centroids of the red blobs, as
 * fractions of the picture. Colours are the mode 13h defaults: 12 = (255,0,0),
 * 14 = (255,255,0), 10 = (0,255,0), 1 = (0,0,170).
 */
async function scanPicture(b64: string): Promise<Picture> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('no 2d context in the page');
  context.drawImage(bitmap, 0, 0);
  const { width: w, height: h } = bitmap;
  const data = context.getImageData(0, 0, w, h).data;
  bitmap.close();
  const at = (x: number, y: number): number[] => {
    const i = (Math.floor(y) * w + Math.floor(x)) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  const red = (c: number[]): boolean => c[0]! > 180 && c[1]! < 130 && c[2]! < 130;
  const yellow = (c: number[]): boolean => c[0]! > 180 && c[1]! > 180 && c[2]! < 130;
  const green = (c: number[]): boolean => c[0]! < 140 && c[1]! > 180 && c[2]! < 140;

  let driver = false;
  for (let y = 0.11 * h; y < 0.16 * h; y += 1) {
    for (let x = 0.005 * w; x < 0.03 * w; x += 1) if (green(at(x, y))) driver = true;
  }

  // yellow ticks: the columns of the top strip that carry any, then run-lengths
  const columns: boolean[] = [];
  for (let x = 0; x < w; x += 1) {
    let hit = false;
    for (let y = Math.floor(0.89 * h); y < Math.floor(0.95 * h) && !hit; y += 1) hit = yellow(at(x, y));
    columns.push(hit);
  }
  let ticks = 0;
  let inside = false;
  for (const hit of columns) {
    if (hit && !inside) {
      ticks += 1;
      inside = true;
    } else if (!hit) inside = false;
  }

  // red blocks: connected components on a 4x4 grid, so a 20x20 blob is one cluster
  const cell = Math.max(2, Math.round(w / 80));
  const gw = Math.ceil(w / cell);
  const gh = Math.ceil(h / cell);
  const grid = new Uint8Array(gw * gh);
  for (let cy = 0; cy < gh; cy += 1) {
    for (let cx = 0; cx < gw; cx += 1) {
      let hits = 0;
      for (let y = 0; y < cell; y += 2) {
        for (let x = 0; x < cell; x += 2) {
          const px = cx * cell + x;
          const py = cy * cell + y;
          if (px >= w || py >= h) continue;
          if (red(at(px, py))) hits += 1;
        }
      }
      if (hits > (cell * cell) / 4 / 3) grid[cy * gw + cx] = 1;
    }
  }
  const blocks: Array<{ x: number; y: number }> = [];
  const seen = new Uint8Array(gw * gh);
  for (let i = 0; i < grid.length; i += 1) {
    if (!grid[i] || seen[i]) continue;
    const queue = [i];
    seen[i] = 1;
    let n = 0;
    let sx = 0;
    let sy = 0;
    while (queue.length > 0) {
      const k = queue.pop()!;
      n += 1;
      sx += k % gw;
      sy += Math.floor(k / gw);
      for (const d of [-1, 1]) {
        const j = k + d;
        if (d === 1 && j % gw === 0) continue;
        if (d === -1 && k % gw === 0) continue;
        if (grid[j] && !seen[j]) {
          seen[j] = 1;
          queue.push(j);
        }
      }
      for (const d of [-gw, gw]) {
        const j = k + d;
        if (j < 0 || j >= grid.length) continue;
        if (grid[j] && !seen[j]) {
          seen[j] = 1;
          queue.push(j);
        }
      }
    }
    if (n < 4) continue; // a stray pixel is not a block
    blocks.push({ x: sx / n / gw, y: sy / n / gh });
  }

  let sum = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 4 * 53) {
    sum += data[i]! + data[i + 1]! + data[i + 2]!;
    n += 3;
  }
  return { driver, ticks, blocks, mean: n > 0 ? sum / n : 0 };
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function mean(grid: Grid): number {
  return grid.reduce((sum, value) => sum + value, 0) / grid.length;
}

/** Mean absolute difference per sampled channel. */
function gridDistance(a: Grid, b: Grid): number {
  expect(a.length).toBe(b.length);
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += Math.abs(a[i]! - b[i]!);
  return total / a.length;
}

async function attach(target: Page, name: string): Promise<void> {
  // Full viewport, per the project rules.
  await test
    .info()
    .attach(name, { body: await target.screenshot({ timeout: SHOT_TIMEOUT_MS }), contentType: 'image/png' })
    .catch(() => undefined);
}
