/**
 * Shared helpers for the win31-vfw spike: byte-range readers over HTTP or the local
 * filesystem, a zip central-directory index + single-member reader, an ISO 9660
 * directory reader, a Win 3.1 EXPAND (SZDD) decoder and a Win16 NE reader.
 *
 * Everything here is read-only: no source is ever written back into the repo, and
 * nothing is downloaded in full (only the bytes a question actually needs).
 */
import { inflateRawSync } from 'node:zlib';
import { open, stat } from 'node:fs/promises';

const UA = 'retro-learning-research/0.1';

/** A random-access byte source: { size, read(offset, length) -> Uint8Array }. */
export function makeReader(target) {
  if (/^https?:/i.test(target)) return new HttpRange(target);
  return new LocalSource(target);
}

export class HttpRange {
  constructor(url) {
    this.url = url;
    this._size = null;
  }
  get name() {
    return this.url;
  }
  async read(offset, length) {
    const res = await fetch(this.url, {
      headers: { Range: `bytes=${offset}-${offset + length - 1}`, 'User-Agent': UA },
      redirect: 'follow',
    });
    if (!(res.status === 206 || res.status === 200)) {
      throw new Error(`range read ${this.url} @${offset}+${length} -> HTTP ${res.status}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (res.status === 200 && (offset !== 0 || buf.length !== length)) {
      throw new Error(`server ignored Range for ${this.url}`);
    }
    return buf;
  }
  get size() {
    return this._size ??= (async () => {
      const res = await fetch(this.url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': UA } });
      const len = Number(res.headers.get('content-length'));
      if (!Number.isFinite(len) || len <= 0) throw new Error(`no content-length for ${this.url}`);
      return len;
    })();
  }
}

export class LocalSource {
  constructor(path) {
    this.path = path;
    this._size = null;
  }
  get name() {
    return this.path;
  }
  get size() {
    return this._size ??= stat(this.path).then((s) => s.size);
  }
  async read(offset, length) {
    const fh = await open(this.path, 'r');
    try {
      const buf = new Uint8Array(length);
      const { bytesRead } = await fh.read(buf, 0, length, offset);
      return bytesRead === length ? buf : buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }
}

// ---------------------------------------------------------------------------
// zip
// ---------------------------------------------------------------------------

/** Read a zip's central directory (last 64 KiB window) -> [{name, size, comp, offset, crc}]. */
export async function zipIndex(src) {
  const size = await src.size;
  const tail = await src.read(Math.max(0, size - 66_000), Math.min(66_000, size));
  const base = size - tail.length;
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 0x05 && tail[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`${src.name}: no zip end-of-central-directory`);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const entries = [];
  // The central directory may be bigger than the tail window; fetch the rest.
  const cdLen = size - ptr;
  const cd = cdLen <= tail.length ? tail.subarray(ptr - base) : await src.read(ptr, cdLen);
  const dv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  for (let n = 0, p = 0; n < count; n += 1) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true);
    const comp = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOff = dv.getUint32(p + 42, true);
    const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? new TextDecoder().decode(nameBytes) : latin1(nameBytes);
    entries.push({ name, size: usize, csize, comp, crc, offset: localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Read (and inflate if needed) one zip member. */
export async function zipMember(src, entries, name) {
  const want = name.replace(/\\/g, '/').toLowerCase();
  const e = entries.find((one) => one.name.replace(/\\/g, '/').toLowerCase() === want);
  if (!e) throw new Error(`${src.name}: no member ${name}`);
  const head = await src.read(e.offset, 30);
  const nameLen = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(26, true);
  const extraLen = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(28, true);
  const data = await src.read(e.offset + 30 + nameLen + extraLen, e.csize);
  if (e.comp === 0) return data;
  if (e.comp === 8) return new Uint8Array(inflateRawSync(data));
  throw new Error(`${src.name}: member ${name} uses compression method ${e.comp}`);
}

// ---------------------------------------------------------------------------
// ISO 9660
// ---------------------------------------------------------------------------

/**
 * Read an ISO 9660 volume's directory tree from a random-access source. Flat list of
 * { path, name, dir, lba, size }. `blockSize` is the image's sector size (2048 for a
 * MODE1/2048 dump); the PVD sits at LBA 16; directory records' both-endian fields are
 * read little-endian, the way the repo's own writer emits them (src/runtime/iso9660.ts).
 */
export async function isoTree(src, { blockSize = 2048, lba = 16, maxDirs = 600 } = {}) {
  const pvd = await src.read(lba * blockSize, blockSize);
  if (latin1(pvd.subarray(1, 6)) !== 'CD001') throw new Error(`${src.name}: no ISO 9660 PVD at LBA ${lba}`);
  const rootLen = pvd[156];
  if (rootLen < 34 || 156 + rootLen > pvd.length) throw new Error(`${src.name}: bad root directory record`);
  const root = pvd.subarray(156, 156 + rootLen);
  const out = [];
  const queue = [{ lba: rd32le(root, 2), size: rd32le(root, 10), prefix: '' }];
  let walked = 0;
  while (queue.length && walked++ < maxDirs) {
    const d = queue.shift();
    for (let off = 0; off < d.size; off += blockSize) {
      const chunk = await src.read(d.lba * blockSize + off, Math.min(blockSize, d.size - off));
      let p = 0;
      while (p + 33 < chunk.length) {
        const rl = chunk[p];
        if (rl === 0) break;
        const flags = chunk[p + 25];
        const nameLen = chunk[p + 32];
        const raw = chunk.subarray(p + 33, p + 33 + nameLen);
        // ISO 9660 spells '.' and '..' as the single bytes 0x00 and 0x01.
        if (nameLen === 1 && (raw[0] === 0x00 || raw[0] === 0x01)) {
          p += rl;
          continue;
        }
        const base = latin1(raw).split(';')[0];
        const rec = chunk.subarray(p, p + rl);
        if (base !== '.' && base !== '..') {
          const path = `${d.prefix}/${base}`;
          const entry = { path, name: base, dir: (flags & 2) !== 0, lba: rd32le(rec, 2), size: rd32le(rec, 10) };
          out.push(entry);
          if (entry.dir) queue.push({ ...entry, prefix: path });
        }
        p += rl;
      }
    }
  }
  return out;
}

/** Read one ISO 9660 file (single contiguous extent) out of a volume. */
export async function isoRead(src, rec, blockSize = 2048) {
  const blocks = Math.ceil(rec.size / blockSize);
  const buf = await src.read(rec.lba * blockSize, blocks * blockSize);
  return buf.subarray(0, rec.size);
}

function rd32le(bytes, at) {
  return bytes[at] + bytes[at + 1] * 0x100 + bytes[at + 2] * 0x10000 + bytes[at + 3] * 0x1000000;
}



// ---------------------------------------------------------------------------
// EXPAND / SZDD
// ---------------------------------------------------------------------------

/**
 * Decode a Microsoft EXPAND/SZDD stream (the `.DL_` / `.EX_` files on Windows
 * setup discs). Header: 'SZDD' | comp-method byte (0x01 = 16-bit "EXPAND -D"
 * data, 0x02 = protected-mode) | 3 reserved bytes | 4-byte decompressed size.
 * Payload is the classic 12-bit LZ copy/literal stream.
 */
export function szddDecode(buf) {
  if (latin1(buf.subarray(0, 4)) !== 'SZDD') throw new Error('not an SZDD stream');
  const method = buf[4];
  if (method !== 1 && method !== 2) throw new Error(`unknown SZDD method ${method}`);
  const outSize = read32le(buf, 8);
  const out = new Uint8Array(outSize);
  let ip = 12;
  let op = 0;
  let tag = 0;
  let tagBits = 0;
  while (op < outSize) {
    if (tagBits === 0) {
      tag = buf[ip] | (buf[ip + 1] << 8);
      ip += 2;
      tagBits = 16;
    }
    if (tag & 1) {
      if (ip >= buf.length) throw new Error('SZDD stream truncated (literal)');
      out[op++] = buf[ip++];
    } else {
      if (ip + 1 >= buf.length && op < outSize) throw new Error('SZDD stream truncated (match)');
      const pair = buf[ip] | (buf[ip + 1] << 8);
      ip += 2;
      const len = (pair >> 4) & 0x0f;
      const disp = (pair & 0xf000) >> 4;
      const matchLen = op === 0 ? len + 1 : len + 3;
      const matchDisp = (op === 0 ? disp : disp | 0x1000) + 1;
      if (matchDisp > op) throw new Error(`SZDD bad displacement ${matchDisp} at ${op}`);
      for (let n = 0; n < matchLen && op < outSize; n += 1) {
        out[op] = out[op - matchDisp];
        op += 1;
      }
    }
    tag >>>= 1;
    tagBits -= 1;
  }
  return out.subarray(0, op);
}

function read32le(b, at) {
  return ((b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) >>> 0) + b[at + 3] * 0x1000000;
}


// ---------------------------------------------------------------------------
// NE (Windows 3.x New Executable)
// ---------------------------------------------------------------------------

/**
 * Parse a Win16 NE module's *import* tables. Offsets are from the start of the NE
 * header (spec: https://fileformats.org/code/program/exe/ne/header/ and
 * .../ne/module-references/):
 *   0x1e ne_cmod  module reference table entries      (ne_cmod x u16 at 0x28)
 *   0x28 ne_modtab  each entry = offset into the imported names table
 *   0x2a ne_imptab  length-prefixed strings, runs up to the entry table
 *   0x04 ne_enttab / 0x06 ne_cbenttab
 * The imported names table holds both the module names the module reference table
 * points at and the names of functions imported by name, so the strings the table
 * does NOT reach through the module references are function names.
 */
export function neParse(buf) {
  if (buf[0] !== 0x4d || buf[1] !== 0x5a) throw new Error('not an MZ file');
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const at = dv.getUint16(0x3c, true);
  if (at + 0x40 > buf.length || latin1(buf.subarray(at, at + 2)) !== 'NE') return { kind: 'dos-exe' };
  const u16 = (o) => dv.getUint16(at + o, true);
  const cmod = u16(0x1e);
  const modtab = u16(0x28);
  const imptab = u16(0x2a);
  const enttab = u16(0x04);
  const impEnd = Math.max(imptab, Math.min(enttab > imptab ? enttab : buf.length - at, buf.length - at));
  const names = new Map();
  for (let p = 0; p + 1 <= impEnd - imptab; ) {
    const len = buf[at + imptab + p];
    if (len === 0) {
      p += 1;
      continue;
    }
    if (len > 64 || p + 1 + len > impEnd - imptab) break;
    names.set(p, latin1(buf.subarray(at + imptab + p + 1, at + imptab + p + 1 + len)));
    p += 1 + len;
  }
  const moduleRefs = [];
  for (let i = 0; i < cmod; i += 1) {
    const nameOff = dv.getUint16(at + modtab + i * 2, true);
    moduleRefs.push(names.get(nameOff) ?? `?offset ${nameOff}`);
  }
  const used = new Set(moduleRefs.map((n) => [...names.entries()].find(([, v]) => v === n)?.[0] ?? -1));
  const functionNames = [...names.entries()].filter(([o]) => !used.has(o)).map(([, v]) => v);
  return {
    kind: 'ne',
    linker: `${u16(0x02) & 0xff}.${buf[at + 3]}`,
    flags: u16(0x0c),
    alignShift: u16(0x32) === 0 ? 9 : u16(0x32),
    moduleRefs,
    functionNames,
  };
}

/** Distinct modules this NE file names in its module reference table. */
export function neImports(buf) {
  const ne = neParse(buf);
  if (ne.kind !== 'ne') return [];
  return [...new Set(ne.moduleRefs)];
}

export function latin1(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return s;
}

/** Printable ASCII runs in a blob (for INI / INF / README driver hints). */
export function strings(bytes, min = 5) {
  const out = [];
  let cur = '';
  for (const b of bytes) {
    if (b >= 0x20 && b < 0x7f) cur += String.fromCharCode(b);
    else {
      if (cur.length >= min) out.push(cur);
      cur = '';
    }
  }
  if (cur.length >= min) out.push(cur);
  return out;
}
