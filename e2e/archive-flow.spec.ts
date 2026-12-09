/**
 * e2e @network: the headline walk.
 *
 *   search Archive.org → Install → approve → play → Home → close the browser
 *   → reopen the SAME profile with the network cut → Continue ("Keep going")
 *
 * Why this game is the fixture — licence, size, emulation hints, what its keys
 * do and how the intro behaves — is `research/ci-test-game.md`. Short version:
 * *Mice Men* (Soleau Software, item `msdos_MICEMEN_shareware`, a 104 KB zip that
 * says "distributed as Shareware" inside itself), it boots in seconds, and the
 * guest writes `C:\MICEMEN\MICEMEN.DFT` — so a byte-identical copy of that file
 * after a restart proves the child's game survived, rather than proving the
 * download shipped it.
 *
 * Steps 3–4 need Archive.org, hence `@network` in the title. The offline leg
 * blocks the network completely (Playwright's offline emulation stops localhost
 * too), so everything the app then serves must come from the service worker:
 * the shell from the precache, the bundle and the saves from OPFS via `/opfs/`.
 *
 * The browser is a **persistent context on disk** (under `test-results/`, a real
 * filesystem — tmpfs quotas reject the 34 MB of emulator wasm in the precache):
 * IndexedDB, OPFS and the workbox caches are what survive the restart, and only
 * a real user-data-dir keeps them across a closed browser process.
 */
/* eslint-disable no-empty-pattern -- Playwright needs a destructured first arg; this test uses no fixtures. */
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  BASE,
  approveGame,
  attachShot,
  bandDiff,
  collectPageErrors,
  fetchInPage,
  gameAreaTightPng,
  openProfile,
  readJsdosChanges,
  readOpfsFile,
  readSaveRows,
  resourceTransfers,
  setUpParentPassword,
  startTracing,
  stopTracing,
  switchOn,
  tapCanvas,
  unlockParent,
  waitInstallDone,
  waitOfflineReady,
  zipEntries,
  zipFileBase64,
  type BandDiff,
  type Profile,
} from './helpers';

async function attachShotBuffer(testInfo: TestInfo, name: string, body: Buffer): Promise<void> {
  const file = testInfo.outputPath(name);
  await writeFile(file, body);
  await testInfo.attach(name, { path: file, contentType: 'image/png' }).catch(() => undefined);
}

/** A ceiling on screenshots: `page.screenshot()` has none of its own and waits forever on
 *  a stalled software-GL frame (see `e2e/helpers.ts SHOT_TIMEOUT_MS`). */
const SHOT_MS = 30_000;
const IDENTIFIER = 'msdos_MICEMEN_shareware';
const QUERY = `${IDENTIFIER} AND "Mice Men"`;
/** `recipeIdForArchiveItem(IDENTIFIER)` — the gameId the app installs under. */
const GAME = 'ia-msdos-micemen-shareware';
/** The URL js-dos loads the bundle from and keys its saves on (ADR 0001). */
const BUNDLE_URL = `/opfs/games/${GAME}/bundle/game.jsdos`;
/** The file Mice Men writes itself; not part of the downloaded zip. */
const GUEST_FILE = 'c/MICEMEN/MICEMEN.DFT';

interface Turn {
  /** % of pixels that moved between two calm screenshots, no key in between. */
  idleDrift: number;
  /** % of pixels that moved after the arrow keys. */
  movedPct: number;
  /** Brightness of the picture after the move. */
  boardMean: number;
  /** How many of the 19 column bands the move repainted. 1 = one column slid. */
  hotBands: number;
  /** Which keys did it, or '' when nothing moved. */
  movedBy: string;
  /** How many rounds it took. */
  attempts: number;
  /** Per-column change of the move, left to right. */
  shares: number[];
  /** Screenshots of the last round, kept for the report when the move fails. */
  before: Buffer;
  atRest: Buffer;
  after: Buffer;
}

