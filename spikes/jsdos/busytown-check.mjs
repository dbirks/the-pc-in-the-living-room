import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const PROFILE = process.env.HOME + '/.cache/rl-busytown';
const SHOTS = process.env.HOME + '/.cache/rl-busytown-shots';
mkdirSync(PROFILE, { recursive: true }); mkdirSync(SHOTS, { recursive: true });
const BASE = 'http://localhost:4173';
const context = await chromium.launchPersistentContext(PROFILE, { headless: true, viewport: { width: 1280, height: 800 }, acceptDownloads: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? await context.newPage();
let n = 0;
const snap = async (name) => { n += 1; const f = `${SHOTS}/${String(n).padStart(2,'0')}-${name}.png`; await page.screenshot({ path: f }); console.log('[shot]', f); };
const mem = () => page.evaluate(() => { const m = performance.memory; return m ? `heap=${(m.usedJSHeapSize/1048576).toFixed(0)}MB/${(m.jsHeapSizeLimit/1048576).toFixed(0)}MB` : 'n/a'; });
const trace = [];
page.on('console', (m) => { const t = `[${m.type()}] ${m.text()}`; trace.push(t); if (/zip_to_fs|DosEditor|error|Error|memory|quota|mount|cycles/i.test(t)) console.log(t.slice(0, 300)); });
page.on('pageerror', (e) => { trace.push(`[pageerror] ${e.message}`); console.log('[pageerror]', String(e).slice(0, 400)); });

await page.goto(BASE + '/');
await page.waitForTimeout(1500);
if (await page.getByTestId('setup-start').isVisible().catch(() => false)) {
  if (await page.getByTestId('setup-start').isVisible().catch(() => false)) await page.getByTestId('setup-start').click();
  await page.getByTestId('setup-password').fill('sunflower-lantern');
  await page.getByTestId('setup-password2').fill('sunflower-lantern');
  await page.getByTestId('setup-submit').click();
  await page.waitForURL('**/admin/add', { timeout: 30000 });
}
const already = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('retro-learning'); r.onsuccess = () => { const a = r.result.transaction('games','readonly').objectStore('games').getAll(); a.onsuccess = () => res(a.result.find(g => /busytown/i.test(g.id))?.id ?? null); }; r.onerror = () => res(null); }));
if (already === null) {
await page.getByTestId('add-tab-search').click();
await page.getByTestId('add-search-input').fill('msdos_Richard_Scarrys_Busytown_1993');
await page.getByTestId('add-search-submit').click();
await page.waitForSelector('[data-testid^=add-search-result-]', { timeout: 90000 });
const hits = await page.locator('[data-testid^=add-search-result-]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
console.log('[search] hits', hits.slice(0, 6));
const id = (hits.find((h) => /busytown/i.test(h)) ?? hits[0]).replace('add-search-result-', '');
await page.getByTestId(`add-search-result-${id}`).click();
await page.waitForSelector(`[data-testid=add-detail-${id}]`, { timeout: 60000 });
console.log('[detail]', await page.locator(`[data-testid=add-detail-${id}]`).innerText().then((t) => t.replace(/\s+/g, ' ').slice(0, 700)));
await snap('detail');
await page.getByTestId(`add-install-${id}`).click();
await page.waitForURL('**/admin/install/**', { timeout: 30000 });
const t0 = Date.now();
console.log('[build] started', await mem());
await page.waitForFunction(() => document.querySelector('[data-testid=install-state]')?.textContent === 'done', null, { timeout: 1800000 });
console.log(`[build] DONE in ${((Date.now() - t0) / 1000).toFixed(0)}s`, await mem());
} else { console.log('[install] already installed as', already); }
const gameId = await page.evaluate(() => new Promise((res) => { const r = indexedDB.open('retro-learning'); r.onsuccess = () => { const a = r.result.transaction('games','readonly').objectStore('games').getAll(); a.onsuccess = () => res((a.result.find(g => /busytown/i.test(g.id)) ?? a.result[0]).id); }; }));
console.log('[game id]', gameId);
const switchOn = async (loc) => { for (let i = 0; i < 4 && !(await loc.isChecked().catch(() => false)); i += 1) { await loc.click().catch(() => undefined); await page.waitForTimeout(700); } };
if (await page.getByTestId('install-approved').isVisible().catch(() => false)) await switchOn(page.getByTestId('install-approved'));
const unlock = async () => {
  if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
    await page.getByTestId('login-password').fill('sunflower-lantern');
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(1500);
  }
};
await page.goto(BASE + '/admin/library');
await unlock();
await switchOn(page.getByTestId(`library-approve-${gameId}`));
await page.goto(BASE + '/');
await page.getByTestId(`shelf-tile-${gameId}`).click();
const tb = Date.now();
try { await page.waitForSelector('[data-testid=play-home]', { timeout: 420000 }); console.log(`[play] RUNNING in ${((Date.now()-tb)/1000).toFixed(0)}s`, await mem()); }
catch { console.log('[play] NOT RUNNING', await mem()); console.log(await page.evaluate(() => document.querySelector('.child-stage')?.innerHTML.slice(0, 600))); await snap('stuck'); process.exit(1); }
await page.waitForTimeout(20000); await snap('game-20s');
await page.mouse.move(640, 400); await page.mouse.click(640, 400); await page.waitForTimeout(8000); await snap('click-center');
for (let i = 0; i < Number(process.env.SPACE ?? 2); i += 1) { await page.keyboard.press('Space'); await page.waitForTimeout(6000); await snap(`space-${i+1}`); }
const box = await page.locator('.child-stage canvas').first().boundingBox();
console.log('[canvas box]', JSON.stringify(box));
await page.getByTestId('play-home').click();
const tSave = Date.now();
await page.getByTestId('done-home').waitFor({ timeout: 300000 });
console.log(`[save] overlay answered after ${((Date.now() - tSave) / 1000).toFixed(1)}s`);
await snap('menu');
const tHome = Date.now();
await page.getByTestId('done-home').click();
await page.waitForSelector('[data-testid=child-home]', { timeout: 300000 });
console.log(`[home] back on shelf after ${((Date.now() - tHome) / 1000).toFixed(1)}s`);
const saves = await page.evaluate(sizesInSaves);
console.log('[saves]', saves);
const thumb = await page.evaluate(readSaves);
console.log('[db.saves]', thumb);

