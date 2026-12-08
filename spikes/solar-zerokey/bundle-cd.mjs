// Read the installed js-dos bundle's own ZIP central directory, in-page, and print
// member names (optionally filtered). Cheap: only the tail of the file is read.
// Usage: node spikes/solar-regedit/bundle-cd.mjs <profile-dir> [base] [name-filter]
// Reads the installed .jsdos bundle's own ZIP central directory out of OPFS (only the last 1 MB
// of the file) and prints member names — this is how a round proves the recipe's files[].member
// actually reached the bundle before believing a negative about it.
import { chromium } from '@playwright/test';
const profile = process.argv[2];
const filter = (process.argv[4] || '').toLowerCase();
const base = process.argv[3] || 'http://localhost:8764';
const ctx = await chromium.launchPersistentContext(profile, { headless: true, args: ['--disable-dev-shm-usage'] });
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
const res = await page.evaluate(async (filterUpper) => {
  const root = await navigator.storage.getDirectory();
  const found = [];
  async function walk(dir, path) {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') { await walk(h, path + '/' + name); continue; }
      const f = await h.getFile();
      if (!/\.jsdos$/.test(name) || f.size < 1_000_000) continue;
      // read the last 1 MB, which holds the EOCD + central directory of a ~300-entry zip
      const slice = f.slice(Math.max(0, f.size - 1048576));
      const buf = new Uint8Array(await slice.arrayBuffer());
      let eocd = -1;
      for (let i = buf.length - 22; i >= 0; i -= 1) {
        if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) { eocd = i; break; }
      }
      if (eocd < 0) { found.push({ path: path + '/' + name, size: f.size, error: 'no EOCD in the last 1 MB' }); continue; }
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const count = dv.getUint16(eocd + 10, true);
      const cdSize = dv.getUint32(eocd + 12, true);
      const cdOff = dv.getUint32(eocd + 16, true);
      let start = buf.length - (f.size - cdOff);
      if (start < 0 || start >= buf.length - 46) { found.push({ path: path + '/' + name, size: f.size, error: 'CD offset outside the read window: ' + cdOff + ' / ' + f.size }); continue; }
      const names = [];
      let p = start;
      let total = 0;
      for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
        if (p + 46 > buf.length || dv.getUint32(p, true) !== 0x02014b50) break;
        const csize = dv.getUint32(p + 20, true);
        const uncomp = dv.getUint32(p + 24, true);
        const nameLen = dv.getUint16(p + 28, true);
        const extraLen = dv.getUint16(p + 30, true);
        const cmtLen = dv.getUint16(p + 32, true);
        const nm = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
        total += uncomp;
        if (nm.indexOf(filterUpper) >= 0) names.push({ name: nm, size: uncomp, csize });
        p += 46 + nameLen + extraLen + cmtLen;
      }
      found.push({ path: path + '/' + name, size: f.size, entries: count, cdSize, total, names });
    }
  }
  await walk(root, '');
  return found;
}, filter ? filter.toUpperCase() : '');
for (const f of res) {
  console.log('==', f.path, f.size, 'bytes, entries:', f.entries, 'parsed total:', f.total, f.error || '');
  for (const m of (f.names || []).sort((a, b) => a.name.localeCompare(b.name))) console.log('  ', m.size, m.name);
}
await ctx.close();
