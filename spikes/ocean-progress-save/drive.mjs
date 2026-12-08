/*
 * drive.mjs — ocean-cue-save: an INTERACTIVE runner over the app, for one launch session.
 *
 * Why not the JSON step files spikes/ocean-c5/run.mjs drives? Because on the mixed-mode
 * cue disc nobody yet knows which video mode msbsea takes (round 7 saw its own 720x400,
 * round 8's survivors painted the opening at what looks like 640x480) or whether the disc
 * still iconises the game behind a dialog. Click coordinates therefore have to be decided
 * by looking at a screenshot, which the phase-per-process model cannot do without closing
 * the launch it is trying to catch. So: this driver holds ONE browser session open and
 * takes its instructions from a JSONL inbox, while I read its screenshots.
 *
 *   node spikes/ocean-cue-save/drive.mjs --phase restart \
 *        --profile ~/.cache/rl-work/ocean-cue-save/p1 \
 *        --shots ~/.cache/rl-work/ocean-cue-save/shots --cmd ~/.cache/rl-work/ocean-cue-save/cmd \
 *        --timeout 840000
 *
 * Inbox   <cmd>/inbox.jsonl   appended JSON commands; the driver reads what it has not
 *                             seen and appends what it did to <cmd>/log.txt + a JSONL
 *                             transcript <cmd>/transcript.jsonl.
 * Commands: {"cmd":"shot","name":"700-x","desc":"...","keep":true}   screenshot + stats
 *           {"cmd":"box","name":"700-x","guest":[640,480]}           measure picture box
 *           {"cmd":"click","pos":[gx,gy]}                            guest coords (box map)
 *           {"cmd":"page","pos":[x,y]}                              raw page pixels
 *           {"cmd":"key","k":"Enter"} | {"cmd":"type","text":"zoe"}
 *           {"cmd":"wait","ms":20000}
 *           {"cmd":"status"}                                        alive? errors? audio?
 *           {"cmd":"persist"}                                       storage persisted/quota
 *           {"cmd":"changes","tag":"x"}                             list the js-dos changes ZIP
 *           {"cmd":"member","want":"c/mskids/msbocean/system/band.ini"}  print one member
 *           {"cmd":"home"}                                           Home + let the app save
 *           {"cmd":"quit"}
 *
 * Git is read-only here; nothing this file does touches the repo's tracked files.
 */
import { chromium } from '@playwright/test';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pngjs from 'pngjs';
import zlib from 'node:zlib';

const { PNG } = pngjs;
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const has = (n) => argv.includes(`--${n}`);

const BASE = flag('base', 'http://127.0.0.1:8781');
const GAME = flag('game', 'msb-ocean');
const PHASE = flag('phase', 'restart'); // restart = the cold launch; play = first boot
const PROFILE = resolve(flag('profile', '').replace(/^~/, process.env.HOME ?? ''));
const SHOTS = resolve(flag('shots', '').replace(/^~/, process.env.HOME ?? ''));
const CMDD = resolve(flag('cmd', '').replace(/^~/, process.env.HOME ?? ''));
const PASSWORD = flag('password', 'c5-sweep');
const INBOX = resolve(CMDD, 'inbox.jsonl');
const LOGFILE = resolve(CMDD, 'log.txt');
const TAPE = resolve(CMDD, 'transcript.jsonl');
if (!GAME || !existsSync(PROFILE)) { console.error('--game and an existing --profile are required'); process.exit(2); }
mkdirSync(SHOTS, { recursive: true });
mkdirSync(CMDD, { recursive: true });

const TIMEOUT_MS = Number(flag('timeout', '840000'));
const LIFE_MS = Number(flag('life', '600000')); // 10 min hard: home, log, close, exit
let watchdogFired = false;
const t0 = Date.now();
const secs = () => Math.round((Date.now() - t0) / 1000);
const log = (...a) => {
  const line = `[drive ${PHASE} @${secs()}s] ${a.join(' ')}`;
  console.log(line);
  appendFileSync(LOGFILE, line + '\n');
};
const tape = (o) => appendFileSync(TAPE, JSON.stringify({ at: new Date().toISOString(), secs: secs(), ...o }) + '\n');

