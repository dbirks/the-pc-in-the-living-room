/**
 * Pixel stats for a PNG screenshot, without any image library: decode IHDR +
 * IDAT with node's zlib, unfilter the scanlines, report the mean colour and how
 * much of the picture is not black. Used by the DOS spike to tell "the emulator
 * painted" from "a black box".
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

export function pngStats(path) {
  const buf = readFileSync(path);
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error(`${path} is not a PNG`);
  let at = 8;
  let ihdr = null;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9] };
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') break;
    at += 12 + len;
  }
  if (ihdr === null || ihdr.depth !== 8) throw new Error('only 8-bit PNGs are supported');
  const channels = ihdr.color === 6 ? 4 : ihdr.color === 2 ? 3 : ihdr.color === 0 ? 1 : 0;
  if (channels === 0) throw new Error(`colour type ${ihdr.color} is not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = ihdr.w * channels;
  const out = Buffer.alloc(ihdr.h * stride);
  let pos = 0;
  for (let y = 0; y < ihdr.h; y += 1) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const prev = y === 0 ? Buffer.alloc(stride) : out.subarray((y - 1) * stride, y * stride);
    const row = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = v & 0xff;
    }
  }
  return { ...ihdr, channels, pixels: out };
}

/** Mean colour of a rectangle, plus the share of pixels that are not near-black. */
export function region(img, x0, y0, x1, y1) {
  const { w, channels, pixels } = img;
  let r = 0;
  let g = 0;
  let b = 0;
  let lit = 0;
  let n = 0;
  for (let y = Math.max(0, Math.floor(y0 * img.h)); y < Math.min(img.h, Math.ceil(y1 * img.h)); y += 1) {
    for (let x = Math.max(0, Math.floor(x0 * w)); x < Math.min(w, Math.ceil(x1 * w)); x += 1) {
      const i = y * img.w * channels + x * channels;
      const pr = pixels[i];
      const pg = pixels[i + 1] ?? pr;
      const pb = pixels[i + 2] ?? pr;
      r += pr;
      g += pg;
      b += pb;
      if (pr + pg + pb > 30) lit += 1;
      n += 1;
    }
  }
  return { mean: [Math.round(r / n), Math.round(g / n), Math.round(b / n)], litFraction: lit / n, samples: n };
}

if (process.argv[2] && process.argv[1].endsWith('png-stats.mjs')) {
  const args = process.argv.slice(2);
  const images = [];
  for (const file of args) {
    const img = pngStats(file);
    const full = region(img, 0, 0, 1, 1);
    // The letterboxed stage occupies the middle of the 16:9 window.
    const stage = region(img, 0.3, 0.25, 0.7, 0.75);
    images.push({ file, img, full, stage });
    console.log(
      `${file}: ${img.w}x${img.h} full mean=${full.mean.join(',')} | stage mean=${stage.mean.join(',')} lit=${(stage.litFraction * 100).toFixed(1)}%`,
    );
  }
  for (let i = 1; i < images.length; i += 1) {
    const a = images[i - 1].stage.mean;
    const b = images[i].stage.mean;
    const d = (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
    console.log(`  Δ stage ${images[i - 1].file.split('/').pop()} → ${images[i].file.split('/').pop()} = ${d.toFixed(1)}`);
  }
}
