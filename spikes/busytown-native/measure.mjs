/*
 * measure.mjs — the numbers this spike reports, taken the same way
 * spikes/busytown-mouse/run.mjs took them, so native and js-dos readings are
 * comparable:
 *
 *   fp   <shot.png>                the screen's fingerprint (mean brightness,
 *                                  channel shares, warm-yellow share) — used to
 *                                  tell the town map from a black screen
 *   diff <a.png> <b.png> [--box x,y,w,h] [--delta N]
 *                                  % of pixels that changed between two grabs
 *
 * Grabs come from `import -window <id>` on the Xvfb display, i.e. the whole
 * guest picture at 640x480, no DOM scaling in the numbers (same claim
 * `ci.screenshot()` gives on the js-dos side).
 */
/* global process, console */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const rest = argv.slice(1);
const opt = (n, d) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] : d; };
const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));

const load = (f) => PNG.sync.read(readFileSync(f));

/** Fraction of pixels where `test(r,g,b)` is true, in %. */
const share = (img, test) => {
  let n = 0;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) if (test(d[i], d[i + 1], d[i + 2])) n++;
  return (100 * n) / (d.length / 4);
};

const FP = (f) => {
  const img = load(f);
  const d = img.data;
  let sum = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    r += d[i]; g += d[i + 1]; b += d[i + 2];
  }
  const px = d.length / 4;
  const warm = share(img, (R, G, B) => R > 140 && G > 90 && B < R * 0.75);
  return {
    file: f, w: img.width, h: img.height,
    mean: +(sum / px).toFixed(1),
    red: +(100 * r / px / 255).toFixed(2), green: +(100 * g / px / 255).toFixed(2), blue: +(100 * b / px / 255).toFixed(2),
    warmYellow: +warm.toFixed(2),
  };
};

const DIFF = (a, b) => {
  const A = load(a), B = load(b);
  if (A.width !== B.width || A.height !== B.height) throw new Error(`size mismatch ${A.width}x${A.height} vs ${B.width}x${B.height}`);
  const delta = Number(opt('delta', 16));
  let box = [0, 0, A.width, A.height];
  if (opt('box')) box = opt('box').split(',').map(Number);
  const [x0, y0, bw, bh] = box;
  let changed = 0, tested = 0;
  for (let y = y0; y < y0 + bh && y < A.height; y++) {
    for (let x = x0; x < x0 + bw && x < A.width; x++) {
      const i = (A.width * y + x) << 2;
      const d = Math.max(Math.abs(A.data[i] - B.data[i]), Math.abs(A.data[i + 1] - B.data[i + 1]), Math.abs(A.data[i + 2] - B.data[i + 2]));
      tested++;
      if (d > delta) changed++;
    }
  }
  return { a: a, b: b, delta, box, changedPct: +((100 * changed) / tested).toFixed(2), changed, tested };
};

const result = cmd === 'fp' ? FP(positional[0]) : cmd === 'diff' ? DIFF(positional[0], positional[1]) : { error: `unknown command ${cmd}` };
console.log(JSON.stringify(result));
