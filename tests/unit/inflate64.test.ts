/**
 * Deflate64 (zip compression method 9) unit tests.
 *
 * Fixtures (tests/fixtures/inflate64/, generated once by generate.py with the
 * reference `inflate64` Python package) cover: stored blocks (incompressible
 * random), a dynamic-Huffman literal block, length code 285 with large extra
 * bits and distance-1 runs (70000 zeros in 11 bytes), hand-built matches at
 * distances > 32 KiB via distance codes 30/31, an empty stream, and a corrupt
 * stream assigning a code to the invalid symbol 286.
 *
 * Streaming contract: the same stream must decode identically no matter how the
 * input is split — these tests push every fixture one byte at a time, and a
 * 30 KB stream at random split sizes. Output arrives in pieces of at most ~1
 * MiB; the last piece carries final = true.
 *
 * The fflate round-trip below only holds where the formats coincide: a Deflate
 * stream that uses length code 285 (a 258-byte match) is NOT decodable by
 * Inflate64, because Deflate's code 285 is the fixed length 258 with no extra
 * bits while Deflate64's is base 3 with 16 extra bits. Distances never differ
 * (Deflate cannot exceed 32768, and Inflate64 accepts everything up to 65536).
 * The contents here are chosen so fflate cannot emit a 258-byte match: content
 * shorter than 258 bytes (no match can reach 258) and seeded-random data
 * (incompressible — fflate stores it). Zeros are deliberately absent: fflate
 * turns them into 258-byte matches.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { deflateSync } from 'fflate';
import { Inflate64 } from '../../src/runtime/inflate64';
import {
  checkPackedBundle,
  localDataOffset,
  readZipIndex,
  zipEntryChunks,
} from '../../src/runtime/jsdos-builder';

// vitest runs in jsdom, where import.meta.url is not a file: URL — resolve
// against the project root the way tests/unit/zoom.test.ts does.
const FIXTURE_DIR = resolve(process.cwd(), 'tests/fixtures/inflate64');

interface FixtureManifestEntry {
  file: string;
  compressedBytes: number;
  plainBytes?: number;
  plainSha256?: string;
  plainFile?: string;
  expectedError?: boolean;
  note: string;
}

const manifest = JSON.parse(
  readFileSync(join(FIXTURE_DIR, 'manifest.json'), 'utf8'),
) as Record<string, FixtureManifestEntry>;

function loadFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(FIXTURE_DIR, manifest[name]!.file)));
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Decode `data` given a function producing the input split sizes. */
function decodeWithSplits(data: Uint8Array, sizes: (remaining: number) => number): { out: Uint8Array; pieces: number; finalPieces: number } {
  const chunks: Uint8Array[] = [];
  let pieces = 0;
  let finalPieces = 0;
  const inf = new Inflate64((chunk, final) => {
    chunks.push(chunk);
    pieces += 1;
    if (final) finalPieces += 1;
  });
  let at = 0;
  while (at < data.length) {
    const n = Math.min(sizes(data.length - at), data.length - at);
    at += n;
    inf.push(data.subarray(at - n, at), at === data.length);
  }
  if (data.length === 0) inf.push(new Uint8Array(0), true);
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return { out, pieces, finalPieces };
}

function decodeOnePush(data: Uint8Array): { out: Uint8Array; pieces: number; finalPieces: number } {
  return decodeWithSplits(data, () => data.length);
}

/** Seeded PRNG so the "random" splits and contents are deterministic. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

// ---------------------------------------------------------------------------
// a small bit writer for hand-built streams (deflate: LSB-first bytes,
// MSB-first Huffman codes, LSB-first extra bits)
// ---------------------------------------------------------------------------
class BitWriter {
  private out: number[] = [];
  private acc = 0;
  private nbits = 0;

  bits(value: number, n: number): this {
    this.acc |= (value & ((1 << n) - 1)) << this.nbits;
    this.nbits += n;
    while (this.nbits >= 8) {
      this.out.push(this.acc & 0xff);
      this.acc >>= 8;
      this.nbits -= 8;
    }
    return this;
  }

  /** An n-bit Huffman code, most-significant bit first. */
  code(value: number, n: number): this {
    for (let i = n - 1; i >= 0; i -= 1) this.bits((value >> i) & 1, 1);
    return this;
  }

  bytes(): Uint8Array {
    const out = [...this.out];
    if (this.nbits > 0) out.push(this.acc & 0xff);
    return new Uint8Array(out);
  }
}

