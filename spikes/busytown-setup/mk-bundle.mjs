/*
 * mk-bundle.mjs — pack a directory tree into a js-dos v8 `.jsdos` bundle for the
 * Busytown setup experiments, with the `[sdl]`/`[dosbox]` keys the shipped
 * builder writes, so a result measured here is a result the app can have.
 *
 * The conf text mirrors `dosboxConf()` in src/runtime/jsdos-builder.ts (read
 * 2026-12-07); only `[autoexec]` and the knobs below differ per bundle.
 *
 *   node spikes/busytown-setup/mk-bundle.mjs \
 *     --src ~/retro-media/busytown-1993/busytown-dos --name game \
 *     --autoexec-file ./autoexec-game.txt [--exclude '*.mp3'] \
 *     [--write c/BUSYCD/BT.PRE=./bt.pre.candidate] [--memsize 16] [--autolock false]
 *
 * Bundles are written to `out/<name>.jsdos` under the scratch dir (default
 * ~/.cache/rl-work/busytown-setup/out), never into the repository: they hold
 * commercial game media.
 */
/* global process, console, TextEncoder */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const many = (name) => argv.flatMap((a, i) => (a === `--${name}` ? [argv[i + 1]] : []));
const expand = (p) => (p?.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : path.resolve(here, p ?? ''));

const OUT = expand(flag('out', '~/.cache/rl-work/busytown-setup/out'));
const NAME = flag('name', 'bundle');
const PREFIX = flag('prefix', 'c');
const MEMSIZE = flag('memsize', '16');
const CYCLES = flag('cycles', 'auto');
const AUTOLOCK = flag('autolock', 'false');
const EXCLUDE = many('exclude');

/* ------------------------------- zip writer ------------------------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const DOS_TIME = (9 << 11) | (0 << 5);
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;
const w16 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
const w32 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
const cat = (...parts) => {
  const o = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let n = 0;
  for (const p of parts) { o.set(p, n); n += p.length; }
  return o;
};

/** entries: { name, data } → a zip with deflated (method 8) and stored (0) members. */
export function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = e.directory === true ? 0 : crc32(e.data);
    const deflated = e.directory === true || e.raw === true ? e.data : deflateRawSync(e.data, { level: 6 });
    const method = e.directory === true || e.raw === true || deflated.length >= e.data.length ? 0 : 8;
    const body = method === 0 ? e.data : deflated;
    const header = cat(
      w32(0x04034b50), w16(20), w16(0), w16(method), w16(DOS_TIME), w16(DOS_DATE),
      w32(crc), w32(body.length), w32(e.data.length), w16(name.length), w16(0),
    );
    chunks.push(header, name, body);
    central.push(cat(
      w32(0x02014b50), w16(20), w16(20), w16(e.directory === true ? 16 : 0), w16(method), w16(DOS_TIME), w16(DOS_DATE),
      w32(crc), w32(body.length), w32(e.data.length), w16(name.length),
      w16(0), w16(0), w16(0), w16(0), w32(e.directory === true ? 0x10 : 0), w32(offset),
    ), name);
    offset += header.length + name.length + body.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  return cat(...chunks, ...central, cat(
    w32(0x06054b50), w16(0), w16(0), w16(entries.length), w16(entries.length),
    w32(cdSize), w32(offset), w16(0),
  ));
}

