// make-image-bundle.mjs — build a .jsdos bundle (ZIP, STORED entries) containing a
// raw hard-disk image + the DOSBox-X config that mounts and boots it.
//   node make-image-bundle.mjs <image> <out.jsdos> [title]
// Dependency-free ZIP writer (stored entries, CRC-32), same shape as the DOS
// counter bundle in spikes/jsdos: js-dos checks the local header magic and then
// asks emulators.bundleConfig() for .jsdos/dosbox.conf + .jsdos/jsdos.json.
import { readFileSync, writeFileSync, statSync } from "node:fs";

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};
const dosDateTime = (d = new Date()) => [
  ((d.getHours() << 6) | (d.getMinutes() << 3) | (d.getSeconds() / 2)) & 0xFFFF,
  (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF,
];
function zipStored(entries) {
  const [tm, td] = dosDateTime();
  const parts = []; const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "latin1");
    const crc = crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(tm, 10); lh.writeUInt16LE(td, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(e.data.length, 18); lh.writeUInt32LE(0, 22);
    lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, e.data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(tm, 12); ch.writeUInt16LE(td, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(e.data.length, 20); ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([ch, name]));
    offset += 30 + name.length + e.data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, eocd]);
}

const [imgPath, outPath, title = "win9x image test"] = process.argv.slice(2);
if (!imgPath || !outPath) {
  console.error("usage: make-image-bundle.mjs <image> <out.jsdos> [title]"); process.exit(2);
}
const img = readFileSync(imgPath);
const imgName = imgPath.split("/").pop();
const conf = `
[sdl]
autolock=false
mouse_emulation=integration

[dosbox]
title=${title}
memsize=128

[video]
vmemsize=8
vesa modelist width limit=0
vesa modelist height limit=0

[dos]
ver=7.1
hard drive data rate limit=0
floppy drive data rate limit=0

[cpu]
cputype=pentium_mmx
core=auto
integration device=true

[sblaster]
sbtype=sb16vibra

[fdc, primary]
int13fakev86io=true

[ide, primary]
int13fakeio=true
int13fakev86io=true

[ide, secondary]
int13fakeio=true
int13fakev86io=true
cd-rom insertion delay=4000

[render]
scaler=none

[autoexec]
echo off
imgmount 2 ${imgName}
boot c:
`.trimStart();
const bundle = zipStored([
  { name: imgName, data: img },
  { name: ".jsdos/dosbox.conf", data: Buffer.from(conf, "latin1") },
  { name: ".jsdos/jsdos.json", data: Buffer.from(JSON.stringify({ version: "8" }), "utf8") },
]);
writeFileSync(outPath, bundle);
console.log(`wrote ${outPath}: ${bundle.length} bytes (image ${img.length}, on disk ${statSync(imgPath).size})`);
console.log("[autoexec]\n" + conf.split("[autoexec]")[1]);
