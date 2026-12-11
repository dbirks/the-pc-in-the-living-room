/*
 * drive.mjs — Playwright driver for the win95-dosboxx spike.
 *
 *   node drive.mjs --port 8831 --steps steps/boot.json --q 'cd=none' --shots shots/x
 *
 * Steps (JSON array):
 *   {"untilReady":true,"timeout":240000}
 *   {"untilDesk":true,"timeout":240000}    waits for __spike.deskMs (watcher)
 *   {"watch":true}                         start the page-side frame watcher
 *   {"wait":4000} {"shot":"name","desc":"…"} {"frame":true}
 *   {"click":[x,y]} {"dbl":[x,y]} {"rclick":[x,y]} {"drag":[[x1,y1],[x2,y2]]} {"move":[x,y]}
 *   {"key":"Enter"} {"keys":["Enter","Down"]} {"type":"text"}
 *   {"eval":"await window.__spike.frame()"} {"logs":true} {"mem":true}
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', 8831));
const BASE = `http://127.0.0.1:${PORT}`;
const PROFILE = resolve(import.meta.dirname, flag('profile', '.p'));
const SHOTS = resolve(flag('shots', 'shots'));
const STEPS = JSON.parse(readFileSync(resolve(flag('steps', '')), 'utf8'));
const Q = flag('q', '');
mkdirSync(SHOTS, { recursive: true });

const out = { q: Q, steps: [], errors: [], console: [], shots: [] };
const log = (...a) => console.log('[drive]', ...a);
let context = null, page = null;

async function launch() {
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  page = context.pages()[0] ?? (await context.newPage());
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error' || /imgmount|Mounting|BOOT|panic|ErrnoError|FATAL|Out of memory|ide/i.test(t)) {
      if (out.console.length < 400) { out.console.push(`${m.type()} ${t.slice(0, 240)}`); log(`[${m.type()}] ${t.slice(0, 180)}`); }
    }
  });
  page.on('pageerror', (e) => { out.errors.push(String(e).slice(0, 300)); log('[pageerror]', String(e).slice(0, 200)); });
  const url = `${BASE}/player.html?${Q}`;
  log('goto', url);
  await page.goto(url, { waitUntil: 'load', timeout: 120_000 });
}
async function close() { if (context) await context.close().catch(() => undefined); context = null; page = null; }

async function canvasBox() {
  return page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, iw: c.width, ih: c.height };
  });
}
async function toPage(gx, gy) {
  const b = await canvasBox();
  if (!b) throw new Error('no canvas');
  const s = Math.min(b.w / b.iw, b.h / b.ih);
  return { x: b.x + (b.w - b.iw * s) / 2 + (gx / b.iw) * (b.iw * s), y: b.y + (b.h - b.ih * s) / 2 + (gy / b.ih) * (b.ih * s) };
}
async function clickGuest(gx, gy, button = 'left') {
  const p = await toPage(gx, gy);
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(80);
  await page.mouse.down({ button });
  await page.waitForTimeout(80);
  await page.mouse.up({ button });
}
async function dblGuest(gx, gy) { await clickGuest(gx, gy); await page.waitForTimeout(140); await clickGuest(gx, gy); }
async function dragGuest(a, b2) {
  const p1 = await toPage(...a), p2 = await toPage(...b2);
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.move(p2.x, p2.y, { steps: 1 });
  await page.waitForTimeout(100);
  await page.mouse.up();
}
async function shot(name, desc) {
  const f = resolve(SHOTS, `${name}.png`);
  await page.screenshot({ path: f });
  const st = await page.evaluate(() => window.__spike?.frame()).catch(() => null);
  const m = await page.evaluate(() => window.__spike?.mem?.()).catch(() => null);
  out.shots.push({ name, desc: desc || '', file: f, frame: st, mem: m });
  log(`shot ${name} ${st ? `${st.w}x${st.h} colours=${st.colors} taskbar=${st.taskbar} teal=${st.teal}` : '(no frame)'} mem=${JSON.stringify(m)}`);
}
async function evalJs(src) {
  const v = await page.evaluate(async (s) => await eval(s), src);
  const t = JSON.stringify(v)?.slice(0, 3000);
  out.steps.push({ eval: src, result: t });
  log('eval', src, '=>', (t || String(v) || '').slice(0, 1200));
  return v;
}
const keymap = { Enter: 'Enter', Esc: 'Escape', Tab: 'Tab', F8: 'F8', F5: 'F5', F1: 'F1', Down: 'ArrowDown', Up: 'ArrowUp', Left: 'ArrowLeft', Right: 'ArrowRight', Space: ' ', Backspace: 'Backspace', WinR: 'Win+R' };

await launch();
const t0 = Date.now();
for (const st of STEPS) {
  const label = Object.keys(st).filter((k) => k !== 'desc').join(',');
  try {
    if (st.untilReady) {
      await page.waitForFunction(() => window.__spike?.phase === 'ready' || window.__spike?.phase === 'error', null, { timeout: st.timeout || 240_000 });
      const s = await page.evaluate(() => ({ phase: window.__spike.phase, error: window.__spike.error, bootMs: window.__spike.bootMs, events: window.__spike.events }));
      out.ready = s; log('ready →', JSON.stringify(s).slice(0, 800));
    }
    if (st.watch) await page.evaluate(() => window.__spike.startWatch(st.every || 1000));
    if (st.untilDesk) {
      const deadline = Date.now() + (st.timeout || 300_000);
      for (;;) {
        const ms = await page.evaluate(() => window.__spike.deskMs);
        if (ms) { out.deskMs = ms; log(`desktop at +${ms} ms`); break; }
        if (Date.now() > deadline) { log('no desktop before the deadline'); out.deskMs = null; break; }
        await page.waitForTimeout(1500);
      }
      const w = await page.evaluate(() => window.__spike.watch);
      out.watch = w; log('watch', JSON.stringify(w).slice(0, 1500));
    }
    if (st.wait) await page.waitForTimeout(st.wait);
    if (st.click) await clickGuest(...st.click);
    if (st.dbl) await dblGuest(...st.dbl);
    if (st.rclick) { const p = await toPage(...st.rclick); await page.mouse.move(p.x, p.y); await page.waitForTimeout(80); await page.mouse.down({ button: 'right' }); await page.waitForTimeout(80); await page.mouse.up({ button: 'right' }); }
    if (st.drag) await dragGuest(st.drag[0], st.drag[1]);
    if (st.move) { const p = await toPage(...st.move); await page.mouse.move(p.x, p.y); }
    if (st.key) await page.keyboard.press(keymap[st.key] || st.key);
    if (st.keys) for (const k of st.keys) { await page.keyboard.press(keymap[k] || k); await page.waitForTimeout(st.gap || 150); }
    if (st.type) await page.keyboard.type(st.type, { delay: st.delay || 45 });
    if (st.shot) await shot(st.shot, st.desc);
    if (st.frame) { const f = await evalJs('window.__spike.frame()'); out.steps.push({ frame: f }); }
    if (st.eval) await evalJs(st.eval);
    if (st.mem) { const m = await page.evaluate(() => ({ ...window.__spike.mem(), ev: window.__spike.events.length, deskMs: window.__spike.deskMs })); log('mem', JSON.stringify(m)); out.steps.push({ mem: m }); }
    if (st.logs) { const l = await page.evaluate(() => window.__spike.logs.slice(-80)); log('guest logs:', JSON.stringify(l).slice(0, 4000)); out.steps.push({ logs: l }); }
    if (st.events) { const l = await page.evaluate(() => window.__spike.events); out.steps.push({ events: l }); log('events', JSON.stringify(l)); }
  } catch (e) {
    out.steps.push({ step: label, failed: String(e).slice(0, 300) });
    log('STEP FAILED', label, String(e).slice(0, 200));
    await shot(`failed-${label.replace(/\W+/g, '-')}`).catch(() => undefined);
  }
}
out.wallMs = Date.now() - t0;
out.deskMs = out.deskMs ?? await page.evaluate(() => window.__spike.deskMs).catch(() => null);
await shot('zz-final', 'end of steps');
writeFileSync(resolve(SHOTS, 'drive.json'), JSON.stringify(out, null, 1));
log('RESULT', JSON.stringify({ deskMs: out.deskMs ?? null, ready: !!out.ready, errors: out.errors.length, wall: out.wallMs }));
await close();
