/*
 * mk-conf.mjs — write a DOSBox Staging conf for a native run from the shipped
 * all-keys default conf, patching only the lines we care about.
 *
 * The default conf is the one the tarball's binary generates on first run
 * (`HOME=<scratch> dosbox --printconf`), so every key this script leaves alone
 * is at the value the release binary would use anyway.
 *
 *   node spikes/busytown-native/mk-conf.mjs --base <full.conf> --out <run.conf> \
 *     --set 'sdl.output=texture' --set 'autoexec.mount c /path' ...
 *
 * Keys are `section.key`; values may be empty. `--set autoexec.<n>=<line>`
 * appends numbered [autoexec] lines (the default conf has no [autoexec] body).
 */
/* global process, console */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const many = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []));
const BASE = flag('base', '~/.cache/rl-work/busytown-native/work/conf/full.conf').replace(/^~/, process.env.HOME);
const OUT = flag('out', 'run.conf');

const lines = readFileSync(BASE, 'utf8').split('\n');
const autoexec = [];
const sets = [];
for (const s of many('set')) {
  const eq = s.indexOf('=');
  if (eq < 0) throw new Error(`bad --set ${s}`);
  const key = s.slice(0, eq).trim();
  const value = s.slice(eq + 1);
  const dot = key.indexOf('.');
  const section = key.slice(0, dot);
  const name = key.slice(dot + 1);
  if (section === 'autoexec' && /^_?\d+$/.test(name)) { autoexec.push(value); continue; }
  sets.push({ section, name, value });
}

let inSection = null;
const seen = new Set();
const out = lines.map((line) => {
  const sec = /^\[([a-z]+)\]\s*$/.exec(line);
  if (sec) { inSection = sec[1]; return line; }
  if (!inSection) return line;
  const m = /^([a-z_]+)\s*=\s*(.*)$/.exec(line);
  if (!m) return line;
  const hit = sets.find((s) => s.section === inSection && s.name === m[1]);
  if (!hit) return line;
  seen.add(`${hit.section}.${hit.name}`);
  return `${hit.name} = ${hit.value}`;
});

const missing = sets.filter((s) => !seen.has(`${s.section}.${s.name}`));
if (missing.length) throw new Error(`keys not in base conf: ${missing.map((m) => `${m.section}.${m.name}`).join(', ')}`);

if (autoexec.length) {
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  out.push('', '[autoexec]', ...autoexec, '');
}
writeFileSync(path.resolve(OUT), out.join('\n'));
console.log(`${OUT}: ${sets.length} keys patched, ${autoexec.length} autoexec lines`);
