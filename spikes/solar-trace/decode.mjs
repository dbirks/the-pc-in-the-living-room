/*
 * decode.mjs — read a C:\TRACE.BIN that T21TRC.COM's idle flush wrote.
 *
 *   node spikes/solar-trace/decode.mjs <file> [--all] [--csv]
 *
 * The file is one raw image of the tracer's block: byte 0 of the file is memory
 * offset T_HDR = 0x104, so every offset below is (the .equ in trace.inc) - 0x104.
 * Nothing formats inside the TSR (that is what makes the flush safe), which means
 * the readable report lives here, on the host, and the same numbers can be
 * re-read from the same bytes forever.
 *
 *   --all   print every traced record, not just the failures
 *   --csv   machine-readable failing-name summary (name, fn, error, hits)
 */
import { readFileSync } from 'node:fs';

const HDR = 0x104;
/* The .equ chain of trace.inc, transcribed. Kept in the same order and derived
 * the same way so it cannot silently drift from the source. */
let at = HDR; /* memory offset of the first field; the file starts here */
const L = {};
const w = (name, size = 2) => { L[name] = at; at += size; };
w('T_MAGIC'); w('T_VEROF'); w('T_FLAGS'); w('T_CURREC');
w('T_TOTAL'); w('T_TRACED'); w('T_FAILED'); w('T_SEQ');
w('T_HEAD'); w('T_FHEAD'); w('T_OVF'); w('T_FOVF');
w('T_NEST'); w('T_NESTMAX');
w('T_OLD21', 4); w('T_OLD5D', 4); w('T_INDOS', 4); w('T_DTA', 4);
w('T_PSP'); w('T_TICK0');
w('T_FNFAIL', 16); w('T_FNOK', 16); w('T_NESTAB', 64); w('T_TMPFAR', 4);
w('T_OLD28', 4); w('T_OLD2F', 4);
w('T_28CNT'); w('T_2FCNT'); w('T_2FALL'); w('T_2F15'); w('T_28FL'); w('T_28OK');
w('T_FSTAT'); w('T_FBYTES'); w('T_FSEQ'); w('T_FTK'); w('T_28V');
w('T_FSKIP'); w('T_FBUSY'); w('T_FNEW'); w('T_FTHRO');
w('T_BUSY'); w('T_FORCE'); w('T_FPER'); w('T_FH'); w('T_TICK'); w('T_FIDLE');
w('T_IDLEH', 16);
L.T_EHDR = at;
const T_EHDR = at;
const T_HIST = 0x200;
L.T_HIST = T_HIST;
const T_RECSZ = 52;
const T_NREC = 256;
const T_NFAIL = 128;
const T_RING = 0x400;
const T_FRING = T_RING + T_NREC * T_RECSZ;
const T_TEND = T_FRING + T_NFAIL * T_RECSZ;
L.T_RING = T_RING;
L.T_FRING = T_FRING;
const R = { TAG: 0, FN: 2, ST: 3, ERR: 4, CS: 6, SEQ: 8, IDX: 10, NAME: 12 };
const SLOT = ['3D open', '6C xopen', '4E find-first', '4F find-next', '43 attr', '4B exec'];

const file = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!file) { console.error('usage: decode.mjs <TRACE.BIN> [--all] [--csv]'); process.exit(2); }
const b = new Uint8Array(readFileSync(file));
const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
const word = (name) => dv.getUint16(L[name] - HDR, true);
const fword = (name, add = 0) => dv.getUint16(L[name] - HDR + add, true);
const hex = (v, n = 4) => v.toString(16).toUpperCase().padStart(n, '0');
const say = (...a) => console.log(...a);

if (b.length !== T_TEND - HDR) say(`!! file is ${b.length} bytes, expected ${T_TEND - HDR} (a flush caught mid-write?)`);
const magic = word('T_MAGIC');
if (magic !== 0xd1c0) { say(`!! no tracer magic at file offset 0 (found 0x${hex(magic)}): not a TRACE.BIN`); process.exit(1); }
if (word('T_VEROF') !== 0x5431) { say(`!! block version 0x${hex(word('T_VEROF'))}, expected 5431`); process.exit(1); }
say(`# ${file}: ${b.length} bytes, tracer block v${hex(word('T_VEROF'))} decoded (trace.inc offsets - 0x104)`);
say(`HEADER flags=${hex(word('T_FLAGS'))} total=${word('T_TOTAL')} traced=${word('T_TRACED')} failed=${word('T_FAILED')} seq=${word('T_SEQ')}`);
say(`       head=${word('T_HEAD')} ovf=${word('T_OVF')} fhead=${word('T_FHEAD')} fovf=${word('T_FOVF')} nest=${word('T_NEST')}/${word('T_NESTMAX')}`);
say(`       old21=${hex(fword('T_OLD21'))}:${hex(fword('T_OLD21', 2))}`
  + ` old28=${hex(fword('T_OLD28'))}:${hex(fword('T_OLD28', 2))}`
  + ` old2f=${hex(fword('T_OLD2F'))}:${hex(fword('T_OLD2F', 2))}`
  + ` indos=${hex(fword('T_INDOS', 2))}:${hex(fword('T_INDOS'))}`
  + ` psp=${hex(word('T_PSP'))} tick0=${word('T_TICK0')}`);