let context = null;
let page = null;
const counters = { keys: 0, clicks: 0, shots: 0, pauseCards: 0 };
const errors = [];      // pageerror strings (the wasm aborts land here)
const notes = [];

const watchdog = setTimeout(() => {
  watchdogFired = true;
  log(`WATCHDOG: no progress for ${TIMEOUT_MS / 60000} min`);
  finish(1);
}, TIMEOUT_MS);
watchdog.unref();

async function finish(code) {
  try { clearTimeout(watchdog); } catch { /* gone */ }
  try {
    if (page && !page.isClosed()) await page.screenshot({ path: resolve(SHOTS, `end-${PHASE}.png`) });
  } catch { /* the page may already be gone */ }
  writeFileSync(resolve(CMDD, 'summary.json'), JSON.stringify({
    phase: PHASE, ok: code === 0, watchdog: watchdogFired, secs: secs(),
    counters, errors, notes, abortAt: abortAt === null ? null : abortAt,
  }, null, 2));
  log(`RESULT ok=${code === 0} secs=${secs()} keys=${counters.keys} clicks=${counters.clicks} errors=${errors.length} abortAt=${abortAt === null ? 'no' : abortAt + 's'}`);
  try { if (context) await context.close(); } catch { /* closing */ }
  process.exit(code);
}

async function launchBrowser() {
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required'],
  });
  await context.grantPermissions(['persistent-storage']).catch((e) => log(`grant persistent-storage refused: ${String(e).slice(0, 70)}`));
  page = context.pages()[0] ?? (await context.newPage());
  // The abort is the number this run is after: record WHEN it happened, in seconds
  // after the tile tap, and keep the session alive so the shot after it proves the
  // canvas never repaints.
  page.on('pageerror', (e) => {
    const s = String(e).slice(0, 250);
    errors.push(s);
    if (/unreachable|null function|RuntimeError/i.test(s) && abortAt === null) {
      abortAt = secsInner();
      log(`ABORT ${abortAt}s after the launch: ${s.slice(0, 120)}`);
      tape({ event: 'abort', secs: abortAt, error: s });
    }
    log('[pageerror]', s.slice(0, 160));
  });
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' && !/favicon/.test(t)) errors.push(t.slice(0, 200));
    if (/RuntimeError|unreachable|null function|ErrnoError|imgmount/i.test(t)) log(`[${m.type()}] ${t.slice(0, 160)}`);
  });
}
let abortAt = null;

async function goto(path) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'load', timeout: 60_000 });
}

async function unlock() {
  await goto('/');
  await page.waitForTimeout(800);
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
  return 'already';
}

async function dismissPauseCard(max = 3) {
  let n = 0;
  for (let i = 0; i < max; i += 1) {
    const keep = page.getByTestId('done-keep-playing');
    if (!(await keep.isVisible().catch(() => false))) break;
    await keep.click().catch(() => undefined);
    n += 1;
    await page.waitForTimeout(1200);
  }
  if (n) {
    counters.pauseCards += n;
    notes.push(`dismissed the app pause card ${n}x`);
    log(`dismissed the app pause card ${n}x`);
  }
  return n;
}

