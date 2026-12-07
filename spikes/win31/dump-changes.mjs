/*
 * dump-changes.mjs — read js-dos' own changes ZIP out of OPFS and list what the
 * guest actually wrote. This is the installed-game evidence for the Win 3.1
 * titles: the installer ran inside the emulator, so `C:\MSKIDS\…` shows up here.
 *
 *   node spikes/win31/dump-changes.mjs --game msb-solar-system --base http://127.0.0.1:9417 [--filter mskids]
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { unzipSync } from 'fflate';

const argv = process.argv.slice(2);
const flag = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const BASE = flag('base', `http://localhost:${flag('port', 9631)}`);
const GAME = flag('game', '');
const FILTER = (flag('filter', '') || '').toLowerCase();
const OUT = resolve(import.meta.dirname, `out/${GAME}-changes.zip`);

const profile = resolve(import.meta.dirname, `.p-${GAME}`);
mkdirSync(profile, { recursive: true });
const context = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 800, height: 600 }, args: ['--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`${BASE}/`, { waitUntil: 'load' });
await page.waitForTimeout(1500);
const listing = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  let dir;
  try {
    dir = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves'));
  } catch {
    return [];
  }
  const out = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== 'file') continue;
    out.push({ name, size: (await handle.getFile()).size });
  }
  return out;
});
console.log('jsdos/saves:', JSON.stringify(listing));
for (const item of listing) {
  if (!item.name.endsWith('.changes') && !item.name.includes('changes')) continue;
  const b64 = await page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves'));
    const file = await (await dir.getFileHandle(name)).getFile();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 16384) bin += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(bin);
  }, item.name);
  const bytes = Buffer.from(b64, 'base64');
  writeFileSync(OUT, bytes);
  let names = [];
  try {
    names = Object.keys(unzipSync(new Uint8Array(bytes)));
  } catch (e) {
    console.log(`${item.name}: not a zip (${e.message})`);
    continue;
  }
  const shown = FILTER ? names.filter((n) => n.toLowerCase().includes(FILTER)) : names;
  console.log(`${item.name}: ${bytes.length} bytes, ${names.length} entries`);
  for (const n of shown.slice(0, 120)) console.log(`   ${n}`);
  if (shown.length > 120) console.log(`   … ${shown.length - 120} more`);
  const total = shown.reduce((sum, n) => {
    const e = unzipSync(new Uint8Array(bytes), { filter: (f) => f.name === n })[n];
    return sum + (e ? e.length : 0);
  }, 0);
  console.log(`   matching bytes: ${total}`);
}
await context.close();
