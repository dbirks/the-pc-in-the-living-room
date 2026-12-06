// ScummVM WebAssembly spike test (Playwright *library*, plain node — no test
// runner needed):  node spikes/scummvm/run.spec.mjs [--fresh] [--headed]
//                                                          [--coop-coep] [--port N]
//
// Against the locally served self-hosted bundle (run spikes/scummvm/fetch.sh
// first) this proves, and records to artifacts/*.png + artifacts/evidence.json:
//   1. the wasm build boots, dlopen()s the engine plugin and starts the
//      Putt-Putt Goes to the Moon demo
//   2. the canvas shows animated game video (pixel diff with no input)
//   3. audio is really mixed and non-silent (level sampled at the Web Audio
//      master output; a 0.3-amplitude control tone proves the tap works)
//   4. keyboard input reaches ScummVM (Ctrl+F5 opens the global main menu)
//   5. mouse input reaches ScummVM  (clicking "Save" opens a dialog)
//   6. what happens on save, where the save directory lives, and that the
//      IDBFS-backed profile (config + saves) survives a browser restart

import { spawn } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SPIKE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACTS = path.join(SPIKE_DIR, 'artifacts');
const USER_DATA = path.join(SPIKE_DIR, '.userdata');
const argv = process.argv.slice(2);
const flagVal = (n, f) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : f; };
const PORT = Number(flagVal('port', process.env.PORT || 9417));
const BASE = `http://127.0.0.1:${PORT}/`;
const FRESH = argv.includes('--fresh');
const HEADED = argv.includes('--headed');
const COOP_COEP = argv.includes('--coop-coep');
const LAUNCH_ARGS = '--path=/data/games/puttmoon-dos-demo-us puttmoon-dos-demo-us';
const PROBE_SAVE = '/home/web_user/saves/spike-persistence-probe.txt';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const require = createRequire(import.meta.url);
async function loadPlaywright() {
  const tries = [
    process.env.PLAYWRIGHT_PATH, 'playwright', 'playwright-core',
    path.join(os.homedir(), 'spike-tmp/pw/node_modules/playwright'),
    path.join(os.homedir(), 'dev/cert-renewal-help/node_modules/playwright'),
  ].filter(Boolean);
  for (const t of tries) {
    try { const mod = require(t); if (mod?.chromium) return { pw: mod, from: t }; } catch { /* next */ }
  }
  throw new Error('playwright not resolvable; install it or set PLAYWRIGHT_PATH=/abs/path/to/playwright');
}

// ---------------------------------------------------------------- PNG decode
// Minimal decoder for the 8-bit RGBA/RGB non-interlaced PNGs Chromium writes,
// so the spike needs no image library.
function decodePng(buf) {
  let pos = 8;
  const idat = [];
  let ihdr = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0) throw new Error('unsupported PNG ' + JSON.stringify(ihdr));
  const channels = ihdr.color === 6 ? 4 : ihdr.color === 2 ? 3 : (() => { throw new Error('unsupported colour type ' + ihdr.color); })();
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = ihdr.w * channels;
  const out = Buffer.alloc(ihdr.h * stride);
  let p = 0;
  for (let y = 0; y < ihdr.h; y++) {
    const filter = raw[p++];
    const line = raw.subarray(p, p + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error('bad PNG filter ' + filter);
      cur[x] = v & 0xff;
    }
    p += stride;
  }
  return { width: ihdr.w, height: ihdr.h, channels, data: out };
}

// Pixel diff of an optional region (fractions of the image, {x,y,w,h}).
function diffPng(aBuf, bBuf, region) {
  const a = decodePng(aBuf), b = decodePng(bBuf);
  if (a.width !== b.width || a.height !== b.height) return { error: `size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}` };
  const x0 = region ? Math.floor(a.width * region.x) : 0;
  const x1 = region ? Math.ceil(a.width * (region.x + region.w)) : a.width;
  const y0 = region ? Math.floor(a.height * region.y) : 0;
  const y1 = region ? Math.ceil(a.height * (region.y + region.h)) : a.height;
  let changed = 0, sum = 0, max = 0, n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * a.channels;
      let d = 0;
      for (let ch = 0; ch < 3; ch++) d = Math.max(d, Math.abs(a.data[i + ch] - b.data[i + ch]));
      sum += d; n++;
      if (d > 8) changed++;
      if (d > max) max = d;
    }
  }
  return { changedPct: +((100 * changed) / Math.max(1, n)).toFixed(2), meanDiff: +(sum / Math.max(1, n)).toFixed(1), maxDiff: max, pixels: n };
}