/** The child's Play screen for this game; T0 for the abort clock is the tile tap. */
async function openGame(expectOverlay) {
  await goto('/');
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  const tile = page.getByTestId(`shelf-tile-${GAME}`);
  await tile.waitFor({ state: 'visible', timeout: 30_000 });
  t0Ref.value = Date.now();
  await tile.click();
  await page.waitForFunction(() => {
    const d = (s) => document.querySelector(`[data-testid="${s}"]`);
    return Boolean(d('play-screen') || d('ready-keep-going') || d('ready-start-over') || d('play-loading'));
  }, null, { timeout: 60_000 });
  let overlay = 'none';
  for (let i = 0; i < 60 && overlay === 'none'; i += 1) {
    if (await page.getByTestId('ready-keep-going').isVisible().catch(() => false)) overlay = 'keep-going';
    else if (await page.getByTestId('ready-start-over').isVisible().catch(() => false)) overlay = 'start-over';
    else await page.waitForTimeout(1000);
  }
  notes.push(`ready overlay: ${overlay}`);
  log(`ready overlay: ${overlay}`);
  if (overlay === 'keep-going') await page.getByTestId('ready-keep-going').click();
  else if (overlay === 'start-over') {
    if (expectOverlay === 'keep-going') { notes.push('START-OVER offered, not keep-going: nothing pressed'); log('start-over offered on a cold launch: NOT clicked'); return overlay; }
    await page.getByTestId('ready-start-over').click();
  }
  await page.waitForFunction(() => Boolean(document.querySelector('.child-stage canvas')), null, { timeout: 300_000 });
  await dismissPauseCard(6);
  await page.locator('.child-stage canvas').first().click({ position: { x: 20, y: 20 }, force: true }).catch(() => undefined);
  await page.waitForTimeout(1500);
  return overlay;
}
const t0Ref = { value: 0 };
function secsInner() { return Math.round((Date.now() - t0Ref.value) / 1000); }

async function goHomeAndSave() {
  await page.getByTestId('play-home').click();
  await page.waitForSelector('[data-testid="done-overlay"]', { timeout: 120_000 });
  const saving = await page.getByTestId('play-saving').isVisible().catch(() => false);
  log(`Home pressed (saving overlay visible: ${saving})`);
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid="child-home"]', { timeout: 30_000 });
  notes.push(`home with saving overlay: ${saving}`);
  return saving;
}

/* ---------- canvas / guest coordinates (copied from spikes/ocean-syscaps/run.mjs) ---------- */
async function canvasBox() {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll('canvas')];
    if (!all.length) return null;
    const canvas = all.map((c) => {
      const r = c.getBoundingClientRect();
      return { c, area: r.width * r.height };
    }).sort((a, b) => b.area - a.area)[0].c;
    const r = canvas.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: canvas.width, ih: canvas.height };
  });
}

let picture = null; // {left, top, scale, w, h, gw, gh}
async function toPage(gx, gy) {
  const b = await canvasBox();
  if (b === null) throw new Error('no game canvas on screen');
  if (picture === null) {
    const scale = Math.min(b.w / b.iw, b.h / b.ih);
    const dw = b.iw * scale;
    const dh = b.ih * scale;
    return { x: b.x + (b.w - dw) / 2 + (gx / b.iw) * dw, y: b.y + (b.h - dh) / 2 + (gy / b.ih) * dh };
  }
  return { x: picture.left + gx * picture.scale, y: picture.top + gy * (picture.h / picture.gh) };
}

async function clickAt(x, y) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.waitForTimeout(70);
  await page.mouse.up();
  counters.clicks += 1;
}

function pngStats(png) {
  const { width, height, data } = png;
  const hist = new Set();
  let sum = 0;
  let white = 0;
  let n = 0;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 30000)));
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      hist.add(((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3));
      sum += data[i] + data[i + 1] + data[i + 2];
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) white += 1;
      n += 1;
    }
  }
  return { colors: hist.size, mean: Number((sum / (n * 3)).toFixed(1)), white: Number(((100 * white) / n).toFixed(1)) };
}

function diffPct(aFile, bFile) {
  const a = PNG.sync.read(readFileSync(aFile));
  const b = PNG.sync.read(readFileSync(bFile));
  if (a.width !== b.width || a.height !== b.height) return -1;
  let changed = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4 * 5) {
    n += 1;
    const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
    if (d > 24) changed += 1;
  }
  return Number(((100 * changed) / n).toFixed(2));
}

