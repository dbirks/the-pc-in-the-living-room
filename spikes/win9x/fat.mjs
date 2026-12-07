/*
 * fat.mjs — read **and write** FAT12/FAT16 floppy images with no external tools.
 *
 * Why: the win9x spike has to get small host files (a display driver, a .INF, a
 * batch file) *into* a Windows 9x guest, and this box has no mtools/mformat, no
 * mkisofs/xorriso and no sudo. v86 happily boots a 1.44 MB FAT12 floppy as `fda`,
 * so the missing piece is a FAT writer. 2880 sectors / 512 B / 18 sec-per-cluster
 * / 2 FATs / 224 root entries / reserved 1 — the factory 2MF layout, which every
 * 9x-era guest understands (DOS 6+, Win9x, OS/2, Linux).
 *
 *   node fat.mjs ls <image>                       # directory listing
 *   node fat.mjs cat <image> <NAME.EXT>           # extract one member to stdout
 *   node fat.mjs mk <image> [--label VMDisp9x] f1 f2 …  # write a fresh image (8.3 names)
 *
 * Write side limitations (deliberate, spike-grade): 8.3 names only (long names are
 * uppercased/truncated, collisions get ~1 suffixes), files ≤ 2 GB, no subdirs, no
 * volume label, no timestamps beyond "today", all clusters allocated contiguously
 * per file. Read side handles subdirectory traversal for listing only at the root
 * level plus one subdir depth.
 */
import { readFileSync, writeFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

const BPS = 512, SPC = 1, RSVD = 1, NFAT = 2, ROOTENT = 224, SECTS = 2880;  // standard 1.44 MB layout
const FATSECT = 9;                              // FAT12 over 158 clusters
const ROOTSECT = Math.ceil((ROOTENT * 32) / BPS);
const DATA = RSVD + NFAT * FATSECT + ROOTSECT;  // first data sector = 33
const NCLUST = Math.floor((SECTS - DATA) / SPC);   // 2847 clusters

const fat = (buf, c) => {                      // FAT12 entry read
  const p = RSVD * BPS + c + (c >> 1);
  const v = buf.readUInt16LE(p);
  return (c & 1) ? (v >> 4) & 0xFFF : v & 0xFFF;
};
const fatSet = (buf, c, val) => {              // FAT12 entry write
  // entry c lives in 12 bits: even c -> low 12 bits of the little-endian word,
  // odd c -> high 12 bits. Masking the *value* with 0xFF (an earlier draft) silently
  // truncated every chain entry >= 0x100 and every EOC 0xFFF to 0xFF, and Win98's
  // FAT IFS answered that with "General failure reading drive A".
  const p = RSVD * BPS + c + (c >> 1);
  const v = buf.readUInt16LE(p);
  const nv = (c & 1) ? ((v & 0x000F) | ((val & 0xFFF) << 4)) : ((v & 0xF000) | (val & 0xFFF));
  buf.writeUInt16LE(nv, p);
};

/** DOS 8.3 name from a filename; returns {raw8, dos} where dos is the 11 packed bytes. */
function dosName(name) {
  let up = basename(name).toUpperCase().replace(/[^A-Z0-9!#$%&'()\-\^@~`{}._]/g, "_");
  const dot = up.lastIndexOf(".");
  let base = dot > 0 ? up.slice(0, dot) : up;
  let ext = dot > 0 ? up.slice(dot + 1) : "";
  base = base.replace(/\./g, "_").slice(0, 8) || "FILE";
  ext = ext.replace(/\./g, "_").slice(0, 3);
  const packed = Buffer.concat([Buffer.from(base.padEnd(8, " "), "latin1"),
                               Buffer.from(ext.padEnd(3, " "), "latin1")]);
  return { label: `${base}${ext ? "." + ext : ""}`, packed };
}

function bootSector(label8, volId) {
  const b = Buffer.alloc(BPS, 0);
  b[0] = 0xEB; b[1] = 0x3E; b[2] = 0x90;                  // JMP short + NOP
  b.write("MKFSAF  ", 3, 8, "latin1");                    // OEM name (8 bytes)
  b.writeUInt16LE(BPS, 11); b[13] = SPC; b.writeUInt16LE(RSVD, 14);
  b[16] = NFAT; b.writeUInt16LE(ROOTENT, 17); b.writeUInt16LE(SECTS, 19);
  b[21] = 0xF0; b.writeUInt16LE(FATSECT, 22); b.writeUInt16LE(18, 24);
  b.writeUInt16LE(2, 26);                                 // heads
  // DOS 3.31+ extended BPB: 0x24 drive number, 0x25 reserved, 0x26 signature 0x29,
  // 0x27 volume id, 0x2B volume label, 0x36 system id. (Getting 0x26 wrong makes
  // Win98's FAT IFS call the disk unreadable — measured, see ADR 0016.)
  b[0x24] = 0x00; b[0x25] = 0x00; b[0x26] = 0x29;
  b.writeUInt32LE(volId >>> 0, 0x27);
  b.write(label8.padEnd(11, " "), 0x2B, 11, "latin1");
  b.write("FAT12   ", 0x36, 8, "latin1");
  b.writeUInt16LE(0xAA55, 510);
  return b;
}

/** Build a FAT12 1.44 MB image holding `files` = [{name, data(Buffer)}]. */
export function makeFloppy(files, { label = "NO NAME", volId = 0x12345678 } = {}) {
  const img = Buffer.alloc(SECTS * BPS, 0);
  bootSector(label.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11), volId).copy(img, 0);
  const root = Buffer.alloc(ROOTSECT * BPS, 0);
  const lab = label.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 11);
  if (lab) {                                              // volume label directory entry
    Buffer.from(lab.slice(0, 8).padEnd(8, " ") + lab.slice(8).padEnd(3, " "), "latin1").copy(root, 0);
    root[11] = 0x08;
  }
  fatSet(img, 0, 0xFF0); fatSet(img, 1, 0xFFF);          // media descriptor F0 + reserved
  let next = 2;
  let slot = lab ? 1 : 0;          // entry 0 is the volume label when there is one
  for (const f of files) {
    const { label: label83, packed } = dosName(f.name);
    const cl = Math.max(1, Math.ceil(f.data.length / (SPC * BPS)));
    if (next + cl > NCLUST + 2) throw new Error(`floppy full: cannot fit ${label83} (${f.data.length} B)`);
    for (let i = 0; i < cl; i++) {
      const c = next + i;
      fatSet(img, c, i === cl - 1 ? 0xFFF : next + i + 1);  // 0xFFF = EOC (upstream image agrees)
      const off = (DATA + (c - 2) * SPC) * BPS;
      f.data.copy(img, off, i * SPC * BPS, Math.min((i + 1) * SPC * BPS, f.data.length));
    }
    const now = new Date();
    const time = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() / 2)) & 0xFFFF;
    const date = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
    packed.copy(root, slot * 32);
    root[9 + slot * 32 + 11] = 0x20;                       // archive
    root.writeUInt16LE(time, slot * 32 + 14);
    root.writeUInt16LE(date, slot * 32 + 16);
    root.writeUInt16LE(next & 0xFFFF, slot * 32 + 26);
    root.writeUInt32LE(f.data.length, slot * 32 + 28);
    slot++; next += cl;
  }
  root.copy(img, RSVD * BPS + NFAT * FATSECT * BPS);
  for (let n = 1; n < NFAT; n++) {                         // mirror FAT 1
    img.copy(img, (RSVD + n * FATSECT) * BPS, RSVD * BPS, (RSVD + FATSECT) * BPS);
  }
  if (slot > ROOTENT) throw new Error("too many root entries");
  return img;
}

