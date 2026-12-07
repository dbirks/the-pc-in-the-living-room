/*
 * busytown-game.mjs — Richard Scarry's Busytown 1993 through the *app*, with the
 * config the app produces itself: no recipe rewriting, no manual mounts.
 *
 *   1. rebuild  Search's own recipe (re-derived live from the item metadata with
 *               src/catalog/fromArchive.ts) is rebuilt by the shipped
 *               src/runtime/jsdos-builder.ts, which now finds the 440 MB disc
 *               inside the zip and the `[autoexec]` hint the item calls
 *               `Busytown/IAFIX.BAT`. The generated `[autoexec]` is printed — that
 *               is the "zero manual config" claim, in the open.
 *   2. play     boot from the child's shelf; the control frame pair is taken with
 *               *no* input, so the map's own animation is the baseline.
 *   3. input    click a location, same wait; a real per-pixel diff over the game
 *               area (spikes/jsdos/busytown-probe-lib.mjs) must be ≥ 3 % and much
 *               larger than the control; clicking the EXIT sign must come back to
 *               a frame that matches the map again (state, not noise).
 *   4. audio    an AnalyserNode spliced onto every node that connects to a real
 *               AudioContext destination, sampled every 200 ms.
 *   5. save     Home → time, size, and the file list of js-dos' changes ZIP
 *               (does the *game* write anything at all?).
 *   6. restart  the browser is closed and reopened for real (new context, same
 *               profile on disk), then Keep going.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-game.mjs                 # every phase
 *   node spikes/jsdos/busytown-game.mjs rebuild         # just one phase
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { changedFraction, fingerprint, fingerprintDistance, zipEntries, zipEntryBytes } from './busytown-probe-lib.mjs';

const ONLY = process.argv[2] ?? 'all';
const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-game`;
const IDENT = 'msdos_Richard_Scarrys_Busytown_1993';
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
const PASSWORD = 'sunflower-lantern';
const BOOT_TIMEOUT = Number(process.env.BOOT_TIMEOUT ?? 420_000);
mkdirSync(SHOTS, { recursive: true });

const report = { phase: ONLY, shots: SHOTS };
const log = (label, value) => console.log(`[${label}] ${typeof value === 'string' ? value : JSON.stringify(value)}`);

/** Splice an AnalyserNode in front of every connection to a real destination. */
const audioTap = () => {
  const st = { taps: [], samples: [], events: [], contexts: 0 };
  window.__rlAudio = st;
  const buffer = new Float32Array(2048);
  const Original = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function patched(target, ...rest) {
    try {
      if (target instanceof AudioDestinationNode && !(this instanceof AnalyserNode)) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0;
        this.connect(analyser);
        analyser.connect(target);
        st.taps.push({ analyser, context: this.context });
        st.events.push(`tap ${this.constructor.name} state=${this.context.state} t=${Date.now()}`);
      }
    } catch (err) {
      st.events.push(`tap failed ${String(err)}`);
    }
    return Original.call(this, target, ...rest);
  };
  const Ctor = window.AudioContext;
  if (Ctor) {
    const Wrap = function wrapped(...args) {
      st.contexts += 1;
      return new Ctor(...args);
    };
    Wrap.prototype = Ctor.prototype;
    window.AudioContext = Wrap;
  }
  document.addEventListener('pointerdown', () => {
    for (const tap of st.taps) void tap.context.resume?.().catch(() => undefined);
  });
  window.setInterval(() => {
    let rms = 0;
    let peak = 0;
    let running = false;
    for (const tap of st.taps) {
      if (tap.context.state === 'running') running = true;
      try {
        tap.analyser.getFloatTimeDomainData(buffer);
      } catch {
        continue;
      }
      let sum = 0;
      let hi = 0;
      for (let i = 0; i < buffer.length; i += 1) {
        const v = buffer[i];
        sum += v * v;
        const a = Math.abs(v);
        if (a > hi) hi = a;
      }
      const r = Math.sqrt(sum / buffer.length);
      if (r > rms) rms = r;
      if (hi > peak) peak = hi;
    }
    st.samples.push([Date.now(), rms, peak, st.taps.length, running ? 1 : 0]);
    if (st.samples.length > 6000) st.samples.shift();
  }, 200);
};

