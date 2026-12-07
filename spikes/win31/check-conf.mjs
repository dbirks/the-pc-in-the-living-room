/*
 * check-conf.mjs — read `.jsdos/dosbox.conf` out of the bundle the *app's* builder
 * wrote into OPFS and diff it against conf.mjs (the copy the spike boots with).
 * If these ever disagree, the spike's verdicts say nothing about the app.
 *
 *   node spikes/win31/check-conf.mjs --game msb-solar-system --base http://127.0.0.1:9417 --spec <spec.json>
 *
 * `--base` matters: OPFS is per-origin, so `localhost` and `127.0.0.1` are two
 * different storages, and reading the bundle from the wrong one says NotFoundError.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';
import { dosboxConf } from './conf.mjs';

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const BASE = flag('base', `http://localhost:${flag('port', 9631)}`);
const GAME = flag('game', '');
const SPEC = JSON.parse(readFileSync(resolve(flag('spec', '')), 'utf8'));

const profile = resolve(import.meta.dirname, `.p-${GAME}`);
mkdirSync(profile, { recursive: true });
const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  viewport: { width: 800, height: 600 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`${BASE}/`, { waitUntil: 'load' });
await page.waitForTimeout(1500);
const b64 = await page.evaluate(async (path) => {
  const root = await navigator.storage.getDirectory();
  const parts = path.split('/').filter((p) => p !== '');
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 16384) bin += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(bin);
}, `games/${GAME}/bundle/game.jsdos`);
await context.close();

const buf = Buffer.from(b64, 'base64');
const entries = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === '.jsdos/dosbox.conf' });
const real = new TextDecoder().decode(entries['.jsdos/dosbox.conf']);
const mine = dosboxConf(SPEC);
writeFileSync(resolve(import.meta.dirname, `out/${GAME}-dosbox.conf`), real);
console.log(`bundle ${buf.length} bytes; conf ${real.length} bytes`);
console.log('conf identical to conf.mjs:', real === mine);
if (real !== mine) {
  console.log('--- app builder ---\n' + real);
  console.log('--- spike conf.mjs ---\n' + mine);
}
console.log('[autoexec]\n' + real.split('[autoexec]')[1]);
