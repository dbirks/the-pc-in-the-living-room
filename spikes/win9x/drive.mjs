/*
 * drive.mjs — scenario runner for the win9x spike (v86 and js-dos/DOSBox-X).
 *
 *   node drive.mjs scenarios/<name>.mjs [--port 9511] [--profile .p-v86] [--keep]
 *
 * A scenario exports `default async function (ctx)` with
 *   ctx = { ev, shot, key, chord, type, click, guestMove, cursor, cursorNear, park,
 *           waitDesktop, waitText, mem, launch, restart, close, metrics, log, BASE, PORT }
 * `restart()` (== launch) closes the browser *process* and reopens the same profile
 * dir, so OPFS survives — that is the product's persistence question.
 * Prints `METRICS {...}` last. Exits non-zero on throw.
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const scenario = argv.find((a) => !a.startsWith("--"));
if (!scenario) { console.error("usage: node drive.mjs <scenario.mjs> [--port N]"); process.exit(2); }
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag("port", process.env.PORT || 9511));
const PROFILE = resolve(import.meta.dirname, flag("profile", ".profile"));
const SHOTS = resolve(import.meta.dirname, "shots");
mkdirSync(SHOTS, { recursive: true });
const BASE = `http://127.0.0.1:${PORT}`;
const metrics = {};
const log = (...a) => console.log("[drive]", ...a);

let H = null;              // { context, page }
let mouse = null;          // last browser css position of the host pointer
async function launch(o = {}) {
  const context = await chromium.launchPersistentContext(PROFILE, {
    headless: !process.env.HEADED, viewport: { width: 1280, height: 800 },
    args: ["--mute-audio", "--autoplay-policy=user-gesture-required", ...(o.args ?? [])],
  });
  const page = context.pages()[0] ?? await context.newPage();
  if (o.page !== false) {
    await page.goto(`${BASE}/${o.page ?? "boot-v86.html"}`, { waitUntil: "load" });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60_000 });
  }
  H = { context, page };
  mouse = null;
  return H;
}
async function close() { if (H) { await H.context.close(); H = null; } }
const ev = (fn, arg) => H.page.evaluate(fn, arg);
async function shot(name) {
  const p = `${SHOTS}/${name}.png`;
  await H.page.screenshot({ path: p });
  log("shot", p);
  return p;
}

/* ---- keyboard -------------------------------------------------------------
 * WARNING (ADR 0012): this table is PS/2 **set-2** and this v86 build does not
 * translate — `keyboard_send_scancodes` writes the bytes raw into the 8042 output
 * buffer and v86's own adapter emits **set-1** (Enter 0x1C, F8 0x41, Ctrl 0x1D).
 * So `key("enter")` here sends 0x5A (no-op) and `key("f8")` sends the digit 9 —
 * that bug, not the Windows shell, is why ADR 0009 could not drive a wizard.
 * Kept as-is because it is what produced 0009's evidence; new scenarios use
 * ./input.mjs, which sends DOM keyCodes through emulator.keyboard_send_keys().
 */
const MAKE = { enter: [0x5A], esc: [0x76], tab: [0x0D], space: [0x29], f5: [0x03], f8: [0x3E],
  backspace: [0x66], del: [0x71], down: [0xE0, 0x72], up: [0xE0, 0x75], left: [0xE0, 0x6B],
  right: [0xE0, 0x74], win: [0xE0, 0x5B], ctrl: [0x14], alt: [0x11], home: [0x6E], end: [0x65],
  // letters, PS/2 set-2 make codes
  a: [0x1C], b: [0x32], c: [0x21], d: [0x23], e: [0x24], f: [0x2B], g: [0x34], h: [0x33],
  i: [0x43], j: [0x3B], k: [0x42], l: [0x4B], m: [0x3A], n: [0x31], o: [0x44], p: [0x4D],
  q: [0x15], r: [0x2D], s: [0x1B], t: [0x2C], u: [0x3C], v: [0x2A], w: [0x1D], x: [0x22],
  y: [0x35], z: [0x1A] };
const brk = (make) => (make[0] === 0xE0 ? [0xE0, 0xF0, make[1]] : [0xF0, make[0]]);
async function key(name, count = 1, delay = 300) {
  const mk = MAKE[name] ?? MAKE[String(name).toLowerCase()] ?? [name];
  for (let i = 0; i < count; i++) {
    await ev((codes) => window.__spike.keys(codes, 120), [...mk, ...brk(mk)]);
    await H.page.waitForTimeout(delay);
  }
}
async function chord(a, b, delay = 500) {          // hold a, tap b, release both
  const ma = MAKE[a] ?? [a], mb = MAKE[b] ?? [b];
  await ev(([x, y]) => window.__spike.chord([x], y, 35), [ma, mb]);
  await H.page.waitForTimeout(delay);
}
async function type(s, delay = 45) {
  await ev(([t, d]) => window.__spike.type(t, d), [s, delay]);
  await H.page.waitForTimeout(500);
}

