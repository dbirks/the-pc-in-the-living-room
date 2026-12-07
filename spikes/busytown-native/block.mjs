/*
 * block.mjs — centroid of the red press blocks / yellow press ticks the
 * fixtures/dos-mouse guest paints, so a native run can be calibrated: the
 * block's centre is the (column, row) INT 33h/05h reported for that click.
 *
 *   node block.mjs <shot.png> [--color red|yellow] [--min N]
 */
/* global process, console */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const file = argv[0];
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const color = opt('color', 'red');
const img = PNG.sync.read(readFileSync(file));
const want = color === 'red'
  ? (r, g, b) => r > 150 && g < 120 && b < 140 && r - g > 60
  : (r, g, b) => r > 150 && g > 150 && b < 110;
let n = 0, sx = 0, sy = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
for (let y = 0; y < img.height; y++) {
  for (let x = 0; x < img.width; x++) {
    const i = ((img.width * y) + x) << 2;
    if (want(img.data[i], img.data[i + 1], img.data[i + 2])) {
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
}
console.log(JSON.stringify({
  file, color, pixels: n,
  centroid: n ? { x: +(sx / n).toFixed(1), y: +(sy / n).toFixed(1) } : null,
  bbox: n ? { x0, y0, x1, y1 } : null,
}));
