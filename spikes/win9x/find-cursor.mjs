/*
 * find-cursor.mjs — where is the Windows arrow in a screenshot?
 * The harness's own template matcher (boot-v86.html cursorHits) can lock onto busy
 * artwork, so this is an offline cross-check for the spike: decode a PNG through
 * ImageMagick, run the same dark-outline/light-core template, and print candidates
 * in *guest* coordinates (the page crop offset is auto-detected as the top-left of
 * the 640x480 screen container, pass --offset x,y to override).
 *   node find-cursor.mjs shots/x.png [--offset 0,32] [--grid]
 */
import { execFileSync } from "node:child_process";
const argv = process.argv.slice(2);
const img = argv.find((a) => !a.startsWith("--"));
if (!img) { console.error("usage: find-cursor.mjs <png> [--offset x,y]"); process.exit(2); }
const off = (argv.find((a) => a.startsWith("--offset")) ? argv[argv.indexOf("--offset") + 1] : "0,32").split(",").map(Number);
const txt = execFileSync("magick", [img, "txt:-"], { encoding: "latin1", maxBuffer: 1 << 28 });
let W = 0, H = 0;
const px = new Map();
for (const line of txt.split("\n")) {
  const m = /^(\d+),(\d+): *srgb\((\d+),(\d+),(\d+)\)/.exec(line) || /^(\d+),(\d+): *\((\d+),(\d+),(\d+)/.exec(line);
  if (!m) continue;
  const x = +m[1], y = +m[2];
  if (x + 1 > W) W = x + 1;
  if (y + 1 > H) H = y + 1;
  px.set(y * W + x, (+m[3] + +m[4] + +m[5]) / 3);
}
const lum = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 999 : (px.get(y * W + x) ?? 999);
const needD = [[0, 0], [0, 3], [0, 6], [0, 9], [0, 12], [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]];
const needL = [[2, 4], [2, 6], [3, 6], [2, 8], [4, 8]];
const hits = [];
for (let y = 0; y < H - 16; y++) for (let x = 0; x < W - 12; x++) {
  if (!needD.every(([a, b]) => lum(x + a, y + b) < 70)) continue;
  const l = needL.filter(([a, b]) => lum(x + a, y + b) > 170).length;
  if (l >= 3) hits.push([x - off[0], y - off[1], l]);
}
console.log(`image=${img} size=${W}x${H} offset=${off} candidates=${hits.length}`);
for (const h of hits.slice(0, 20)) console.log(`  guest(${h[0]},${h[1]}) lite=${h[2]}`);
