/*
 * iso-fetch.mjs — read a data-only ISO-9660 image (local file OR remote http(s)
 * URL via byte Range) without ever downloading the whole thing, and optionally
 * extract single members. Used to answer "which DK edition is 16-bit Win 3.1 and
 * which is PE32 Win95?" by reading *exe headers* (the way research/editions.md C8
 * did) instead of trusting box text.
 *
 *   node iso-fetch.mjs <iso>                       # PVD + root listing
 *   node iso-fetch.mjs <iso> --find 'setup.exe'    # recursive name search (depth --depth)
 *   node iso-fetch.mjs <iso> --head 'DIR/FILE.EXE' # fetch first 4 KiB, print MZ/NE/PE verdict
 *   node iso-fetch.mjs <iso> --out /tmp/x.exe 'DIR/FILE.EXE' [--bytes N]
 *   node iso-fetch.mjs <iso> --ls 'DIR'            # list one directory
 *
 * <iso> may be a local path or an https URL (archive.org download URLs fine).
 * For MODE2/2352 raw dumps the file must be de-interleaved first (not done here).
 */
import { open } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { basename } from "node:path";

const argv = process.argv.slice(2);
const iso = argv.find((a) => !a.startsWith("--"));
if (!iso) { console.error("usage: iso-fetch.mjs <iso|url> [--find pat] [--head path] [--out file path] [--ls dir] [--depth N] [--bytes N]"); process.exit(2); }
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const DEPTH = Number(flag("depth", 2));
const OUT = flag("out", null), HEAD = flag("head", null), FIND = flag("find", null), LS = flag("ls", null);
const BYTES = Number(flag("bytes", 4096));
const SEC = 2048;