const shotFiles = new Map();
async function shot(name, desc) {
  const file = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: file });
  counters.shots += 1;
  const png = PNG.sync.read(readFileSync(file));
  const st = pngStats(png);
  shotFiles.set(name, file);
  const rec = { cmd: 'shot', name, desc: desc ?? null, secs: secsInner(), file, bytes: readFileSync(file).length, ...st };
  tape(rec);
  log(`shot ${name}@${rec.secs}s: colours=${st.colors} mean=${st.mean} bytes=${rec.bytes}${desc ? ` — ${desc}` : ''}`);
  return file;
}

/** The picture box = the bounding rect of the non-black art, minus the app's own HUD. */
function measureBox(file, guest) {
  const png = PNG.sync.read(readFileSync(file));
  const { width, height, data } = png;
  let minx = 1e9, maxx = -1, miny = 1e9, maxy = -1;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4;
      if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) {
        if (x < 150 && y < 150) continue;
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
      }
    }
  }
  if (maxx < 0) return null;
  const w = maxx - minx + 1;
  const [gw, gh] = guest ?? [640, 480];
  const scale = w / gw;
  picture = { left: minx, top: miny, scale, w, h: gh * scale, gw, gh };
  log(`BOX from ${file.split('/').pop()}: left=${minx} top=${miny} scale=${scale.toFixed(3)} aspect=${(w / (maxy - miny + 1)).toFixed(4)} (${w}x${maxy - miny + 1} for a ${gw}x${gh} guest)`);
  notes.push(`picture box ${gw}x${gh}: left=${minx} top=${miny} w=${w} h=${maxy - miny + 1}`);
  return picture;
}

/* ---------- OPFS reads (same code as spikes/ocean-syscaps/run.mjs) ---------- */
async function pullFromOpfs(path, start = 0, end = null) {
  const parts = path.split('/');
  const bytes = await page.evaluate(async ({ segs, s, e }) => {
    let handle = await navigator.storage.getDirectory();
    for (const seg of segs.slice(0, -1)) handle = await handle.getDirectoryHandle(seg);
    let file = await (await handle.getFileHandle(segs[segs.length - 1])).getFile();
    if (s !== null || e !== null) file = file.slice(s ?? 0, e ?? file.size);
    const buf = new Uint8Array(await file.arrayBuffer());
    let str = '';
    for (let i = 0; i < buf.length; i += 0x8000) str += String.fromCharCode(...buf.subarray(i, 0x8000 + i));
    return { size: buf.length, b64: btoa(str) };
  }, { segs: parts, s: start, e: end });
  return Buffer.from(bytes.b64, 'base64');
}

function zipEntriesFromCd(cd, count) {
  const entries = [];
  let p = 0;
  for (let i = 0; i < count; i += 1) {
    if (cd.readUInt32LE(p) !== 0x02014b50) break;
    const csize = cd.readUInt32LE(p + 20);
    const size = cd.readUInt32LE(p + 24);
    const method = cd.readUInt16LE(p + 10);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const offset = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString('latin1');
    entries.push({ name, size, csize, method, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function changesList() {
  const files = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const jsdos = await root.getDirectoryHandle('jsdos').then((d) => d.getDirectoryHandle('saves'));
    const names = [];
    for await (const [name, handle] of jsdos.entries()) {
      if (handle.kind === 'file') names.push({ name, size: (await handle.getFile()).size });
    }
    return names;
  }).catch((e) => `ERROR ${String(e).slice(0, 120)}`);
  return files;
}

async function phaseChanges(tag) {
  const files = await changesList();
  log(`changes files: ${JSON.stringify(files)}`);
  for (const f of (Array.isArray(files) ? files : [])) {
    if (!/zip|changes/i.test(f.name)) continue;
    const tail = await pullFromOpfs(`jsdos/saves/${f.name}`, Math.max(0, f.size - 65557));
    const eocd = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'binary'));
    if (eocd < 0) { log(`${f.name}: no EOCD`); continue; }
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    const cd = await pullFromOpfs(`jsdos/saves/${f.name}`, cdOff, cdOff + cdSize);
    const entries = zipEntriesFromCd(cd, count);
    const list = entries.map((e) => `${e.name} ${e.size}`).join('\n');
    const out = resolve(CMDD, `guest-tree-${tag}.txt`);
    writeFileSync(out, `${f.name} ${f.size} B, ${entries.length} entries\n${list}\n`);
    log(`--- ${f.name} (${f.size} B, ${entries.length} entries) → ${out}`);
    for (const e of entries) {
      if (/bd\d+\.(pag|gvd|str)|band\.ini|reg\.dat|msacm\.ini/i.test(e.name)) log(`    * ${e.name} ${e.size}`);
    }
  }
}

