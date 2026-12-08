/*
 * rawiso.mjs — read the 2001 Ages 6-9 disc (~/retro-media/math-blaster-6-9/MB69.bin,
 * a loose MODE2/2352 track) as a logical 2048 B ISO by mapping logical offsets through
 * the 2352-byte sector stride (24 B of raw header per sector), on top of the shared
 * spikes/win31-vfw/lib.mjs readers (same trick spikes/win31-editions used).
 *
 *   node spikes/mb69-handsfree/rawiso.mjs --list math1
 *   node spikes/mb69-handsfree/rawiso.mjs --file math1/mathb16.ini
 *   node spikes/mb69-handsfree/rawiso.mjs --strings math1/mathb16.exe --min 6 --grep bap
 *
 * Read-only: the mirror is never written.
 */
import { open, stat } from 'node:fs/promises';
import { isoTree, isoRead, strings, latin1 } from '../win31-vfw/lib.mjs';

const BIN = process.env.MB69_BIN ?? `${process.env.HOME}/retro-media/math-blaster-6-9/MB69.bin`;
const STRIDE = 2352;
const HDR = 24;

/** A random-access source that hides the raw-track stride from the ISO reader. */
class RawTrack {
  constructor(path) {
    this.path = path;
    this._size = null;
  }
  get name() { return this.path; }
  get size() {
    return this._size ??= (async () => {
      const st = await stat(this.path);
      return Math.floor(st.size / STRIDE) * 2048;
    })();
  }
  async read(offset, length) {
    if (offset % 2048 === 0 && length % 2048 === 0) {
      const out = Buffer.alloc(length);
      const fh = await open(this.path, 'r');
      try {
        for (let i = 0; i < length / 2048; i += 1) {
          await fh.read(out, i * 2048, 2048, (offset / 2048 + i) * STRIDE + HDR);
        }
      } finally { await fh.close(); }
      return out;
    }
    const first = Math.floor(offset / 2048);
    const last = Math.floor((offset + length - 1) / 2048);
    const buf = await this.read(first * 2048, (last - first + 1) * 2048);
    const inSec = offset - first * 2048;
    return buf.subarray(inSec, inSec + length);
  }
}

const src = new RawTrack(BIN);
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const entries = await isoTree(src, { blockSize: 2048, lba: 16 });

const want = (flag('list') ?? flag('file') ?? flag('strings') ?? '').replace(/^\//, '').toLowerCase();
if (flag('list') !== undefined) {
  for (const e of entries) if (!want || e.path.toLowerCase().includes(want)) console.log(`${e.dir ? 'd' : '-'} ${e.path} ${e.size}`);
  process.exit(0);
}
const hit = entries.find((e) => e.path.toLowerCase() === want || e.path.toLowerCase().endsWith(`/${want}`));
if (!hit) { console.error(`no '${want}' among ${entries.length} entries`); process.exit(1); }
const bytes = await isoRead(src, hit, 2048);
if (flag('file') !== undefined) { process.stdout.write(latin1(bytes)); process.exit(0); }
const gre = (flag('grep', '') || '').toLowerCase();
const seen = new Set();
for (const s of strings(bytes, Number(flag('min', '5')))) {
  if (gre && !s.toLowerCase().includes(gre)) continue;
  if (seen.has(s)) continue;
  seen.add(s);
  console.log(s);
}