/** Read a FAT12/16/32 image (any geometry) and return [{name,size,cluster,attr}]. */
export function readDir(buf) {
  const bps = buf.readUInt16LE(11), spc = buf.readUInt8(13) || 1;
  const rsvd = buf.readUInt16LE(14), nfat = buf.readUInt8(16);
  const rootent = buf.readUInt16LE(17);
  let tot = buf.readUInt16LE(19) || buf.readUInt32LE(32);
  let fatsect = buf.readUInt16LE(22);
  const rootdir = rsvd + nfat * fatsect;
  const rootsect = Math.ceil((rootent * 32) / bps);
  const data = rootdir + rootsect;
  const nclust = Math.floor((tot - data) / spc);
  const type = nclust < 4085 ? 12 : nclust < 65525 ? 16 : 32;
  const fp = rsvd * bps;
  const get = (c) => {
    if (type === 16) return buf.readUInt16LE(fp + c * 2);
    if (type === 32) return buf.readUInt32LE(fp + c * 4) & 0x0FFFFFFF;
    const p = fp + c + (c >> 1), v = buf.readUInt16LE(p);
    return (c & 1) ? (v >> 4) & 0xFFF : v & 0xFFF;
  };
  const end = type === 12 ? 0xFF8 : type === 16 ? 0xFFF8 : 0x0FFFFFF8;
  const clusterBytes = spc * bps;
  const clusterChain = (c) => {
    const out = [];
    for (let n = 0; c >= 2 && c < end && n < 100000; n++, c = get(c)) {
      out.push(Buffer.from(buf.subarray((data + (c - 2) * spc) * bps, (data + (c - 2) * spc) * bps + clusterBytes)));
    }
    return Buffer.concat(out);
  };
  const rootBuf = type === 32 ? clusterBuf(get(2)) : buf.subarray(rootdir * bps, (rootdir + rootsect) * bps);
  function clusterBuf(c) {
    const out = [];
    for (let n = 0; c >= 2 && c < end && n < 100000; n++, c = get(c)) {
      out.push(buf.subarray((data + (c - 2) * spc) * bps, (data + (c - 2) * spc) * bps + clusterBytes));
    }
    return Buffer.concat(out);
  }
  const ents = (blk) => {
    const list = [];
    for (let i = 0; i + 32 <= blk.length; i += 32) {
      const a0 = blk[i];
      if (a0 === 0x00 || a0 === 0xE5) continue;
      const attr = blk[i + 11];
      if (attr === 0x0F || attr & 0x08) continue;         // LFN placeholder, volume label
      const name = Buffer.from(blk.subarray(i, i + 11)).toString("latin1");
      // FAT stores the name as 8 bytes + 3 bytes, no dot byte: base 0..7, ext 8..10
      const base = name.slice(0, 8).trim(), ext = name.slice(8, 11).trim();
      // FAT12/16: start cluster is only the low word at +26 (+20 is the write time);
      // FAT32 adds the high word at +20.
      const c = type === 32 ? ((blk.readUInt16LE(i + 20) << 16) | blk.readUInt16LE(i + 26))
                            : blk.readUInt16LE(i + 26);
      list.push({
        name: `${base}${ext ? "." + ext : ""}`, attr, dir: !!(attr & 0x10),
        size: blk.readUInt32LE(i + 28), cluster: c,
      });
    }
    return list;
  };
  const out = ents(rootBuf);
  for (const e of out.filter((x) => x.dir)) {
    for (const c of ents(clusterBuf(e.cluster))) if (c.name !== "." && c.name !== "..") {
      c.name = e.name + "/" + c.name; out.push(c);
    }
  }
  return { type, bps, spc, totalSects: tot, entries: out, get, clusterChain };
}

