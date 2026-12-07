/*
 * mk-bundle.mjs - pack fixtures/dos-mouse/MOUSE.COM into a js-dos v8 bundle for
 * the mouse spike, with the `[sdl]` mouse keys the spike varies.
 *
 * Bundle layout (verified against js-dos 8.5.4 in the counter spike): a ZIP with
 * the program at the root plus `.jsdos/dosbox.conf`, `.jsdos/jsdos.json`,
 * `.jsdos/readme.txt`. See spikes/jsdos/make-bundle.mjs for the same writer.
 *
 * Usage: node mk-bundle.mjs [--out out/mouse.jsdos] [--autolock true|false]
 *                          [--mouse-emulation <value>] [--backend dosbox|dosboxX]
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : def;
};

const exePath = path.join(repo, "fixtures/dos-mouse/MOUSE.COM");
if (!existsSync(exePath)) {
  console.error(`missing ${exePath} - run fixtures/dos-mouse/build.sh first`);
  process.exit(1);
}

const out = path.resolve(here, arg("out", "out/mouse.jsdos"));
const autolock = arg("autolock", "false");
const mouseEmulation = arg("mouse-emulation", "");
const backend = arg("backend", "dosbox");

/* The spike mirrors src/runtime/jsdos-builder.ts dosboxConf(); the unit test
 * tests/unit/jsdos-mouse-conf.test.ts pins that the mouse keys agree. */
const sdlMouse = [
  `autolock=${autolock}`,
  mouseEmulation === "" ? null : `mouse_emulation=${mouseEmulation}`,
  "sensitivity=100",
].filter(Boolean).join("\n");

const CONF = `[sdl]
${sdlMouse}
fullscreen=false
fulldouble=false
fullresolution=original
windowresolution=original
output=surface
waitonerror=true
priority=higher,normal
mapperfile=mapper-jsdos.map
usescancodes=true
vsync=false

[dosbox]
machine=svga_s3
memsize=16

[cpu]
core=auto
cputype=auto
cycles=auto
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

[dos]
xms=true
ems=true
umb=true
keyboardlayout=auto

[autoexec]
echo off
mount c .
c:
MOUSE.COM
`;

const JSDOS_JSON = JSON.stringify(backend === "dosboxX"
  ? { version: "8", backend: "dosboxX" }
  : { version: "8" }, null, 2);
const README = "Retro Learning mouse spike fixture: MOUSE.COM (ours, 0BSD).\n";

/* ------------------------- minimal stored-zip writer ----------------------- */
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

const DOS_TIME = 0;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;
const w16 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
const w32 = (v) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]);
const cat = (...parts) => {
  const o = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let n = 0;
  for (const p of parts) { o.set(p, n); n += p.length; }
  return o;
};

export function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = crc32(e.data);
    const header = cat(
      w32(0x04034b50), w16(20), w16(0), w16(0), w16(DOS_TIME), w16(DOS_DATE),
      w32(crc), w32(e.data.length), w32(e.data.length), w16(name.length), w16(0),
    );
    chunks.push(header, name, e.data);
    const cd = cat(
      w32(0x02014b50), w16(20), w16(0), w16(0), w16(0), w16(DOS_TIME), w16(DOS_DATE),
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

const bundle = makeZip([
  { name: "MOUSE.COM", data: new Uint8Array(readFileSync(exePath)) },
  { name: ".jsdos/dosbox.conf", data: new TextEncoder().encode(CONF) },
  { name: ".jsdos/jsdos.json", data: new TextEncoder().encode(JSDOS_JSON) },
  { name: ".jsdos/readme.txt", data: new TextEncoder().encode(README) },
]);

mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, bundle);

/* the plain source zip the app's installer accepts (role: game, one file) */
const srcZip = path.resolve(here, arg("src-zip", "out/dos-mouse.zip"));
const gameZip = makeZip([{ name: "MOUSE.COM", data: new Uint8Array(readFileSync(exePath)) }]);
writeFileSync(srcZip, gameZip);
const into = arg("public-zip", "");
if (into !== "") {
  const target = path.resolve(repo, into);
  writeFileSync(target, gameZip);
  console.log(`fixture zip: ${target} (${gameZip.length} bytes)`);
}

console.log(`bundle: ${out} (${bundle.length} bytes), source zip: ${srcZip}`);
