#!/usr/bin/env node
/**
 * probe-pvd.mjs — read an ISO 9660 volume's descriptors, from a local file or over
 * an HTTP range request, without downloading the image.
 *
 * This exists because research/win31-playtest.md §7c declared both published Solar
 * System ISO dumps "corrupt" on the strength of a root-directory extent that read as
 * `1441826` with a zero big-endian mirror. That came from reading the Primary Volume
 * Descriptor at byte 158. ECMA-119 Table 4 puts *Directory Record for Root Directory*
 * at BP 157-190 — offset **156** — and inside that record the extent is a both-byte at
 * +2 (little-endian word, then big-endian word) with the data length a both-byte at
 * +6. Read it where the standard says and both dumps are well-formed, which is the
 * whole point of §8a: a structural verdict that does not quote its offsets is worthless.
 *
 *   node spikes/win31/probe-pvd.mjs <url|path> [--stride=2048] [--offset=0] [--sectors=16]
 *
 * --stride is the sector size on the medium: 2048 for a MODE1/2048 .iso, 2352 for a
 * raw MODE2/2352 track dump (the .bin Archive.org sells), where user data starts 24
 * bytes into every sector. --offset skips a header on a partial download.
 *
 * Exit 0: the volume's own mirrors agree and its root extent lies inside it.
 * Exit 1: something disagrees — a corrupt or truncated image.
 */
import { closeSync, openSync, readSync, statSync } from 'node:fs';

const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const opt = (name, def) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const target = positional[0];
if (!target) {
  console.error('usage: node probe-pvd.mjs <url|path> [--stride=2048] [--offset=0] [--sectors=16]');
  process.exit(2);
}
const stride = Number(opt('stride', 2048));
const offset = Number(opt('offset', 0));
const skip = stride === 2352 || stride === 2336 ? (stride === 2352 ? 24 : 8) : 0;
const remote = /^https?:/i.test(target);
const fileSize = remote ? Number(process.env.PROBE_SIZE ?? 0) : statSync(target).size;

async function userData(lba, count = 1) {
  /** `count` sectors of user data (2048 each) starting at `lba`, any framing. */
  const start = offset + lba * stride;
  let raw;
  if (remote) {
    const res = await fetch(target, { headers: { Range: `bytes=${start}-${start + count * stride - 1}` } });
    if (!(res.status === 200 || res.status === 206)) throw new Error(`range request failed: HTTP ${res.status}`);
    raw = new Uint8Array(await res.arrayBuffer());
  } else {
    const buf = Buffer.alloc(Math.min(count * stride, Math.max(0, fileSize - start)));
    const fd = openSync(target, 'r');
    try {
      readSync(fd, buf, 0, buf.length, start);
    } finally {
      closeSync(fd);
    }
    raw = new Uint8Array(buf);
  }
  if (!skip) return raw.subarray(0, Math.min(raw.length, count * 2048));
  const out = new Uint8Array(Math.floor(raw.length / stride) * 2048);
  for (let i = 0; i * stride + skip + 2048 <= raw.length; i++) out.set(raw.subarray(i * stride + skip, i * stride + skip + 2048), i * 2048);
  return out;
}

const u8 = (b, o) => b[o];
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u16be = (b, o) => (b[o] << 8) | b[o + 1];
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | b[o + 3] * 0x1000000) >>> 0;
const u32be = (b, o) => ((b[o] * 0x1000000 + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]) >>> 0);
const text = (b, o, n) => new TextDecoder().decode(b.subarray(o, o + n)).trim();

/** Directory records (ECMA-119 9.1) out of a directory extent. */
function records(data) {
  const out = [];
  let p = 0;
  while (p < data.length) {
    const len = u8(data, p);
    if (len === 0) {
      p = (Math.floor(p / 2048) + 1) * 2048; // padding to a sector boundary
      continue;
    }
    if (p + len > data.length) break;
    const idLen = u8(data, p + 32);
    let id = idLen === 1 && (data[p + 33] === 0 || data[p + 33] === 1) ? '.'.repeat(data[p + 33] + 1) : new TextDecoder().decode(data.subarray(p + 33, p + 33 + idLen));
    const flags = u8(data, p + 25);
    const extent = u32(data, p + 2);
    const size = u32(data, p + 10);
    if (id.endsWith(';1')) id = id.slice(0, -2);
    out.push({ id, dir: (flags & 2) !== 0, extent, size, fileFlags: u8(data, p + 25) });
    p += len;
  }
  return out;
}

