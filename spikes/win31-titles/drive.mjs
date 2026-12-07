/*
 * drive.mjs — interactive driver for the win31-titles run.
 *
 * Keeps ONE headless Chromium open on a profile so the Windows guest boots
 * once and every wizard page / hotspot is probed inside that same session.
 * Control is a tiny HTTP server (JSON POST /): the orchestrator worker curls
 * commands, looks at the returned pixel stats + the saved screenshots, and
 * decides the next click.
 *
 *   node spikes/win31-titles/drive.mjs --profile /abs/dir --shots docs/screenshots/msb-human-body --port 9317 --base http://127.0.0.1:8744
 *
 * Commands: see handle() below. Guest coordinates are 640x480 (the canvas
 * intrinsic size); toPage() honours the app's letterbox, like
 * spikes/win31/app-play.mjs (from which most helpers are taken unchanged).
 */
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import pngjs from 'pngjs';
const { PNG } = pngjs;

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const BASE = flag('base', 'http://127.0.0.1:8744');
const PROFILE = resolve(flag('profile', process.cwd() + '/.p-drive'));
const SHOTS = resolve(flag('shots', 'spikes/win31-titles/shots'));
const PORT = Number(flag('port', 9317));
const PASSWORD = flag('password', 'win31-titles');
mkdirSync(SHOTS, { recursive: true });

let context = null;
let page = null;
let lastShot = null;

async function launch() {
  mkdirSync(PROFILE, { recursive: true });
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /ErrnoError|imgmount|Mounting|zip_to_fs|install|FATAL|abort/i.test(t)) console.error(`[${m.type()}]`, t.slice(0, 200));
  });
  page.on('pageerror', (e) => console.error('[pageerror]', String(e).slice(0, 200)));
}

async function goto(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'load', timeout: 60_000 });
}

async function unlock() {
  await goto('/');
  await page.waitForTimeout(600);
  if (await page.getByTestId('setup-screen').isVisible().catch(() => false)) {
    if (await page.getByTestId('setup-start').isVisible().catch(() => false)) await page.getByTestId('setup-start').click();
    await page.getByTestId('setup-password').fill(PASSWORD);
    await page.getByTestId('setup-password2').fill(PASSWORD);
    await page.getByTestId('setup-submit').click();
    await page.waitForURL('**/admin/add', { timeout: 30_000 });
    return 'setup';
  }
  if (await page.getByTestId('admin-login').isVisible().catch(() => false)) {
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
    return 'login';
  }
  if (await page.getByTestId('parent-gear').isVisible().catch(() => false)) {
    await page.getByTestId('parent-gear').click();
    await page.waitForURL('**/admin/login', { timeout: 15_000 });
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(800);
    return 'gear';
  }
  return 'unknown';
}

async function canvasBox() {
  return page.evaluate(() => {
    const canvas = document.querySelector('.child-stage canvas') ?? document.querySelector('canvas');
    if (!canvas) return null;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: canvas.width, ih: canvas.height };
  });
}

async function toPage(gx, gy) {
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  const scale = Math.min(b.w / b.iw, b.h / b.ih);
  return { x: b.x + (b.w - b.iw * scale) / 2 + (gx / b.iw) * b.iw * scale,
           y: b.y + (b.h - b.ih * scale) / 2 + (gy / b.ih) * b.ih * scale };
}

async function clickGuest(gx, gy) {
  const p = await toPage(gx, gy);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  return { page: [Math.round(p.x), Math.round(p.y)] };
}

function pixelStats(png) {
  const { width, height, data } = png;
  const hist = new Map();
  let white = 0; let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 30000)));
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    hist.set(`${data[i] >> 5},${data[i + 1] >> 5},${data[i + 2] >> 5}`, true);
    if (data[i] > 235 && data[i + 1] > 235 && data[i + 2] > 235) white += 1;
    n += 1;
  }
  return { colors: hist.size, white: Number(((100 * white) / n).toFixed(1)) };
}