test.describe('Archive.org search → install → play → Home → Continue offline @network', () => {
  test.setTimeout(1_500_000); // the brief allows 10 minutes for the install alone

  let open: Profile[] = [];
  let measurements: string[] = [];
  let pageErrors: string[] = [];
  let marks: [string, number][] = [];
  const startedAt = Date.now();
  /** Elapsed seconds per marked step, as one line of the report. */
  function timings(): string[] {
    const out = marks.map(([label, at], i) => `${label} ${Math.round((at - (i === 0 ? startedAt : marks[i - 1]![1])) / 1000)}s`);
    marks = [];
    return out;
  }
  function mark(label: string): void {
    marks.push([label, Date.now()]);
  }

  /** Open the profile (or reopen the same one) and put a trace around it. */
  async function launch(options: { dir: string; offline?: boolean; blockExternal?: boolean }, fresh: boolean): Promise<Profile> {
    const opened = await openProfile(options, fresh);
    open.push(opened);
    pageErrors = collectPageErrors(opened.page);
    await startTracing(opened.context);
    return opened;
  }

  test.afterEach(async ({}, testInfo) => {
    const failed = testInfo.status !== testInfo.expectedStatus;
    if (marks.length > 0) measurements.push(`timings    ${timings().join('  ')}`);
    for (const [index, profile] of open.entries()) {
      if (failed) {
        const shot = await profile.page.screenshot({ timeout: SHOT_MS }).catch(() => null);
        if (shot !== null) {
          await testInfo.attach(`failed-screen-${index + 1}.png`, { body: shot, contentType: 'image/png' }).catch(() => undefined);
        }
      }
      await stopTracing(profile.context, testInfo, 'on-failure', `trace-session-${index + 2}.zip`).catch(() => undefined);
      await profile.close().catch(() => undefined);
    }
    // The browser profile is the most interesting artefact of a persistence test
    // and Playwright deletes the output directory before the next run, so ask for
    // it and it is copied somewhere gitignored instead.
    if (process.env.KEEP_PROFILES) {
      for (const [index, profile] of open.entries()) {
        const target = `profiles/archive-flow-${testInfo.workerIndex}-${index + 1}`;
        await mkdir('profiles', { recursive: true });
        await cp(profile.dir, target, { recursive: true }).catch(() => undefined);
      }
    }
    for (const line of measurements) console.log(`  · ${line}`);
    open = [];
    await testInfo
      .attach('measurements.txt', { body: Buffer.from(`${measurements.join('\n')}\n`), contentType: 'text/plain' })
      .catch(() => undefined);
    if (failed && pageErrors.length > 0) {
      testInfo.annotations.push({ type: 'page-errors', description: pageErrors.slice(0, 8).join(' | ').slice(0, 1_500) });
    }
  });

  test('search Archive.org, install, approve, play, Home, then Continue after a full restart with no network @network', async ({}, testInfo) => {
    open = [];
    measurements = [];
    marks = [];

    // ---------------------------------------------------------------- 1. open
    const profile = await launch({ dir: testInfo.outputPath('profile') }, true);
    const page = profile.page;

    // ------------------------------------------------- 2. first run → password
    await setUpParentPassword(page); // / → /setup → password → /admin/add
    await expect(page.getByTestId('admin-add')).toBeVisible();
    await attachShot(page, testInfo, '01-admin-add-games.png');

    // ------------------------------------------- 3. Search Archive.org → Install
    await page.getByTestId('add-tab-search').click();
    await page.getByTestId('add-search-input').fill(QUERY);
    await page.getByTestId('add-search-submit').click();
    const result = page.getByTestId(`add-search-result-${IDENTIFIER}`);
    await expect(result, `a search for ${QUERY} should list the item`).toBeVisible({ timeout: 60_000 });
    await expect(result).toContainText(/Mice Men/i);
    await attachShot(page, testInfo, '02-search-results.png');

    await result.click();
    const detail = page.getByTestId(`add-detail-${IDENTIFIER}`);
    await expect(detail).toBeVisible({ timeout: 60_000 });
    // The item carries Archive's own DOSBox hints, so no manual config is offered.
    await expect(detail).toContainText('Ready to install');
    await expect(page.getByTestId('add-not-ready')).toHaveCount(0);
    await attachShot(page, testInfo, '03-item-ready-to-install.png');

    mark('search');
    await page.getByTestId(`add-install-${IDENTIFIER}`).click();
    await page.waitForURL(`**/admin/install/${GAME}`, { timeout: 30_000 });

    // ------------------------------------------- 4. install progress → approve
    await waitInstallDone(page, /mice\s*men/i, 600_000); // the done card of *this* game
    mark('install');
    await attachShot(page, testInfo, '04-install-done.png');
    await switchOn(page, 'install-approved'); // "Show to kids", right on the done card
    await approveGame(page, GAME); // …and confirmed on the Library row

    // The offline leg is only honest if the worker controls this page and holds
    // the shell + emulator in its cache *now*, while a network can still fill it.
    await waitOfflineReady(page);

    // ------------------------------------------------------- 5. play it online
    await page.goto(`${BASE}/`);
    await expect(page.getByTestId(`shelf-tile-${GAME}`), 'the approved game is on the shelf').toBeVisible({
      timeout: 30_000,
    });
    await attachShot(page, testInfo, '05-shelf-with-game.png');
    await page.getByTestId(`shelf-tile-${GAME}`).click();
    await expect(page.getByTestId('play-home'), 'the runtime came up').toBeVisible({ timeout: 300_000 });
    await expect(page.locator('.child-stage canvas').first()).toBeVisible();
    await page.waitForTimeout(3_000);
    await tapCanvas(page); // the guest only listens while its canvas has focus

    const onlineBootPng = await gameAreaTightPng(page);
    const onlineBoot = bandDiff(onlineBootPng, onlineBootPng);
    await attachShot(page, testInfo, '06-game-boot-screen.png');
    expect(onlineBoot.mean, 'the game paints a picture, not a black box').toBeGreaterThan(20);

    mark('first frame');
    const turn = await playOneTurn(page, testInfo, 'online');
    await attachShot(page, testInfo, '07-game-after-keyboard.png');
    measurements.push(
      `online   boot ${onlineBoot.mean}  atRest ${turn.idleDrift}%  ${turn.movedBy || 'no move'} -> ${turn.movedPct}% of pixels in ${turn.hotBands} of 19 column bands  board ${turn.boardMean}  rounds ${turn.attempts}`,
    );
    expect(turn.idleDrift, 'the picture was at rest before the move keys').toBeLessThan(1);
    expect(turn.movedBy, 'the move keys (a column push), not an intro screen, changed it').toMatch(/Arrow/);
    expect(turn.movedPct, `one column push moved the picture (${turn.movedPct} % of pixels)`).toBeGreaterThanOrEqual(1.5);
    expect(turn.hotBands, 'and what moved was a column, not a screen change').toBeLessThanOrEqual(6);

    mark('play');
    // -------------------------------------------------------------- 6. Home
    await page.getByTestId('play-home').click();
    await expect(page.getByTestId('done-overlay')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('done-home').click();
    await expect(page.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });
    await attachShot(page, testInfo, '08-back-on-shelf.png');

    const onlineBundle = await readOpfsFile(page, `games/${GAME}/bundle/game.jsdos`);
    expect(onlineBundle, 'the bundle lives in OPFS under the game folder').not.toBeNull();

    // The child's progress, as the app keeps it: a generation in db.saves whose
    // bytes are js-dos' own filesystem-change ZIP — including the guest's file.
    const saves = await readSaveRows(page, GAME);
    expect(saves.length, 'Home wrote a save generation').toBeGreaterThanOrEqual(1);
    const generation = saves[0]!;
    const savedZip = await fetchInPage(page, `/opfs/${generation.opfsPath}`);
    expect(savedZip.status, `${generation.opfsPath} is readable through the service worker`).toBe(200);
    expect(zipEntries(savedZip.bytes), `the guest wrote ${GUEST_FILE}`).toContain(GUEST_FILE);
    const guestBytes = zipFileBase64(savedZip.bytes, GUEST_FILE);
    expect(guestBytes, 'the guest file has content').not.toBeNull();
    measurements.push(`save     row ${generation.id} kind ${generation.kind} bytes ${savedZip.size} entries ${zipEntries(savedZip.bytes).join(',')}`);

    // -------------------------------------------------- 7. close the browser
    // Session 1's trace goes out now: if the offline half fails, the install and
    // the first play are still on record.
    await stopTracing(profile.context, testInfo, true, 'trace-session-1.zip');
    const closedDir = profile.dir;
    await profile.close();
    open.splice(open.indexOf(profile), 1); // it is shut; afterEach must not touch it

    // ------------------------------------- 8. relaunch the same profile, offline
    const offlineProfile = await launch({ dir: closedDir, offline: true, blockExternal: true }, false);
    const offline = offlineProfile.page;

    const navigation = await offline.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
    expect(navigation, 'the app shell loaded with the network off').not.toBeNull();
    expect(await navigation!.fromServiceWorker(), '/ was served by the service worker').toBe(true);
    expect(await offline.evaluate(() => navigator.onLine), 'the browser believes it is offline').toBe(false);
    expect(offlineProfile.externalAttempts, `nothing left the box: ${offlineProfile.externalAttempts.join(', ')}`).toHaveLength(0);
    for (const entry of await resourceTransfers(offline)) {
      expect(entry.transferSize, `${entry.url} moved bytes over the wire`).toBe(0);
    }
    expect(pageErrors.filter((line) => line.startsWith('[pageerror]')), 'no uncaught errors offline').toHaveLength(0);

    await expect(offline.getByTestId('child-home'), 'the shelf renders offline').toBeVisible({ timeout: 30_000 });
    await expect(offline.getByTestId(`shelf-tile-${GAME}`), 'the installed game is still on the shelf').toBeVisible();
    mark('offline shelf');
    await attachShot(offline, testInfo, '09-shelf-offline.png');

    // The saved state, read *before* anything can touch it: the runtime's own
    // changes file is still in OPFS and still holds the file the guest wrote.
    const nativeChanges = await readJsdosChanges(offline, BUNDLE_URL);
    expect(nativeChanges, 'js-dos still has its changes file for this bundle').not.toBeNull();
    expect(nativeChanges!.entries, `${GUEST_FILE} survived the restart`).toContain(GUEST_FILE);
    const restoredZip = await fetchInPage(offline, `/opfs/${generation.opfsPath}`);
    expect(restoredZip.status, 'our save generation is served from OPFS, offline').toBe(200);
    expect(restoredZip.transferSize, 'that save came off the disk, not the wire').toBe(0);
    expect(zipFileBase64(restoredZip.bytes, GUEST_FILE), 'byte for byte the file the game wrote').toBe(guestBytes);
    const bundleStillThere = await readOpfsFile(offline, `games/${GAME}/bundle/game.jsdos`);
    expect(bundleStillThere!.bytes, 'the bundle is the same file it was').toHaveLength(onlineBundle!.bytes.length);

    // --------------------------------------------- 9. "Keep going", still offline
    await offline.getByTestId(`shelf-tile-${GAME}`).click();
    await expect(offline.getByTestId('get-ready'), 'the game remembers a saved spot').toBeVisible({ timeout: 30_000 });
    const thumb = offline.locator('[data-testid="ready-keep-going"] img');
    await expect(thumb, 'the Keep going card shows the saved picture').toBeVisible();
    const thumbWidth = await thumb.evaluate((image) => (image as HTMLImageElement).naturalWidth);
    measurements.push(`thumbnail natural width ${thumbWidth}px (the saved picture, offline)`);
    expect(thumbWidth, 'the save thumbnail decoded from OPFS').toBeGreaterThan(0);
    await attachShot(offline, testInfo, '10-get-ready-offline.png');

    await offline.getByTestId('ready-keep-going').click();
    await expect(offline.getByTestId('play-home'), 'the game starts again with no network').toBeVisible({
      timeout: 300_000,
    });
    await offline.waitForTimeout(3_000);
    await tapCanvas(offline);
    const offlineBootPng = await gameAreaTightPng(offline);
    const offlineBoot = bandDiff(offlineBootPng, offlineBootPng);
    await attachShot(offline, testInfo, '11-game-running-offline.png');
    expect(offlineBoot.mean, 'the offline guest paints a picture').toBeGreaterThan(20);

    mark('get ready');
    const offlineTurn = await playOneTurn(offline, testInfo, 'offline');
    await attachShot(offline, testInfo, '12-game-offline-after-keyboard.png');
    measurements.push(
      `offline  boot ${offlineBoot.mean}  atRest ${offlineTurn.idleDrift}%  ${offlineTurn.movedBy || 'no move'} -> ${offlineTurn.movedPct}% of pixels in ${offlineTurn.hotBands} of 19 column bands  board ${offlineTurn.boardMean}  rounds ${offlineTurn.attempts}`,
    );
    expect(offlineTurn.idleDrift, 'the offline picture was at rest before the move keys').toBeLessThan(1);
    expect(offlineTurn.movedBy, 'offline, the move keys changed the picture').toMatch(/Arrow/);
    expect(
      offlineTurn.movedPct,
      `with the network off, one column push still moved the picture (${offlineTurn.movedPct} %)`,
    ).toBeGreaterThanOrEqual(1.5);
    expect(offlineTurn.hotBands, 'offline, one column moved, not the whole screen').toBeLessThanOrEqual(6);

    mark('offline play');
    // ------------------------------------------------------------ 10. Home again
    await offline.getByTestId('play-home').click();
    await expect(offline.getByTestId('done-overlay')).toBeVisible({ timeout: 10_000 });
    await offline.getByTestId('done-home').click();
    await expect(offline.getByTestId('child-home')).toBeVisible({ timeout: 30_000 });

    // The parent can still get in with the same password, fully offline.
    await unlockParent(offline);
    await expect(offline.getByTestId(`library-row-${GAME}`)).toBeVisible();
    await offline.goto(`${BASE}/admin/saves`);
    await expect(offline.getByTestId(`saves-game-${GAME}`), 'the Saves screen lists the game').toBeVisible();
    await attachShot(offline, testInfo, '13-admin-saves-offline.png');
    const savesAfter = await readSaveRows(offline, GAME);
    expect(savesAfter.length, 'going Home offline saved a second generation').toBeGreaterThan(saves.length);
    measurements.push(`generations  ${saves.length} after session 1, ${savesAfter.length} after session 2`);
  });
});

