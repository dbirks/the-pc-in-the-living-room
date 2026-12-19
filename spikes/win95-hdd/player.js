/*
 * player.js — bare js-dos 8.5.4 host for the win95-dosboxx spike.
 *
 * Boots the DOSBox-X backend with a dosboxConf + initFs (no .jsdos bundle, so
 * js-dos has nothing to persist — the whole point of the no-save design).
 *
 * Exposes window.__spike for the driver:
 *   phase, events[], logs[], bootMs, ci, frame(), watch(), desk(), tap(), key()
 */
/* global Dos, ResizeObserver */
(() => {
  const q = new URLSearchParams(location.search);
  const img = q.get('img') || '/os/drive-c.img';
  const iso = q.get('cd') === 'none' ? null : q.get('iso') || '/os/DKMMMAHB.iso';
  // win95-hdd: the disc as a SECOND HARD DISK (IDE drive number 3), because this
  // wasm build gives the Windows guest no ATAPI CD at all (docs/adr/0032).
  const hdd2 = q.get('hdd2') === 'none' ? null : (q.get('hdd2') || '/os/dkdisc.img');
  const hdd2Flags = q.get('hdd2Flags') === '' ? '' : (q.get('hdd2Flags') || '-t hdd -fs none');
  // Full replacement imgmount line for the second disk (probe: mount by LETTER
  // with -fs fat, which makes DOSBox-X's own FAT driver mount the partition).
  const hdd2Cmd = q.get('hdd2Cmd');
  const shellLine = q.get('shell') === 'none' ? '' : (q.get('shell') || 'shell c:\\command.com /p');
  const mem = q.get('mem') || '64';
  const cycles = q.get('cycles') || 'max';
  const core = q.get('core') || 'auto';
  const mouse = q.get('mouse') || 'relative';
  // The CD-ROM goes on an IDE *slot*, not on a hard-disk drive number: DOSBox-X's
  // imgmount maps drive numbers 2-5 to hda..hdd, and a `-t cdrom` image mounted
  // without -ide never reaches the guest's BIOS as a CD (measured: the DOS box
  // fell back to C: for `dir d:`).
  const cdIde = q.get('cdIde') === '' ? '' : (q.get('cdIde') || ' -ide 2m');
  const noBoot = q.get('noBoot') === '1';
  const ins = q.get('ins') || '4000';
  // Which imgmount flags make the ISO an ATAPI CD that Windows can see.
  const isoFlags = q.get('isoFlags') || '-t cdrom -ide 2m';
  const name = (u) => u.split('/').pop();

  const CONF = `[sdl]
autolock=${mouse === 'lock' ? 'true' : 'false'}
mouse_emulation=${mouse === 'integration' ? 'integration' : 'standard'}
fullscreen=false
output=surface

[dosbox]
title=win95-spike
memsize=${mem}

[video]
vmemsize=8
vesa modelist width limit=0
vesa modelist height limit=0

[dos]
ver=7.1

hard drive data rate limit=0
floppy drive data rate limit=0
xms=true
ems=true
umb=true
keyboardlayout=auto

[cpu]
cputype=pentium_mmx
core=${core}
cycles=${cycles}
cycleup=10
cycledown=20
integration device=${mouse === 'integration' ? 'true' : 'false'}

[sblaster]
sbtype=${q.get('sbtype') || 'sb16vibra'}
irq=${q.get('sbirq') || '5'}
dma=1
hdma=5
sbbase=220

[fdc, primary]
int13fakev86io=true

[ide, primary]
enable=true
int13fakeio=true
int13fakev86io=true

[ide, secondary]
enable=true
int13fakeio=true
int13fakev86io=true
cd-rom insertion delay=${ins}

[render]
scaler=none
frameskip=0
aspect=false

[mixer]
nosound=false
rate=22050
blocksize=1024
prebuffer=20

[autoexec]
echo off${noBoot ? '\nver\n' : '\n'}imgmount 2 ${name(img)} -t hdd -fs none -size 512,63,16,255
${hdd2 ? (hdd2Cmd ? hdd2Cmd.replace(/@FILE@/g, name(hdd2)) + '\n' : `imgmount 3 ${name(hdd2)} ${hdd2Flags}\n`) : ''}${iso ? `imgmount d ${name(iso)} ${isoFlags}\n` : ''}${noBoot ? 'imgmount\r\nvol d:\r\ndir d:\\dkcode /w\r\n' : 'boot -l c'}
`;

  const S = {
    phase: 'fetch',
    events: [],
    logs: [],
    t0: performance.now(),
    bootMs: null,
    deskMs: null,
    ci: null,
    error: null,
    conf: CONF,
    watch: [],
  };
  window.__spike = S;

  async function grab(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`fetch ${url} -> ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  }

  (async () => {
    const parts = [{ path: name(img), contents: await grab(img) }];
    S.phase = 'fetch-iso';
    if (hdd2) { S.phase = 'fetch-hdd2'; parts.push({ path: name(hdd2), contents: await grab(hdd2) }); }
    if (iso) parts.push({ path: name(iso), contents: await grab(iso) });
    S.phase = 'start';
    const host = document.getElementById('host');
    const props = Dos(host, {
      pathPrefix: '/jsdos/js-dos/emulators/',
      pathSuffix: '',
      backend: 'dosboxX',
      backendLocked: true,
      workerThread: true,
      dosboxConf: CONF,
      initFs: parts,
      autoStart: true,
      kiosk: true,
      volume: Number(q.get('volume') ?? 0),
      quickSave: false,
      onEvent: (nm, arg) => {
        S.events.push({ name: nm, at: Math.round(performance.now() - S.t0) });
        if (nm === 'ci-ready') {
          S.ci = arg;
          S.bootMs = Math.round(performance.now() - S.t0);
          S.phase = 'ready';
          try { arg.events().onExit(() => S.events.push({ name: 'guest-exit', at: Math.round(performance.now() - S.t0) })); } catch { /* none */ }
        }
      },
      onLog: (tag, msg) => { if (S.logs.length < 600) S.logs.push(`${tag}: ${msg}`); },
    });
    S.props = props;
    const ro = new ResizeObserver(() => {
      const c = host.querySelector('canvas');
      if (c) S.canvas = { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight };
    });
    ro.observe(host);
  })().catch((e) => {
    S.error = String(e && e.message ? e.message : e);
    S.phase = 'error';
  });

  // ---- probes ---------------------------------------------------------------
  let lastImage = null;
  const shot = async () => (S.ci ? (lastImage = await S.ci.screenshot()) : null);

  /** Quantised colour histogram + a Windows-95-desktop verdict. */
  S.frame = async () => {
    const d = await shot();
    if (!d) return null;
    const p = d.data, w = d.width, h = d.height;
    const colors = new Map();
    for (let i = 0; i < p.length; i += 4 * 11) {
      const k = (((p[i] >> 4) & 15) << 8) | (((p[i + 1] >> 4) & 15) << 4) | ((p[i + 2] >> 4) & 15);
      colors.set(k, (colors.get(k) || 0) + 1);
    }
    // The taskbar strip: the bottom 30 rows, mostly light grey on a desktop.
    let grey = 0, strip = 0;
    for (let y = h - 30; y < h; y += 2) {
      for (let x = 4; x < w - 4; x += 6) {
        const i = (y * w + x) * 4;
        const r = p[i], g = p[i + 1], b = p[i + 2];
        strip++;
        if (r > 150 && g > 150 && b > 150 && Math.abs(r - g) < 24 && Math.abs(g - b) < 24) grey++;
      }
    }
    let teal = 0, mid = 0;
    for (let y = 40; y < h - 40; y += 9) {
      for (let x = 40; x < w - 40; x += 13) {
        const i = (y * w + x) * 4;
        mid++;
        if (p[i] < 90 && p[i + 1] > 90 && p[i + 1] < 200 && p[i + 2] > 90 && p[i + 2] < 200) teal++;
      }
    }
    return {
      w, h,
      colors: colors.size,
      top: [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k),
      hist: [...colors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => [((k >> 8) & 15) * 17, ((k >> 4) & 15) * 17, (k & 15) * 17, n]),
      taskbar: +(grey / Math.max(1, strip)).toFixed(3),
      teal: +(teal / Math.max(1, mid)).toFixed(3),
    };
  };
  /** True when the frame looks like the Win95 desktop (teal field + grey taskbar). */
  S.desk = async () => {
    const f = await S.frame();
    return f ? { ...f, desktop: f.taskbar > 0.55 && f.teal > 0.45 } : null;
  };
  /** Start a background sampler that records when the desktop first appears. */
  S.startWatch = (everyMs = 1000) => {
    if (S.timer) clearInterval(S.timer);
    let last = '';
    S.timer = setInterval(async () => {
      try {
        const d = await S.desk();
        if (!d) return;
        const k = `${d.w}x${d.h} ${d.colors} ${d.taskbar.toFixed(2)} ${d.teal.toFixed(2)}`;
        if (k !== last) {
          last = k;
          S.watch.push({ at: Math.round(performance.now() - S.t0), w: d.w, h: d.h, colors: d.colors, taskbar: d.taskbar, teal: d.teal });
        }
        if (d.desktop && S.deskMs === null) S.deskMs = Math.round(performance.now() - S.t0);
      } catch { /* emulator gone */ }
    }, everyMs);
  };
  S.mem = () => {
    const m = performance.memory;
    return m ? { usedJS: Math.round(m.usedJSHeapSize / 1e6), totalJS: Math.round(m.totalJSHeapSize / 1e6) } : null;
  };
  S.key = (code, down) => S.ci?.sendKeyEvent?.(code, !!down);
  S.tap = async (code, hold = 60) => { S.key(code, true); await new Promise((r) => setTimeout(r, hold)); S.key(code, false); };
  // ---- input routes ---------------------------------------------------------
  // js-dos' sendKeyEvent takes *its own* KBD_* codes (docs/adr/0025): named keys
  // live at 256…, letters/digits are their uppercase ASCII code, and the modifiers
  // are the PC scan codes (KBD_leftshift 340, leftctrl 341, leftalt 342 — not PC scan codes).
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const KBD = {
    ESC: 256, ENTER: 257, TAB: 258, BACKSPACE: 259, INSERT: 260, DEL: 261,
    HOME: 268, END: 269, PGUP: 266, PGDN: 267, UP: 265, DOWN: 264, LEFT: 263,
    RIGHT: 262, F1: 290, F2: 291, F3: 292, F4: 293, F5: 294, F6: 295, F7: 296,
    F8: 297, F9: 298, F10: 299, F11: 300, F12: 301,
    SHIFT: 340, CTRL: 341, ALT: 342, SPACE: 32, WIN: 347,
  };
  const PUNCT = { ' ': 32, '.': 46, ',': 44, '-': 45, '=': 61, ';': 59, "'": 39, '/': 47, '\\': 92, '[': 91, ']': 93, '`': 96 };
  // Shifted punctuation: the code is the *unshifted* key's, held with Shift.
  const SHIFTED = { ':': 59, '"': 39, '<': 44, '>': 46, '+': 61, '_': 45, '*': 49, '&': 55, '%': 52, '$': 51, '(': 50, ')': 51, '?': 47, '!': 50, '~': 96, '{': 91, '}': 93, '|': 92, '^': 54 };
  /** One key press: a name (ENTER), a chord (CTRL+ESC) or one character. */
  S.keyPress = async (spec, hold = 80) => {
    let codes;
    if (spec.includes('+')) {
      codes = spec.toUpperCase().split('+').map((x) => KBD[x] ?? x.charCodeAt(0));
    } else if (KBD[spec.toUpperCase()] !== undefined) {
      codes = [KBD[spec.toUpperCase()]];
    } else if (spec.length === 1) {
      const ch = spec;
      const up = /[A-Z]/.test(ch);
      const sh = SHIFTED[ch];
      if (sh !== undefined) codes = [340, sh];
      else {
        const c = PUNCT[ch] ?? ch.toUpperCase().charCodeAt(0);
        codes = up && c < 256 ? [340, c] : [c];
      }
    } else {
      codes = [(KBD[spec.toUpperCase()] ?? spec.toUpperCase().charCodeAt(0))];
    }
    for (const c of codes) S.key(c, true);
    await wait(hold);
    for (const c of [...codes].reverse()) S.key(c, false);
    await wait(40);
    return codes.join('+');
  };
  S.typeText = async (t, gap = 70) => {
    for (const ch of t) await S.keyPress(ch, 60), await wait(gap);
    return t;
  };

  // ---- round 2: raw key codes, to find a spelling of ':' that survives ----------
  /** Press and release an explicit list of js-dos key codes together. */
  S.tapKeys = async (codes, hold = 90) => {
    for (const c of codes) S.key(c, true);
    await wait(hold);
    for (const c of [...codes].reverse()) S.key(c, false);
    await wait(80);
    return codes.join('+');
  };
  // Shifted characters whose code is the *unshifted* key's ASCII (the way
  // sendKeyEvent seems to want it: shift held, base code pressed).
  const SHIFT_BASE = { ':': 59, '"': 39, '<': 44, '>': 46, '+': 61, '_': 45, '?': 47, '!': 50, '&': 55, '%': 52, '$': 51, '(': 50, ')': 51, '~': 96, '{': 91, '}': 93, '|': 92, '^': 54, '*': 49 };
  /** Type with an explicit colon strategy: 'ascii' (58), 'shift' (SHIFT+59), 'rshift' (54+59). */
  S.type2 = async (t, strategy = 'ascii', gap = 60) => {
    for (const ch of t) {
      const up = /[A-Z]/.test(ch);
      let codes;
      if (ch === ':') codes = strategy === 'ascii' ? [58] : strategy === 'lshift' ? [340, 59] : [344, 59];
      else if (SHIFT_BASE[ch]) codes = [340, SHIFT_BASE[ch]];
      else codes = [PUNCT[ch] ?? (up ? ch.charCodeAt(0) : ch.toUpperCase().charCodeAt(0))];
      await S.tapKeys(codes, 70);
      await wait(gap);
    }
    return t;
  };

  // --- pointer: the DOSBox-X guest sees a PS/2 mouse, so motion is relative.
  // Home = push the cursor into the top-left corner; then walk by mickeys.
  // Measured in spikes/win95-dosboxx/shots/ptr: one mickey = two guest pixels at
  // this guest's default mouse speed, and the pointer clamps at (0,0), so a
  // position is reachable by homing and walking (docs/adr/0018's route).
  const PX_PER_MICKEY = Number(q.get('pscale') || 2);
  S.home = async () => {
    for (let i = 0; i < 6; i++) { S.ci?.sendMouseRelativeMotion?.(-400, -400); await wait(60); }
    return true;
  };
  S.relTo = async (gx, gy) => {
    await S.home();
    let x = 0, y = 0;
    const tx = Math.round(gx / PX_PER_MICKEY), ty = Math.round(gy / PX_PER_MICKEY);
    for (let i = 0; i < 40 && (x !== tx || y !== ty); i++) {
      const dx = Math.max(-120, Math.min(120, tx - x)), dy = Math.max(-120, Math.min(120, ty - y));
      S.ci?.sendMouseRelativeMotion?.(dx, dy);
      x += dx; y += dy;
      await wait(45);
    }
    return { gx, gy, mickeys: [tx, ty] };
  };
  S.dragTo = async (gx, gy) => { await S.relTo(gx, gy); };
  S.clickAt = async (gx, gy, dbl = false) => {
    await S.relTo(gx, gy);
    await wait(80);
    S.ci?.sendMouseButton?.(0, true); await wait(140); S.ci?.sendMouseButton?.(0, false); await wait(120);
    if (dbl) { S.ci?.sendMouseButton?.(0, true); await wait(120); S.ci?.sendMouseButton?.(0, false); await wait(60); }
    return true;
  };
  // ---- diff-based cursor probe ----------------------------------------------
  // The cursor's position is read from the guest's own framebuffer, by taking the
  // picture before and after a known motion: on an idle desktop the only pixels
  // that change are the old and the new cursor cell.
  S._img = null;
  const toArr = (d) => new Uint8ClampedArray(d.data);
  const diffCursors = (a, b) => {
    const w = a.width, h = a.height, A = a.data, B = b.data;
    const cells = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 90) cells.push([x, y]);
      }
    }
    if (!cells.length) return { moved: false, n: 0 };
    const clusters = [];
    for (const c of cells) {
      const near = clusters.find((k) => Math.abs(k[0] - c[0]) < 24 && Math.abs(k[1] - c[1]) < 24);
      if (near) { near[2]++; near[3] += c[0]; near[4] += c[1]; near[5] = Math.max(near[5], c[0]); near[6] = Math.max(near[6], c[1]); near[7] = Math.min(near[7], c[0]); near[8] = Math.min(near[8], c[1]); }
      else clusters.push([c[0], c[1], 1, c[0], c[1], c[0], c[1], c[0], c[1]]);
    }
    return {
      moved: true, n: cells.length,
      clusters: clusters.filter((k) => k[2] > 8).map((k) => ({ x: Math.round(k[3] / k[2]), y: Math.round(k[4] / k[2]), n: k[2], box: [k[7], k[8], k[5], k[6]] })),
    };
  };
  /** Move the guest pointer by (dx,dy) mickeys in chunks; report where it landed. */
  S.probeRel = async (mx, my, chunk = 100, gap = 70) => {
    const a = await S.ci.screenshot();
    let left = mx, up = my;
    while (left !== 0 || up !== 0) {
      const dx = Math.max(-chunk, Math.min(chunk, left));
      const dy = Math.max(-chunk, Math.min(chunk, up));
      S.ci.sendMouseRelativeMotion(dx, dy);
      left -= dx; up -= dy;
      await wait(gap);
    }
    await wait(500);
    const b = await S.ci.screenshot();
    S._img = b;
    return diffCursors(a, b);
  };
  /** Home to the top-left corner with plenty of overtravel. */
  S.homeProbe = async () => {
    for (let i = 0; i < 8; i++) { S.ci.sendMouseRelativeMotion(-300, -300); await wait(70); }
    await wait(300);
    const a = await S.ci.screenshot();
    S.ci.sendMouseRelativeMotion(60, 60);
    await wait(600);
    const b = await S.ci.screenshot();
    return { at: [0, 0], ...diffCursors(a, b) };
  };
  /** The CommandInterface's absolute route, kept for comparison. */
  S.apiMove = (x, y) => { S.ci?.sendMouseMotion?.(Math.round(x), Math.round(y)); };
  S.apiBtn = (down) => { S.ci?.sendMouseButton?.(0, !!down); };
  S.apiClick = async (x, y) => {
    S.apiMove(x, y); await wait(120);
    S.apiBtn(true); await wait(140); S.apiBtn(false); await wait(60);
    return true;
  };
  S.rclickAt = async (gx, gy) => {
    await S.relTo(gx, gy);
    await wait(80);
    S.ci?.sendMouseButton?.(1, true); await wait(140); S.ci?.sendMouseButton?.(1, false); await wait(60);
    return true;
  };
  S.btn = async (which, down) => { S.ci?.sendMouseButton?.(which, !!down); return which; };
  S.capture = (v) => { S.props?.setMouseCapture?.(!!v); return !!v; };
  S.btns = () => Object.getOwnPropertyNames(Object.getPrototypeOf(S.ci)).filter((k) => /mouse|Mouse|key|Key/.test(k)).sort();

  S.where = () => {
    const c = document.querySelector('#host canvas');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    const ar = c.width / c.height;
    let w = r.width, h = r.height;
    if (w / h > ar) w = h * ar; else h = w / ar;
    return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w, h, gw: c.width, gh: c.height };
  };
  /** Locate the white Win95 arrow cursor on a teal field (centroid of near-white pixels). */
  S.cursor = async () => {
    const d = lastImage || await shot();
    if (!d) return null;
    const p = d.data, w = d.width, h = d.height;
    let n = 0, sx = 0, sy = 0, minx = 1e9, miny = 1e9, maxx = -1, maxy = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (p[i] > 235 && p[i + 1] > 235 && p[i + 2] > 235) {
          // ignore the taskbar strip and known white UI bands
          if (y > h - 30) continue;
          n++; sx += x; sy += y;
          if (x < minx) minx = x; if (y < miny) miny = y;
          if (x > maxx) maxx = x; if (y > maxy) maxy = y;
        }
      }
    }
    if (n < 4 || n > 400) return { found: false, n };
    return { found: true, n, x: Math.round(sx / n), y: Math.round(sy / n), box: [minx, miny, maxx, maxy] };
  };
  S.lastPixels = () => (lastImage ? { w: lastImage.width, h: lastImage.height, data: [...lastImage.data].slice(0, 40) } : null);
})();