async function shot(name) {
  const b = await canvasBox();
  if (b === null) throw new Error('no canvas for shot ' + name);
  const file = resolve(SHOTS, `${name}.png`);
  mkdirSync(dirname(file), { recursive: true });
  await page.screenshot({ path: file, clip: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.w), height: Math.round(b.h) } });
  const png = PNG.sync.read(readFileSync(file));
  const st = pixelStats(png);
  let diff = null;
  if (lastShot && existsSync(lastShot.file)) diff = diffPct(readFileSync(lastShot.file), readFileSync(file));
  lastShot = { name, file };
  return { name, file, bytes: readFileSync(file).length, ...st, diffFromPrev: diff, prev: lastShot.name };
}

function diffPct(bufA, bufB) {
  const a = PNG.sync.read(bufA); const b = PNG.sync.read(bufB);
  if (a.width !== b.width || a.height !== b.height) return -1;
  let changed = 0; let n = 0;
  for (let i = 0; i < a.data.length; i += 4 * 5) {
    n += 1;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 24) changed += 1;
  }
  return Number(((100 * changed) / n).toFixed(2));
}

async function openGame(game, keepGoing = false) {
  await goto('/');
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  const tile = page.getByTestId(`shelf-tile-${game}`);
  await tile.waitFor({ state: 'visible', timeout: 30_000 });
  await tile.click();
  await page.waitForFunction(() => {
    const d = (s) => document.querySelector(`[data-testid="${s}"]`);
    return Boolean(d('play-screen') || d('ready-keep-going') || d('ready-start-over') || d('play-loading'));
  }, null, { timeout: 60_000 });
  let overlay = 'none';
  if (keepGoing && (await page.getByTestId('ready-keep-going').isVisible().catch(() => false))) {
    overlay = 'keep-going'; await page.getByTestId('ready-keep-going').click();
  } else if (await page.getByTestId('ready-start-over').isVisible().catch(() => false)) {
    overlay = 'start-over'; await page.getByTestId('ready-start-over').click();
  }
  await page.waitForFunction(() => Boolean(document.querySelector('.child-stage canvas')), null, { timeout: 300_000 });
  await page.locator('.child-stage canvas').first().click({ position: { x: 20, y: 20 }, force: true }).catch(() => undefined);
  await page.waitForTimeout(1500);
  return { overlay };
}

async function goHomeAndSave() {
  await page.getByTestId('play-home').click();
  await page.waitForSelector('[data-testid="done-overlay"]', { timeout: 120_000 });
  const saving = await page.getByTestId('play-saving').isVisible().catch(() => false);
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  return { savingOverlay: saving };
}

async function saveRows(gameId) {
  return page.evaluate(async (gid) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('retro-learning'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const rows = await new Promise((r) => { const all = db.transaction('saves', 'readonly').objectStore('saves').getAll(); all.onsuccess = () => r(all.result); });
    return rows.filter((row) => row.gameId === gid).map((row) => ({ id: row.id, kind: row.kind, opfsPath: row.opfsPath, createdAt: row.createdAt }));
  }, gameId);
}

async function opfsTree() {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const walk = async (dir, path, depth) => {
      const out = [];
      if (depth > 4) return out;
      for await (const [name, h] of dir.entries()) {
        if (h.kind === 'file') out.push({ path: `${path}/${name}`, size: (await h.getFile()).size });
        else out.push(...await walk(h, `${path}/${name}`, depth + 1));
      }
      return out;
    };
    const r = {};
    for (const top of ['jsdos', 'games']) {
      try { r[top] = await walk(await root.getDirectoryHandle(top), top, 0); } catch { r[top] = null; }
    }
    return r;
  });
}