/** Summarise the analyser samples between two wall-clock marks. */
const audioSummary = async (page, since, until, label) => {
  const samples = await page.evaluate(() => window.__rlAudio?.samples ?? []);
  const window_ = samples.filter((s) => s[0] >= since && s[0] <= until);
  const rms = window_.map((s) => s[1]);
  const peak = window_.map((s) => s[2]);
  const events = await page.evaluate(() => window.__rlAudio?.events ?? []);
  return {
    label,
    samples: window_.length,
    taps: window_.length > 0 ? window_[window_.length - 1][3] : 0,
    running: window_.some((s) => s[4] === 1),
    maxRms: rms.length ? Number(Math.max(...rms).toFixed(4)) : 0,
    medianRms: rms.length ? Number(rms.sort((a, b) => a - b)[Math.floor(rms.length / 2)].toFixed(4)) : 0,
    maxPeak: peak.length ? Number(Math.max(...peak).toFixed(4)) : 0,
    events,
  };
};

const hotspots = [
  ["bruno's deli", 0.7, 0.63],
  ['fire station', 0.78, 0.4],
  ['doctor', 0.42, 0.66],
  ['care house', 0.14, 0.53],
  ['busytown tower', 0.34, 0.3],
  ['busy tunes', 0.38, 0.85],
  ['playground', 0.6, 0.3],
  ['boat', 0.14, 0.13],
];

let context;
let page;

const open = async () => {
  context = await chromium.launchPersistentContext(PROFILE, {
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: [
      '--use-gl=swiftshader',
      '--enable-unsafe-swiftshader',
      '--disable-dev-shm-usage',
      '--autoplay-policy=no-user-gesture-required',
    ],
  });
  await context.addInitScript(audioTap);
  page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => log('pageerror', String(e).slice(0, 160)));
  page.on('console', (m) => {
    if (m.type() === 'error' || /imgmount|Mounting|zip_to_fs|DosEditor/i.test(m.text())) {
      log('console', `${m.type()} ${m.text().slice(0, 200)}`);
    }
  });
  await page.goto(BASE + '/');
  await page.waitForTimeout(3000);
  if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
    await page.getByTestId('login-password').fill(PASSWORD);
    await page.getByTestId('login-submit').click();
    await page.waitForTimeout(2000);
  }
};

const heap = () =>
  page.evaluate(() => {
    const m = performance.memory;
    return m ? `${(m.usedJSHeapSize / 1048576).toFixed(0)} MB` : 'n/a';
  });

let shot = 0;
const snap = async (name) => {
  shot += 1;
  const file = `${SHOTS}/${String(shot).padStart(2, '0')}-${name}.png`;
  await page.locator('.child-stage canvas').first().screenshot({ path: file });
  return file;
};

const gameArea = [0.03, 0.03, 0.97, 0.97]; // the canvas is the game screen; a hair inside it
const diffOf = (a, b) => {
  const d = changedFraction(a, b, gameArea, 24);
  return { changed: d.changed, total: d.total, percent: Number((d.fraction * 100).toFixed(2)) };
};

await open();

