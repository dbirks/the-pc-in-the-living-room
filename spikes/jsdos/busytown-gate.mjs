/*
 * busytown-gate.mjs — the five spike gates for Richard Scarry's Busytown 1993,
 * run twice: once with the recipe the Archive metadata gives us (one folder
 * mount, start = the item's `emulator_start`), once with the mount layout the
 * game's own files ask for (C: rooted at the game folder, its 440 MB CD image
 * imgmounted as D:).
 *
 * The difference is the finding: Busytown's launcher batch is
 * `D:\BUSYTOWN\BUSYTOWN.EXE /pC:\BUSYCD\BT.PRE` — the executable is *inside the
 * CD image*, so a recipe that only mounts a folder cannot run it, and the child
 * sits on a black canvas. `jsdos-builder.ts` emits `imgmount` for a mount with
 * an `iso`, so the recipe needs one extra field, not a new runtime.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-install-dev.mjs        # install + approve
 *   node spikes/jsdos/busytown-gate.mjs generic
 *   node spikes/jsdos/busytown-gate.mjs cdrom
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { pngStats, region } from './png-stats.mjs';

const MODE = process.env.BT_MODE === 'generic' ? 'generic' : 'cdrom';
const ARGV = process.argv[2];
const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
const ZIP = 'Richard_Scarrys_Busytown_1993.zip';
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-shots-${MODE}`;
mkdirSync(SHOTS, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)));
const mem = () =>
  page.evaluate(() => {
    const m = performance.memory;
    return m ? `${(m.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a';
  });

const heapSamples = [];
const sampler = setInterval(() => {
  void page
    .evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize / 1048576 : 0))
    .then((mb) => heapSamples.push(mb))
    .catch(() => undefined);
}, 500);
await page.goto(BASE + '/');
await page.waitForTimeout(3000);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(2000);
}

// Rewrite the stored recipe and rebuild the bundle with the shipped builder,
// called from the page exactly the way the installer calls it.
const rebuilt = await page.evaluate(
  async ([gameId, source, mode]) => {
    // Absolute URLs: an import() from an evaluated function has no base URL.
    const load = new Function('u', 'return import(u)');
    const origin = location.origin;
    const db = await load(`${origin}/src/lib/db.ts`);
    const builder = await load(`${origin}/src/runtime/jsdos-builder.ts`);
    const job = await db.db.installs.get(gameId);
    if (job?.recipe === undefined) return { error: 'no stored recipe' };
    const recipe = structuredClone(job.recipe);
    const build = recipe.build;
    if (mode === 'cdrom') {
      build.mounts = [
        { drive: 'C', source, path: 'c/Busytown' },
        { drive: 'D', source, iso: 'c/Busytown/CD/BUSYTOWN.CUE' },
      ];
      build.start = 'BUSYCD/BUSYCD.BAT';
      build.cycles = '30000';
    }
    const t0 = performance.now();
    const out = await builder.jsdosBuilder.build(gameId, recipe);
    await db.db.games.update(gameId, { launch: out.launch, sizeBytes: out.sizeBytes });
    return {
      mode,
      seconds: Math.round((performance.now() - t0) / 1000),
      sizeBytes: out.sizeBytes,
      autoexec: builder.autoexecLines(builder.parseJsdosBuild(recipe.build)),
      start: recipe.build.start,
    };
  },
  [GAME, ZIP, MODE],
);
console.log('[recipe]', JSON.stringify(rebuilt));
if ('error' in rebuilt) process.exit(1);


await page.goto(BASE + '/');
await page.waitForTimeout(1500);
await page.getByTestId(`shelf-tile-${GAME}`).click();
// A save from an earlier visit puts the child on the Get Ready screen first.
if (await page.getByTestId('get-ready').isVisible().catch(() => false)) {
  console.log('[ready] Get Ready shown (a save exists) →', (await page.locator('.child-ready__summary').innerText()).replace(/\s+/g, ' '));
  await page.getByTestId(process.env.BT_START_OVER ? 'ready-restart' : 'ready-keep-going').click();
}
const t0 = Date.now();
let boots = 'FAILED';
try {
  await page.waitForSelector('[data-testid=play-home]', { timeout: 180_000 });
  boots = `${((Date.now() - t0) / 1000).toFixed(0)}s`;
} catch {
  console.log(`[gate 1] ${MODE}: never reached the game (no play-home within 180s)`);
}
console.log(`[gate 1] ${MODE} boots in ${boots}, heap ${await mem()}`);
if (!page.getByTestId('play-home')) process.exit(1);

const canvas = page.locator('.child-stage canvas').first();
let shot = 0;
const snap = async (name) => {
  shot += 1;
  const file = `${SHOTS}/${String(shot).padStart(2, '0')}-${name}.png`;
  await canvas.screenshot({ path: file });
  const img = pngStats(file);
  const r = region(img, 0.05, 0.05, 0.95, 0.95);
  return { file, mean: r.mean.join(','), lit: Number((r.litFraction * 100).toFixed(1)), size: `${img.w}x${img.h}` };
};
const diff = (a, b) => Math.abs(a.mean.split(',').reduce((s, v) => s + Number(v), 0) - b.mean.split(',').reduce((s, v) => s + Number(v), 0)) / 3;

await page.waitForTimeout(15_000);
const s1 = await snap('15s');
await page.waitForTimeout(20_000);
const s2 = await snap('35s');
await page.waitForTimeout(25_000);
const s3 = await snap('60s');
const alive = await page.getByTestId('play-home').isVisible();
console.log(`[gate 2] still running after 60s: ${alive}, heap ${await mem()}`);
console.log(`         ${s1.size} painted ${s1.lit}% | frames 15→35s Δ${diff(s1, s2).toFixed(1)} 35→60s Δ${diff(s2, s3).toFixed(1)} (the map animates by itself)`);

const box = await canvas.boundingBox();
const click = async (fx, fy, name) => {
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await page.waitForTimeout(4000);
  return await snap(name);
};
const before = s3;
const c1 = await click(0.42, 0.8, 'click-busy-tunes');
const c2 = await click(0.2, 0.42, 'click-busytown-tower');
const c3 = await click(0.87, 0.86, 'click-exit');
console.log(`[gate 3] input changed the screen: Δ after clicks = ${diff(before, c1).toFixed(1)} / ${diff(c1, c2).toFixed(1)} / ${diff(c2, c3).toFixed(1)} (mean colour)`);

const t1 = Date.now();
await page.getByTestId('play-home').click();
await page.getByTestId('done-home').click();
await page.waitForSelector('[data-testid=child-home]', { timeout: 300_000 });
const homeSeconds = (Date.now() - t1) / 1000;
const info = await page.evaluate(async () => {
  const db = await import('/src/lib/db.ts');
  const logs = (await db.db.logs.toArray()).filter((r) => /save|jsdos/i.test(r.message)).slice(-3);
  const saves = await db.db.saves.toArray();
  return {
    logs: logs.map((r) => `${r.level} ${r.message} ${String(r.detail ?? '')}`),
    saves: saves.map((r) => `${r.kind} ${(r.data.size / 1024).toFixed(0)} KB thumb ${r.thumbnail ? `${(r.thumbnail.size / 1024).toFixed(0)} KB` : 'none'}`),
  };
});
console.log(`[gate 4] Home took ${homeSeconds.toFixed(1)}s; saves ${JSON.stringify(info.saves)}; logs ${JSON.stringify(info.logs)}`);

const t2 = Date.now();
await page.getByTestId(`shelf-tile-${GAME}`).click();
await page.waitForSelector('[data-testid=get-ready]', { timeout: 30_000 });
const ready = (await page.locator('.child-ready__summary').innerText()).replace(/\s+/g, ' ');
await page.getByTestId('ready-keep-going').click();
let resumed = 'FAILED';
try {
  await page.waitForSelector('[data-testid=play-home]', { timeout: 240_000 });
  await page.waitForTimeout(15_000);
  const back = await snap('keep-going');
  resumed = `${((Date.now() - t2) / 1000).toFixed(0)}s, painted ${back.lit}%, Δ vs before Home ${diff(s3, back).toFixed(1)}`;
} catch {
  console.log(`[gate 5] ${MODE}: keep going did not reach the game`);
}
console.log(`[gate 5] ${MODE} keep going: ${resumed} (ready screen: "${ready}")`);
await context.close();
console.log(`[shots] ${SHOTS}`);