// Locate the scummmodern launcher dialog: it is a large *contiguous* flat orange
// panel, so take the most common orange colour, then require that its pixels form
// a plausible centred rectangle.  Diff-based detection alone is not enough: the
// demo also pauses on static title screens, which looks identical to a modal.
function findDialogBox(img) {
  const tally = new Map();
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    const p = i * img.channels, r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
    if (r > 185 && g > 110 && b < 90 && r - b > 110) {
      const key = (r << 16) | (g << 8) | b;
      tally.set(key, (tally.get(key) || 0) + 1);
    }
  }
  for (const [key, count] of [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4)) {
    if (count < 8000) continue;
    const r = (key >> 16) & 255, g = (key >> 8) & 255, b = key & 255;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, hit = 0;
    for (let i = 0; i < n; i++) {
      const q = i * img.channels;
      if (Math.abs(img.data[q] - r) < 6 && Math.abs(img.data[q + 1] - g) < 6 && Math.abs(img.data[q + 2] - b) < 6) {
        hit++;
        const x = i % img.width, y = (i / img.width) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, fill = hit / (w * h);
    if (hit > 8000 && w > 140 && w < img.width * 0.6 && h > 180 && h < img.height * 0.9 && fill > 0.18
      && Math.abs((x0 + w / 2) / img.width - 0.5) < 0.2 && y0 / img.height > 0.12) {
      return { x0, y0, w, h, fill: +fill.toFixed(2), hit, colour: `${r},${g},${b}` };
    }
  }
  return null;
}
function findDialogBoxOf(buf) { return findDialogBox(decodePng(buf)); }

const MENU_REGION = { x: 0.36, y: 0.27, w: 0.29, h: 0.46 };      // scummmodern global menu
const MESSAGE_REGION = { x: 0.30, y: 0.44, w: 0.40, h: 0.12 };   // message box over it

const evidence = { startedAt: new Date().toISOString(), launch: LAUNCH_ARGS, checks: {}, results: {}, consoleErrors: [], serverLog: [], scummvmStdout: [], failures: [] };
function say(title, items) {
  console.log(`\n### ${title}`);
  for (const line of [].concat(items)) console.log('  ' + line);
  evidence.checks[title] = [].concat(items);
}
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  evidence.results[name] = { ok: !!ok, detail: String(detail ?? '') };
  if (!ok) evidence.failures.push(name);
  return !!ok;
}

// Runs in the page: list a directory tree of the Emscripten FS.
const FS_WALK = (root) => {
  const out = [];
  const walk = (dir, depth) => {
    let names = [];
    try { names = window.Module.FS.readdir(dir); } catch { return; }
    for (const name of names) {
      if (name === '.' || name === '..') continue;
      const p = dir === '/' ? '/' + name : dir + '/' + name;
      let st;
      try { st = window.Module.FS.stat(p); } catch { continue; }
      const isDir = window.Module.FS.isDir(st.mode);
      out.push({ p, size: st.size, isDir, mtime: st.mtime });
      if (isDir && depth > 0) walk(p, depth - 1);
    }
  };
  walk(root, 4);
  return out;
};