// -- phase 1: the config the app builds for itself ---------------------------
if (ONLY === 'all' || ONLY === 'rebuild') {
  const info = await page.evaluate(
    async ([identifier, gameId]) => {
      const load = new Function('u', 'return import(u)');
      const origin = location.origin;
      const { getItemMetadata } = await load(`${origin}/src/lib/archive.ts`);
      const fromArchive = await load(`${origin}/src/catalog/fromArchive.ts`);
      const db = await load(`${origin}/src/lib/db.ts`);
      const builder = await load(`${origin}/src/runtime/jsdos-builder.ts`);
      const stored = await db.db.installs.get(gameId);
      if (!stored) return { error: `${gameId} is not installed in this profile` };
      const meta = await getItemMetadata(identifier);
      const recipe = await fromArchive.recipeFromArchiveItem(identifier, meta);
      if (recipe === null) return { error: 'fromArchive produced no recipe' };
      await db.db.installs.update(gameId, { recipe });
      const t0 = performance.now();
      const out = await builder.jsdosBuilder.build(gameId, recipe);
      await db.db.games.update(gameId, { launch: out.launch, sizeBytes: out.sizeBytes });
      // Read the [autoexec] the builder really wrote into the bundle: the
      // central directory, then the 1 KB `.jsdos/dosbox.conf` entry (stored).
      const bundle = await (await load(`${origin}/src/lib/opfs.ts`)).readFile(
        `games/${gameId}/bundle/game.jsdos`,
      );
      const index = await builder.readZipIndex(bundle);
      const confEntry = index.find((e) => e.name === '.jsdos/dosbox.conf');
      const head = new DataView(
        await bundle.slice(confEntry.localOffset, confEntry.localOffset + 30).arrayBuffer(),
      );
      const nlen = head.getUint16(26, true);
      const xlen = head.getUint16(28, true);
      const at = confEntry.localOffset + 30 + nlen + xlen;
      const conf = new TextDecoder().decode(
        new Uint8Array(await bundle.slice(at, at + confEntry.compressedSize).arrayBuffer()),
      );
      return {
        storedBuild: stored.recipe?.build ?? null,
        searchBuild: recipe.build,
        resolvedMounts: (await builder.resolveBuildSpec(gameId, recipe)).mounts,
        seconds: Math.round((performance.now() - t0) / 1000),
        sizeBytes: out.sizeBytes,
        autoexec: conf.slice(conf.indexOf('[autoexec]')).trim(),
        cyclesLine: /\ncycles=.*\n/.exec(conf)?.[0]?.trim() ?? null,
        autolock: /\nautolock=.*\n/.exec(conf)?.[0]?.trim() ?? null,
        backend: out.launch['backend'],
      };
    },
    [IDENT, GAME],
  );
  report.rebuild = info;
  log('rebuild', info);
  if (info.error) {
    await context.close();
    process.exit(1);
  }
}