// CLI guard: n38 imports readDir, and this file used to dispatch on argv at import time,
// so every importing scenario printed "usage: node fat.mjs …" and got no emulator.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli();
function cli() {
const argv = process.argv.slice(2);
const cmd = argv[0];
if (cmd === "mk") {
  const imgPath = argv[1];
  const labelAt = argv.indexOf("--label");
  const label = labelAt > 0 ? argv[labelAt + 1] : "VMDisp9x";   // INF's SourceDisksNames volume
  const files = [];
  const long = [];
  for (const [i, p] of argv.slice(2).entries()) {
    if (p.startsWith("--") || (labelAt > 0 && i + 2 === labelAt + 1)) continue;
    const data = readFileSync(p);
    const { label: name83 } = dosName(p);
    if (name83 !== basename(p)) long.push(`${basename(p)} -> ${name83}`);
    files.push({ name: p, data });
  }
  const img = makeFloppy(files, { label });
  writeFileSync(imgPath, img);
  console.log(`wrote ${imgPath} ${img.length} B (${files.length} files)`);
  for (const l of long) console.log(`  8.3 rename: ${l}`);
  const used = files.reduce((a, f) => a + Math.ceil(f.data.length / (SPC * BPS)) * SPC * BPS, 0);
  console.log(`  payload ${files.reduce((a, f) => a + f.data.length, 0)} B, cluster-aligned ${used} B, ` +
    `root ${files.length}/${ROOTENT} entries, FAT space left ${Math.max(0, NCLUST * SPC * BPS - used)} B`);
} else if (cmd === "ls") {
  const r = readDir(readFileSync(argv[1]));
  console.log(`FAT${r.type} image: ${r.totalSects} sectors x ${r.bps} B, ${r.spc} sec/cluster`);
  for (const e of r.entries) console.log(`  ${e.name.padEnd(24)} ${String(e.size).padStart(9)} ${e.dir ? "<DIR>" : ""}`);
} else if (cmd === "cat") {
  const buf = readFileSync(argv[1]);
  const r = readDir(buf);
  const e = r.entries.find((x) => x.name.toLowerCase() === String(argv[2]).toLowerCase());
  if (!e) { console.error("not found (have: " + r.entries.map((x) => x.name).join(" ") + ")"); process.exit(1); }
  process.stdout.write(r.clusterChain(e.cluster).subarray(0, e.size));
} else {
  console.log("usage: node fat.mjs ls|cat|mk <image> [...]");
}
}
