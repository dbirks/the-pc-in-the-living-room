/*
 * verify.mjs — two measurements this round's compat entry claims, taken straight
 * out of the running app's own storage (no emulator boot, ~10 s):
 *
 *   1. the installed js-dos *bundle*'s zip central directory, filtered to the
 *      Video-for-Windows members the recipe declares: proves ADR 0021 `member`
 *      extraction really put them in C:\WINDOWS\SYSTEM at install time;
 *   2. the Dexie `logs` table, filtered to save/Keep-going warnings, plus every
 *      `saves` row: this title's filesystem diff is ~82 MB, over
 *      src/runtime/jsdos.ts's SAVE_COPY_LIMIT (16 MB), so the app must not write a
 *      save row — and the app's own log line is the evidence either way.
 *
 *   node spikes/mb69-vfw/verify.mjs --profile ~/.cache/rl-work/mb69-vfw/p1 \
 *        --base http://127.0.0.1:8763 [--password mb69-vfw]
 */
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const BASE = flag('base', 'http://127.0.0.1:8763');
const PROFILE = flag('profile', '').replace(/^~/, process.env.HOME ?? '');
const PASSWORD = flag('password', 'mb69-vfw');
const GAME = flag('game', 'math-blaster-6-9');
const WANT = /^(MSVIDEO\.DLL|AVIFILE\.DLL|MCIAVI\.DRV|COMPOBJ\.DLL|MSACM\.DLL|MSACM\.DRV|MSADPCM\.ACM|IMAADPCM\.ACM|ACMCMPRS\.DLL|ICCVID\.DRV|MSVIDC\.DRV|MSRLE\.DRV|DISPDIB\.DLL|DBOXMPI\.DRV|SYSTEM\.INI|WIN\.INI)$/i;

const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: true, viewport: { width: 800, height: 600 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(`${BASE}/`, { waitUntil: 'load', timeout: 60_000 });
await page.waitForTimeout(1500);
if (await page.getByTestId('admin-login').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(1200);
}

const out = await page.evaluate(async (gameId) => {
  const root = await navigator.storage.getDirectory();
  const walk = async (dir, path = '') => {
    const hits = [];
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === 'directory') hits.push(...await walk(handle, `${path}/${name}`));
      else hits.push({ path: `${path}/${name}`, size: (await handle.getFile()).size });
    }
    return hits;
  };
  const files = await walk(root);
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open('retro-learning');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const all = (store) => new Promise((r) => {
    const q = db.transaction(store, 'readonly').objectStore(store).getAll();
    q.onsuccess = () => r(q.result);
  });
  const pull = async (path, start, end) => {
    const segs = path.split('/').filter(Boolean);
    let handle = await navigator.storage.getDirectory();
    for (const s of segs.slice(0, -1)) handle = await handle.getDirectoryHandle(s);
    let f = await (await handle.getFileHandle(segs[segs.length - 1])).getFile();
    f = f.slice(start, Math.min(end, f.size));
    const b = new Uint8Array(await f.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  };
  return {
    files: files.filter((f) => /\.jsdos($|\.)/i.test(f.path) || /changes/i.test(f.path)),
    saves: (await all('saves')).filter((r) => r.gameId === gameId),
    logs: (await all('logs')).filter((r) => /save|Keep|large|diff/i.test(`${r.message ?? ''} ${r.detail ?? ''}`)).slice(-14),
  };
}, GAME);

// The installed bundle is a zip: read its central directory out of the OPFS file.
const bundle = out.files.find((f) => /_bundle_game\.jsdos$/i.test(f.path)) ?? out.files.find((f) => /\.jsdos$/i.test(f.path));
let entries = [];
if (bundle) {
  const b64 = await page.evaluate(async ({ path, size }) => {
    const segs = path.split('/').filter(Boolean);
    let handle = await navigator.storage.getDirectory();
    for (const s of segs.slice(0, -1)) handle = await handle.getDirectoryHandle(s);
    let f = await (await handle.getFileHandle(segs[segs.length - 1])).getFile();
    f = f.slice(Math.max(0, size - 262144));
    const b = new Uint8Array(await f.arrayBuffer());
    let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return btoa(s);
  }, { path: bundle.path, size: bundle.size });
  const tail = Buffer.from(b64, 'base64');
  const eocd = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'binary'));
  if (eocd >= 0) {
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    let p = tail.length - cdSize - (tail.length - (eocd + 22)) >= 0 ? tail.length - cdSize - (tail.length - eocd - 22) : 0;
    // the central directory sits directly before the EOCD + comment
    p = eocd - cdSize;
    for (let i = 0; i < count && p + 46 <= tail.length; i += 1) {
      if (tail.readUInt32LE(p) !== 0x02014b50) break;
      const size = tail.readUInt32LE(p + 24);
      const nameLen = tail.readUInt16LE(p + 28);
      const extraLen = tail.readUInt16LE(p + 30);
      const cmtLen = tail.readUInt16LE(p + 32);
      entries.push({ name: tail.subarray(p + 46, p + 46 + nameLen).toString('latin1'), size });
      p += 46 + nameLen + extraLen + cmtLen;
    }
  }
}

console.log(`bundle: ${bundle ? `${bundle.path} ${bundle.size} B` : 'NOT FOUND'} — central directory read: ${entries.length} entries`);
const mine = entries.filter((e) => WANT.test(e.name.split('/').pop() ?? ''));
for (const e of mine) console.log(`  ${e.name} ${e.size}`);
console.log(`  (SYSTEM subfolder entries in the bundle: ${entries.filter((e) => /SYSTEM\//i.test(e.name)).length})`);
console.log('saves rows for this game:', JSON.stringify(out.saves));
console.log('log rows about saving:');
for (const l of out.logs) console.log(`  [${l.level}] ${l.message}${l.detail ? ` — ${JSON.stringify(l.detail).slice(0, 160)}` : ''}`);
await ctx.close();
