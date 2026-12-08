/*
 * run.mjs — drive the tracer through the spike harness.
 *
 *   node spikes/solar-trace/serve.mjs --port 8761 &
 *   node spikes/solar-trace/run.mjs --phase smoke --bundle trace-dos
 *   node spikes/solar-trace/run.mjs --phase win   --bundle trace-win --wait 150000
 *
 * Phases
 *   smoke  no Windows: the AUTOEXEC loads T21TRC, opens/looks for files that exist
 *          and files that do not, and dumps. Positive control — if the missing files
 *          do not show up as failures here, the tracer is broken and every later
 *          reading is worthless.
 *   win    the installed tree: T21TRC loads, Windows 3.1 boots, the recipe's own
 *          AUTOEXEC branch starts MSBSOLAR.EXE, the media-check dialog appears, and
 *          the run answers it and quits Windows with the keyboard so the batch
 *          reaches TCDUMP.
 *
 *   --keys       comma-separated Playwright chords to send after --wait
 *   --shots DIR  write ci.screenshot() PNGs there (full guest picture, not a DOM crop)
 *   --stdout F   write the guest's stdout to F (scratch dir)
 *   --grab P     read guest file(s) P back through ci.fsReadFile — `;`-separated
 *                list, retried until each one has content or --grabtries runs out
 *   --grabtries N / --grabwait MS
 *   --nodone     do not wait for the batch's TRACEDONE marker (a run that stays
 *                inside Windows never prints it; the flush is the readout instead)
 */
/* global process, console, window, Buffer */
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', 8761));
const PHASE = flag('phase', 'smoke');
const BUNDLE = flag('bundle', 'trace-dos');
const WAIT = Number(flag('wait', 40000));
const KEYS = (flag('keys', '') || '').split(',').filter(Boolean);
const SHOTS = flag('shots', '');
const OUTFILE = flag('stdout', '');
const GRAB = flag('grab', '');
const GRABTRIES = Number(flag('grabtries', 6));
const GRABWAIT = Number(flag('grabwait', 15000));
const NODONE = argv.includes('--nodone');
const TREE = argv.includes('--tree');
const CACHE = flag('cache', '~/.cache/rl-work/solar-trace').replace(/^~/, os.homedir());
const BASE = `http://127.0.0.1:${PORT}`;
const shotDir = path.join(CACHE, 'out', 'shots', PHASE);
mkdirSync(shotDir, { recursive: true });

const report = { phase: PHASE, bundle: BUNDLE, steps: [], stdout: 0 };
const log = (label, v) => console.log(`[${label}] ${typeof v === 'string' ? v : JSON.stringify(v)}`);

/* Fresh profile + cache-busted URL: the guest caches a bundle by URL (a rebuilt
 * out/<name>.jsdos was served from Chromium's cache on the second run), and a stale
 * OPFS makes a re-run look like the previous one. */