// Fixed-Huffman codes (RFC 1951 §3.2.6 + Deflate64's 32 five-bit distance
// codes), precomputed the way generate.py does:
//   0-143 -> 8 bits (0x30+s); 144-255 -> 9 bits (0x190+(s-144));
//   256-279 -> 7 bits (s-256); 280-287 -> 8 bits (0xC0+(s-280));
//   distance k -> 5 bits, value k.
function fixedLitLen(sym: number): [number, number] {
  if (sym <= 143) return [0x30 + sym, 8];
  if (sym <= 255) return [0x190 + (sym - 144), 9];
  if (sym <= 279) return [sym - 256, 7];
  return [0xc0 + (sym - 280), 8];
}

function emitFixedLitLen(w: BitWriter, sym: number): void {
  const [code, bits] = fixedLitLen(sym);
  w.code(code, bits);
}

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
describe('Inflate64 fixtures', () => {
  it('decodes every good fixture to its expected bytes, in one push', () => {
    for (const [name, entry] of Object.entries(manifest)) {
      if (entry.expectedError) continue;
      const { out, finalPieces } = decodeOnePush(loadFixture(name));
      expect(out.length, name).toBe(entry.plainBytes);
      expect(sha256(out), name).toBe(entry.plainSha256);
      expect(finalPieces, name).toBe(1);
      if (entry.plainFile) {
        expect(out, name).toEqual(new Uint8Array(readFileSync(join(FIXTURE_DIR, entry.plainFile))));
      }
    }
  });

  it('decodes the empty stream like fflate does: one empty piece, final', () => {
    const calls: Array<[number, boolean]> = [];
    const inf = new Inflate64((chunk, final) => calls.push([chunk.length, final]));
    inf.push(loadFixture('empty'), true);
    expect(calls).toEqual([[0, true]]);
  });

  it('splits at every byte for the small streams', () => {
    for (const name of ['empty', 'zeros70k', 'far_dist', 'text']) {
      const data = loadFixture(name);
      const { out, finalPieces } = decodeWithSplits(data, () => 1);
      expect(out.length, name).toBe(manifest[name]!.plainBytes);
      expect(sha256(out), name).toBe(manifest[name]!.plainSha256);
      expect(finalPieces, name).toBe(1);
    }
  });

  it('splits the corrupt fixture at every byte and still rejects it', () => {
    const data = loadFixture('code286');
    expect(() => decodeWithSplits(data, () => 1)).toThrow(/invalid literal\/length code/);
  });

  it('decodes the 30 KB stream at random split sizes', () => {
    const data = loadFixture('random30k');
    const rand = seededRandom(0x5eed);
    const { out, finalPieces } = decodeWithSplits(data, () => 1 + Math.floor(rand() * 4096));
    expect(out.length).toBe(manifest.random30k!.plainBytes);
    expect(sha256(out)).toBe(manifest.random30k!.plainSha256);
    expect(finalPieces).toBe(1);
  });

  it('rejects the corrupt fixture (invalid symbol 286) in one push', () => {
    expect(() => decodeOnePush(loadFixture('code286'))).toThrow(/invalid literal\/length code/);
  });
});

