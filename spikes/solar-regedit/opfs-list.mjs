// List the OPFS tree of a profile: paths + sizes (no payload transfer).
// Usage: node spikes/solar-regedit/opfs-list.mjs <profile-dir> [base]
// Lists the profile's OPFS tree (paths + sizes, no payload).
import { chromium } from '@playwright/test';
const profile = process.argv[2];
const base = process.argv[3] || 'http://localhost:8764';
const ctx = await chromium.launchPersistentContext(profile, { headless: true, args: ['--disable-dev-shm-usage'] });
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(base + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
const out = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const res = [];
  async function walk(dir, path) {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') { await walk(h, path + '/' + name); continue; }
      const f = await h.getFile();
      res.push({ path: path + '/' + name, size: f.size });
    }
  }
  await walk(root, '');
  return res;
});
for (const f of out) console.log(f.size, f.path);
await ctx.close();