// ---------------------------------------------------------------------------
// the one measured move
// ---------------------------------------------------------------------------

/**
 * Play one turn of Mice Men and prove the arrow keys caused the picture to move.
 *
 * The three screens of intro (Soleau logo, the typing "THE MICE MEN" title, and
 * the shareware notice) each advance on a key or on their own timer, and can
 * also swallow the difficulty key — so the routine does not press a fixed script
 * and hope. It waits for the state it can recognise — a bright, motionless
 * picture, which is the `LEVEL OF DIFFICULTY: <H>ARD <M>EDIUM <E>ASY` prompt with
 * the board drawn behind it — taps the canvas, presses the difficulty key, waits
 * for the live board, and only then measures. Two things learned by measurement
 * and written into this order: keys do nothing at all until the canvas has been
 * clicked (`research/ci-test-game.md`), and the letter at the prompt starts the
 * game without Enter.
 *
 * The assertion is deliberately about *shape*, not size: Mice Men is a 19-column
 * board and one push slides one column (measured: 1 of 19 bands, 2-3 % of
 * pixels), while an intro screen repaints 17-19 of them. A test that only asked
 * "did the picture change?" cannot tell the two apart — an earlier draft of this
 * file scored 33 % on exactly such a screen flip and never moved a column.
 */
