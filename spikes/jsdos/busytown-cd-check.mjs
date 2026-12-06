/*
 * busytown-cd-check.mjs — the real-game check for Richard Scarry's Busytown
 * 1993 (Archive `msdos_Richard_Scarrys_Busytown_1993`, 354 MB zip).
 *
 * What the item's own files say about launching it (read through the app's
 * /opfs/ range route, see read-bundle-entry.mjs):
 *
 *   Busytown/IAFIX.BAT          an [autoexec] block, not a batch:
 *                                 mount c .\Games\Busytown
 *                                 imgmount d .\Games\Busytown\CD\BUSYTOWN.CUE -t cdrom
 *                                 c: & cd BUSYCD & call BUSYCD.BAT
 *   Busytown/BUSYCD/BUSYCD.BAT  D:\BUSYTOWN\BUSYTOWN.EXE /pC:\BUSYCD\BT.PRE
 *   Busytown/CD/BUSYTOWN.BIN    a 440 MB CD image (97% of the download)
 *
 * So the game runs *off the CD image*: a folder mount of the zip is not enough,
 * and the generic Archive recipe (one mount, one start path) cannot express it.
 * `jsdos-builder.ts` can: a mount with `path` puts the drive root at a folder
 * inside the bundle, a mount with `iso` emits `imgmount … -t cdrom`.
 *
 * This script rebuilds the installed game's bundle with that layout — calling
 * the builder module in the page (dev server, so no build step) and going
 * through the same OPFS paths the installer uses — then plays it, samples the
 * canvas, and reports whether Home's save hit the deadline.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-cd-check.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-shots`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
const ZIP = 'Richard_Scarrys_Busytown_1993.zip';
mkdirSync(SHOTS, { recursive: true });

let shot = 0;
const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
const snap = async (name, target = page) => {
  shot += 1;
  const file = `${SHOTS}/${String(shot).padStart(2, '0')}-${name}.png`;
  await target.screenshot({ path: file });
  console.log('[shot]', file);
};
page.on('console', (m) => {
  const text = m.text();
  if (m.type() === 'error' || /zip_to_fs|imgmount|Mounting|DosEditor|cycles/i.test(text)) console.log(`[${m.type()}] ${text.slice(0, 240)}`);
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 240)));
const mem = () =>
  page.evaluate(() => {
    const m = performance.memory;
    return m ? `heap ${(m.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'heap n/a';
  });

// Grown-ups in.
await page.goto(`${BASE}/admin/library`);
await page.waitForTimeout(2500);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(2000);
}

// 1. Rebuild the bundle with the CD layout, through the builder module itself.
const built = await page.evaluate(
  async ([gameId, source]) => {
    const builder = await import('/src/runtime/jsdos-builder.ts');
    const db = await import('/src/lib/db.ts');
    const row = await db.db.games.get(gameId);
    if (!row) return 'no such game';
    const job = await db.db.installs.get(gameId);
    if (job?.recipe === undefined) return 'no stored recipe to rebuild from';
    const recipe = structuredClone(job.recipe);
    recipe.build.mounts = [
      { drive: 'C', source, path: 'c/Busytown' },
      { drive: 'D', source, iso: 'c/Busytown/CD/BUSYTOWN.CUE' },
    ];
    recipe.build.start = 'BUSYCD/BUSYCD.BAT';
    recipe.build.cycles = '30000';
    const t0 = performance.now();
    const out = await builder.jsdosBuilder.build(gameId, recipe, (fraction, label) =>
      console.log(`[build] ${(fraction * 100).toFixed(0)}% ${label}`),
    );
    await db.db.games.update(gameId, { launch: out.launch, sizeBytes: out.sizeBytes });
    return {
      seconds: Math.round((performance.now() - t0) / 1000),
      sizeBytes: out.sizeBytes,
      launch: out.launch,
      autoexec: builder.autoexecLines(builder.parseJsdosBuild(recipe.build)),
    };
  },
  [GAME, ZIP],
);
console.log('[rebuild]', JSON.stringify(built, null, 1));
if (typeof built === 'string') process.exit(1);

// 2. Play it.
await page.goto(`${BASE}/`);
await page.waitForTimeout(1500);
await page.getByTestId(`shelf-tile-${GAME}`).click();
const t1 = Date.now();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
console.log(`[play] RUNNING in ${((Date.now() - t1) / 1000).toFixed(0)}s`, await mem());
const canvas = page.locator('.child-stage canvas').first();
await page.waitForTimeout(20_000);
await snap('after-20s', canvas);
await page.mouse.click(640, 430);
await page.waitForTimeout(6_000);
await snap('after-click', canvas);
await page.keyboard.press('Enter');
await page.waitForTimeout(8_000);
await snap('after-enter', canvas);
await page.mouse.click(500, 380);
await page.waitForTimeout(8_000);
await snap('after-click-2', canvas);
console.log('[alive]', await page.getByTestId('play-home').isVisible(), await mem());

// 3. Home — the FS diff on a 440 MB tree is expected to hit the 45 s deadline.
const t2 = Date.now();
await page.getByTestId('play-home').click();
await page.getByTestId('done-home').click();
await page.waitForSelector('[data-testid=child-home]', { timeout: 300_000 });
console.log(`[home] after ${((Date.now() - t2) / 1000).toFixed(1)}s`, await mem());
const logs = await page.evaluate(async () => {
  const db = await import('/src/lib/db.ts');
  const rows = await db.db.logs.toArray();
  return rows.filter((r) => /save|jsdos|Play/i.test(r.message)).slice(-8).map((r) => `${r.level} ${r.message} ${JSON.stringify(r.gameId ?? '')} ${String(r.detail ?? '').slice(0, 90)}`);
});
console.log('[logs]', logs);

// 4. Keep going: with a skipped save this must come back to the title screen.
await page.getByTestId(`shelf-tile-${GAME}`).click();
await page.waitForSelector('[data-testid=get-ready]', { timeout: 30_000 });
await page.getByTestId('ready-keep-going').click();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
await page.waitForTimeout(20_000);
await snap('keep-going', canvas);
console.log('[keep-going] running again', await mem());
await context.close();
