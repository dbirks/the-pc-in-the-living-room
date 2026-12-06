// Minimal ISO-9660 root-directory listing (no deps) — used to prove a dump is
// data-only/mountable and to read the installer name without mounting anything.
//   node iso-ls.mjs <file.iso> [path prefix]
import { open } from "node:fs/promises";

const file = process.argv[2];
const h = await open(file, "r");
const st = await h.stat();
async function read(off, len) {
  const b = Buffer.alloc(len);
  const { bytesRead } = await h.read(b, 0, len, off);
  return b.subarray(0, bytesRead);
}
function dirtime(t) { return t; }
async function readDir(off, size, depth, prefix) {
  let p = off;
  const entries = [];
  while (p < off + size) {
    const rec = await read(p, 1);
    if (!rec.length || rec[0] === 0) break;
    const head = await read(p, rec[0]);
    if (head.length < 39) break;
    const len = head[0];
    const lba = head.readUInt32LE(2);
    const dataLen = head.readUInt32LE(10);
    const flags = head[25];
    const lenF = head[32];
    const ident = head.subarray(33, 33 + lenF).toString("latin1");
    const name = ident.split(";")[0];
    const isDir = (flags & 2) !== 0;
    entries.push({ name, dir: isDir, lba: lba * 2048, size: dataLen });
    if (isDir && depth > 0 && !["\0", ".", ".."].includes(name) && prefix !== undefined) {
      console.log(`${prefix}${name}/`);
      await readDir(lba * 2048, dataLen, depth - 1, `${prefix}${name}/`);
    }
    p += len;
  }
  return entries;
}
// Primary Volume Descriptor at sector 16
const pvd = await read(16 * 2048, 2048);
if (pvd.subarray(1, 6).toString() !== "CD001") { console.log("NOT an ISO-9660 PVD:", pvd.subarray(1, 6).toString("hex")); process.exit(1); }
const rootLBA = pvd.readUInt32LE(160), rootSize = pvd.readUInt32LE(168);
const volume = pvd.subarray(40, 72).toString().trim();
console.log(`volume="${volume}" bytes=${st.size} rootLBA=${rootLBA} rootSize=${rootSize}`);
// Joliet check (SVD at sector 18 with ESCAPE %/E)
for (const s of [17, 18, 19]) {
  const d = await read(s * 2048, 2);
  if (d[0] === 0x80) { const svd = await read(s * 2048, 2048); console.log(`Joliet SVD at sector ${s}, escape ${(svd[28] << 8 | svd[29]).toString(16)}`); }
}
const ents = await readDir(rootLBA, rootSize, 0);
const total = ents.reduce((a, e) => a + e.size, 0);
for (const e of ents.sort((a, b) => Number(b.dir) - Number(a.dir) || b.size - a.size))
  console.log(`${e.dir ? "d" : " "} ${String(e.size).padStart(12)}  ${e.name}`);
console.log(`entries=${ents.length} sumBytes=${total}`);
console.log(`data sectors=${(st.size / 2048).toFixed(0)} -> raw MODE1/2048 image; 2352-raw equivalent would be ${Math.round(st.size / 2048 * 2352)} B`);
await h.close();