function readSaves() {
  return new Promise((res) => {
    const request = indexedDB.open('retro-learning');
    request.onsuccess = () => {
      const all = request.result.transaction('saves', 'readonly').objectStore('saves').getAll();
      all.onsuccess = () => res(all.result.map((x) => `${x.gameId} ${x.kind} ${(x.data.size / 1048576).toFixed(2)}MB thumb=${x.thumbnail ? (x.thumbnail.size / 1024).toFixed(0) + 'KB' : 'none'}`));
      all.onerror = () => res('unreadable');
    };
    request.onerror = () => res('no db');
  });
}

async function sizesInSaves() {
  const root = await navigator.storage.getDirectory();
  const jsdos = await root.getDirectoryHandle('jsdos');
  const saves = await jsdos.getDirectoryHandle('saves');
  const out = [];
  for await (const [name, handle] of saves.entries()) {
    if (handle.kind === 'file') out.push(`${name} ${((await handle.getFile()).size / 1048576).toFixed(2)}MB`);
  }
  return out.join(' | ') || 'empty';
}
console.log('[opfs]', sizes.join('\n         '));
const quota = await page.evaluate(async () => { const q = await navigator.storage.estimate(); return `usage=${(q.usage/1048576).toFixed(0)}MB quota=${(q.quota/1048576).toFixed(0)}MB`; });
console.log('[quota]', quota);
await context.close();