async function phaseMember(want) {
  const files = await changesList();
  const zips = (Array.isArray(files) ? files : []).filter((f) => /changes|zip/i.test(f.name));
  if (!zips.length) throw new Error('no changes zip in OPFS');
  const f = zips.sort((a, b) => b.size - a.size)[0];
  const tail = await pullFromOpfs(`jsdos/saves/${f.name}`, Math.max(0, f.size - 65557));
  const eocd = tail.lastIndexOf(Buffer.from('PK\u0005\u0006', 'binary'));
  const cd = await pullFromOpfs(`jsdos/saves/${f.name}`, tail.readUInt32LE(eocd + 16), tail.readUInt32LE(eocd + 16) + tail.readUInt32LE(eocd + 12));
  const found = zipEntriesFromCd(cd, tail.readUInt16LE(eocd + 10));
  const hit = found.find((e) => e.name.toLowerCase() === want.toLowerCase());
  if (!hit) throw new Error(`member '${want}' not among ${found.length} entries`);
  const head = await pullFromOpfs(`jsdos/saves/${f.name}`, hit.offset, hit.offset + 30);
  const ln = head.readUInt16LE(26);
  const le = head.readUInt16LE(28);
  const data = await pullFromOpfs(`jsdos/saves/${f.name}`, hit.offset + 30 + ln + le, hit.offset + 30 + ln + le + hit.csize);
  const bytes = hit.method === 8 ? zlib.inflateRawSync(data) : data;
  log(`member ${hit.name}: ${bytes.length} B`);
  writeFileSync(resolve(CMDD, `member-${want.replace(/[^\w]+/g, '_')}-${hit.size}.txt`), bytes);
  appendFileSync(LOGFILE, ';;; ' + bytes.toString('latin1') + '\n');
}

async function statusLine() {
  const st = await page.evaluate(() => ({
    url: location.pathname,
    canvas: document.querySelectorAll('canvas').length,
    trouble: Boolean(document.querySelector('[data-testid="play-trouble"], [data-testid="trouble-screen"]')),
    stage: Boolean(document.querySelector('.child-stage canvas')),
    playStatus: document.querySelector('[data-testid="play-status"]')?.textContent?.slice(0, 120) ?? null,
    pause: Boolean(document.querySelector('[data-testid="done-keep-playing"]')),
  })).catch((e) => ({ dead: String(e).slice(0, 80) }));
  log(`status: ${JSON.stringify(st)}`);
  tape({ cmd: 'status', ...st });
  return st;
}

async function persistLine() {
  const p = await page.evaluate(async () => {
    const persisted = await navigator.storage.persisted();
    const q = await navigator.storage.estimate();
    return { persisted, usage: q.usage, quota: q.quota };
  }).catch((e) => `ERROR ${String(e).slice(0, 80)}`);
  log(`persist: ${JSON.stringify(p)}`);
  notes.push(`persist: ${JSON.stringify(p)}`);
  return p;
}

/* ---------- the inbox loop ---------- */
let inboxOffset = 0;
async function readInbox() {
  if (!existsSync(INBOX)) return [];
  const size = statSync(INBOX).size;
  if (size <= inboxOffset) return [];
  const fd = readFileSync(INBOX);
  const chunk = fd.subarray(inboxOffset).toString('utf8');
  inboxOffset = size;
  const out = [];
  for (const line of chunk.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { out.push(JSON.parse(t)); } catch (e) { log(`bad inbox line: ${t.slice(0, 80)} (${String(e).slice(0, 40)})`); }
  }
  return out;
}

