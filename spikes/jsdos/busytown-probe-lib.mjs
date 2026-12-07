/*
 * busytown-probe-lib.mjs — measurement helpers for the Busytown gameplay gates:
 * a real pixel diff (not a mean colour), and a reader for the small ZIP js-dos
 * writes as its "changes" file.
 *
 * The Busytown map animates by itself (boat, ferris wheel, clouds, walking
 * characters), so "the screenshot changed" is not proof of input. These helpers
 * answer the question the gate asks: *how much* of the game area differs between
 * two frames, so a click's effect can be compared against the same wait with no
 * click at all.
 */
import { readFileSync } from 'node:fs';
import { inflate, inflateRawSync, inflateSync } from 'node:zlib';
import { pngStats } from './png-stats.mjs';

const cache = new Map();

/** Decoded PNG (see png-stats.mjs), memoised by path. */
export function image(path) {
  let img = cache.get(path);
  if (img === undefined) {
    img = pngStats(path);
    cache.set(path, img);
  }
  return img;
}

/**
 * The share (0…1) of pixels in the rectangle — fractions of width/height — that
 * differ by more than `tolerance` in any channel. Same size required.
 */
export function changedFraction(pathA, pathB, rect = [0, 0, 1, 1], tolerance = 24) {
  const a = image(pathA);
  const b = image(pathB);
  if (a.w !== b.w || a.h !== b.h) throw new Error(`size mismatch ${a.w}x${a.h} vs ${b.w}x${b.h}`);
  const [x0f, y0f, x1f, y1f] = rect;
  const x0 = Math.max(0, Math.floor(x0f * a.w));
  const x1 = Math.min(a.w, Math.ceil(x1f * a.w));
  const y0 = Math.max(0, Math.floor(y0f * a.h));
  const y1 = Math.min(a.h, Math.ceil(y1f * a.h));
  let changed = 0;
  let total = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = y * a.w * a.channels + x * a.channels;
      const j = y * b.w * b.channels + x * b.channels;
      total += 1;
      const d =
        Math.abs(a.pixels[i] - b.pixels[j]) +
        Math.abs(a.pixels[i + 1] - b.pixels[j + 1]) +
        Math.abs(a.pixels[i + 2] - b.pixels[j + 2]);
      if (d > tolerance) changed += 1;
    }
  }
  return { changed, total, fraction: total === 0 ? 0 : changed / total };
}

/** 16×12 mean colours, for "is this the same picture" without pixel noise. */
export function fingerprint(path, cols = 16, rows = 12, rect = [0, 0, 1, 1]) {
  const img = image(path);
  const [x0f, y0f, x1f, y1f] = rect;
  const x0 = Math.floor(x0f * img.w);
  const x1 = Math.ceil(x1f * img.w);
  const y0 = Math.floor(y0f * img.h);
  const y1 = Math.ceil(y1f * img.h);
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const xa = x0 + Math.floor(((c * (x1 - x0)) / cols));
      const xb = x0 + Math.floor((((c + 1) * (x1 - x0)) / cols));
      const ya = y0 + Math.floor(((r * (y1 - y0)) / rows));
      const yb = y0 + Math.floor((((r + 1) * (y1 - y0)) / rows));
      let n = 0;
      let sum = 0;
      for (let y = ya; y < yb; y += 1) {
        for (let x = xa; x < xb; x += 1) {
          const i = y * img.w * img.channels + x * img.channels;
          sum += img.pixels[i] + img.pixels[i + 1] + img.pixels[i + 2];
          n += 1;
        }
      }
      out.push(n === 0 ? 0 : Math.round(sum / (n * 3)));
    }
  }
  return out;
}

/** Mean absolute difference of two fingerprints, 0…255. */
export function fingerprintDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

/**
 * Names and sizes of the entries of a ZIP held in memory — used to answer "what
 * did the game write?" from js-dos' changes archive. Central directory only.
 */
export function zipEntries(bytes) {
  const buf = Buffer.from(bytes);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = buf.readUInt16LE(eocd + 10);
  const size = buf.readUInt32LE(eocd + 12);
  const offset = buf.readUInt32LE(eocd + 16);
  const out = [];
  let at = offset;
  for (let i = 0; i < count && at + 46 <= buf.length; i += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) break;
    const method = buf.readUInt16LE(at + 10);
    const csize = buf.readUInt32LE(at + 20);
    const usize = buf.readUInt32LE(at + 24);
    const nlen = buf.readUInt16LE(at + 28);
    const xlen = buf.readUInt16LE(at + 30);
    const clen = buf.readUInt16LE(at + 32);
    const loff = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nlen).toString('latin1');
    out.push({ name, method, csize, usize, loff });
    at += 46 + nlen + xlen + clen;
  }
  return out;
}

/** The bytes of one ZIP entry (stored or deflated). */
export function zipEntryBytes(bytes, entry) {
  const buf = Buffer.from(bytes);
  const nlen = buf.readUInt16LE(entry.loff + 26);
  const xlen = buf.readUInt16LE(entry.loff + 28);
  const start = entry.loff + 30 + nlen + xlen;
  const body = buf.subarray(start, start + entry.csize);
  return entry.method === 0 ? body : inflateRawSync(body);
}
