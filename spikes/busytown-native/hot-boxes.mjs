/*
 * hot-boxes.mjs — where did the picture change? Buckets the magenta pixels a
 * hot.mjs diff painted into a coarse grid and prints the cells that hold a
 * cluster, so a change can be named (the patrol car's lane, the helicopter's
 * arc, the pointer at the aim) instead of only counted.
 *
 *   node hot-boxes.mjs <hot.png> [--cell 40]
 */
/* global process, console */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const file = process.argv[2];
const opt = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };
const cell = Number(opt('cell', 40));
const img = PNG.sync.read(readFileSync(file));
const counts = new Map();
let total = 0;
for (let y = 0; y < img.height; y++) {
  for (let x = 0; x < img.width; x++) {
    const i = ((img.width * y) + x) << 2;
    if (img.data[i] > 200 && img.data[i + 1] < 60 && img.data[i + 2] > 200) {
      total++;
      const k = `${Math.floor(x / cell) * cell},${Math.floor(y / cell) * cell}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
}
const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
console.log(JSON.stringify({ file, cell, totalMagenta: total, clusters: top.map(([k, n]) => ({ at: k, pixels: n })) }));