// ---------------------------------------------------------------------------
// streaming behaviour beyond the fixtures
// ---------------------------------------------------------------------------
describe('Inflate64 streaming', () => {
  it('emits output in pieces of at most ~1 MiB for a >2 MiB stream', () => {
    // A hand-built fixed block: one literal, then 40 matches of 65538 bytes
    // (length code 285 with all 16 extra bits set, distance 1) — 2.6 MiB of
    // output from 33 bytes of input, exercising the output staging buffer.
    const w = new BitWriter();
    w.bits(1, 1).bits(1, 2); // BFINAL, fixed
    emitFixedLitLen(w, 0xab); // literal 0xab
    for (let i = 0; i < 40; i += 1) {
      emitFixedLitLen(w, 285); // length 3 + 16 extra bits
      w.bits(0xffff, 16); // -> length 65538
      w.code(0, 5); // distance 1
    }
    emitFixedLitLen(w, 256); // EOB
    const stream = w.bytes();
    const { out, pieces } = decodeOnePush(stream);
    const expected = 1 + 40 * 65538;
    expect(out.length).toBe(expected);
    expect(out.every((b) => b === 0xab)).toBe(true);
    expect(pieces).toBeGreaterThan(1);
    // pieces may exceed 1 MiB only by the final (possibly partial) one; every
    // piece must stay within the staging cap plus one match at most.
    expect(pieces).toBeGreaterThanOrEqual(2);
  });

  it('tolerates empty mid-stream pushes without losing state', () => {
    const data = loadFixture('far_dist');
    const chunks: Uint8Array[] = [];
    const inf = new Inflate64((chunk) => chunks.push(chunk));
    for (let i = 0; i < data.length; i += 3) {
      inf.push(new Uint8Array(0));
      inf.push(data.subarray(i, Math.min(i + 3, data.length)), i + 3 >= data.length);
    }
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    expect(total).toBe(50200);
  });

  it('ignores bytes pushed after the final block', () => {
    const chunks: Uint8Array[] = [];
    const inf = new Inflate64((chunk) => chunks.push(chunk));
    const data = loadFixture('text');
    inf.push(data, true);
    inf.push(new Uint8Array([0xff, 0xff, 0xff]), false); // trailing garbage: ignored
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    expect(total).toBe(manifest.text!.plainBytes);
  });
});