// -- phase 2/3: boot, control frames, clicks ---------------------------------
if (ONLY === 'all' || ONLY === 'play') {
  await page.goto(BASE + '/');
  await page.waitForTimeout(1500);
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  if (await page.getByTestId('get-ready').isVisible().catch(() => false)) {
    log('ready', 'Get Ready shown (a save exists) → continuing');
    await page.getByTestId('ready-keep-going').click();
  }
  const t0 = Date.now();
  let bootSeconds = null;
  try {
    await page.waitForSelector('[data-testid=play-home]', { timeout: BOOT_TIMEOUT });
    bootSeconds = Number(((Date.now() - t0) / 1000).toFixed(0));
  } catch {
    log('gate1', `never reached the game within ${BOOT_TIMEOUT / 1000}s`);
  }
  report.bootSeconds = bootSeconds;
  log('gate1', `boot ${bootSeconds}s, heap ${await heap()}`);
  if (bootSeconds === null) {
    report.bootShot = await snap('no-boot').catch(() => null);
    await context.close();
    process.exit(1);
  }

  // Wait until the picture stops changing on its own: the map only appears
  // after the bundle is unpacked, and measuring "what did my click do?" against
  // a boot transition would be a lie. Two frames 6 s apart have to agree.
  let control = null;
  let mapA = null;
  let mapB = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    mapA = await snap(`settle-${attempt}a`);
    await page.waitForTimeout(6_000);
    mapB = await snap(`settle-${attempt}b`);
    const d = diffOf(mapA, mapB);
    const fp = fingerprintDistance(fingerprint(mapA), fingerprint(mapB));
    control = { ...d, fingerprintDelta: Number(fp.toFixed(2)) };
    log('settle', `attempt ${attempt}: ${d.percent}% of the game area differs, fingerprint Δ ${fp.toFixed(2)}`);
    if (d.percent < 2 && fp < 2) break;
  }
  report.control = control;
  log('gate2', `no input for 6s: ${control.percent}% changed, fingerprint Δ ${control.fingerprintDelta}; heap ${await heap()}`);
  // The map itself is the animated screen: the pixel diff between two idle
  // frames is what a click has to beat, not zero.

  // Click a location; the control tells us how much of that is the animation.
  const box = await page.locator('.child-stage canvas').first().boundingBox();
  const trials = [];
  const audioWindows = [];
  const clickAt = async (fx, fy, opts = {}) => {
    const x = box.x + box.width * fx;
    const y = box.y + box.height * fy;
    // Motion first: DOSBox learns the pointer position from motion events, and
    // a click at a position the guest never saw would prove nothing.
    await page.mouse.move(x - 40, y - 30);
    await page.waitForTimeout(120);
    await page.mouse.move(x, y);
    await page.waitForTimeout(opts.hoverMs ?? 900);
    if (opts.hoverShot !== undefined) {
      const hover = await snap(opts.hoverShot);
      trials.push({
        name: `${opts.hoverShot} (hover)`,
        fx,
        fy,
        after: hover,
        diff: diffOf(mapB, hover),
        fingerprintDelta: Number(fingerprintDistance(fingerprint(mapB), fingerprint(hover)).toFixed(1)),
        hover: true,
      });
    }
    await page.mouse.down();
    await page.waitForTimeout(opts.holdMs ?? 150);
    if (opts.double === true) {
      await page.mouse.up();
      await page.mouse.down();
      await page.waitForTimeout(150);
    }
    await page.mouse.up();
  };
  const record = async (name, before, after, extra = {}) => {
    const d = diffOf(before, after);
    const trial = {
      name,
      after,
      shot: after.split('/').pop(),
      diff: d,
      fingerprintDelta: Number(fingerprintDistance(fingerprint(before), fingerprint(after)).toFixed(1)),
      ...extra,
    };
    trials.push(trial);
    log('gate3', `${name}: ${d.percent}% changed (idle control ${control.percent}%), fingerprint Δ ${trial.fingerprintDelta}`);
    return trial;
  };
  for (const [name, fx, fy] of hotspots) {
    const audioStart = Date.now();
    const slug = name.replace(/[^a-z0-9]+/g, '-');
    await clickAt(fx, fy, { hoverShot: `hover-${slug}` });
    await page.waitForTimeout(6_000);
    const after = await snap(`click-${slug}`);
    await record(`click ${name}`, mapB, after, { fx, fy });
    audioWindows.push({ label: `after ${name}`, since: audioStart, until: Date.now() });
    mapB = after; // the next location is compared against where we are now
    if (trials.filter((t) => !t.hover && t.diff.percent >= 3).length >= 2) break;
  }
  report.clicks = trials;
  const real = trials.filter((t) => !t.hover);
  const best = real.reduce((a, b) => (b.diff.percent > a.diff.percent ? b : a), real[0]);
  report.input = {
    proven: best !== undefined && best.diff.percent >= 3 && best.diff.percent > 5 * control.percent,
    best: best?.name,
    bestPercent: best?.diff.percent,
    controlPercent: control.percent,
    hoverMoves: trials.filter((t) => t.hover && t.diff.percent > 0).length,
  };
  log('gate3', `input proven = ${report.input.proven} (best ${best?.name} ${best?.diff.percent}% vs idle ${control.percent}%)`);

  // Coming back: the game's EXIT sign, then the map again.
  const audioStart = Date.now();
  await clickAt(0.85, 0.87);
  await page.waitForTimeout(6_000);
  const backToMap = await snap('after-exit-click');
  const vsMap = diffOf(mapA, backToMap);
  const vsBefore = diffOf(trials[trials.length - 1].after, backToMap);
  report.exit = { diffAgainstMapPercent: vsMap.percent, diffAgainstScenePercent: vsBefore.percent };
  log('gate3', `EXIT click: scene → map ${vsBefore.percent}%, frame vs the 20s map ${vsMap.percent}%`);
  audioWindows.push({ label: 'after exit', since: audioStart, until: Date.now() });

  // -- phase 4: audio -----------------------------------------------------
  report.audio = [];
  for (const w of audioWindows) report.audio.push(await audioSummary(page, w.since, w.until, w.label));
  log('gate4', report.audio);

  // -- phase 5: Home saves ------------------------------------------------
  const t1 = Date.now();
  await page.getByTestId('play-home').click();
  await page.getByTestId('done-home').click();
  await page.waitForSelector('[data-testid=child-home]', { timeout: 300_000 });
  const homeSeconds = Number(((Date.now() - t1) / 1000).toFixed(1));
  const state = await page.evaluate(async () => {
    const db = await import('/src/lib/db.ts');
    const saves = await db.db.saves.toArray();
    const logs = (await db.db.logs.toArray()).filter((r) => /save|jsdos|diff/i.test(r.message)).slice(-4);
    const root = await navigator.storage.getDirectory();
    const changes = [];
    try {
      const jsdos = await root.getDirectoryHandle('jsdos');
      const dir = await jsdos.getDirectoryHandle('saves');
      for await (const [name, handle] of dir.entries()) {
        const f = await handle.getFile();
        changes.push({ name, size: f.size, bytes: Array.from(new Uint8Array(await f.arrayBuffer().then((b) => b.slice(0, 4_000_000)))) });
      }
    } catch {
      /* no native changes yet */
    }
    return {
      saves: saves.map((r) => ({ gameId: r.gameId, kind: r.kind, size: r.data.size, thumb: r.thumbnail ? r.thumbnail.size : 0 })),
      logs: logs.map((r) => `${r.level} ${r.message} ${String(r.detail ?? '')}`),
      changes,
    };
  });
  report.home = {
    seconds: homeSeconds,
    saves: state.saves,
    logs: state.logs,
    nativeChanges: state.changes.map((c) => ({
      name: c.name,
      size: c.size,
      entries: (() => {
        const entries = zipEntries(c.bytes);
        return entries.slice(0, 40).map((e) => `${e.name} ${e.usize}`);
      })(),
    })),
  };
  for (const c of report.home.nativeChanges) {
    log('gate5', `native changes ${c.name} ${c.size} bytes, ${c.entries.length} entries: ${c.entries.slice(0, 12).join(', ')}`);
  }
  log('gate5', `Home took ${homeSeconds}s; saves ${JSON.stringify(state.saves)}; logs ${JSON.stringify(state.logs)}`);
  writeFileSync(`${SHOTS}/probe-report.json`, JSON.stringify(report, null, 2));
}