const RUNDIR = flag('profile', path.join(CACHE, 'profile', `${PHASE}-${BUNDLE}-${Date.now()}`));
const BUST = Date.now();
const context = await chromium.launchPersistentContext(RUNDIR, {
  headless: true,
  viewport: { width: 1024, height: 768 },
  args: ['--mute-audio', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('console', (m) => {
  const t = m.text();
  if (/player\]|error|ErrnoError|imgmount|Mounting/i.test(t)) log('page', t.slice(0, 200));
});
page.on('pageerror', (e) => log('pageerror', String(e).slice(0, 300)));
await page.goto(`${BASE}/player.html?bundle=${encodeURIComponent(`/bundles/${BUNDLE}.jsdos?v=${BUST}`)}`
  + `&backend=dosboxX&kiosk=true&capture=false`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__ready === true || window.__error !== null, null, { timeout: 240_000 });
const bootError = await page.evaluate(() => window.__error);
if (bootError) { log('fatal', bootError); await context.close(); process.exit(1); }

const stdout = async () => page.evaluate(() => (window.__stdout ?? []).slice(0));
const shot = async (name) => {
  const s = await page.evaluate(() => window.__shot());
  const png = new PNG({ width: s.width, height: s.height });
  const src = Uint8ClampedArray.from(s.data);
  for (let i = 0, j = 0; i < src.length; i += 4, j += 4) {
    png.data[j] = src[i]; png.data[j + 1] = src[i + 1]; png.data[j + 2] = src[i + 2]; png.data[j + 3] = 255;
  }
  const bytes = PNG.sync.write(png);
  const dir = SHOTS !== '' ? path.resolve(REPO_DIR, SHOTS) : shotDir;
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.png`);
  writeFileSync(file, bytes);
  const d = Uint8ClampedArray.from(s.data);
  const hist = new Set();
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    hist.add(`${d[i] >> 4},${d[i + 1] >> 4},${d[i + 2] >> 4}`);
    sum += d[i] + d[i + 1] + d[i + 2];
  }
  const prev = report.steps.filter((x) => x.png).at(-1);
  let changed = -1;
  if (prev) {
    const q = Uint8ClampedArray.from(prev.data);
    let n = 0;
    let diff = 0;
    for (let i = 0; i < d.length; i += 4) {
      n += 1;
      if (Math.abs(d[i] - q[i]) > 24 || Math.abs(d[i + 1] - q[i + 1]) > 24 || Math.abs(d[i + 2] - q[i + 2]) > 24) diff += 1;
    }
    changed = +(diff / n * 100).toFixed(2);
  }
  const step = { step: name, png: file, colors: hist.size, mean: +(sum / (d.length * 3 / 3)).toFixed(1), changed };
  report.steps.push(step);
  log('shot', `${name} ${hist.size} colours, mean ${step.mean}, ${changed}% changed vs the previous shot`);
  step.data = s.data;
  return step;
};
const REPO_DIR = path.resolve(import.meta.dirname, '../..');

log('boot', `waiting ${WAIT} ms`);
await page.waitForTimeout(WAIT);
await shot('01-after-boot');

/* Raw DOSBox scancodes, because a DOM Alt+f chord never reached Program Manager
 * (page.keyboard.press('Alt+f') changed 0 % of the picture, where a bare Enter
 * dismissed the game's dialog). Same call the app's own key forwarder uses. */
const RAW = flag('rawkeys', '');
const RAWHOLD = Number(flag('rawhold', 350));
if (RAW !== '') {
  /* Groups are separated by ';' (a screenshot after each); tokens inside a group are
   * `+HH` press / `-HH` release of a DOSBox raw scancode, 350 ms apart. */
  let gi = 0;
  for (const group of RAW.split(';')) {
    for (const tok of group.split(',').filter(Boolean)) {
      const down = tok[0] === '+';
      const code = Number(`0x${tok.slice(1)}`);
      log('rawkey', `${tok} → sendKeyEvent(${code}, ${down})`);
      await page.evaluate(([c, d]) => window.__key(c, d), [code, down]);
      await page.waitForTimeout(RAWHOLD);
    }
    gi += 1;
    await shot(`raw-${String(gi).padStart(2, '0')}`);
  }
}

for (const chord of KEYS) {
  const [what, ms] = chord.split(':');
  log('key', what);
  await page.keyboard.press(what);
  await page.waitForTimeout(Number(ms ?? 3000));
  await shot(`key-${what.replace(/[^a-z0-9]/gi, '')}`);
}

/* Wait for TCDUMP's closing line so a slow dump cannot be read as an empty log. */
/* Wait for the batch's own closing marker, not for "TCDUMP done": the AUTOEXEC dumps
 * once before Windows (so that line is already on screen) and `TRACEDONE` is only
 * echoed when the batch is finished, i.e. when Windows has really exited. */
for (let i = 0; i < (NODONE ? 0 : 40); i += 1) {
  const lines = await stdout();
  if (lines.some((l) => l.includes('TRACEDONE'))) break;
  await page.waitForTimeout(3000);
}
report.lines = await stdout();
report.stdout = report.lines.length;
if (OUTFILE !== '') {
  writeFileSync(path.resolve(CACHE, OUTFILE), report.lines.join('\n'));
  log('stdout', `wrote ${OUTFILE} (${report.lines.length} lines)`);
}
if (TREE) {
  const t = await page.evaluate(async () => {
    const out = [];
    const walk = (node, prefix) => {
      if (node.nodes) for (const child of node.nodes) walk(child, `${prefix}/${child.name}`);
      else out.push(`${prefix} ${node.size}`);
    };
    try { walk(await window.__ci.fsTree(), ''); return { ok: out }; } catch (e) { return { err: String(e) }; }
  });
  if (t.err) log('tree', t.err);
  else {
    writeFileSync(path.join(CACHE, 'out', `${BUNDLE}-tree.txt`), t.ok.join('\n'));
    log('tree', `${t.ok.length} files → out/${BUNDLE}-tree.txt; the deep ones: ${t.ok.filter((l) => /trace|treebin|\.bin/i.test(l)).join(' | ') || '(none matching trace|bin)'}`);
    report.tree = t.ok.length;
  }
}
if (GRAB !== '') {
  /* The idle flush appears at some point after the last traced call and nothing in
   * the batch announces it, so the grab is a poll: retry until every path has bytes.
   * Paths are emulator-FS paths (`c/trace.bin` == C:\TRACE.BIN); `;` separates them. */
  const wanted = GRAB.split(';').filter(Boolean);
  const got = {};
  for (let attempt = 0; attempt < GRABTRIES; attempt += 1) {
    if (wanted.every((p) => (got[p]?.length ?? 0) > 0)) break;
    for (const p of wanted) {
      if ((got[p]?.length ?? 0) > 0) continue;
      const bytes = await page.evaluate(async (pp) => {
        try { return Array.from(await window.__ci.fsReadFile(pp)); } catch (e) { return { error: String(e) }; }
      }, p).catch((e) => ({ error: String(e) }));
      if (bytes.error) log('grab', `${p}: ${bytes.error}`);
      else {
        const name = `${BUNDLE}-grabbed-${p.replace(/[^a-z0-9]/gi, '_')}`;
        writeFileSync(path.join(CACHE, 'out', name), Buffer.from(bytes));
        got[p] = bytes;
        log('grab', `${p}: ${bytes.length} bytes → out/${name}`);
      }
    }
    if (!wanted.every((p) => (got[p]?.length ?? 0) > 1024)) await page.waitForTimeout(GRABWAIT);
  }
  report.grabbed = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.length]));
}
await page.waitForTimeout(500);
await shot('99-final');
const interesting = report.lines.filter((l) => /^(TC |CNT|RING|NEST|FN|HX|F |R |T21TRC|TCDUMP)/.test(l));
log('trace lines', `${interesting.length} of ${report.stdout}`);
for (const l of interesting.slice(0, 40)) console.log(`  ${l}`);
appendFileSync(path.join(CACHE, 'out', 'runs.ndjson'), `${JSON.stringify({ ...report, steps: report.steps.map((s) => ({ step: s.step, png: s.png, colors: s.colors, mean: s.mean, changed: s.changed })) })}\n`);
await context.close();