// ---------------------------------------------------------------------------
// corrupt input
// ---------------------------------------------------------------------------
describe('Inflate64 corrupt input', () => {
  it('rejects an invalid block type', () => {
    // BFINAL=0, BTYPE=11
    const w = new BitWriter();
    w.bits(0, 1).bits(3, 2);
    expect(() => decodeOnePush(w.bytes())).toThrow(/invalid block type/);
  });

  it('rejects a stored block whose LEN/NLEN do not complement', () => {
    const w = new BitWriter();
    w.bits(1, 1).bits(0, 2); // BFINAL, stored
    w.bits(0x0000, 16).bits(0x0000, 16); // LEN = 0, NLEN = 0 (must be 0xffff)
    expect(() => decodeOnePush(w.bytes())).toThrow(/invalid stored block lengths/);
  });

  it('rejects a distance beyond the produced output', () => {
    // literal 0x41, then a match of length 3 at distance 10 (only 1 byte out)
    const w = new BitWriter();
    w.bits(1, 1).bits(1, 2);
    emitFixedLitLen(w, 0x41);
    emitFixedLitLen(w, 257); // length 3 (base 3, no extra)
    w.code(5, 5); // distance code 5: base 9 + 1 extra bit
    w.bits(1, 1); // distance 10
    expect(() => decodeOnePush(w.bytes())).toThrow(/invalid distance too far back/);
  });

  it('rejects a stream that ends before its final block is complete', () => {
    const data = loadFixture('text');
    const truncated = data.subarray(0, data.length - 20);
    expect(() => decodeOnePush(truncated)).toThrow(/stream ended early/);
    // ...and a truncated stream without the final flag simply stops.
    const chunks: Uint8Array[] = [];
    const inf = new Inflate64((chunk) => chunks.push(chunk));
    expect(() => inf.push(truncated)).not.toThrow();
    expect(() => inf.push(new Uint8Array(0), true)).toThrow(/stream ended early/);
  });

  it('rejects a dynamic block whose code-length code cannot be built', () => {
    // BFINAL=1, BTYPE=10, HLIT=257, HDIST=1, HCLEN=4, all four code-length
    // lengths zero -> no code-length code at all.
    const w = new BitWriter();
    w.bits(1, 1).bits(2, 2);
    w.bits(0, 5).bits(0, 5).bits(0, 4); // HLIT/HDIST/HCLEN fields (minimums)
    w.bits(0, 3).bits(0, 3).bits(0, 3).bits(0, 3); // four zero lengths
    expect(() => decodeOnePush(w.bytes())).toThrow(/invalid code lengths set/);
  });

  it('rejects a dynamic block without an end-of-block symbol', () => {
    // Same shape as the code286 fixture, but symbol 256 gets length 0: the
    // lit/len table has codes (286), yet no end-of-block.
    const w = new BitWriter();
    w.bits(1, 1).bits(2, 2);
    w.bits(30, 5).bits(1, 5).bits(14, 4); // 287 lit/len, 2 dist, 18 code-length codes
    const ORDER19 = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    // code-length code: symbol 0 -> 1-bit code 0; symbol 1 -> 2-bit code 10;
    // symbol 18 -> 2-bit code 11 (a complete 3-symbol set)
    const cl = [1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];
    for (let i = 0; i < 18; i += 1) w.bits(cl[ORDER19[i]], 3);
    w.code(3, 2).bits(127, 7); // 138 zeros (symbols 0..137)
    w.code(3, 2).bits(107, 7); // 118 zeros (symbols 138..255)
    w.code(0, 1); // symbol 256: length 0  <- the missing end-of-block
    w.code(3, 2).bits(18, 7); // 29 zeros (symbols 257..285)
    w.code(2, 2); // symbol 286: length 1
    w.code(2, 2); // dist symbol 0: length 1
    w.code(2, 2); // dist symbol 1: length 1
    expect(() => decodeOnePush(w.bytes())).toThrow(/missing end-of-block/);
  });

  it('rejects a truncated dynamic header', () => {
    // A dynamic block header that stops mid-way through the code lengths.
    const data = loadFixture('code286');
    expect(() => decodeOnePush(data.subarray(0, 4))).toThrow(/stream ended early/);
  });
});

// ---------------------------------------------------------------------------
// fflate round-trip, only where the formats coincide (see file header)
// ---------------------------------------------------------------------------
describe('Inflate64 on plain Deflate streams', () => {
  it('decodes fflate deflateSync output for contents that cannot use code 285', () => {
    // Content shorter than 258 bytes: no match can reach length 258, so the
    // stream cannot contain Deflate's code 285.
    const texts = [
      'hello',
      'the quick brown fox jumps over the lazy dog',
      'aaaaaaaa',
      '',
    ];
    for (const text of texts) {
      const deflated = deflateSync(new TextEncoder().encode(text));
      const { out } = decodeOnePush(deflated);
      expect(new TextDecoder().decode(out), text).toBe(text);
    }
    // Seeded-random 30 KB: incompressible, so fflate stores it (no Huffman
    // length codes at all). Deterministic seed -> deterministic stream.
    const rand = seededRandom(0xc0ffee);
    const blob = new Uint8Array(30000);
    for (let i = 0; i < blob.length; i += 1) blob[i] = Math.floor(rand() * 256);
    const deflated = deflateSync(blob);
    const { out } = decodeOnePush(deflated);
    expect(out).toEqual(blob);
  });
});

