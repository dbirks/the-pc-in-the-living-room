/*
 * busytown-zip-list.mjs — read the *listing* and the small text entries of an
 * Archive.org DOS ZIP without downloading it: HTTP Range requests for the
 * central directory, then for each interesting entry its own bytes.
 *
 * This is how I read `Busytown/IAFIX.BAT` (why the generic recipe is black) and
 * the layout the generic CD auto-detect in the builder has to cope with.
 *
 *   node spikes/jsdos/busytown-zip-list.mjs <item> <file> [match]
 *   node spikes/jsdos/busytown-zip-list.mjs msdos_Richard_Scarrys_Busytown_1993 \
 *        Richard_Scarrys_Busytown_1993.zip bat
 */
import { inflateRawSync } from 'node:zlib';

const [item, file, match = ''] = process.argv.slice(2);
if (!item || !file) {
  console.error('usage: busytown-zip-list.mjs <item> <zip> [name-substring]');
  process.exit(2);
}
const url = `https://archive.org/download/${encodeURIComponent(item)}/${encodeURIComponent(file)}`;

async function range(start, end) {
  const r = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, redirect: 'follow' });
  if (!(r.status === 206 || r.status === 200)) throw new Error(`HTTP ${r.status} for ${start}-${end}`);
  return new Uint8Array(await r.arrayBuffer());
}

const head = await range(0, 0);
const sizeHeader = await fetch(url, { method: 'HEAD', redirect: 'follow' });
const size = Number(sizeHeader.headers.get('content-length'));
console.log(`# ${url}\n# ${size} bytes, range support ${sizeHeader.headers.get('accept-ranges')}, ${head.length} probe byte(s)`);

const tail = await range(size - Math.min(size, 22 + 65535), size - 1);
const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
const base = size - tail.length;
let eocd = -1;
for (let i = tail.length - 22; i >= 0; i -= 1) {
  if (view.getUint32(i, true) === 0x06054b50) {
    eocd = i;
    break;
  }
}
if (eocd < 0) throw new Error('no EOCD');
const count = view.getUint16(eocd + 10, true);
const csize = view.getUint32(eocd + 12, true);
const coff = view.getUint32(eocd + 16, true);
console.log(`# ${count} entries, central directory ${csize} bytes at ${coff}`);

const central = await range(coff, coff + csize - 1);
const cv = new DataView(central.buffer, central.byteOffset, central.byteLength);
const entries = [];
let at = 0;
while (at + 46 <= central.length && cv.getUint32(at, true) === 0x02014b50) {
  const flags = cv.getUint16(at + 8, true);
  const method = cv.getUint16(at + 10, true);
  const csizeE = cv.getUint32(at + 20, true);
  const usize = cv.getUint32(at + 24, true);
  const nlen = cv.getUint16(at + 28, true);
  const xlen = cv.getUint16(at + 30, true);
  const clen = cv.getUint16(at + 32, true);
  const loff = cv.getUint32(at + 42, true);
  const raw = central.subarray(at + 46, at + 46 + nlen);
  const name = flags & 0x0800 ? new TextDecoder('utf-8').decode(raw) : Buffer.from(raw).toString('latin1');
  entries.push({ name, method, csize: csizeE, usize, loff });
  at += 46 + nlen + xlen + clen;
}

const wanted = entries.filter((e) => !e.name.endsWith('/') && e.name.toLowerCase().includes(match.toLowerCase()));
console.log(`# ${entries.length} entries read; ${wanted.length} match "${match}"`);
for (const e of entries) {
  if (!e.name.endsWith('/')) console.log(`  ${String(e.usize).padStart(10)} m${e.method} ${e.name}`);
}

for (const e of wanted) {
  if (e.usize > 20000) {
    console.log(`\n--- ${e.name}: ${e.usize} bytes, skipped (too big to print)`);
    continue;
  }
  const local = await range(e.loff, e.loff + 29);
  const lv = new DataView(local.buffer, local.byteOffset, local.byteLength);
  if (lv.getUint32(0, true) !== 0x04034b50) {
    console.log(`\n--- ${e.name}: bad local header`);
    continue;
  }
  const nlen = lv.getUint16(26, true);
  const xlen = lv.getUint16(28, true);
  const dataStart = e.loff + 30 + nlen + xlen;
  const body = await range(dataStart, dataStart + e.csize - 1);
  const text = e.method === 8 ? inflateRawSync(body).toString('latin1') : Buffer.from(body).toString('latin1');
  console.log(`\n--- ${e.name} (method ${e.method}, ${e.usize} bytes)\n${text}`);
}
