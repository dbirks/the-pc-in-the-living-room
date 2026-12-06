/*
 * app-probe.mjs — drive the *built app* (not the spike harness) through the
 * real install → play flow with a persistent Chromium profile, and dump
 * everything the page, IndexedDB and OPFS say.
 *
 *   pnpm build && pnpm serve --port 4173 --dir dist   # or pnpm preview
 *   node spikes/jsdos/app-probe.mjs                       # counter fixture
 *   GAME=ia-msdos-richard-scarrys-busytown-1993 SEARCH='Richard Scarry Busytown' \
 *     node spikes/jsdos/app-probe.mjs                     # a real Archive game
 *
 * Env: BASE (default http://localhost:4173), PROFILE (default /tmp/rl-probe),
 *      WAIT (ms to wait for the game), SHOTS (dir for screenshots),
 *      SPACE=3 (press space n times), KEEP=1 (leave the browser open),
 *      ROUND=2 (close the browser and play again from the same profile).
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:4173';
const PROFILE = process.env.PROFILE ?? '/tmp/rl-probe';
const SHOTS = process.env.SHOTS ?? '/tmp/rl-probe-shots';
const PASSWORD = 'sunflower-lantern';
const RECIPE = process.env.RECIPE ?? 'dos-counter';
const SEARCH = process.env.SEARCH ?? '';
const IDENTIFIER = process.env.IDENTIFIER ?? '';
const WAIT = Number(process.env.WAIT ?? 90_000);
const SPACES = Number(process.env.SPACE ?? 0);

mkdirSync(SHOTS, { recursive: true });
let shot = 0;
const snap = async (page, name) => {
  shot += 1;
  const file = join(SHOTS, `${String(shot).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  console.log('[shot]', file);
};

async function session(close) {
  const context = await chromium.launchPersistentContext(PROFILE, {
    headless: process.env.HEADED !== '1',
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => console.log(`[console.${m.type()}]`, m.text().slice(0, 300)));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 400)));
  page.on('requestfailed', (r) => console.log('[requestfailed]', r.url().slice(0, 120), r.failure()?.errorText));
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(`[http ${r.status()}]`, r.url().slice(0, 140));
  });
  return { context, page, close: close ? context.close.bind(context) : async () => undefined };
}

async function state(page) {
  const info = await page
    .evaluate(async () => {
      const out = {
        controller: !!navigator.serviceWorker.controller,
        registrations: [],
        opfs: [],
        phase: document.querySelector('[data-testid=play-screen]')?.dataset?.phase ?? null,
        stage: document.querySelector('.child-stage')?.innerHTML?.slice(0, 300) ?? null,
      };
      for (const reg of await navigator.serviceWorker.getRegistrations()) {
        out.registrations.push({ scope: reg.scope, active: reg.active?.scriptURL ?? null, waiting: !!reg.waiting });
      }
      const root = await navigator.storage.getDirectory();
      const walk = async (dir, prefix, depth) => {
        if (depth > 4 || out.opfs.length > 60) return;
        for await (const [name, handle] of dir.entries()) {
          if (handle.kind === 'file') out.opfs.push(`${prefix}${name} ${(await handle.getFile()).size}`);
          else await walk(handle, `${prefix}${name}/`, depth + 1);
        }
      };
      await walk(root, '', 0);
      return out;
    })
    .catch((e) => ({ error: String(e) }));
  console.log('[state]', JSON.stringify(info, null, 1).slice(0, 3000));
  const logs = await page
    .evaluate(
      () =>
        new Promise((resolve) => {
          const request = indexedDB.open('retro-learning');
          request.onsuccess = () => {
            const db = request.result;
            try {
              const all = db.transaction('logs', 'readonly').objectStore('logs').getAll();
              all.onsuccess = () =>
                resolve(all.result.slice(-14).map((row) => `${row.level} ${row.message} ${String(row.detail ?? '').slice(0, 200)}`));
              all.onerror = () => resolve(['logs unreadable']);
            } catch (e) {
              resolve(['log tx failed: ' + e]);
            }
          };
          request.onerror = () => resolve(['idb unreadable']);
        }),
    )
    .catch((e) => [String(e)]);
  console.log('[db.logs]', logs);
}

async function install(page) {
  await page.goto(BASE + '/');
  await page.waitForURL('**/setup');
  if (await page.getByTestId('setup-start').isVisible().catch(() => false)) {
    await page.getByTestId('setup-start').click();
  }
  await page.getByTestId('setup-password').fill(PASSWORD);
  await page.getByTestId('setup-password2').fill(PASSWORD);
  await page.getByTestId('setup-submit').click();
  await page.waitForURL('**/admin/add', { timeout: 30_000 });

  if (SEARCH) {
    await page.getByTestId('add-tab-search').click();
    await page.getByTestId('add-search-input').fill(SEARCH);
    await page.getByTestId('add-search-submit').click();
    await page.waitForSelector(`[data-testid=add-search-result-${IDENTIFIER}]`, { timeout: 60_000 });
    await page.getByTestId(`add-search-result-${IDENTIFIER}`).click();
    await page.waitForSelector(`[data-testid=add-detail-${IDENTIFIER}]`, { timeout: 60_000 });
    await snap(page, 'search-detail');
    await page.getByTestId(`add-install-${IDENTIFIER}`).click();
  } else {
    await page.getByTestId(`add-recommended-install-${RECIPE}`).click();
  }
  await page.waitForURL('**/admin/install/**', { timeout: 30_000 });
  const gameId = decodeURIComponent(new URL(page.url()).pathname.split('/').pop() ?? RECIPE);
  console.log('[install] gameId =', gameId);
  await page.waitForFunction(
    () => document.querySelector('[data-testid=install-state]')?.textContent === 'done',
    null,
    { timeout: Number(process.env.INSTALL_WAIT ?? 900_000) },
  );
  console.log('[install] done');
  const approved = page.getByTestId('install-approved');
  if ((await approved.isChecked()) === false) await approved.click();
  await page.goto(BASE + '/admin/library');
  const toggle = page.getByTestId(`library-approve-${gameId}`);
  if ((await toggle.isChecked().catch(() => true)) === false) await toggle.click();
  await page.waitForTimeout(600);
  console.log('[games]', await page.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.open('retro-learning');
    request.onsuccess = () => {
      const db = request.result;
      const all = db.transaction('games', 'readonly').objectStore('games').getAll();
      all.onsuccess = () => resolve(all.result.map((g) => `${g.id} ${g.status} approved=${g.approved} launch=${JSON.stringify(g.launch).slice(0, 160)}`));
      all.onerror = () => resolve(['unreadable']);
    };
    request.onerror = () => resolve(['idb failed']);
  })));
  return gameId;
}