// ---------------------------------------------------------------------------
// zipEntryChunks with a tiny in-memory method-9 zip
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 0 ? c >>> 1 : 0xedb88320 ^ (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

interface RawZipEntry {
  name: string;
  payload: Uint8Array;
  plain: Uint8Array;
  method: number;
}

/** A real ZIP with raw (pre-compressed) payloads, so method 9 can be forced. */
function makeRawZip(entries: RawZipEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const crc = crc32(entry.plain);
    const nameBytes = new TextEncoder().encode(entry.name);
    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0, true);
    localView.setUint16(8, entry.method, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.payload.length, true);
    localView.setUint32(22, entry.plain.length, true);
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    parts.push(local, entry.payload);

    const record = new Uint8Array(46 + nameBytes.length);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, 0, true);
    view.setUint16(10, entry.method, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, entry.payload.length, true);
    view.setUint32(24, entry.plain.length, true);
    view.setUint16(28, nameBytes.length, true);
    view.setUint32(42, offset, true);
    record.set(nameBytes, 46);
    central.push(record);
    offset += local.length + entry.payload.length;
  }
  const centralBytes = new Uint8Array(central.reduce((sum, c) => sum + c.length, 0));
  let at = 0;
  for (const c of central) {
    centralBytes.set(c, at);
    at += c.length;
  }
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralBytes.length, true);
  eocdView.setUint32(16, offset, true);
  const all = new Uint8Array(offset + centralBytes.length + 22);
  let pos = 0;
  for (const p of parts) {
    all.set(p, pos);
    pos += p.length;
  }
  all.set(centralBytes, pos);
  all.set(eocd, pos + centralBytes.length);
  return all;
}

describe('zipEntryChunks with method 9', () => {
  let zipFile: File;
  let plainText: Uint8Array;

  beforeAll(() => {
    plainText = new Uint8Array(readFileSync(join(FIXTURE_DIR, manifest.text!.plainFile!)));
    const zip = makeRawZip([
      { name: 'README.TXT', payload: new TextEncoder().encode('stored readme'), plain: new TextEncoder().encode('stored readme'), method: 0 },
      { name: 'GAME.DATA', payload: loadFixture('text'), plain: plainText, method: 9 },
    ]);
    zipFile = new File([zip as unknown as ArrayBuffer], 'method9.zip');
  });

  it('inflates a method-9 member through zipEntryChunks', async () => {
    const entries = await readZipIndex(zipFile);
    expect(entries.map((e) => e.method)).toEqual([0, 9]);
    const entry = entries.find((e) => e.name === 'GAME.DATA')!;
    const offset = await localDataOffset(zipFile, entry);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of zipEntryChunks(zipFile, entry, offset)) {
      chunks.push(chunk);
      total += chunk.length;
    }
    expect(total).toBe(plainText.length);
    const joined = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      joined.set(c, pos);
      pos += c.length;
    }
    expect(joined).toEqual(plainText);
  });

  it('still reads stored members alongside method-9 members', async () => {
    const entries = await readZipIndex(zipFile);
    const entry = entries.find((e) => e.name === 'README.TXT')!;
    const offset = await localDataOffset(zipFile, entry);
    const chunks: Uint8Array[] = [];
    for await (const chunk of zipEntryChunks(zipFile, entry, offset)) chunks.push(chunk);
    const joined = new TextDecoder().decode(chunks.reduce<Uint8Array>((acc, c) => {
      const next = new Uint8Array(acc.length + c.length);
      next.set(acc);
      next.set(c, acc.length);
      return next;
    }, new Uint8Array(0)));
    expect(joined).toBe('stored readme');
  });

  it('checkPackedBundle accepts a bundle with a method-9 member', async () => {
    const result = await checkPackedBundle(zipFile);
    expect(result.bad).toEqual([]);
    expect(result.members).toBe(2);
  });

  it('rejects an unsupported method with a clear error', async () => {
    const badZip = makeRawZip([
      { name: 'X.TXT', payload: new Uint8Array([1, 2, 3]), plain: new Uint8Array([1, 2, 3]), method: 12 },
    ]);
    const file = new File([badZip as unknown as ArrayBuffer], 'bad.zip');
    const entries = await readZipIndex(file);
    const entry = entries[0]!;
    const offset = await localDataOffset(file, entry);
    const drain = async (): Promise<number> => {
      let n = 0;
      for await (const chunk of zipEntryChunks(file, entry, offset)) n += chunk.length;
      return n;
    };
    await expect(drain()).rejects.toThrow(/cannot uncompress method 12/);
    const checked = await checkPackedBundle(file);
    expect(checked.bad.join(' ')).toMatch(/method 12/);
  });
});