async function playOneTurn(page: Page, testInfo: TestInfo, tag: string): Promise<Turn> {
  const turn: Turn = {
    idleDrift: 99,
    movedPct: 0,
    boardMean: 0,
    hotBands: 0,
    movedBy: '',
    attempts: 0,
    before: Buffer.alloc(0),
    atRest: Buffer.alloc(0),
    after: Buffer.alloc(0),
    shares: [],
  };
  if ((await waitBrightAndStill(page, 12)) === null) return dump(turn, testInfo, tag);
  await tapCanvas(page);
  await page.keyboard.press('e'); // Easy: the highlighted letter at the prompt
  await page.waitForTimeout(2_000);
  if ((await waitBrightAndStill(page, 8)) === null) return dump(turn, testInfo, tag);

  for (let round = 1; round <= 6; round += 1) {
    turn.attempts = round;
    const calm = await calmPair(page);
    if (calm === null) continue; // the picture moves by itself: no key may be blamed for anything
    turn.before = calm.before;
    turn.atRest = calm.atRest;
    turn.idleDrift = calm.drift.pct;
    await tapCanvas(page);
    await page.keyboard.press('ArrowRight'); // pick a column
    await waitSettled(page); // event-driven: measure the board once it has stopped answering
    await page.keyboard.press('ArrowDown'); // push it
    const after = await waitSettled(page);
    const moved = bandDiff(calm.atRest, after);
    turn.after = after;
    turn.movedPct = moved.pct;
    turn.boardMean = moved.mean;
    turn.hotBands = moved.hot;
    turn.shares = moved.shares;
    if (moved.pct >= 1.5 && moved.hot >= 1 && moved.hot <= 6) {
      turn.movedBy = 'ArrowRight+ArrowDown';
      return turn;
    }
  }
  return dump(turn, testInfo, tag);
}

