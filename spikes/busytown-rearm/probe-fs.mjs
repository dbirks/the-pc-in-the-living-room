import { chromium } from '@playwright/test';
import path from 'node:path'; import os from 'node:os';
const CACHE = path.join(os.homedir(), '.cache/rl-work/busytown-rearm');
const ctx = await chromium.launchPersistentContext(path.join(CACHE, 'profile', 'run'), { headless: true, viewport: { width: 1024, height: 768 }, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
const page = ctx.pages()[0] ?? await ctx.newPage();
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto('http://127.0.0.1:8759/player.html?bundle=/bundles/t8-tstfile.jsdos&kiosk=true&nocursor=false&capture=false&backend=dosbox&opfs=t8-probe', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240_000 });
await page.waitForTimeout(20000);
console.log('[stdout]', (await page.evaluate(() => window.__stdout ?? [])).join(' | ').slice(0, 400));
try { const t = await page.evaluate(() => window.__tree()); console.log('[tree]', JSON.stringify(t).slice(0, 600)); } catch (e) { console.log('[tree err]', String(e).slice(0, 200)); }
const flat = (n, pre) => [{ p: pre + n.name, d: n }, ...(n.nodes ?? []).flatMap((k) => flat(k, pre + n.name + '/'))];
const hits = await page.evaluate(() => window.__tree());
const want = flat(hits, '').filter((e) => /rarm\.txt$/i.test(e.p)).map((e) => e.p);
console.log('[paths]', want);
for (const f of want) {
  try { const b = await page.evaluate((p0) => window.__read(p0), f); console.log('[read', f, '] bytes=' + (b?.length ?? -1) + ' text=' + Buffer.from(b ?? []).toString('latin1').replace(/\r/g, '\\r').slice(0, 400)); }
  catch (e) { console.log('[read err', f, ']', String(e).slice(0, 160)); break; }
}
console.log('[alive]', await page.evaluate(() => window.__ready));
await ctx.close();
