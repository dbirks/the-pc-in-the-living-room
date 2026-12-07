import { PNG } from 'pngjs';
import { readFileSync } from 'node:fs';
const [f1, f2] = process.argv.slice(2);
const a = PNG.sync.read(readFileSync(f1));
const b = PNG.sync.read(readFileSync(f2));
if (a.width !== b.width || a.height !== b.height) { console.log('size mismatch'); process.exit(1); }
const W = a.width, H = a.height;
const ch = new Uint8Array(W * H);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
  if (d > 60) ch[y * W + x] = 1;
}
const seen = new Uint8Array(W * H);
const out = [];
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const s = y * W + x;
  if (!ch[s] || seen[s]) continue;
  const st = [s]; seen[s] = 1; let n = 0, x0 = x, x1 = x, y0 = y, y1 = y;
  while (st.length) {
    const p = st.pop(); n++;
    const py = (p / W) | 0, px = p % W;
    if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = px + dx, ny = py + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      if (ch[q] && !seen[q]) { seen[q] = 1; st.push(q); }
    }
  }
  if (n > 8) out.push({ bbox: [x0, x1, y0, y1], n, guestTipX: +(x0 * 640 / W).toFixed(1), guestTipY: +(y0 * 480 / H).toFixed(1) });
}
out.sort((p, q) => q.n - p.n);
console.log(JSON.stringify(out.slice(0, 8), null, 1));