/* The idle-flush line: this is the part that tells whether the guest ever handed
 * a TSR an idle point at all, and whether the write itself succeeded. */
say(`IDLE   int28=${word('T_28CNT')} int2f_all=${word('T_2FALL')} int2f_idle=${word('T_2FCNT')} int2f_mscdex=${word('T_2F15')}`);
say(`       attempts=${word('T_28FL')} ok=${word('T_28OK')} status=${hex(word('T_FSTAT'))} (0=ok, C0ee create, 40ee/41ee write, 80ee close)`);
say(`       bytes=${word('T_FBYTES')} flushed_seq=${word('T_FSEQ')} tick=${word('T_FTK')} idles_at_flush=${word('T_FIDLE')} indos=${word('T_28V')}`
  + ` refused: dos=${word('T_FSKIP')} busy=${word('T_FBUSY')} nodata=${word('T_FNEW')} throttle=${word('T_FTHRO')}`);
const idh = [];
for (let i = 0; i < 8; i += 1) idh.push(`${i}:${fword('T_IDLEH', i * 2)}`);
say(`       InDOS byte seen at an idle: ${idh.join(' ')}`);
const fns = [];
for (let i = 0; i < 6; i += 1) {
  fns.push(`${SLOT[i]}=${fword('T_FNOK', i * 2)}/${fword('T_FNFAIL', i * 2)}`);
}
say(`FUN    ${fns.join(' ')}  (ok/error)`);
const hist = [];
for (let i = 0; i < 256; i += 1) {
  const v = fword('T_HIST', i * 2);
  if (v) hist.push(`${hex(i, 2)}:${v}`);
}
say(`HIST   ${hist.join(' ') || '(no INT 21h calls at all)'}`);

function readRec(baseName, i) {
  const o = L[baseName] - HDR + i * T_RECSZ;
  if (o + T_RECSZ > b.length) return null;
  const tag = dv.getUint16(o, true);
  if (tag !== 0x5aa5) return null;
  const st = dv.getUint8(o + R.ST);
  const nameBytes = b.subarray(o + R.NAME, o + R.NAME + 40);
  let n = 0;
  while (n < 40 && nameBytes[n] !== 0) n += 1;
  const name = new TextDecoder('latin1').decode(nameBytes.subarray(0, n));
  return {
    slot: dv.getUint16(o + R.IDX, true),
    fn: hex(dv.getUint8(o + R.FN), 2),
    st: st === 0 ? 'OK' : st === 1 ? 'ER' : '--',
    err: dv.getUint16(o + R.ERR, true),
    cs: dv.getUint16(o + R.CS, true),
    seq: dv.getUint16(o + R.SEQ, true),
    name,
  };
}

/* After a wrap the write index *is* the oldest slot; before a wrap, 0..head-1. */
function ringOf(base, slots, head, wraps) {
  const out = [];
  const start = wraps > 0 ? head : 0;
  const count = wraps > 0 ? slots : head;
  for (let k = 0; k < count; k += 1) {
    const rec = readRec(base, (start + k) % slots);
    if (rec) out.push(rec);
  }
  return out.sort((x, y) => x.seq - y.seq);
}

const fails = ringOf('T_FRING', T_NFAIL, word('T_FHEAD'), word('T_FOVF'));
const all = ringOf('T_RING', T_NREC, word('T_HEAD'), word('T_OVF'));
const fmt = (r) => `${r.st} seq=${String(r.seq).padStart(5, '0')} fn=${r.fn} (${SLOT[r.slot] ?? '?'}) err=${hex(r.err)} cs=${hex(r.cs)} "${r.name}"`;
say('');
say(`FAILURES ${fails.length} surviving record(s), oldest first`);
for (const r of fails) say(`  ${fmt(r)}`);
if (process.argv.includes('--all')) {
  say('');
  say(`TRACED ${all.length} surviving record(s), oldest first`);
  for (const r of all) say(`  ${fmt(r)}`);
}
/* The list the task asks for: each distinct failing name with what it was and how
 * often it failed, newest activity last. */
const agg = new Map();
for (const r of fails) {
  const k = `${r.fn}|${r.err}|${r.name.toLowerCase()}`;
  const e = agg.get(k) ?? { fn: r.fn, err: r.err, name: r.name, hits: 0, first: r.seq, last: r.seq, cs: r.cs };
  e.hits += 1;
  e.last = Math.max(e.last, r.seq);
  e.first = Math.min(e.first, r.seq);
  agg.set(k, e);
}
const rows = [...agg.values()].sort((x, y) => y.hits - x.hits);
say('');
say(`FAILING NAMES ${rows.length} distinct`);
if (process.argv.includes('--csv')) {
  say('fn,error,name,hits,first_seq,last_seq');
  for (const r of rows) say(`${r.fn},${r.err},"${r.name}",${r.hits},${r.first},${r.last}`);
}
for (const r of rows) say(`  ${r.fn} err=${hex(r.err)} x${String(r.hits).padStart(3, ' ')} seq ${r.first}..${r.last} "${r.name}"`);
