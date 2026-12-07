/*
 * input.mjs — reliable guest input for the win9x spike (used by scenarios n5+).
 *
 * Why this exists: drive.mjs walks the *relative* PS/2 pointer and closes the loop
 * with a cursor-template scan over the whole canvas. Two measured problems:
 *   (1) the whole-screen scan reports false positives over busy artwork (it locked
 *       onto (194,32)/(472,69) inside the Mega Math Blaster teaser bitmap), and
 *       drive.mjs then re-bases its host position on that hit -> clicks go astray;
 *   (2) v86 has no absolute pointer unless the guest runs a vmmouse driver, so the
 *       only way in is `mouse-delta` -> i8042 -> Win98's mouse driver, whose
 *       sensitivity/acceleration we must measure instead of assume.
 * Here: park by over-travel (the guest clamps to (0,0), so this is exact), walk in
 * small hops, and close the loop with a *search-window* template match (nearest hit
 * to the expected position only). Everything else (keys, chords) uses real PS/2
 * set-2 make/break codes, including the function keys drive.mjs lacks.
 */
/*
 * KEYCODE TRAP (this is what blocked ADR 0009): v86's `keyboard_send_scancodes`
 * writes bytes *raw* into the 8042 output buffer with no set-2 translation, and
 * v86's own keyboard adapter emits **set-1 (AT)** codes — Enter is 0x1C, F8 is 0x41,
 * Ctrl is 0x1D. spikes/win9x/drive.mjs (and every ADR 0009 install scenario) sent
 * PS/2 *set-2* codes (enter=0x5A, f8=0x0A, ctrl=0x14), so those were ignored or
 * turned into other keys — the Startup Menu never appeared because the guest was
 * being handed a '9', and Enter never pressed the wizard's default button.
 * Only `keyboard_send_text` (which maps through v86's own table) ever worked, which
 * is why type-select in Explorer responded while Enter/F8/chords did nothing.
 * Use DOM keyCodes via emulator.keyboard_send_keys([...]) and let v86 map them.
 */
const KC = {                              // names -> DOM keyCode (v86 maps keyCode -> set-1)
  esc: 27, f1: 112, f2: 113, f3: 114, f4: 115, f5: 116, f6: 117, f7: 118, f8: 119,
  f9: 120, f10: 121, f11: 122, f12: 123,
  enter: 13, tab: 9, space: 32, backspace: 8, del: 46, ins: 45, home: 36, end: 35,
  pageup: 33, pagedown: 34, down: 40, up: 38, left: 37, right: 39,
  ctrl: 17, shift: 16, alt: 18, win: 91, menu: 93, capslock: 20,
  a: 65, b: 66, c: 67, d: 68, e: 69, f: 70, g: 71, h: 72, i: 73, j: 74, k: 75, l: 76,
  m: 77, n: 78, o: 79, p: 80, q: 81, r: 82, s: 83, t: 84, u: 85, v: 86, w: 87, x: 88,
  y: 89, z: 90,
  "0": 48, "1": 49, "2": 50, "3": 51, "4": 52, "5": 53, "6": 54, "7": 55, "8": 56, "9": 57,
  "-": 189, "=": 187, "[": 219, "]": 221, ";": 186, "'": 222, "`": 192, ",": 188,
  ".": 190, "/": 191, "\\": 220,
};
const SC1 = {                             // set-1 make codes, only for held modifiers
  ctrl: [0x1D], rctrl: [0xE0, 0x1D], shift: [0x2A], rshift: [0x36], alt: [0x38],
  altgr: [0xE0, 0x38], win: [0xE0, 0x5B],
};
const SHIFTED = {
  ">": ".", "<": ",", ")": "0", "(": "9", "&": "7", "^": "6", "%": "5", "$": "4",
  "#": "3", "@": "2", "!": "1", _: "-", "+": "=", ":": ";", '"': "'", "{": "[",
  "}": "]", "|": "\\", "~": "`", "?": "/", "*": "8",
};
const brk = (make) => (make[0] === 0xE0 ? [0xE0, 0xF0, make[1]] : [0xF0, make[0]]);

