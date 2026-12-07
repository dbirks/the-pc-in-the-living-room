/*
 * busytown-state.mjs — what does the dev profile actually hold for Busytown?
 *
 * Prints the stored recipe `build` (is it still the generic one Search produced?),
 * the game row's launch config, install state, the js-dos persistence files under
 * OPFS `jsdos/saves/`, and the storage quota. Read-only.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-state.mjs
 */
import { chromium } from '@playwright/test';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const GAME = process.env.GAME ?? 'ia-msdos-richard-scarrys-busytown-1993';

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(BASE + '/');
await page.waitForTimeout(2500);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(1500);
}
const state = await page.evaluate(async ([gameId, opfsRoot]) => {
  const load = new Function('u', 'return import(u)');
  const db = await load(`${location.origin}/src/lib/db.ts`);
  const install = await db.db.installs.get(gameId);
  const game = await db.db.games.get(gameId);
  const usage = (await navigator.storage.estimate()).usage;
  const files = [];
  try {
    const root = await navigator.storage.getDirectory();
    const jsdos = await root.getDirectoryHandle(opfsRoot);
    const saves = await jsdos.getDirectoryHandle('saves');
    for await (const [name, handle] of saves.entries()) {
      const f = await handle.getFile();
      files.push(`${name} ${(f.size / 1024 / 1024).toFixed(2)} MB`);
    }
  } catch {
    files.push('(no jsdos/saves)');
  }
  return {
    install: install
      ? { state: install.state, recipe: install.recipe?.build, sources: install.recipe?.sources?.map((s) => `${s.name} ${s.size}`) }
      : null,
    game: game ? { status: game.status, approved: game.approved, launch: game.launch, sizeBytes: game.sizeBytes } : null,
    usageMb: (usage / 1048576).toFixed(0),
    files,
  };
}, [GAME, 'jsdos']);
console.log(JSON.stringify(state, null, 2));
await context.close();
