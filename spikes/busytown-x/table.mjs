/*
 * table.mjs — re-render the step-1 table from a finished sweep.
 *
 *   node spikes/busytown-x/table.mjs
 *
 * Exists because the probe prints its counters in hex and the first version of
 * sweep.mjs parsed them as decimal (NaN); the rows and the raw `TST done …` line
 * are both in out/sweep.json, so the table can be rebuilt without re-running a
 * single browser.
 */
/* global process, console */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const CACHE = process.argv.includes('--cache')
  ? process.argv[process.argv.indexOf('--cache') + 1]
  : '~/.cache/rl-work/busytown-x';
const OUT = path.join(CACHE.replace(/^~/, os.homedir()), 'out');
const rows = JSON.parse(readFileSync(path.join(OUT, 'sweep.json'), 'utf8'));
const hex = (re, s) => { const m = re.exec(s ?? ''); return m ? parseInt(m[1], 16) : -1; };
const out = rows.map((r) => {
  const events = hex(/events=([0-9A-Fa-f]{4})/, r.done);
  const presses = hex(/presses=([0-9A-Fa-f]{4})/, r.done);
  const mickeys = hex(/last=[0-9A-Fa-f]{4},[0-9A-Fa-f]{4},[0-9A-Fa-f]{4},[0-9A-Fa-f]{4},([0-9A-Fa-f]{4})/, r.done);
  return {
    label: r.label, backend: r.backend, set: r.set, probe: r.probe ?? 'm33tst',
    note: r.note, done: r.done ?? '', events, presses, mickeys, fired: events > 0, err: r.err,
  };
});
console.log('| config | backend | dosbox.conf keys written | /0Ch handler fired? | events | presses | SI of last event |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const r of out) {
  console.log(`| \`${r.label}\` | ${r.backend} | ${r.set.join(' ') || '— (shipped conf)'} | ${r.fired ? '**yes**' : 'no'} | ${r.events} | ${r.presses} | ${r.mickeys}${r.err ? ` | ${r.err}` : ''}`);
}
for (const r of out) console.log(`# ${r.label}: ${r.done}`);