/** Keep the pictures from a failed turn: otherwise the next reader guesses. */
async function dump(turn: Turn, testInfo: TestInfo, tag: string): Promise<Turn> {
  for (const [name, body] of [
    ['before-keys', turn.before],
    ['at-rest', turn.atRest],
    ['after-keys', turn.after],
  ] as const) {
    if (body.length > 0) await attachShotBuffer(testInfo, `19-${tag}-${name}.png`, body);
  }
  return turn;
}

/**
 * A bright, motionless picture: the board is on screen and the guest is waiting
 * for the player. Brightness rules out the black title screens; stillness rules
 * out anything that is still animating itself.
 */
async function waitBrightAndStill(page: Page, tries: number): Promise<Buffer | null> {
  for (let i = 0; i < tries; i += 1) {
    await page.waitForTimeout(2_000);
    const before = await gameAreaTightPng(page);
    await page.waitForTimeout(1_600);
    const after = await gameAreaTightPng(page);
    const drift = bandDiff(before, after);
    if (drift.mean > 35 && drift.pct < 1) return after;
  }
  return null;
}

/**
 * Two shots with no key between them — the control that makes the third one mean
 * something. Null while the picture keeps moving on its own, because then no
 * change after a key can be attributed to that key.
 *
 * Patient on purpose (four minutes, not three tries): under a full run the guest is
 * sharing eight cores with three other browsers, and "the picture is at rest" is a
 * fact to be waited for, not a coin toss to be sampled twice. `rests` counts how
 * often it looked like an animation and settled; the assertion below the call still
 * demands a drift under 1 % before any key is believed.
 */