const handle = async (cmd) => {
  switch (cmd.c) {
    case 'start': await launch(); return { profile: PROFILE };
    case 'unlock': return { how: await unlock() };
    case 'goto': await goto(cmd.path); return { url: page.url() };
    case 'game': return await openGame(cmd.id, Boolean(cmd.keep));
    case 'click': { const r = await clickGuest(cmd.x, cmd.y); return { guest: [cmd.x, cmd.y], ...r }; }
    case 'clickhost': await page.mouse.click(cmd.x, cmd.y); return { host: [cmd.x, cmd.y] };
    case 'testid': {
      const loc = page.getByTestId(cmd.testid);
      if (cmd.act === 'click') await loc.click();
      else if (cmd.act === 'fill') { await loc.fill(cmd.text); }
      else if (cmd.act === 'text') return { text: (await loc.textContent())?.slice(0, 300) };
      else if (cmd.act === 'visible') return { visible: await loc.isVisible().catch(() => false) };
      await page.waitForTimeout(cmd.after ?? 500);
      return { testid: cmd.testid, act: cmd.act };
    }
    case 'wait': await page.waitForTimeout(Math.min(cmd.ms, 120000)); return { waited: cmd.ms };
    case 'shot': return await shot(cmd.name);
    case 'diff': return { pct: diffPct(readFileSync(resolve(SHOTS, `${cmd.a}.png`)), readFileSync(resolve(SHOTS, `${cmd.b}.png`))) };
    case 'idle': { const a = await shot(cmd.from ?? '__idle-a'); await page.waitForTimeout(Math.min(cmd.ms, 120000)); const b = await shot(cmd.to ?? '__idle-b'); return { idlePct: diffPct(readFileSync(a.file), readFileSync(b.file)) }; }
    case 'key': await page.keyboard.press(cmd.k); return { key: cmd.k };
    case 'eval': return { value: await page.evaluate(cmd.js) };
    case 'cachepatch': {
      // Replace a string inside a workbox-precached asset, so a patched build
      // is what the installed service worker keeps serving after reloads.
      return await page.evaluate(async (spec) => {
        const names = await caches.keys();
        const done = [];
        for (const cacheName of names) {
          const cache = await caches.open(cacheName);
          const keys = await cache.keys();
          for (const req of keys) {
            if (!req.url.includes(spec.url)) continue;
            const res = await cache.match(req);
            if (!res) continue;
            const body = await res.text();
            if (!body.includes(spec.find)) continue;
            const patched = body.split(spec.find).join(spec.replace);
            const headers = new Headers(res.headers);
            headers.delete('content-length');
            await cache.put(req, new Response(patched, { headers }));
            done.push({ cache: cacheName, len: patched.length });
          }
        }
        return { done };
      }, { url: cmd.url, find: cmd.find, replace: cmd.replace });
    }
    case 'home': return await goHomeAndSave();
    case 'saves': return { rows: await saveRows(cmd.id) };
    case 'opfs': return { tree: await opfsTree() };
    case 'status': return { url: page.url(), canvas: await canvasBox() };
    case 'fullshot': { const file = resolve(SHOTS, `${cmd.name}.png`); await page.screenshot({ path: file }); return { file }; }
    case 'restartbrowser': { await context.close(); context = null; page = null; await launch(); return { restarted: true }; }
    case 'fresh': { if (context) throw new Error('close first'); rmSync(PROFILE, { recursive: true, force: true }); return { wiped: PROFILE }; }
    case 'quit': { if (context) await context.close(); server.close(); return { bye: true }; }
    default: throw new Error('unknown cmd ' + cmd.c);
  }
};

const server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', async () => {
    let out; let ok = true;
    try { out = await handle(JSON.parse(body || '{}')); }
    catch (e) { ok = false; out = { error: String(e).split('\n')[0] }; }
    res.writeHead(ok ? 200 : 500, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  });
});
server.listen(PORT, '127.0.0.1', () => console.log(`drive on ${PORT}, profile ${PROFILE}, shots ${SHOTS}`));