// ---- byte source -----------------------------------------------------------
let src;
if (/^https?:/i.test(iso)) {
  src = {
    size: null,
    async read(off, len) {
      const r = await fetch(iso, { headers: { range: `bytes=${off}-${off + len - 1}` } });
      if (![200, 206].includes(r.status)) throw new Error(`HTTP ${r.status} for range ${off}+${len}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.status === 200 && off !== 0) throw new Error("server ignored Range (got 200 for non-zero offset)");
      return buf.subarray(0, Math.min(len, buf.length));
    },
    async stat() {
      const r = await fetch(iso, { method: "HEAD" });
      return Number(r.headers.get("content-length"));
    },
  };
} else {
  const h = await open(iso, "r");
  const st = await h.stat();
  src = {
    size: st.size,
    async read(off, len) {
      const b = Buffer.alloc(len);
      const { bytesRead } = await h.read(b, 0, len, off);
      return b.subarray(0, bytesRead);
    },
    async stat() { return st.size; },
  };
}
const size = src.size ?? await src.stat();

// ---- ISO-9660 --------------------------------------------------------------
const pvd = await src.read(16 * SEC, SEC);
if (pvd.subarray(1, 6).toString() !== "CD001") { console.log("NOT ISO-9660:", JSON.stringify(pvd.subarray(1, 6).toString("latin1"))); process.exit(1); }
function volInfo(d) {
  return {
    volume: d.subarray(40, 72).toString().trim(),
    created: d.subarray(177, 194).toString("latin1").trim(),
    rootLBA: d.readUInt32LE(156 + 2), rootSize: d.readUInt32LE(156 + 10),
    bytes: d.readUInt32LE(80) * d.readUInt32LE(120),
  };
}
const p = volInfo(pvd);
// Joliet (SVD with escape 0x25 0x2F 0x40/0x43/0x45/0x46) wins for names/paths
let vol = p, joliet = null;
for (const s of [17, 18, 19, 20]) {
  const t = await src.read(s * SEC, 2);
  if (t[0] !== 0x80) break;
  const d = await src.read(s * SEC, SEC);
  if (d[28] === 0x25 && d[29] === 0x2F) { vol = volInfo(d); joliet = s; }
  if (d[0] === 0xFF) break;
}
console.log(`iso bytes=${size} volume="${vol.volume}" joliet=${joliet ?? "no"} created=${vol.created} volumeSpaceBytes=${vol.bytes}`);

async function readDir(off, limit, depth, prefix, out = [], pathMatch) {
  let pos = off;
  const end = off + limit;
  while (pos < end) {
    const lenRec = await src.read(pos, 1);
    if (!lenRec.length || lenRec[0] === 0) break;
    const rec = await src.read(pos, Math.min(lenRec[0], 96));
    pos += lenRec[0];
    if (rec.length < 39 || rec[0] === 0) continue;
    const lba = rec.readUInt32LE(2);
    const dsize = rec.readUInt32LE(10);
    const flags = rec[25];
    const nf = rec[32];
    const raw = rec.subarray(33, 33 + nf);
    const name = joliet ? Buffer.from(raw).swap16().toString("utf16le") : raw.toString("latin1");
    const clean = name.split(";")[0];
    if (nf === 1 && (raw[0] === 0 || raw[0] === 1)) continue;
    if ([".", ".."].includes(clean)) continue;
    const isDir = (flags & 2) !== 0;
    const path = prefix + clean;
    out.push({ name: clean, path, dir: isDir, lba: lba * SEC, size: dsize });
    if (isDir && depth > 0) await readDir(lba * SEC, dsize, depth - 1, path + "/", out);
  }
  return out;
}
const entries = await readDir(vol.rootLBA * SEC, vol.rootSize, DEPTH, "");
const find = (spec) => {
  const want = spec.toUpperCase().replace(/^\//, "");
  const hits = entries.filter((e) => e.path === want || e.path.endsWith("/" + want) || (!want.includes("/") && e.name === want));
  if (!hits.length) { console.log(`NOT FOUND ${spec}; ${entries.length} entries indexed`); process.exit(1); }
  return hits[0];
};
function classify(b, where) {
  const m = [];
  const isPE = (off) => b.length >= off + 248 && b[off] === 0x50 && b[off + 1] === 0x45 && b[off + 2] === 0 && b[off + 3] === 0;
  const isNE = (off) => b.length >= off + 40 && b[off] === 0x4E && b[off + 1] === 0x45;
  const mz = b[0] === 0x4D && b[1] === 0x5A;
  m.push(mz ? "MZ" : "no-MZ:" + b.subarray(0, 4).toString("hex"));
  const lf = b.readUInt32LE(0x3C);
  if (mz && lf > 0x40 && lf < b.length - 248 && isPE(lf)) {
    const machine = b.readUInt16LE(lf + 4), magic = b.readUInt16LE(lf + 24);
    const subsystem = b.readUInt16LE(lf + 92);
    const chars = b.readUInt16LE(lf + 22);
    m.push(`PE32${magic === 0x10b ? "" : "/PE+?"} i386 machine=0x${machine.toString(16)} ` +
      `subsystem=${subsystem}${subsystem === 2 ? "(GUI)" : subsystem === 3 ? "(console)" : ""} ` +
      `dll=${(chars & 0x2000) ? "yes" : "no"} linker=${b[lf + 26]}.${b[lf + 27]} sections=${b.readUInt16LE(lf + 6)} ` +
      `→ needs a Win9x/NT host (no Win 3.1 path)`);
  } else if (mz && lf > 0x40 && lf < b.length - 0x40 && isNE(lf)) {
    const targetOS = b[lf + 0x36], other = b[lf + 0x37], wv = b.readUInt16LE(lf + 0x3E);
    m.push(`NE 16-bit targetOS=${targetOS}${targetOS === 2 ? "(Windows)" : targetOS === 1 ? "(OS/2)" : ""} ` +
      `otherFlags=0x${other.toString(16)} windowsAPI=${(other & 0x02) ? "yes" : "no"} ` +
      `expectedWindowsVersion=0x${wv.toString(16)}(${wv >> 8}.${wv & 0xff}) segs=${b.readUInt16LE(lf + 0x0A)} ` +
      `→ 16-bit: runs on Win 3.1 ${other & 0x02 ? "(Win32s if it imports 32-bit APIs)" : ""}`);
  } else if (mz) {
    m.push(`plain DOS .EXE/.COM (no NE/PE at e_lfanew=0x${lf.toString(16)})`);
  }
  return `${where}: ${m.join(" | ")}`;
}

if (LS) {
  const want = LS.toUpperCase().replace(/^\/|\/$/g, "");
  for (const e of entries.filter((e) => e.path.toUpperCase().startsWith(want + "/") && e.path.toUpperCase().split("/").length === want.split("/").length + 1))
    console.log(`${e.dir ? "d" : " "} ${String(e.size).padStart(12)} ${e.path}`);
} else if (FIND) {
  const re = new RegExp(FIND.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, "."), "i");
  const hits = entries.filter((e) => !e.dir && re.test(e.name));
  for (const e of hits.slice(0, 60)) console.log(`${String(e.size).padStart(12)} ${e.path}`);
  console.log(`matched=${hits.length} indexed=${entries.length}`);
} else if (OUT) {
  const e = find(OUT === true ? HEAD : (argv[argv.indexOf(OUT) + 1] ?? HEAD));
  const w = createWriteStream(OUT);
  let off = e.lba, left = Math.min(e.size, BYTES === 4096 ? e.size : BYTES);
  while (left > 0) { const b = await src.read(off, Math.min(1 << 20, left)); if (!b.length) break; w.write(b); off += b.length; left -= b.length; }
  w.end();
  console.log(`wrote ${e.path} (${Math.min(e.size, BYTES === 4096 ? e.size : BYTES)} B of ${e.size}) -> ${OUT}`);
} else if (HEAD) {
  const e = find(HEAD);
  const b = await src.read(e.lba, Math.min(BYTES, e.size));
  console.log(`extent ${e.path} lba=${e.lba} size=${e.size} read=${b.length}`);
  console.log(classify(b, e.path));
} else {
  for (const e of entries.filter((e) => !e.path.includes("/")).sort((a, b) => Number(b.dir) - Number(a.dir) || b.size - a.size))
    console.log(`${e.dir ? "d" : " "} ${String(e.size).padStart(12)} ${e.name}`);
  console.log(`rootEntries=${entries.filter((e) => !e.path.includes("/")).length} indexed=${entries.length}`);
}
