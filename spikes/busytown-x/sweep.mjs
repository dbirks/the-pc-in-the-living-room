/*
 * sweep.mjs — task step 1: does the /0Ch user event handler fire, per backend /
 * per dosbox.conf key? The probe is `m33tst.com` (spikes/busytown-int33log, our
 * own code): it installs /0Ch with mask 003Fh — the six classic Microsoft event
 * bits, a *subset* of Busytown's FFFFh — then waits ~50 s while this driver sends
 * three moves and three taps, and prints `TST done events=NNNN presses=NNNN`
 * itself, with no TSR of ours in front of it. events>0 therefore means THIS
 * emulator, THIS conf, called the guest's handler.
 *
 *   node spikes/busytown-x/sweep.mjs --port 9613
 *   node spikes/busytown-x/sweep.mjs --port 9613 --only dosboxX-absolute,dosboxX-ps2
 *
 * Each config gets a fresh bundle name, a fresh OPFS root and a fresh browser
 * profile, because js-dos caches a bundle by URL (spikes/busytown-int33log lost
 * four readings to that). Results: out/sweep.json + one table row each.
 */
/* global process, console */
import { spawnSync, spawn } from 'node:child_process';
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', 9613));
const CACHE = flag('cache', '~/.cache/rl-work/busytown-x').replace(/^~/, os.homedir());
const OUT = path.join(CACHE, 'out');
const REPO = path.resolve(import.meta.dirname, '../..');
const SP = path.join(REPO, 'spikes/busytown-x');
const ONLY = (flag('only', '') || '').split(',').filter(Boolean);
mkdirSync(OUT, { recursive: true });

/** One row per config: backend + dosbox.conf keys to write into the bundle. */
const CONFIGS = [
  { label: 'dosbox-shipped', backend: 'dosbox', set: [], note: 'what the recipe runs today' },
  { label: 'dosboxX-shipped', backend: 'dosboxX', set: [], note: 'backend swap only' },
  { label: 'dosboxX-int33true', backend: 'dosboxX', set: ['dos.int33=true'], note: 'INT 33h emulation forced on' },
  { label: 'dosboxX-aux-on', backend: 'dosboxX', set: ['keyboard.aux=true', 'keyboard.auxdevice=3button'], note: '8042 aux port + a PS/2 mouse on it' },
  { label: 'dosboxX-emul-absolute', backend: 'dosboxX', set: ['sdl.mouse_emulation=absolute'], note: '[sdl] mouse_emulation=absolute' },
  { label: 'dosboxX-emul-ps2', backend: 'dosboxX', set: ['sdl.mouse_emulation=ps2'], note: '[sdl] mouse_emulation=ps2' },
  { label: 'dosboxX-emul-dynamic', backend: 'dosboxX', set: ['sdl.mouse_emulation=dynamic'], note: '[sdl] mouse_emulation=dynamic' },
  { label: 'dosboxX-all-on', backend: 'dosboxX', set: ['dos.int33=true', 'keyboard.aux=true', 'keyboard.auxdevice=3button', 'dos.biosps2=true', 'sdl.mouse_emulation=absolute'], note: 'everything at once' },
  { label: 'dosboxX-autolock', backend: 'dosboxX', set: ['sdl.autolock=true'], note: 'guest may grab the pointer' },
  { label: 'dosbox-shipped-2', backend: 'dosbox', set: [], note: 'repeat of row 1: the negative control' },
  /* Busytown installs its handler with mask FFFFh, not 003Fh, and DOSBox-X gates
   * the call on `mouse.sub_mask & event type`. So: does the FFFF mask change the
   * answer? Same program, one immediate changed (m33tstf.S). */
  { label: 'dosbox-maskFFFF', backend: 'dosbox', set: [], probe: 'm33tstf.com', note: 'our probe with mask FFFFh, like the game' },
  { label: 'dosboxX-maskFFFF', backend: 'dosboxX', set: [], probe: 'm33tstf.com', note: 'our probe with mask FFFFh, like the game' },
];