async function runCommand(c) {
  await dismissPauseCard();
  switch (c.cmd) {
    case 'shot': await shot(c.name, c.desc); break;
    case 'box': {
      const f = shotFiles.get(c.name) ?? resolve(SHOTS, `${c.name}.png`);
      if (!existsSync(f)) { log(`box: no shot ${c.name}`); break; }
      measureBox(f, c.guest);
      break;
    }
    case 'click': {
      const p = await toPage(c.pos[0], c.pos[1]);
      await clickAt(p.x, p.y);
      log(`click guest ${c.pos} → page ${Math.round(p.x)},${Math.round(p.y)}`);
      tape({ cmd: 'click', pos: c.pos, page: [Math.round(p.x), Math.round(p.y)] });
      break;
    }
    case 'page':
      await clickAt(c.pos[0], c.pos[1]);
      log(`page-click ${c.pos}`);
      tape({ cmd: 'page', pos: c.pos });
      break;
    case 'key':
      await page.keyboard.press(c.k);
      counters.keys += 1;
      log(`key ${c.k}`);
      tape({ cmd: 'key', k: c.k });
      break;
    case 'type':
      await page.keyboard.type(c.text, { delay: 80 });
      log(`type ${c.text}`);
      tape({ cmd: 'type', text: c.text });
      break;
    case 'wait':
      await page.waitForTimeout(c.ms);
      break;
    case 'changed': {
      const a = shotFiles.get(c.a) ?? resolve(SHOTS, `${c.a}.png`);
      const b = shotFiles.get(c.b) ?? resolve(SHOTS, `${c.b}.png`);
      const pct = diffPct(a, b);
      log(`changed ${c.a}→${c.b}: ${pct}%`);
      tape({ cmd: 'changed', a: c.a, b: c.b, pct });
      break;
    }
    case 'audio': {
      const a = await page.evaluate(() => {
        const w = window;
        return { contexts: w.__rl_audio_contexts ?? null, note: 'no tap installed in the shipped app' };
      }).catch(() => null);
      log(`audio: ${JSON.stringify(a)}`);
      break;
    }
    case 'status': await statusLine(); break;
    case 'persist': await persistLine(); break;
    case 'changes': await phaseChanges(c.tag ?? String(secs())); break;
    case 'member': await phaseMember(c.want); break;
    case 'home': await goHomeAndSave(); break;
    case 'note': notes.push(c.text); log(`note: ${c.text}`); break;
    case 'quit': return false;
    default: log(`unknown command ${c.cmd}`);
  }
  return true;
}

async function main() {
  await launchBrowser();
  await unlock();
  if (PHASE === 'install') throw new Error('install runs through spikes/ocean-syscaps/run.mjs');
  await openGame(PHASE === 'restart' ? 'keep-going' : 'any');
  abortAt = null;
  let lastInbox = Date.now();
  for (;;) {
    const cmds = await readInbox();
    if (cmds.length) {
      lastInbox = Date.now();
      for (const c of cmds) {
        const keepGoing = await runCommand(c);
        if (!keepGoing) return finish(0);
      }
    }
    if (Date.now() - t0Ref.value > LIFE_MS) {
      log(`LIFE limit ${LIFE_MS / 1000}s after the tap: homing and closing`);
      await shot(`life-end-${PHASE}`, 'the state when the 10-minute life limit expired');
      try { await goHomeAndSave(); } catch (e) { log(`home at the life limit failed: ${String(e).slice(0, 80)}`); }
      return finish(0);
    }
    if (Date.now() - lastInbox > 300_000) {
      log('no inbox traffic for 5 min: homing and closing');
      try { await goHomeAndSave(); } catch { /* gone */ }
      return finish(0);
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

try {
  await main();
} catch (e) {
  log('FATAL ' + String(e).slice(0, 200));
  if (page) await page.screenshot({ path: resolve(SHOTS, `fatal-${PHASE}.png`) }).catch(() => undefined);
  await finish(1);
}