export function makeInput(ctx, opts = {}) {
  const { ev, log } = ctx;
  const page = () => ctx.page();
  let box = null, host = null;
  // browser-css px to send per guest px of desired movement. scenarios/n6-cal2.mjs
// measured 1 css px -> 2 guest px on this guest (Win98's default PS/2 pointer speed
// is "faster" x2 and v86 has no absolute pointer without a vmmouse driver), so the
// walk divides by 2. ADR 0012 asks the builder to pin the speed to 1:1 instead.
let gain = opts.gain ?? 0.5;
  const hopPx = opts.hopPx ?? 8;                // keep per-event deltas small
  const settle = opts.settle ?? 130;

  async function geometry() {
    box = await ev(() => {
      const cs = [...document.querySelectorAll("#screen_container canvas")]
        .filter((k) => k.offsetParent !== null && k.width > 8);
      const c = cs[cs.length - 1], r = c.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, gw: c.width, gh: c.height };
    });
    return box;
  }
  async function hop(x, y) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x - host.x), Math.abs(y - host.y)) / hopPx));
    for (let i = 1; i <= n; i++) {
      await page().mouse.move(host.x + (x - host.x) * i / n, host.y + (y - host.y) * i / n);
      if (i % 2 === 0) await page().waitForTimeout(10);
    }
    host = { x, y };
    await page().waitForTimeout(settle);
  }
  /** Park at guest (0,0): travel the *full* canvas diagonal twice, staying inside
   *  the container (out-of-container moves are dropped by v86's may_handle(), and
   *  a delta >127 per packet would wrap, so this is done in <=8px hops). The guest
   *  clamps at the screen edges, so a 638x476 walk always ends at (0,0). */
  async function park() {
    if (!box) await geometry();
    if (!host) host = { x: box.x + 2, y: box.y + 2 };
    for (let i = 0; i < 2; i++) {
      await hop(box.x + box.w - 3, box.y + box.h - 3);
      await hop(box.x + 3, box.y + 3);
    }
  }
  /** Template match, but only accept hits within `win` px of (x,y). */
  async function arrow(x, y, win = 26) {
    return ev(([ax, ay, aw]) => {
      const cs = [...document.querySelectorAll("#screen_container canvas")]
        .filter((k) => k.offsetParent !== null && k.width > 8);
      const c = cs[cs.length - 1];
      const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const g = t.getContext("2d", { willReadFrequently: true });
      g.drawImage(c, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const lum = (px, py) => { const i = (py * c.width + px) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 3; };
      const needD = [[0, 0], [0, 3], [0, 6], [0, 9], [0, 12], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]];
      const needL = [[2, 4], [2, 6], [3, 6], [2, 8], [4, 8]];
      let best = null;
      for (let py = Math.max(0, ay - aw); py < Math.min(c.height - 16, ay + aw); py++) {
        for (let px = Math.max(0, ax - aw); px < Math.min(c.width - 12, ax + aw); px++) {
          if (!needD.every(([a, b]) => lum(px + a, py + b) < 70)) continue;
          const l = needL.filter(([a, b]) => lum(px + a, py + b) > 170).length;
          if (l < 3) continue;
          const dist = Math.hypot(px - ax, py - ay);
          if (!best || dist < best.d) best = { x: px, y: py, lite: l, d: Math.round(dist) };
        }
      }
      return best;
    }, [x, y, win]);
  }
  /** Where is the pointer? Compare the canvas against a snapshot taken while the
   *  pointer was at `from`: a moved pointer leaves exactly two changed clusters
   *  (the erased old position and the new one), so return the cluster farthest from
   *  `from`. No template, no colour assumptions — this also works over busy artwork. */
  async function locateByDiff(from = [0, 0], cell = 8, minPx = 6) {
    const d = await diffBoxes(cell, minPx);
    const raw = (d.boxes ?? []).map((b) => [b.x0, b.y0, b.x1, b.y1, b.n]);
    // drop the cluster that *is* the old position (the arrow was erased there)
    const boxes = raw.filter((b) => !(b[0] <= from[0] + cell + 2 && b[2] >= from[0] - cell - 2 &&
      b[1] <= from[1] + cell + 2 && b[3] >= from[1] - cell - 2));
    if (!boxes.length) return null;
    const cx = (b) => (b[0] + b[2]) / 2, cy = (b) => (b[1] + b[3]) / 2;
    const far = boxes.slice().sort((a, b) =>
      Math.hypot(cx(b) - from[0], cy(b) - from[1]) - Math.hypot(cx(a) - from[0], cy(a) - from[1]))[0];
    const cluster = boxes.filter((b) => Math.abs(cx(b) - cx(far)) < 14 && Math.abs(cy(b) - cy(far)) < 18);
    const x0 = Math.min(...cluster.map((b) => b[0])), y0 = Math.min(...cluster.map((b) => b[1]));
    return { x: x0, y: y0, n: cluster.length, all: raw };
  }
  /** Move the guest pointer to (x,y) *guest* pixels and prove it by pixel diff.
   *  Each iteration: freeze the canvas, walk, diff -> the moved pointer is the only
   *  changed cluster other than the one it left. The local gain (css px per guest
   *  px) is re-measured from the observed response, because Win98's default PS/2
   *  pointer speed doubles deltas and its acceleration makes that non-linear
   *  (measured in n6-cal2: ~2.0 guest px per css px for fast moves, ~1.6 slow). */
  async function moveTo(x, y, { fixups = 3, from = [0, 0] } = {}) {
    await park();
    await snap();
    await hop(box.x + x * gain, box.y + y * gain);
    let a = await locateByDiff(from);
    for (let i = 0; i < fixups; i++) {
      if (!a) break;
      const ex = x - a.x, ey = y - a.y;
      if (Math.abs(ex) <= 1 && Math.abs(ey) <= 1) break;
      const before = [a.x, a.y];
      const hb = { ...host };
      await snap();
      await hop(hb.x + ex * gain, hb.y + ey * gain);
      const b = await locateByDiff(before);
      if (b) {
        const gx = b.x - before.x, gy = b.y - before.y;
        if (Math.abs(gx) >= 3) gain = gain * ((host.x - hb.x) / gx) * 0.5 + gain * ((host.y - hb.y) / gy) * 0.5;
        gain = Math.max(0.15, Math.min(4, gain));
        log?.(`  moveTo(${x},${y}) fixup ${i}: was (${before}) err (${ex},${ey}) now (${b.x},${b.y}) gain=${gain.toFixed(2)}`);
        a = b;
      } else {
        log?.(`  moveTo(${x},${y}) fixup ${i}: err (${ex},${ey}) -> pointer not located`);
        break;
      }
    }
    return a ?? { x: NaN, y: NaN, n: 0 };
  }
  async function click(x, y, { dbl = false, wait = 900 } = {}) {
    const a = await moveTo(x, y);
    await page().mouse.down(); await page().waitForTimeout(130); await page().mouse.up();
    if (dbl) {
      await page().waitForTimeout(180);
      await page().mouse.down(); await page().waitForTimeout(130); await page().mouse.up();
    }
    await page().waitForTimeout(wait);
    return a;
  }
  async function rightClick(x, y, { wait = 1200 } = {}) {
    const a = await moveTo(x, y);
    await page().mouse.down({ button: "right" });
    await page().waitForTimeout(120);
    await page().mouse.up({ button: "right" });
    await page().waitForTimeout(wait);
    return a;
  }
  async function drag(x1, y1, x2, y2) {
    await moveTo(x1, y1);
    await page().mouse.down(); await page().waitForTimeout(150);
    await hop(box.x + x2 * gain, box.y + y2 * gain);
    await page().waitForTimeout(150); await page().mouse.up();
    await page().waitForTimeout(600);
  }
  async function key(name, count = 1, delay = 350) {
    const c = KC[name] ?? KC[String(name).toLowerCase()];
    if (c === undefined) throw new Error("unknown key name " + name);
    for (let i = 0; i < count; i++) {
      await ev(([code, d]) => window.emulator.keyboard_send_keys([code], d), [c, 90]);
      await page().waitForTimeout(delay);
    }
  }
  async function down(name) {
    const mk = SC1[name] ?? [KC[name]];
    return ev((c) => window.emulator.keyboard_send_scancodes(c, 40), mk);
  }
  async function up(name) {
    const mk = SC1[name] ?? [KC[name]];
    const brk = mk[0] === 0xE0 ? [0xE0, mk[1] | 0x80] : [mk[0] | 0x80];
    return ev((c) => window.emulator.keyboard_send_scancodes(c, 40), brk);
  }
  async function chord(mods, name, hold = 90) {
    for (const m of mods) await down(m);
    await page().waitForTimeout(hold);
    await key(name, 1, 90);
    for (const m of mods.slice().reverse()) await up(m);
    await page().waitForTimeout(400);
  }
  /** Shifted characters: hold left shift (set-1 make), tap the base key, release. */
  async function chordChar(ch, delay = 55) {
    const base = SHIFTED[ch] ?? (/[A-Z]/.test(ch) ? ch.toLowerCase() : null);
    if (!base) return key(ch, 1, delay);
    await ev(async ([b, d]) => {
      const emu = window.emulator;
      await emu.keyboard_send_scancodes([0x2A], d);
      await emu.keyboard_send_keys([b], d);
      await emu.keyboard_send_scancodes([0xAA], d);
    }, [KC[base], delay]);
    await page().waitForTimeout(delay);
  }
  async function type(s, delay = 55) {
    for (const ch of s) {
      if (ch === " ") await key("space", 1, delay);
      else if (SHIFTED[ch] || /[A-Z]/.test(ch)) await chordChar(ch, delay);
      else await key(ch, 1, delay);
    }
    await page().waitForTimeout(400);
  }
  /** Pure text via v86's own ascii table (faster, but no punctuation coverage proof). */
  async function typeFast(s, delay = 45) {
    await ev(([t, d]) => window.emulator.keyboard_send_text(t, d), [s, delay]);
    await page().waitForTimeout(500);
  }
  /** Freeze the current canvas pixels in the page (for diff-based pointer finding). */
  async function snap() {
    return ev(() => {
      const cs = [...document.querySelectorAll("#screen_container canvas")]
        .filter((k) => k.offsetParent !== null && k.width > 8);
      const c = cs[cs.length - 1];
      const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const g = t.getContext("2d", { willReadFrequently: true });
      g.drawImage(c, 0, 0);
      window.__snapData = g.getImageData(0, 0, c.width, c.height);
      return { w: c.width, h: c.height };
    });
  }
  /** Diff the canvas against the frozen snapshot; return merged changed boxes (guest px).
   *  This finds the pointer wherever it went, with no template and no colour assumptions —
   *  a moving pointer leaves exactly two changed boxes (old and new position). */
  async function diffBoxes(cell = 8, minPx = 6) {
    return ev(([cs, mp]) => {
      const a = window.__snapData;
      if (!a) return { err: "no snapshot" };
      const list = [...document.querySelectorAll("#screen_container canvas")]
        .filter((k) => k.offsetParent !== null && k.width > 8);
      const c = list[list.length - 1];
      const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const g = t.getContext("2d", { willReadFrequently: true });
      g.drawImage(c, 0, 0);
      const b = g.getImageData(0, 0, c.width, c.height).data;
      const cells = new Map();
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        if (Math.abs(a.data[i] - b[i]) + Math.abs(a.data[i + 1] - b[i + 1]) + Math.abs(a.data[i + 2] - b[i + 2]) < 60) continue;
        const k = ((y / cs) | 0) + "," + ((x / cs) | 0);
        const v = cells.get(k) || { n: 0, x0: x, y0: y, x1: x, y1: y };
        v.n++; v.x0 = Math.min(v.x0, x); v.y0 = Math.min(v.y0, y);
        v.x1 = Math.max(v.x1, x); v.y1 = Math.max(v.y1, y);
        cells.set(k, v);
      }
      // merge neighbouring cells greedily into boxes
      const out = [];
      for (const v of cells.values()) if (v.n >= mp) out.push(v);
      out.sort((p, q) => q.n - p.n);
      return { boxes: out.slice(0, 12) };
    }, [cell, minPx]);
  }
  async function stats() { return ev(() => window.__spike.stats()); }
  async function shot(name) { return ctx.shot(name); }
  /** pixel signature of a dialog/window region: dominant colours in guest px rect */
  async function region(x, y, w, h) {
    return ev(([rx, ry, rw, rh]) => {
      const cs = [...document.querySelectorAll("#screen_container canvas")]
        .filter((k) => k.offsetParent !== null && k.width > 8);
      const c = cs[cs.length - 1];
      const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const g = t.getContext("2d", { willReadFrequently: true });
      g.drawImage(c, 0, 0);
      const d = g.getImageData(rx, ry, rw, rh).data;
      const hist = new Map(); let sum = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const key = `${d[i] >> 4 << 4},${d[i + 1] >> 4 << 4},${d[i + 2] >> 4 << 4}`;
        hist.set(key, (hist.get(key) || 0) + 1); sum += (d[i] + d[i + 1] + d[i + 2]) / 3; n++;
      }
      return { mean: +(sum / n).toFixed(1), top: [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([k, cnt]) => ({ rgb: k, pct: +(100 * cnt / n).toFixed(1) })) };
    }, [x, y, w, h]);
  }
  async function waitChange(pred, timeout = 60_000, every = 2500, probe) {
    const t0 = Date.now();
    for (;;) {
      const s = probe ? await probe() : await stats();
      if (pred(s)) return { ms: Date.now() - t0, s };
      if (Date.now() - t0 > timeout) return { ms: Date.now() - t0, s, timeout: true };
      await page().waitForTimeout(every);
    }
  }
  return { geometry, get box() { return box; }, set gain(v) { gain = v; }, get gain() { return gain; },
    park, hop, arrow, moveTo, click, rightClick, drag, key, down, up, chord, chordChar, type, typeFast,
    stats, region, waitChange, shot, snap, diffBoxes };
}