async function play(context_page) {
  const { page } = context_page;
  await page.goto(BASE + '/');
  const tile = page.getByTestId(`shelf-tile-${GAMEID}`);
  await tile.waitFor({ timeout: 30_000 });
  await tile.click();
  await snap(page, 'loading');
  try {
    await page.waitForSelector('[data-testid=play-home]', { timeout: WAIT });
    console.log('[play] RUNNING');
  } catch {
    console.log('[play] NOT RUNNING after', WAIT, 'ms');
    await state(page);
    await snap(page, 'stuck');
    return false;
  }
  await page.waitForTimeout(4000);
  await snap(page, 'game');
  for (let i = 0; i < SPACES; i += 1) {
    await page.keyboard.press('Space');
    await page.waitForTimeout(900);
    await snap(page, `space-${i + 1}`);
  }
  for (const minutes of (process.env.WATCH ?? '').split(',').filter(Boolean)) {
    await page.waitForTimeout(Number(minutes) * 1000);
    await snap(page, `wait-${minutes}s`);
  }
  if (process.env.CLICKS) {
    const box = await page.locator('.child-stage').boundingBox();
    if (box) {
      const points = JSON.parse(process.env.CLICKS);
      for (const [fx, fy] of points) {
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(2500);
        await snap(page, `click-${fx}-${fy}`);
      }
    }
  }
  await page.getByTestId('play-home').click();
  await snap(page, 'menu');
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid=child-home]', { timeout: 30_000 });
  console.log('[play] went home (saved)');

  if (process.env.KEEPGOING) {
    await page.getByTestId(`shelf-tile-${GAMEID}`).click();
    await page.waitForSelector('[data-testid=get-ready]', { timeout: 30_000 });
    console.log('[keep-going] ready screen shown');
    await page.getByTestId('ready-keep-going').click();
    await page.waitForSelector('[data-testid=play-home]', { timeout: WAIT });
    await page.waitForTimeout(4000);
    await snap(page, 'keep-going');
    console.log('[keep-going] playing again');
  }
  return true;
}

let GAMEID = RECIPE;
{
  const run = await session(true);
  GAMEID = await install(run.page);
  const played = await play(run);
  await run.close();
  if (process.env.ROUND !== '2' || !played) process.exit(0);
}
{
  const run = await session(true);
  await play(run);
  await run.close();
}