const T = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('node', [path.join(SP, 'serve.mjs'), '--port', String(PORT), '--bundles', OUT], {
  cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'],
});
await T(700);
const rows = [];
try {
  for (const cfg of CONFIGS) {
    if (ONLY.length && !ONLY.includes(cfg.label)) continue;
    const name = `tst-${cfg.label}`;
    const bundle = path.join(OUT, `${name}.jsdos`);
    rmSync(bundle, { force: true });
    /* A bundle holding nothing but our own 940-byte probe. */
    const mk = spawnSync('node', [
      path.join(REPO, 'spikes/busytown-setup/mk-bundle.mjs'),
      '--out', OUT, '--name', name,
      '--autoexec-file', path.join(SP, 'autoexec-tst.txt'),
      '--write', `c/M33TST.COM=${path.join(SP, cfg.probe ?? 'm33tst.com')}`,
    ], { cwd: REPO, encoding: 'utf8' });
    if (mk.status !== 0) throw new Error(`mk-bundle failed for ${cfg.label}: ${mk.stderr.slice(0, 400)}`);
    if (cfg.set.length) {
      const p = spawnSync('node', [path.join(SP, 'set-conf.mjs'), bundle, ...cfg.set.flatMap((s) => ['--set', s])],
        { cwd: REPO, encoding: 'utf8' });
      if (p.status !== 0) throw new Error(`set-conf failed for ${cfg.label}: ${p.stderr.slice(0, 400)}`);
    }
    const r = spawnSync('node', [path.join(SP, 'run.mjs'), '--port', String(PORT), '--phase', 'tst',
      '--bundle', name, '--backend', cfg.backend, '--opfs', `btwx-${name}`], {
      cwd: REPO, encoding: 'utf8', timeout: Number(flag('timeout-ms', 300000)),
    });
    const jsonPath = path.join(OUT, `${name}-tst.json`);
    let rep = null;
    try { rep = JSON.parse(readFileSync(jsonPath, 'utf8')); } catch { /* the run died; report below */ }
    /* run.mjs keeps 'TST-EXITED' as the last TST* line, so search every line. */
    const all = [...(rep?.tstEnd ?? []), ...(rep?.tst ?? []), ...(rep?.tstBefore ?? [])];
    const done = all.find((l) => l.startsWith('TST done'));
    /* The probe prints its counters in hex, like everything else in this family. */
    const hex = (re) => { const m = re.exec(done ?? ''); return m ? parseInt(m[1], 16) : -1; };
    const events = done ? hex(/events=([0-9A-Fa-f]{4})/) : -1;
    const presses = done ? hex(/presses=([0-9A-Fa-f]{4})/) : -1;
    const banner = (rep?.tstBefore ?? rep?.tst ?? []).find((l) => l.startsWith('TST drv')) ?? '';
    const line = {
      label: cfg.label, backend: cfg.backend, set: cfg.set, note: cfg.note,
      fired: events > 0, events, presses, banner, done, probe: cfg.probe ?? 'm33tst',
      driver: rep ? (rep.tstBefore ?? rep.tst ?? []).length : 0,
      err: rep ? '' : `no report; run.mjs status ${r.status} ${(r.stderr ?? '').split('\n').filter((l) => /pageerror|error/i.test(l)).slice(0, 2).join(' | ').slice(0, 200)}`,
    };
    rows.push(line);
    console.log(`ROW ${cfg.label.padEnd(22)} backend=${cfg.backend.padEnd(8)} fired=${line.fired ? 'YES' : 'no '} events=${events} presses=${presses}${cfg.set.length ? ' set=' + cfg.set.join(',') : ''}`);
    if (!done && line.err) console.log(`    ${line.err}`);
    /* m33tst prints nothing after TST done but the exit; capture its probe list too */
    if (rep) console.log(`    lines=${(rep.tstBefore ?? []).length} banner="${banner}"`);
  }
} finally {
  server.kill('SIGTERM');
}
const table = rows.map((r) => `| \`${r.label}\` | ${r.backend} | ${r.set.join(' ') || '— (shipped conf)'} | ${r.fired ? '**yes**' : 'no'} | ${r.events} | ${r.presses} |`).join('\n');
console.log('\n| config | backend | dosbox.conf keys written | /0Ch handler fired? | events | presses |\n| --- | --- | --- | --- | --- | --- |');
console.log(table);
const { writeFileSync } = await import('node:fs');
writeFileSync(path.join(OUT, 'sweep.json'), JSON.stringify(rows, null, 2));
console.log(`wrote ${path.join(OUT, 'sweep.json')}`);