const problems = [];
for (const [lba, what] of [[16, 'primary'], [17, 'supplementary']]) {
  const vd = await userData(lba);
  if (vd.length < 2048) {
    problems.push(`${what} VD: fewer than 2048 bytes readable`);
    continue;
  }
  const type = u8(vd, 0);
  if (type === 255) continue; // volume partition separator / terminator
  const std = text(vd, 1, 5);
  const version = u8(vd, 6);
  const volSpace = [u32(vd, 80), u32be(vd, 84)];
  const rootLen = u8(vd, 156);
  const rootExtent = [u32(vd, 158), u32be(vd, 162)];   // both-byte doubleword: LE at +2 of the record, BE at +6
  const rootSize = [u32(vd, 166), u32be(vd, 170)];
  // Path Table: both-byte size at 132/136, Type L location at 140, Type M location big-endian at 148.
  // (System id 8-39, Volume id 40-71; measured against Easy CD Creator 5, Toast and CDIMAGE images.)
  const ptSize = [u32(vd, 132), u32be(vd, 136)];
  const ptL = u32(vd, 140);
  const ptM = u32be(vd, 148);
  console.log(
    `${what}: type=${type} '${std}' v${version} sysid='${text(vd, 8, 32)}' volid='${text(vd, 40, 32)}' volSpace=${volSpace[0]}/${volSpace[1]}` +
      ` rootRecordLen=${rootLen} rootExtent=${rootExtent[0]}/${rootExtent[1]} rootSize=${rootSize[0]}/${rootSize[1]}` +
      ` pathTable=${ptSize[0]}/${ptSize[1]}B at ${ptL}/${ptM} app='${text(vd, 574, 128)}'`,
  );
  if (std !== 'CD001') problems.push(`${what}: standard identifier is '${std}' not CD001`);
  if (ptSize[0] !== ptSize[1]) problems.push(`${what}: path table size mirrors disagree (${ptSize[0]} vs ${ptSize[1]})`);
  if (ptSize[0] > 0 && (ptL < 16 || ptM < 16)) problems.push(`${what}: path table location ${ptL}/${ptM} lies inside the system area`);
  if (volSpace[0] !== volSpace[1]) problems.push(`${what}: volume space size mirrors disagree (${volSpace[0]} vs ${volSpace[1]})`);
  if (rootExtent[0] !== rootExtent[1]) problems.push(`${what}: root extent mirrors disagree (${rootExtent[0]} vs ${rootExtent[1]})`);
  if (rootSize[0] !== rootSize[1]) problems.push(`${what}: root size mirrors disagree (${rootSize[0]} vs ${rootSize[1]})`);
  if (rootLen < 34 || rootLen > 50) problems.push(`${what}: root record length ${rootLen} is not a plausible directory record`);
  if (volSpace[0] > 0 && rootExtent[0] >= volSpace[0]) problems.push(`${what}: root extent ${rootExtent[0]} lies outside the volume (${volSpace[0]} sectors)`);
  if (volSpace[0] > 0 && rootExtent[0] + Math.ceil(rootSize[0] / 2048) > volSpace[0])
    problems.push(`${what}: the root directory would run past the end of the volume`);
  if (lba === 16) {
    const dirData = await userData(rootExtent[0], Math.ceil(rootSize[0] / 2048));
    const list = records(dirData).filter((r) => r.id !== '.' && r.id !== '..');
    console.log(`  root directory (${list.length} entries): ${list.slice(0, 12).map((r) => (r.dir ? r.id + '/' : `${r.id} ${r.size}`)).join(', ')}${list.length > 12 ? ', …' : ''}`);
    if (!list.length) problems.push(`primary: the root extent holds no directory records`);
    for (const r of list) {
      if (r.extent + Math.ceil(r.size / 2048) > volSpace[0] && volSpace[0] > 0)
        problems.push(`primary: '${r.id}' at LBA ${r.extent} for ${r.size} B runs ${Math.ceil(r.extent + r.size / 2048 - volSpace[0])} sector(s) past the end`);
    }
  }
}

if (fileSize && stride === 2048) {
  const claimed = u32(await userData(16), 80);
  console.log(`  on-disk: ${fileSize} B = ${Math.floor(fileSize / 2048)} sectors, the volume claims ${claimed}`);
  if (claimed && Math.floor(fileSize / 2048) < claimed) problems.push(`truncated: ${claimed - Math.floor(fileSize / 2048)} sectors missing`);
}
if (remote && !fileSize) console.log('  (size unknown: pass PROBE_SIZE=… to also check for truncation)');

for (const p of problems) console.log('  PROBLEM: ' + p);
console.log(problems.length ? `verdict: ${problems.length} problem(s)` : 'verdict: the volume describes itself consistently');
process.exit(problems.length ? 1 : 0);
