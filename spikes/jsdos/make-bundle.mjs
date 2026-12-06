/*
 * make-bundle.mjs - packs fixtures/dos-counter/COUNTER.COM into a js-dos v8
 * bundle (.jsdos = ZIP with .jsdos/dosbox.conf + .jsdos/jsdos.json).
 *
 * Bundle layout verified against js-dos 8.5.4 source:
 *   - dist/emulators/types/dos/bundle/dos-bundle.d.ts (writes .jsdos/dosbox.conf,
 *     .jsdos/readme.txt, .jsdos/jsdos.json)
 *   - emulators.bundleConfig() reads ".jsdos/dosbox.conf" + ".jsdos/jsdos.json"
 *     (src/impl/emulators-impl.ts of the `emulators` package)
 *   - js-dos readBundleConfig() requires a ZIP (local header "PK\x03\x04")
 *
 * Written dependency-free (tiny stored-zip writer) so the spike does not need
 * jszip/adm-zip.
 *
 * Usage: node make-bundle.mjs [--exe <path>] [--out <path>]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
let exe = path.join(repo, "fixtures/dos-counter/COUNTER.COM");

const DOSBOX_CONF = `[sdl]
autolock=false

[dosbox]
machine=svga_s3
memsize=16

[cpu]
core=auto
cputype=auto
cycles=auto

[mixer]
nosound=false
rate=22050
blocksize=1024
prebuffer=20

[render]
frameskip=0
aspect=false
scaler=none

[dos]
xms=true
ems=true
umb=true
keyboardlayout=auto

[autoexec]
echo off
mount c .
c:
COUNTER.COM
`;

const JSDOS_JSON = JSON.stringify({ version: "8" }, null, 2);
const README = "Retro Learning spike fixture: COUNTER.COM (original, 0BSD).\n";

/* ------------------------- minimal zip writer ------------------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

// dos time/date: fixed 2024-01-01T00:00:00 for reproducible bundles
const DOS_TIME = 0;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

/** entries: [{ name, data: Uint8Array }] -> Uint8Array (stored, no compression) */
function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const w16 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
  const w32 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
  const cat = (...parts) => {
    const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };

  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = crc32(e.data);
    const header = cat(
      w32(0x04034b50), w16(20), w16(0), w16(0), w16(DOS_TIME), w16(DOS_DATE),
      w32(crc), w32(e.data.length), w32(e.data.length), w16(name.length), w16(0),
    );
    chunks.push(header, name, e.data);

    const cd = cat(
      w32(0x02014b50), w16(20), w16(20), w16(0), w16(0), w16(DOS_TIME), w16(DOS_DATE),
      w32(crc), w32(e.data.length), w32(e.data.length), w16(name.length),
      w16(0), w16(0), w16(0), w16(0), w32(0), w32(offset),
    );
    central.push(cd, name);
    offset += header.length + name.length + e.data.length;
  }

  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const eocd = cat(
    w32(0x06054b50), w16(0), w16(0), w16(entries.length), w16(entries.length),
    w32(cdSize), w32(offset), w16(0),
  );
  return cat(...chunks, ...central, eocd);
}

/* ------------------------------- main -------------------------------- */
if (!existsSync(exe)) {
  console.error(`missing ${exe} - run fixtures/dos-counter/build.sh first`);
  process.exit(1);
}
const exeArg = process.argv.indexOf("--exe");
if (exeArg >= 0) exe = path.resolve(process.argv[exeArg + 1]);
const outArg = process.argv.indexOf("--out");
const out = outArg >= 0 ? path.resolve(process.argv[outArg + 1]) : path.join(here, "bundles/counter.jsdos");
const seedArg = process.argv.indexOf("--seed");
const seed = seedArg >= 0
  ? new Uint8Array([Number(process.argv[seedArg + 1]) & 0xff, (Number(process.argv[seedArg + 1]) >> 8) & 0xff])
  : null;

const bundle = makeZip([
  { name: "COUNTER.COM", data: new Uint8Array(readFileSync(exe)) },
  ...(seed ? [{ name: "SAVE.DAT", data: seed }] : []),
  { name: ".jsdos/dosbox.conf", data: new TextEncoder().encode(DOSBOX_CONF) },
  { name: ".jsdos/jsdos.json", data: new TextEncoder().encode(JSDOS_JSON) },
  { name: ".jsdos/readme.txt", data: new TextEncoder().encode(README) },
]);

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, bundle);
console.log(`bundle: ${out} (${bundle.length} bytes, COUNTER.COM ${statSync(exe).size} bytes)`);