const globLike = (pattern, name) => {
  const re = new RegExp(`^${pattern.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return re.test(name);
};

/** Walk --src and yield entries. js-dos' `zip_to_fs` needs a directory entry for
 *  every folder (the shipped builder emits the same placeholders, see
 *  folderEntries() in src/runtime/jsdos-builder.ts), parent first. */
function* walk(dir, prefix) {
  yield { bundlePath: `${prefix}/`, data: new Uint8Array(0), dir: true };
  for (const entry of readdirSync(dir).sort()) {
    const full = path.join(dir, entry);
    const st = statSync(full);
    const rel = `${prefix}/${entry}`;
    if (st.isDirectory()) yield* walk(full, rel);
    else if (st.isFile()) {
      if (EXCLUDE.some((g) => globLike(g, entry))) continue;
      yield { bundlePath: rel, data: new Uint8Array(readFileSync(full)), raw: true };
    }
  }
}

/* ------------------------------- the conf -------------------------------- */
const autoexecFile = flag('autoexec-file', '');
if (autoexecFile === '') {
  console.error('mk-bundle.mjs needs --autoexec-file <path> (lines appended after the mount block)');
  process.exit(2);
}
const extraLines = readFileSync(expand(autoexecFile), 'utf8').replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
const writes = many('write').map((pair) => {
  const at = pair.indexOf('=');
  const text = readFileSync(expand(pair.slice(at + 1)));
  return { path: pair.slice(0, at), data: text };
});
const texts = many('text').map((pair) => {
  const at = pair.indexOf('=');
  return { path: pair.slice(0, at), data: new TextEncoder().encode(pair.slice(at + 1)) };
});

const autoexec = [
  'echo off',
  `mount c ${PREFIX}`,
  'c:',
  ...extraLines,
].join('\n');

const CONF = `[sdl]
autolock=${AUTOLOCK}
fullscreen=false
fulldouble=false
fullresolution=original
windowresolution=original
output=surface
sensitivity=100
waitonerror=true
priority=higher,normal
mapperfile=mapper-jsdos.map
usescancodes=true
vsync=false

[dosbox]
machine=svga_s3
memsize=${MEMSIZE}

[cpu]
core=auto
cputype=auto
cycles=${CYCLES}
cycleup=10
cycledown=20

[mixer]
nosound=false
rate=44100
blocksize=1024
prebuffer=20

[render]
frameskip=0
aspect=false
scaler=none

[sblaster]
sbtype=sb16
sbbase=220
irq=7
dma=1
hdma=5
sbmixer=true
oplmode=auto
oplemu=default
oplrate=44100

[gus]
gus=false

[joystick]
joysticktype=auto
timed=true
autofire=false
swap34=false
buttonwrap=false

[serial]
serial1=dummy
serial2=dummy
serial3=disabled
serial4=disabled

[dos]
xms=true
ems=true
umb=true
keyboardlayout=auto

[ipx]
ipx=true

[autoexec]
${autoexec}
`;

const src = flag('src', '');
const entries = [];
if (src !== '') {
  const dir = expand(src);
  if (!existsSync(dir)) { console.error(`no such --src ${dir}`); process.exit(2); }
  for (const e of walk(dir, PREFIX)) entries.push({ name: e.bundlePath, data: e.data, raw: e.raw, directory: e.dir });
}
const forced = new Map([...writes, ...texts].map((w) => [w.path.toLowerCase(), w.data]));
for (const f of forced) {
  if (entries.some((e) => e.name.toLowerCase() === f[0])) continue;
  entries.push({ name: f[0], data: f[1] });
}
const out = entries.filter((e) => !forced.has(e.name.toLowerCase()));
/* A forced write may need its folder chain: DOSBox refuses to mount or write into
 * a directory the extracted tree never heard of (same reason folderEntries()
 * exists in the shipped builder). */
const dirSet = new Set(entries.filter((e) => e.directory).map((e) => e.name.slice(0, -1)));
const dirEntries = [];
for (const name of forced.keys()) {
  const parts = name.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folder = parts.slice(0, i).join('/');
    if (dirSet.has(folder)) continue;
    dirSet.add(folder);
    dirEntries.push({ name: `${folder}/`, data: new Uint8Array(0), directory: true });
  }
}
const bundle = makeZip([
  ...out,
  ...dirEntries,
  ...[...forced].map(([name, data]) => ({ name, data })),
  { name: '.jsdos/', directory: true, data: new Uint8Array(0) },
  { name: '.jsdos/dosbox.conf', data: new TextEncoder().encode(CONF) },
  { name: '.jsdos/jsdos.json', data: new TextEncoder().encode(JSON.stringify({ version: '8' }, null, 2)) },
  { name: '.jsdos/readme.txt', data: new TextEncoder().encode('Retro Learning Busytown setup spike bundle (commercial media, never in the repo).\n') },
]);

mkdirSync(OUT, { recursive: true });
const outFile = path.join(OUT, `${NAME}.jsdos`);
writeFileSync(outFile, bundle);
console.log(`${outFile}: ${bundle.length} bytes, ${entries.length} files, ${forced.size} forced write(s)`);
console.log(autoexec.replace(/^/gm, '  | '));