// ---- mouse: relative PS/2, so park at (0,0) and walk ----------------------
async function canvasBox() {
  const b = await ev(() => {
    const cs = [...document.querySelectorAll("#screen_container canvas")]
      .filter((k) => k.offsetParent !== null && k.width > 8);
    const c = cs[cs.length - 1];
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, w: c.width, h: c.height, n: cs.length };
  });
  return { box: b, sx: b.width / b.w, sy: b.height / b.h };
}
async function cursor() {
  return ev(() => window.__spike.cursor());
}
async function cursorNear(x, y) {
  await ev(([a, b]) => { window.__cursorWant = [a, b]; }, [x, y]);
  const hits = await cursor();
  if (!hits.length) return null;
  return { x: hits[0][0], y: hits[0][1], n: hits.length,
           d: Math.round(Math.hypot(hits[0][0] - x, hits[0][1] - y)) };
}
// v86's PS/2 packet clamps each event's delta to +-127, so a single big jump
// moves the guest pointer less than the host pointer. Walk in <=24 px hops.
async function hopTo(px, py, maxHop = 24) {
  const dx = px - mouse.x, dy = py - mouse.y;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / maxHop));
  for (let i = 1; i <= n; i++) {
    await H.page.mouse.move(mouse.x + dx * i / n, mouse.y + dy * i / n);
    if (i % 2 === 0) await H.page.waitForTimeout(16);
  }
  mouse = { x: px, y: py };
  await H.page.waitForTimeout(150);
}
async function park() {
  const { box } = await canvasBox();
  if (!mouse) mouse = { x: box.x, y: box.y };
  for (let i = 0; i < 2; i++) {
    await hopTo(box.x + box.width - 4, box.y + box.height - 4);
    await hopTo(box.x + 4, box.y + 4);
  }
  const c = await cursorNear(0, 0);
  mouse = { x: box.x + (c?.x ?? 0), y: box.y + (c?.y ?? 0) };
  return c;
}
async function guestMove(x, y, fixups = 3) {
  const { box, sx, sy } = await canvasBox();
  await park();
  let tx = box.x + x * sx, ty = box.y + y * sy;
  await hopTo(tx, ty);
  let c = await cursorNear(x, y);
  for (let i = 0; i < fixups && c && (Math.abs(c.x - x) > 1 || Math.abs(c.y - y) > 1); i++) {
    tx = mouse.x - (c.x - x) / sx; ty = mouse.y - (c.y - y) / sy;
    await hopTo(tx, ty, 6);
    c = await cursorNear(x, y);
    log(`  guestMove(${x},${y}) fixup ${i} -> (${c?.x},${c?.y})`);
  }
  return c ?? { x, y };
}
async function click(x, y, { dbl = false } = {}) {
  const c = await guestMove(x, y);
  await H.page.mouse.down(); await H.page.waitForTimeout(90); await H.page.mouse.up();
  if (dbl) {
    await H.page.waitForTimeout(160);
    await H.page.mouse.down(); await H.page.waitForTimeout(90); await H.page.mouse.up();
  }
  await H.page.waitForTimeout(700);
  return c;
}

// ---- waits ---------------------------------------------------------------
async function waitText(re, timeout = 240_000, every = 2500) {
  const t0 = Date.now(); let tail = "";
  for (;;) {
    const t = await ev(() => window.__spike.text());
    tail = t.split("\n").map((l) => l.trim()).filter(Boolean).slice(-10).join(" | ");
    if (re.test(t)) return { ms: Date.now() - t0, tail };
    if (Date.now() - t0 > timeout) throw new Error(`waitText(${re}) timeout; tail: ${tail}`);
    await H.page.waitForTimeout(every);
  }
}
async function waitDesktop(timeout = 300_000, every = 4000) {
  const t0 = Date.now(); let last = null;
  for (;;) {
    last = await ev(() => window.__spike.stats());
    log(`waitDesktop +${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(last).slice(0, 200));
    if (last.mode === "graphical" && last.tealPct > 15)
      return { ms: Date.now() - t0, tealPct: last.tealPct, stats: last };
    if (Date.now() - t0 > timeout) throw new Error(`waitDesktop timeout; last=${JSON.stringify(last)}`);
    await H.page.waitForTimeout(every);
  }
}
async function mem() { return ev(() => window.__spike.memInfo()); }

const run = (await import(pathToFileURL(resolve(scenario)).href)).default;
try {
  await run({ ev, shot, key, chord, type, click, guestMove, cursor, cursorNear, park,
    waitDesktop, waitText, mem, launch, restart: launch, close, metrics, log, BASE, PORT,
    page: () => H.page });
  console.log("SCENARIO_OK " + scenario);
} catch (e) {
  console.log("SCENARIO_FAIL " + (e?.message ?? e));
  try { await shot("fail"); } catch {}
  process.exitCode = 1;
} finally {
  console.log("METRICS " + JSON.stringify(metrics));
  if (!argv.includes("--keep")) await close();
}