// -- phase 6: close the browser for real, reopen, Keep going -----------------
if (ONLY === 'all' || ONLY === 'restart') {
  await context.close();
  await open();
  const t2 = Date.now();
  await page.goto(BASE + '/');
  await page.waitForTimeout(2500);
  await page.getByTestId(`shelf-tile-${GAME}`).click();
  await page.waitForSelector('[data-testid=get-ready]', { timeout: 60_000 });
  const ready = (await page.locator('.child-ready__summary').innerText()).replace(/\s+/g, ' ');
  const audioStart = Date.now();
  await page.getByTestId('ready-keep-going').click();
  let resumed = null;
  try {
    await page.waitForSelector('[data-testid=play-home]', { timeout: BOOT_TIMEOUT });
    await page.waitForTimeout(20_000);
    const after = await snap('keep-going');
    const mapShot = `${SHOTS}/01-map-a.png`;
    const d = require('node:fs').existsSync(mapShot) ? diffOf(mapShot, after) : null;
    resumed = Number(((Date.now() - t2) / 1000).toFixed(0));
    report.restart = { seconds: resumed, readyScreen: ready, diffVsEarlierMap: d?.percent ?? null, heap: await heap() };
  } catch {
    report.restart = { failed: true, readyScreen: ready };
  }
  report.restartAudio = await audioSummary(page, audioStart, Date.now(), 'after keep going');
  log('gate6', report.restart);
  await context.close();
}

if (ONLY !== 'rebuild') writeFileSync(`${SHOTS}/probe-report.json`, JSON.stringify(report, null, 2));
log('report', `${SHOTS}/probe-report.json`);
await context?.close().catch(() => undefined);
