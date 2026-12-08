// Read the js-dos changes ZIP out of a profile's OPFS, write it to disk, list entries,
// and dump any entry matching --want (substring, case-insensitive).
// Usage: node spikes/solar-regedit/changes.mjs --profile <dir> [--base url] [--want <substr>] [--work <dir>]
// Pulls js-dos' changes ZIP out of the profile's OPFS, lists it, and writes the entries matching
// --want. This is where C:\WINDOWS\REG.DAT was read (see README §4).
import { chromium } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { unzipSync } from 'fflate';
const a = process.argv;
const flag = (n, d) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : d; };
const profile = flag('profile', '<profile>');
const base = flag('base', 'http://localhost:8764');
const want = (flag('want', '') || '').toLowerCase();
const work = flag('work', '<work>');
mkdirSync(work, { recursive: true });
const ctx = await chromium.launchPersistentContext(profile, { headless: true, args: ['--disable-dev-shm-usage'] });
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
const listing = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  let dir;
  try { dir = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves')); }
  catch { return []; }
  const out = [];
  for await (const [name, handle] of dir.entries()) if (handle.kind === 'file') out.push({ name, size: (await handle.getFile()).size });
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
  const file = work + '/' + item.name;
  writeFileSync(file, bytes);
  console.log(`\n== ${item.name}: ${bytes.length} bytes -> ${file}`);
  let map;
  try { map = unzipSync(new Uint8Array(bytes)); }
  catch (e) { console.log('   not a zip:', e.message); continue; }
  const names = Object.keys(map);
  console.log(`   ${names.length} entries`);
  for (const n of names.filter((x) => x.toLowerCase().includes('reg')).sort()) {
    console.log(`   REG-EVIDENCE ${n} ${map[n].length} bytes`);
  }
  for (const n of names) {
    if (!want || n.toLowerCase().includes(want)) {
      const out = work + '/x-' + n.replace(/[\\/]/g, '_');
      writeFileSync(out, map[n]);
      console.log(`   wrote ${n} (${map[n].length} B) -> ${out}`);
    }
  }
}
await ctx.close();
