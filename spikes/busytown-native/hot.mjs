/*
 * hot.mjs — paint every pixel that changed between two grabs in magenta over
 * the second one, so a diff percentage can be read as a picture: is the change
 * the game's own pointer at the aim, the patrol car driving by, or the
 * helicopter? (the same question spikes/busytown-mouse asked with its boxes)
 *
 *   node hot.mjs <before.png> <after.png> <out.png> [--delta 16]
 */
/* global process, console */
import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const a = process.argv[2], b = process.argv[3], out = process.argv[4];
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const delta = Number(opt('delta', 16));
const A = PNG.sync.read(readFileSync(a)), B = PNG.sync.read(readFileSync(b));
let n = 0;
for (let i = 0; i < B.data.length; i += 4) {
  const d = Math.max(
    Math.abs(A.data[i] - B.data[i]),
    Math.abs(A.data[i + 1] - B.data[i + 1]),
    Math.abs(A.data[i + 2] - B.data[i + 2]),
  );
  if (d > delta) { B.data[i] = 255; B.data[i + 1] = 0; B.data[i + 2] = 255; n++; }
}
writeFileSync(out, PNG.sync.write(B));
console.log(JSON.stringify({ out, changed: n, changedPct: +((100 * n) / (B.data.length / 4)).toFixed(2) }));
