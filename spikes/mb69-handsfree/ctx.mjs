/* ctx.mjs — dump the printable-string neighbourhood of a byte pattern in a disc file,
 * to see which INI section / command-line format a string belongs to. */
import { isoTree, isoRead, latin1 } from '../win31-vfw/lib.mjs';
import { open, stat } from 'node:fs/promises';
const BIN = process.env.MB69_BIN ?? `${process.env.HOME}/retro-media/math-blaster-6-9/MB69.bin`;
const STRIDE = 2352, HDR = 24;
class RawTrack {
  constructor(p) { this.path = p; this._size = null; }
  get name() { return this.path; }
  get size() { return this._size ??= stat(this.path).then((s) => Math.floor(s.size / STRIDE) * 2048); }
  async read(offset, length) {
    const out = Buffer.alloc(length);
    const fh = await open(this.path, 'r');
    try {
      for (let i = 0; i < length / 2048; i += 1) await fh.read(out, i * 2048, 2048, (offset / 2048 + i) * STRIDE + HDR);
    } finally { await fh.close(); }
    return out;
  }
}
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const file = argv[0];
const needle = flag('find', '');
const src = new RawTrack(BIN);
const entries = await isoTree(src, { blockSize: 2048, lba: 16 });
const hit = entries.find((e) => e.path.toLowerCase() === `/${file.toLowerCase()}` || e.path.toLowerCase().endsWith(`/${file.toLowerCase()}`));
const bytes = await isoRead(src, hit, 2048);
let i = -1;
const shown = [];
while ((i = bytes.indexOf(needle, i + 1)) >= 0 && shown.length < Number(flag('max', '6'))) {
  const from = Math.max(0, i - Number(flag('before', '200')));
  const to = Math.min(bytes.length, i + needle.length + Number(flag('after', '200')));
  const chunk = bytes.subarray(from, to);
  const parts = latin1(chunk).split(/[\x00-\x1f\x80-\xff]+/).filter((s) => s.length >= 2);
  shown.push(`@@ ${i}\n` + parts.join('\n'));
}
console.log(shown.join('\n--------\n'));