async function main() {
  await mkdir(ARTIFACTS, { recursive: true });
  if (FRESH) await rm(USER_DATA, { recursive: true, force: true });

  const server = spawn(process.execPath, [path.join(SPIKE_DIR, 'serve.mjs'), '--port', String(PORT), ...(COOP_COEP ? ['--coop-coep'] : [])],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (c) => { for (const l of String(c).split('\n').filter(Boolean)) evidence.serverLog.push(l); });
  server.stderr.on('data', (c) => evidence.serverLog.push('STDERR ' + String(c).trim()));
  for (let i = 0; i < 60 && !evidence.serverLog.some((l) => l.includes('listening')); i++) await sleep(100);
  if (!evidence.serverLog.some((l) => l.includes('listening'))) throw new Error('server did not start:\n' + evidence.serverLog.join('\n'));

  const { pw, from } = await loadPlaywright();
  console.log(`playwright: ${from}\nserver:     ${BASE}${COOP_COEP ? ' with COOP/COEP headers' : ' without COOP/COEP (single threaded build)'}\nprofile:    ${USER_DATA}${FRESH ? ' (wiped)' : ''}`);

  const launch = () => pw.chromium.launchPersistentContext(USER_DATA, {
    headless: !HEADED,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    // No --mute-audio: with the audio output muted, ScummVM stops taking input
    // (the Ctrl+F5 hotkey is ignored); the analyser tap measures the signal
    // inside the graph, so nothing needs to be audible for the check.
    args: ['--autoplay-policy=no-user-gesture-required'],
  });

  let context = await launch();
  let page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') evidence.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => evidence.consoleErrors.push('pageerror: ' + e.message));

  let exitCode = 0;
  try {
    // ---- 1. boot -----------------------------------------------------------
    const t0 = Date.now();
    await page.goto(BASE + '#' + encodeURI(LAUNCH_ARGS), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__spike?.booted, null, { timeout: 240000 });
    const bootMs = Date.now() - t0;
    await sleep(2500);

    const stdout = await page.evaluate(() => window.__spike.out);
    evidence.scummvmStdout = stdout;
    const box = await page.locator('#canvas').boundingBox();
    const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
    const grab = (name) => page.screenshot({ path: path.join(ARTIFACTS, name), clip });
    const clickCanvas = (fx, fy) => page.mouse.click(Math.round(box.x + box.width * fx), Math.round(box.y + box.height * fy));
    const env = await page.evaluate(async () => ({
      args: window.Module?.arguments?.join(' '),
      idb: window.indexedDB.databases ? (await window.indexedDB.databases()).map((x) => `${x.name || '(unnamed)'} v${x.version}`) : [],
      persisted: navigator.storage?.persisted ? await navigator.storage.persisted() : null,
    }));
    const picked = stdout.find((l) => /User picked target/i.test(l)) || '';
    say('boot', [
      `ScummVM command line: ${env.args}`,
      `"${picked.trim()}" after ${bootMs} ms`,
      `IndexedDB databases: ${env.idb.join(', ') || '(none)'}`,
      `navigator.storage.persisted(): ${env.persisted}  <- storage is NOT yet pinned; the app must call navigator.storage.persist() on a user gesture`,
      `stdout lines captured: ${stdout.length}`,
      ...stdout.filter((l) => /ScummVM|picked target|voices|Filesystem|WARNING|ERROR/i.test(l)).slice(0, 8).map((l) => 'out| ' + l),
    ]);
    check('demo target launched', /User picked target/i.test(picked), picked.trim());
    const fatal = stdout.filter((l) => /could not find any engine|could not find any game|no game detected|Aborted|corrupt|Error running game/i.test(l));
    check('no fatal errors', fatal.length === 0, fatal.slice(0, 2).join(' | ') || 'clean');
    check('engine plugin was dlopen()ed', evidence.serverLog.some((l) => /libscumm\.so/.test(l)), 'see server log: //data/plugins/libscumm.so');

    // ---- 2. keyboard input: global main menu -------------------------------
    // The canvas has tabindex=-1, so ScummVM only sees keystrokes once a click has
    // focused it.  The demo swallows the hotkey during scripted cutscenes, so try
    // repeatedly.  A dialog is detected by the launcher *pausing* the game (two
    // frames 1.2 s apart become identical) together with a big change in the area
    // where the menu draws — scene changes alone never freeze the picture.
    await page.locator('#canvas').click({ position: { x: 16, y: 16 } });
    await sleep(600);
    let preMenu = await page.screenshot({ clip });
    let menuShot = preMenu, menuDiff = { changedPct: 0 }, pausedDiff = { changedPct: 100 }, attempts = 0;
    let menuBounds = null;   // set once the dialog is detected
    for (let attempt = 1; attempt <= 12; attempt++) {
      attempts = attempt;
      await page.keyboard.press('Control+F5');
      await sleep(900);
      const a = await page.screenshot({ clip });
      await sleep(1200);
      const b = await page.screenshot({ clip });
      pausedDiff = diffPng(a, b);
      menuDiff = diffPng(preMenu, a, MENU_REGION);
      if (findDialogBoxOf(a)) {
        menuBounds = findDialogBoxOf(a);
        menuShot = a;
        await page.screenshot({ path: path.join(ARTIFACTS, '06-global-menu.png'), clip });
        break;
      }
      menuShot = a;
      await page.screenshot({ path: path.join(ARTIFACTS, `06-global-menu-${attempt}.png`), clip });
      preMenu = await page.screenshot({ clip });
      await sleep(2500);
    }
    const menuOpened = !!menuBounds;
    if (menuOpened && !menuBounds) menuBounds = findDialogBoxOf(menuShot);
    say('keyboard input (Ctrl+F5 = global main menu)', [
      `events the page saw: ${JSON.stringify(await page.evaluate(() => window.__spike.input.slice(-4)))}`,
      `attempt ${attempts}: found the launcher panel (${menuBounds ? `${menuBounds.w}x${menuBounds.h} at (${menuBounds.x0},${menuBounds.y0}), fill ${menuBounds.fill}, colour ${menuBounds.colour}` : 'nothing'}); game paused as expected: ${(pausedDiff.changedPct || 0) < 0.3}% change between two frames`,
      `menu opened: ${menuOpened}; dialog box found at ${menuBounds ? `${menuBounds.w}x${menuBounds.h} at (${menuBounds.x0},${menuBounds.y0})` : 'nothing'}`,
      'screenshots: artifacts/06-global-menu*.png',
    ]);
    check('keyboard input reaches ScummVM', menuOpened, `launcher panel detected on try ${attempts}`);

    // ---- 3. mouse input ----------------------------------------------------
    if (menuOpened && menuBounds) {
      // Buttons of the scummmodern global menu, as fractions of the dialog box
      // (measured on artifacts/06-global-menu.png): Resume 0.26, Load 0.37,
      // Save 0.44, OK in the message box 0.51.
      const at = (fy) => clickCanvas((menuBounds.x0 + menuBounds.w / 2) / 1280, (menuBounds.y0 + menuBounds.h * fy) / 800);
      await at(0.44);                                   // "Save"
      await sleep(1500);
      const saveDialog = await grab('07-after-click-save.png');
      const dialogDiff = diffPng(menuShot, saveDialog, {
        x: menuBounds.x0 / 1280, y: menuBounds.y0 / 800,
        w: menuBounds.w / 1280, h: menuBounds.h / 800,
      });
      const stillPaused = diffPng(saveDialog, await page.screenshot({ clip }));
      say('mouse input (click "Save" in the menu)', [
        `dialog-area diff after the click: ${JSON.stringify(dialogDiff)}`,
        `dialog still open (two frames identical): ${JSON.stringify(stillPaused)}`,
        'screenshot: artifacts/07-after-click-save.png',
      ]);
      check('mouse input reaches ScummVM', (dialogDiff.changedPct || 0) > 10 && (stillPaused.changedPct || 0) < 1,
        `dialog area changed ${dialogDiff.changedPct}%, picture stayed frozen (${stillPaused.changedPct}%)`);
      // What that box says (read off artifacts/07-after-click-save.png):
      //   "This game does not support saving from the menu. Use in game interface"
      // i.e. this demo never lets the launcher write a save file, so the save
      // directory has to be verified by writing into it directly (step 6).
      await at(0.51);                                   // "OK"
      await sleep(1200);
      await grab('08-after-ok.png');
      await at(0.26);                                   // "Resume"
      await sleep(1200);
    } else if (menuOpened) {
      await clickCanvas(640 / 1280, 381 / 800);
      await sleep(1200);
      await grab('07-after-click-save.png');
      check('mouse input reaches ScummVM', false, 'menu opened but its box could not be located');
    } else {
      const around = (fx, fy) => ({ x: fx - 0.06, y: fy - 0.09, w: 0.12, h: 0.18 });
      await clickCanvas(0.3, 0.35); await sleep(900);
      const shotA = await grab('07-cursor-a.png');
      await clickCanvas(0.68, 0.62); await sleep(900);
      const shotB = await grab('07-cursor-b.png');
      const atB = diffPng(shotA, shotB, around(0.68, 0.62));
      say('mouse input (cursor follows the pointer)', [
        `diff around the second click position: ${JSON.stringify(atB)}`,
        'screenshots: artifacts/07-cursor-a.png 07-cursor-b.png',
      ]);
      check('mouse input reaches ScummVM', (atB.changedPct || 0) > 3, `${atB.changedPct}% of pixels changed around the new cursor position`);
    }

    // ---- 4. video ----------------------------------------------------------
    // The demo opens with an animated cutscene and later settles on a near-static
    // title screen, so sample several 3 s intervals and keep the largest change.
    let prev = await grab('01-game-a.png');
    const idlePairs = [];
    for (let i = 2; i <= 5; i++) {
      await sleep(3000);
      const next = await grab(`0${i}-game.png`);
      idlePairs.push({ pair: `0${i - 1}/0${i}`, ...diffPng(prev, next) });
      prev = next;
    }
    const idle = idlePairs.reduce((a, b) => ((b.changedPct || 0) > (a.changedPct || 0) ? b : a));
    say('video', [
      ...idlePairs.map((d) => `${d.pair}: ${d.changedPct}% of pixels changed, mean ${d.meanDiff} (no input)`),
      'screenshots: artifacts/01-game-a.png ... 05-game.png',
    ]);
    check('canvas shows animated game video', (idle.changedPct || 0) > 0.5, `largest idle change ${idle.changedPct}% of pixels between frames 3 s apart`);

    // ---- 5. audio ----------------------------------------------------------
    // The demo alternates loud cutscenes with near-silent stills, so poll for a
    // while, and honk the horn (the smiley on the dashboard) to force a sound.
    const levels = [];
    for (let i = 0; i < 8; i++) {
      levels.push(await page.evaluate(() => window.__spike.outputLevel()));
      if (Math.max(...levels.map((l) => l.peak)) < 0.01 && i === 4) {
        await clickCanvas(305 / 1280, 690 / 800);   // Putt-Putt's horn
      }
      await sleep(1300);
    }
    const audio = await page.evaluate(() => window.__spike.audio.map((r) => ({
      name: r.name, state: r.state, clock: +r.ctx.currentTime.toFixed(2),
      scriptProcessors: r.createCalls, taps: r.taps,
    })));
    const control = await page.evaluate(async () => {
      const rec = window.__spike.audio.find((r) => r.analyser);
      if (!rec) return { error: 'no analyser tap on any context' };
      const osc = rec.ctx.createOscillator(); osc.frequency.value = 440;
      const gain = rec.ctx.createGain(); gain.gain.value = 0.3;
      osc.connect(gain); gain.connect(rec.analyser); gain.connect(rec.ctx.destination);
      osc.start();
      await new Promise((r) => setTimeout(r, 400));
      const lvl = window.__spike.outputLevel();
      osc.stop();
      return lvl;
    });
    say('audio', [
      ...audio.map((a) => `${a.name}: state=${a.state} clock=${a.clock}s createScriptProcessor=${a.scriptProcessors} master taps=${a.taps}`),
      `output level samples (ScummVM only): ${levels.map((l) => `peak ${l.peak}/rms ${l.rms}`).join('  ')}`,
      `control tone (0.3 amplitude sine) at the same tap: ${JSON.stringify(control)}  <- proves the tap measures real signal`,
    ]);
    const best = Math.max(...levels.map((l) => l.peak));
    check('audio output is non-silent', best > 0.01 && audio.some((a) => a.state === 'running'), `max ScummVM peak ${best}, control tone read ${control.peak ?? control.error}`);

    // ---- 6. save location + persistence of the IDBFS profile --------------
    // upstream backends/saves/posix/posix-saves.cpp registers, for EMSCRIPTEN,
    // savepath = $HOME/saves -> /home/web_user/saves, which is inside the IDBFS
    // mount made by backends/fs/emscripten/emscripten-fs-factory.cpp.
    // Because the demo refuses menu saves, write a probe file there by hand:
    // whatever an engine writes there is persisted the same way.
    const walk = () => page.evaluate(FS_WALK, '/home/web_user');
    const homeBefore = await walk();
    const writeProbe = await page.evaluate((file) => {
      const FS = window.Module.FS;
      try { FS.mkdir('/home/web_user/saves'); } catch { /* already there */ }
      FS.writeFile(file, 'scummvm wasm spike: proves IDBFS persistence of the saves directory\n');
      return { listed: FS.readdir('/home/web_user/saves').join(' ') };
    }, PROBE_SAVE);
    say('saves directory (IDBFS at $HOME/saves)', [
      `before: ${homeBefore.map((f) => `${f.p}${f.isDir ? '/' : ` (${f.size}B)`}`).join(', ')}`,
      `wrote ${PROBE_SAVE}; directory now: ${writeProbe.listed}`,
      'waiting 12 s so IDBFS autoPersist can flush to IndexedDB',
    ]);
    await sleep(12000);

    // ---- 7. restart the browser and look again -----------------------------
    await context.close();
    context = await launch();
    page = await context.newPage();
    page.on('pageerror', (e) => evidence.consoleErrors.push('restart pageerror: ' + e.message));
    await page.goto(BASE + '#' + encodeURI(LAUNCH_ARGS), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__spike?.booted, null, { timeout: 240000 });
    await sleep(8000);
    const box2 = await page.locator('#canvas').boundingBox();
    await page.screenshot({ path: path.join(ARTIFACTS, '09-restart.png'), clip: { x: Math.round(box2.x), y: Math.round(box2.y), width: Math.round(box2.width), height: Math.round(box2.height) } });
    const home2 = await page.evaluate(FS_WALK, '/home/web_user');
    const idb2 = await page.evaluate(async () => (await window.indexedDB.databases()).map((x) => `${x.name || '(unnamed)'} v${x.version}`));
    const keptProbe = home2.find((f) => f.p === PROBE_SAVE);
    const fmt = (list) => list.map((f) => `${f.p}${f.isDir ? '/' : ` (${f.size}B)`}`);
    say('browser restart', [
      `IndexedDB databases: ${idb2.join(', ')}`,
      `files under /home/web_user: ${fmt(home2).join(', ')}`,
      `probe save file survived: ${keptProbe ? `${keptProbe.p} (${keptProbe.size}B)` : 'NO'}`,
      'screenshot: artifacts/09-restart.png',
    ]);
    check('config survives browser restart', home2.some((f) => /scummvm\.ini$/.test(f.p)), 'scummvm.ini present in a fresh browser context on the same profile');
    check('saves directory survives browser restart', !!keptProbe, keptProbe ? `${keptProbe.p} (${keptProbe.size}B)` : `${PROBE_SAVE} disappeared`);
  } catch (err) {
    exitCode = 1;
    check('run completed without throwing', false, String(err).split('\n').slice(0, 3).join(' / '));
    try { await page.screenshot({ path: path.join(ARTIFACTS, '99-failure.png') }); } catch { /* ignore */ }
  } finally {
    const missing = [...new Set(evidence.serverLog.filter((l) => l.startsWith('LOG 404')).map((l) => l.replace('LOG 404 ', '')))];
    const ok200 = evidence.serverLog.filter((l) => l.startsWith('LOG 200'));
    say('http requests served', [
      `${ok200.length} ok, ${missing.length} distinct 404s`,
      `404s: ${missing.join(', ') || '(none)'}`,
      `game data fetched: ${ok200.filter((l) => /\/data\/games\//.test(l)).map((l) => l.split(' ')[2]).join(', ')}`,
    ]);
    const errs = [...new Set(evidence.consoleErrors)];
    console.log('### page console errors (deduped, first 12)');
    for (const e of errs.slice(0, 12)) console.log('  ' + e);
    evidence.consoleErrors = errs;
    evidence.serverLog404 = missing;
    evidence.checks.results = evidence.results;
    evidence.checks.failures = evidence.failures;
    await writeFile(path.join(ARTIFACTS, 'evidence.json'), JSON.stringify(evidence, null, 2));
    server.kill();
    await context?.close().catch(() => {});
    console.log(`\n${evidence.failures.length === 0 ? 'ALL CHECKS PASSED' : `${evidence.failures.length} CHECK(S) FAILED`} — evidence: ${path.join(ARTIFACTS, 'evidence.json')}`);
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error('FATAL', err);
  console.error(evidence.serverLog.slice(-20).join('\n'));
  process.exit(2);
});