async function calmPair(page: Page): Promise<{ before: Buffer; atRest: Buffer; drift: BandDiff } | null> {
  const deadline = Date.now() + 240_000;
  let before = await gameAreaTightPng(page);
  while (Date.now() < deadline) {
    await page.waitForTimeout(1_200);
    const atRest = await gameAreaTightPng(page);
    const drift = bandDiff(before, atRest);
    if (drift.pct < 1) return { before, atRest, drift };
    before = atRest; // the animation moved: the next pair brackets the *new* state
  }
  return null;
}

/**
 * The picture has stopped changing (or `budgetMs` ran out): the settled frame the
 * move is measured against. Mice Men repaints the column it is animating for a few
 * hundred ms after a key, and on a loaded box `waitForTimeout(1_400)` was measured
 * catching that animation half way through — a half-animated board is what made a
 * full run report `no move` on a turn that had in fact happened.
 */
async function waitSettled(page: Page, budgetMs = 25_000): Promise<Buffer> {
  const deadline = Date.now() + budgetMs;
  let previous = await gameAreaTightPng(page);
  while (Date.now() < deadline) {
    await page.waitForTimeout(800);
    const shot = await gameAreaTightPng(page);
    if (bandDiff(previous, shot).pct < 1) return shot;
    previous = shot;
  }
  return previous;
}
