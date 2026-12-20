/**
 * A streaming Deflate64 decoder — zip compression method 9, "Enhanced Deflate".
 *
 * Deflate64 is RFC 1951 Deflate with three changes (the `windows98.img` member of
 * Archive.org's WinBox 98 SE is stored with it):
 *
 *   - the window is 65,536 bytes instead of 32,768;
 *   - length code 285 is base 3 with 16 extra bits (lengths 3..65,538) instead of
 *     the fixed 258; codes 286 and 287 stay invalid, as in Deflate;
 *   - distance codes 30 and 31 are valid: base 32,769 and 49,153, 14 extra bits
 *     each (distances up to 65,536).
 *
 * Stored, fixed-Huffman and dynamic-Huffman blocks, the bit order (LSB-first
 * bytes, MSB-first Huffman codes), the code-length header and the repeat codes
 * 16/17/18 are exactly as in Deflate.
 *
 * The shape matches fflate's `Inflate` — `new Inflate64(ondata)` then
 * `push(chunk, final?)` — so `zipEntryChunks` can swap it in for method 9. It
 * streams with bounded memory: one 64 KiB window plus a ~1 MiB output staging
 * buffer, emitted in pieces of at most ~1 MiB. Input may arrive in arbitrary
 * splits: the resume state is the bit accumulator (unconsumed bits are kept, and
 * table reads past the end of the accumulated bits see zeros, which is exactly
 * what a Huffman root-table read tolerates) plus the block parser's indices.
 *
 * Format facts and tables were cross-checked against the reference implementation
 * (the C library behind Python's `inflate64` package, which also generated the
 * test fixtures) and its documentation:
 *   - https://github.com/miurahr/inflate64 — src/lib/inflate.c (state machine,
 *     error strings), src/lib/inflate_tree.c (table builder, lbase/lext/dbase/dext),
 *     src/lib/static_tables.c + inflate_fixed9.h (fixed tables), src/lib/deflate.c
 *     (its Deflater — note: it only ever emits distance-1 matches);
 *   - https://inflate64.readthedocs.io/en/stable/technote.html — the length and
 *     distance tables. Two of its tables contradict its own reference C code:
 *     its length table says code 285 covers "259-65536", but the C code has
 *     `lbase[28] = 3`, `lext[28] = 144` (base 3 + 16 extra bits = 3..65538);
 *     and its distance table merges distances 3/4 into code 2 with one extra
 *     bit, while the C code (`dext`), zlib and fflate all give codes 0-3 zero
 *     extra bits (distances 1, 2, 3, 4 individually). The C code is what this
 *     decoder implements; the fixtures verify against the reference Inflater.
 *   - https://github.com/madler/unzip/blob/master/inflate.c — the three differences.
 */

/** Window size: Deflate64 doubles Deflate's 32 KiB. */
const WSIZE = 65536;
const WMASK = WSIZE - 1;

/** Longest possible match: length code 285 with all 16 extra bits set. */
const MAX_MATCH = 65538;

/** Output staging: emitted in pieces of at most ~1 MiB. */
const OUT_CAP = 1 << 20;

/** Table-building constants, from the reference implementation (zlib-derived). */
const ENOUGH_LENS = 852;
const ENOUGH_DISTS = 594;
const T_CODES = 0;
const T_LENS = 1;
const T_DISTS = 2;

/** 2**n, precomputed; used for bit masks and (via the table of shifts) reads. */
const POW2: number[] = [];
for (let n = 0; n <= 40; n += 1) POW2[n] = 2 ** n;

/**
 * Length code bases/extras for codes 257..285 (index = code - 257). Deflate64
 * changes only the last entry: code 285 is base 3 with 16 extra bits. Codes
 * 286/287 are invalid and carry the reference implementation's marker ops.
 */
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17,
  19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115,
  131, 163, 195, 227, 3,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1,
  2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4,
  5, 5, 5, 5, 16,
];

/** Distance code bases/extras for codes 0..31; 30 and 31 are Deflate64's.
 *  Codes 0-3 take no extra bits (distances 1, 2, 3, 4 individually), matching
 *  zlib's dbase/dext, fflate's fdeb and the reference implementation. */
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49,
  65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
  2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
  32769, 49153,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5,
  6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12,
  13, 13, 14, 14,
];

/** The dynamic-header permutation of the 19 code-length codes (RFC 1951 §3.2.7). */
const ORDER19 = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/**
 * A Huffman table entry, packed into one uint32: `(op << 24) | (bits << 16) | val`.
 *
 * op: 0 = literal (val = symbol); 1..15 = link to a sub-table (bits = root width
 * already consumed, val = entry offset of the sub-table); 64 = invalid code;
 * 96 (= 32|64) = end of block; 128+extra = length/distance (val = base; the
 * reference implementation marks codes 286/287 with ops 77/202, which also hit
 * the `op & 64` invalid marker). bits = the code bits in this entry; val = symbol,
 * base, or sub-table offset.
 */
type Table = Uint32Array;

interface BuiltTable {
  tab: Table;
  root: number;
}

/** Scratch shared by every buildTable call (single-threaded, build-time only). */
const scratchSorted = new Uint16Array(288);
const scratchCount = new Int32Array(16);
const scratchOffs = new Int32Array(16);

/**
 * Build a canonical Huffman decoding table from code lengths — a port of the
 * reference implementation's `inflate_table9` (zlib's inftrees.c), including its
 * 9/6/7-bit root tables with on-demand sub-tables, its over-subscription and
 * incompleteness rules, and its invalid-code markers. Returns the root width, or
 * -1 when the lengths do not form a usable code.
 */
function buildTable(
  type: number,
  lens: Uint8Array,
  offset: number,
  codes: number,
  tab: Table,
  rootIn: number,
): number {
  const count = scratchCount;
  const offs = scratchOffs;
  const sorted = scratchSorted;
  for (let i = 0; i <= 15; i += 1) count[i] = 0;
  for (let sym = 0; sym < codes; sym += 1) count[lens[offset + sym]] += 1;

  let root = rootIn;
  let max = 15;
  for (; max >= 1; max -= 1) if (count[max] !== 0) break;
  if (root > max) root = max;
  if (max === 0) return -1; // no codes at all
  let min = 1;
  for (; min <= 15; min += 1) if (count[min] !== 0) break;
  if (root < min) root = min;

  // Check for an over-subscribed or incomplete set of lengths.
  let left = 1;
  for (let len = 1; len <= 15; len += 1) {
    left = (left << 1) - count[len];
    if (left < 0) return -1; // over-subscribed
  }
  if (left > 0 && (type === T_CODES || max !== 1)) return -1; // incomplete set

  // Sort symbols by length, symbol order within each length.
  offs[1] = 0;
  for (let len = 1; len < 15; len += 1) offs[len + 1] = offs[len] + count[len];
  for (let sym = 0; sym < codes; sym += 1) {
    const l = lens[offset + sym];
    if (l !== 0) sorted[offs[l]++] = sym;
  }

  const end = type === T_CODES ? 19 : type === T_LENS ? 256 : -1;
  let huff = 0;
  let sym2 = 0;
  let len2 = min;
  let drop = 0;
  let low = -1;
  let used = 1 << root;
  const mask = used - 1;
  let next = 0; // index of the current table's base within tab
  let curr = root;

  for (;;) {
    const s = sorted[sym2];
    let op: number;
    let val: number;
    if (s < end) {
      op = 0;
      val = s;
    } else if (s > end) {
      if (type === T_LENS) {
        if (s >= 286) {
          op = s === 286 ? 77 : 202; // invalid markers, as in the reference tables
          val = 0;
        } else {
          op = 128 + LENGTH_EXTRA[s - 257];
          val = LENGTH_BASE[s - 257];
        }
      } else {
        op = 128 + DIST_EXTRA[s];
        val = DIST_BASE[s];
      }
    } else {
      op = 96; // end of block (symbol 256)
      val = 0;
    }
    const entry = (op << 24) | ((len2 - drop) << 16) | val;

    // Replicate for all indices whose low len bits equal huff.
    const incr = 1 << (len2 - drop);
    let fill = 1 << curr;
    do {
      fill -= incr;
      tab[next + (huff >> drop) + fill] = entry;
    } while (fill !== 0);

    // Backwards-increment the len-bit code huff.
    let incr2 = 1 << (len2 - 1);
    const h = huff;
    while (h & incr2) incr2 >>= 1;
    huff = incr2 !== 0 ? (h & (incr2 - 1)) + incr2 : 0;

    sym2 += 1;
    if (--count[len2] === 0) {
      if (len2 === max) break;
      len2 = lens[offset + sorted[sym2]];
    }

    // Create a new sub-table when the code outgrows the root.
    if (len2 > root && (huff & mask) !== low) {
      if (drop === 0) drop = root;
      next += 1 << curr;
      curr = len2 - drop;
      left = 1 << curr;
      while (curr + drop < max) {
        left -= count[curr + drop];
        if (left <= 0) break;
        curr += 1;
        left <<= 1;
      }
      used += 1 << curr;
      if ((type === T_LENS && used >= ENOUGH_LENS) || (type === T_DISTS && used >= ENOUGH_DISTS)) {
        return -1;
      }
      low = huff & mask;
      tab[low] = (curr << 24) | (root << 16) | next;
    }
  }

  // Fill the rest of the table for incomplete codes with invalid markers.
  let ebits = len2 - drop;
  let h2 = huff;
  while (h2 !== 0) {
    if (drop !== 0 && (h2 & mask) !== low) {
      drop = 0;
      len2 = root;
      next = 0;
      ebits = root;
    }
    tab[next + (h2 >> drop)] = (64 << 24) | (ebits << 16);
    let incr2 = 1 << (len2 - 1);
    while (h2 & incr2) incr2 >>= 1;
    h2 = incr2 !== 0 ? (h2 & (incr2 - 1)) + incr2 : 0;
  }
  return root;
}

/** The fixed-Huffman tables (BTYPE=01): same lit/len as Deflate, all 32 distance codes. */
const FIXED_LEN: BuiltTable = (() => {
  const lens = new Uint8Array(288);
  for (let i = 0; i < 144; i += 1) lens[i] = 8;
  for (let i = 144; i < 256; i += 1) lens[i] = 9;
  for (let i = 256; i < 280; i += 1) lens[i] = 7;
  for (let i = 280; i < 288; i += 1) lens[i] = 8;
  const tab = new Uint32Array(ENOUGH_LENS);
  const root = buildTable(T_LENS, lens, 0, 288, tab, 9);
  return { tab, root };
})();

const FIXED_DIST: BuiltTable = (() => {
  const lens = new Uint8Array(32).fill(5);
  const tab = new Uint32Array(ENOUGH_DISTS);
  const root = buildTable(T_DISTS, lens, 0, 32, tab, 5);
  return { tab, root };
})();

// Block-parser states.
const M_TYPE = 0;
const M_STORED_HDR = 1;
const M_STORED_NLEN = 2;
const M_STORED_BODY = 3;
const M_DYN_HDR = 4;
const M_DYN_CODELENS = 5;
const M_DYN_SYM = 6;
const M_DYN_REPEAT = 7;
const M_DATA = 8;
const M_DONE = 9;

/** Sub-states of the data loop: fresh symbol, length extra bits, distance
 *  symbol, distance extra bits. Each is a resume point: starving inside one
 *  re-enters that same state with the accumulator and pending values intact. */
const S_FRESH = 0;
const S_LEN_EXTRA = 1;
const S_DIST = 2;
const S_DIST_EXTRA = 3;

/**
 * A streaming Deflate64 (zip method 9) decoder.
 *
 * Usage mirrors fflate's `Inflate`:
 *
 * ```ts
 * const inf = new Inflate64((chunk, final) => sink.push(chunk));
 * inf.push(firstChunk);
 * inf.push(lastChunk, true); // final: a truncated stream throws here
 * ```
 *
 * `push` consumes the chunk fully (it is not retained); output reaches `ondata`
 * synchronously, in pieces of at most ~1 MiB, the last one carrying `final = true`
 * (an empty piece when the stream ended exactly at a flush boundary). Bytes pushed
 * after the final block are ignored. On corrupt input a clear `Error` is thrown;
 * the instance is then spent.
 */
export class Inflate64 {
  private readonly ondata: (chunk: Uint8Array, final: boolean) => void;

  // --- bit reader over the current input chunk ---
  private inBuf: Uint8Array = new Uint8Array(0);
  private inPos = 0;
  /** Unconsumed input bits, LSB-first; bits above `accBits` are always zero. */
  private acc = 0;
  private accBits = 0;

  // --- 64 KiB sliding window and output staging ---
  private readonly window = new Uint8Array(WSIZE);
  private winPos = 0;
  private totalOut = 0;
  private readonly outBuf = new Uint8Array(OUT_CAP);
  private outPos = 0;

  // --- block parser state (all resumable across pushes) ---
  private mode = M_TYPE;
  private blockFinal = false;
  private starved = false;
  private storedLeft = 0;

  private hlit = 0;
  private hdist = 0;
  private hclen = 0;
  private readonly dynLens = new Uint8Array(320);
  private dynIdx = 0;
  private croot = 7;
  private dynSymIdx = 0;
  private pendingVal = 0;

  private readonly codesTab: Table = new Uint32Array(256);
  private readonly lensTab: Table = FIXED_LEN.tab.slice();
  private readonly distTab: Table = FIXED_DIST.tab.slice();
  private lbits = FIXED_LEN.root;
  private dbits = FIXED_DIST.root;

  // --- data-loop sub-state ---
  private dataSub = S_FRESH;
  private pendingLenBase = 0;
  private pendingLenExtra = 0;
  private pendingDistBase = 0;
  private pendingDistExtra = 0;

  constructor(ondata: (chunk: Uint8Array, final: boolean) => void) {
    this.ondata = ondata;
  }

  /**
   * Feed the next chunk of the compressed stream. Chunks may split the stream at
   * any byte; pass `final = true` with the last chunk — a stream that ends before
   * its final block is complete then throws "stream ended early".
   */
  push(chunk: Uint8Array, final = false): void {
    if (this.mode === M_DONE) return; // trailing bytes after the final block: ignored
    this.inBuf = chunk;
    this.inPos = 0;
    this.starved = false;
    this.run();
    if (this.starved && final) {
      this.fail('stream ended early');
    }
  }

  private fail(msg: string): never {
    throw new Error(`inflate64: ${msg}`);
  }

  /**
   * Pull one input byte into the accumulator; false when the input is exhausted.
   * The accumulator never exceeds 2**31 - 1: every pull site pulls only while
   * `accBits` is below a need of at most 24 bits (root 9 + sub-table 15), so the
   * shift here is at most 23 and the sum stays inside int32 — the whole decoder
   * runs on int32 bit operations, no floating-point division.
   */
  private pullByte(): boolean {
    if (this.inPos >= this.inBuf.length) return false;
    this.acc += this.inBuf[this.inPos] << this.accBits;
    this.inPos += 1;
    this.accBits += 8;
    return true;
  }

  /** Ensure at least `n` accumulator bits are available. */
  private pull(n: number): boolean {
    while (this.accBits < n) {
      if (!this.pullByte()) return false;
    }
    return true;
  }

  private readBits(n: number): number {
    const v = this.acc & (POW2[n] - 1);
    this.acc >>>= n;
    this.accBits -= n;
    return v;
  }

  private flushOut(isFinal: boolean): void {
    this.ondata(this.outBuf.slice(0, this.outPos), isFinal);
    this.outPos = 0;
  }

  /** The state machine: run until starved, done, or an error is thrown. */
  private run(): void {
    while (!this.starved && this.mode !== M_DONE) {
      switch (this.mode) {
        case M_TYPE: this.stepType(); break;
        case M_STORED_HDR: this.stepStoredHdr(); break;
        case M_STORED_NLEN: this.stepStoredNlen(); break;
        case M_STORED_BODY: this.stepStoredBody(); break;
        case M_DYN_HDR: this.stepDynHdr(); break;
        case M_DYN_CODELENS: this.stepDynCodelens(); break;
        case M_DYN_SYM: this.stepDynSym(); break;
        case M_DYN_REPEAT: this.stepDynRepeat(); break;
        case M_DATA: this.stepData(); break;
        default: break;
      }
    }
  }

  private stepType(): void {
    if (!this.pull(3)) {
      this.starved = true;
      return;
    }
    this.blockFinal = this.readBits(1) === 1;
    const type = this.readBits(2);
    switch (type) {
      case 0:
        this.mode = M_STORED_HDR;
        break;
      case 1:
        // Restore the fixed tables (a dynamic block earlier in the stream may
        // have overwritten the per-instance copies).
        this.lensTab.set(FIXED_LEN.tab);
        this.lbits = FIXED_LEN.root;
        this.distTab.set(FIXED_DIST.tab);
        this.dbits = FIXED_DIST.root;
        this.dataSub = S_FRESH;
        this.mode = M_DATA;
        break;
      case 2:
        this.mode = M_DYN_HDR;
        break;
      default:
        this.fail('invalid block type');
    }
  }

  private stepStoredHdr(): void {
    // Discard the remainder of the current byte to reach the next byte boundary.
    // Idempotent: after the first pass accBits stays a multiple of 8 (pulls add
    // 8, the LEN read consumes 16), so re-entry after a starvation skips nothing.
    const skip = this.accBits & 7;
    if (skip !== 0) {
      this.acc >>>= skip;
      this.accBits -= skip;
    }
    if (!this.pull(16)) {
      this.starved = true;
      return;
    }
    this.storedLeft = this.acc & 0xffff;
    this.acc >>>= 16;
    this.accBits -= 16;
    this.mode = M_STORED_NLEN;
  }

  private stepStoredNlen(): void {
    if (!this.pull(16)) {
      this.starved = true;
      return;
    }
    const nlen = this.acc & 0xffff;
    this.acc >>>= 16;
    this.accBits -= 16;
    if (this.storedLeft !== (nlen ^ 0xffff)) {
      this.fail('invalid stored block lengths');
    }
    this.mode = M_STORED_BODY;
  }

  private stepStoredBody(): void {
    while (this.storedLeft > 0) {
      if (this.inPos >= this.inBuf.length) {
        this.starved = true;
        return;
      }
      const n = Math.min(this.storedLeft, this.inBuf.length - this.inPos);
      if (this.outPos + n > OUT_CAP) {
        this.flushOut(false); // n <= 65535 < OUT_CAP: one flush always makes room
      }
      this.outBuf.set(this.inBuf.subarray(this.inPos, this.inPos + n), this.outPos);
      this.windowAppend(this.inPos, n);
      this.inPos += n;
      this.storedLeft -= n;
      this.outPos += n;
      this.totalOut += n;
      this.winPos = (this.winPos + n) & WMASK;
    }
    // As the reference does (state->last -> DONE): a final stored block ends the
    // stream here; there is no further block header to read.
    if (this.blockFinal) {
      this.flushOut(true);
      this.mode = M_DONE;
    } else {
      this.mode = M_TYPE;
    }
  }

  /** Copy `n` bytes of the current input chunk (from `sp`) into the window. */
  private windowAppend(sp: number, n: number): void {
    let remaining = n;
    let src = sp;
    let dp = this.winPos;
    const buf = this.inBuf;
    while (remaining > 0) {
      const k = Math.min(remaining, WSIZE - dp);
      this.window.set(buf.subarray(src, src + k), dp);
      src += k;
      dp += k;
      if (dp >= WSIZE) dp -= WSIZE;
      remaining -= k;
    }
  }

  private stepDynHdr(): void {
    if (!this.pull(14)) {
      this.starved = true;
      return;
    }
    const hlit = (this.acc & 31) + 257;
    const hdist = ((this.acc >>> 5) & 31) + 1;
    const hclen = ((this.acc >>> 10) & 15) + 4;
    this.acc >>>= 14;
    this.accBits -= 14;
    if (hlit > 288 || hdist > 32) {
      this.fail('too many length symbols');
    }
    this.hlit = hlit;
    this.hdist = hdist;
    this.hclen = hclen;
    this.dynIdx = 0;
    this.mode = M_DYN_CODELENS;
  }

  private stepDynCodelens(): void {
    while (this.dynIdx < 19) {
      if (this.dynIdx >= this.hclen) {
        this.dynLens[ORDER19[this.dynIdx]] = 0;
      } else {
        if (!this.pull(3)) {
          this.starved = true;
          return;
        }
        this.dynLens[ORDER19[this.dynIdx]] = this.readBits(3);
      }
      this.dynIdx += 1;
    }
    const root = buildTable(T_CODES, this.dynLens, 0, 19, this.codesTab, 7);
    if (root < 0) {
      this.fail('invalid code lengths set');
    }
    this.croot = root;
    this.dynSymIdx = 0;
    this.mode = M_DYN_SYM;
  }

  private stepDynSym(): void {
    const target = this.hlit + this.hdist;
    for (;;) {
      if (this.dynSymIdx >= target) {
        this.stepDynDone();
        return;
      }
      // Peek one code-length symbol. The root read may run past the accumulated
      // bits — those read as zeros, which only short codes ever extend into —
      // and validity is checked against the entry's real bit count.
      let e = this.codesTab[this.acc & (POW2[this.croot] - 1)];
      let eb = (e >>> 16) & 0xff;
      while (eb > this.accBits) {
        if (!this.pullByte()) {
          this.starved = true;
          return;
        }
        e = this.codesTab[this.acc & (POW2[this.croot] - 1)];
        eb = (e >>> 16) & 0xff;
      }
      const val = e & 0xffff;
      this.acc >>>= eb;
      this.accBits -= eb;
      if (val < 16) {
        this.dynLens[this.dynSymIdx] = val;
        this.dynSymIdx += 1;
        continue;
      }
      this.pendingVal = val;
      this.mode = M_DYN_REPEAT;
      return;
    }
  }

  private stepDynRepeat(): void {
    const extra = this.pendingVal === 16 ? 2 : this.pendingVal === 17 ? 3 : 7;
    while (this.accBits < extra) {
      if (!this.pullByte()) {
        this.starved = true;
        return;
      }
    }
    const ex = this.readBits(extra);
    const target = this.hlit + this.hdist;
    let len = 0;
    let copy: number;
    if (this.pendingVal === 16) {
      if (this.dynSymIdx === 0) {
        this.fail('invalid bit length repeat');
      }
      len = this.dynLens[this.dynSymIdx - 1];
      copy = 3 + ex;
    } else if (this.pendingVal === 17) {
      copy = 3 + ex;
    } else {
      copy = 11 + ex;
    }
    if (this.dynSymIdx + copy > target) {
      this.fail('invalid bit length repeat');
    }
    for (let i = 0; i < copy; i += 1) {
      this.dynLens[this.dynSymIdx] = len;
      this.dynSymIdx += 1;
    }
    this.mode = M_DYN_SYM;
  }

  private stepDynDone(): void {
    if (this.dynLens[256] === 0) {
      this.fail('invalid code -- missing end-of-block');
    }
    const lroot = buildTable(T_LENS, this.dynLens, 0, this.hlit, this.lensTab, 9);
    if (lroot < 0) {
      this.fail('invalid literal/lengths set');
    }
    const droot = buildTable(T_DISTS, this.dynLens, this.hlit, this.hdist, this.distTab, 6);
    if (droot < 0) {
      this.fail('invalid distances set');
    }
    this.lbits = lroot;
    this.dbits = droot;
    this.dataSub = S_FRESH;
    this.mode = M_DATA;
  }

  /**
   * The hot loop: decode symbols until the block ends or the input starves.
   * Everything per-symbol lives in locals; fields are synced at exit points.
   * A starved pull simply returns — the accumulator and the table state are the
   * whole resume state, and the next push re-walks the same path with more bits.
   */
  private stepData(): void {
    const window = this.window;
    const outBuf = this.outBuf;
    const lensTab = this.lensTab;
    const distTab = this.distTab;
    const lbits = this.lbits;
    const dbits = this.dbits;
    const lmask = POW2[lbits] - 1;
    const dmask = POW2[dbits] - 1;
    let outPos = this.outPos;
    let winPos = this.winPos;
    let totalOut = this.totalOut;
    let acc = this.acc;
    let accBits = this.accBits;
    const inBuf = this.inBuf;
    let inPos = this.inPos;
    let sub = this.dataSub;
    let lenBase = this.pendingLenBase;
    let lenExtra = this.pendingLenExtra;
    let distBase = this.pendingDistBase;
    let distExtra = this.pendingDistExtra;

    const sync = (): void => {
      this.outPos = outPos;
      this.winPos = winPos;
      this.totalOut = totalOut;
      this.acc = acc;
      this.accBits = accBits;
      this.inPos = inPos;
      this.dataSub = sub;
      this.pendingLenBase = lenBase;
      this.pendingLenExtra = lenExtra;
      this.pendingDistBase = distBase;
      this.pendingDistExtra = distExtra;
    };

    for (;;) {
      if (sub === S_FRESH) {
        // Room for the longest possible match before any symbol writes.
        if (outPos + MAX_MATCH > OUT_CAP) {
          sync();
          this.flushOut(false);
          outPos = this.outPos;
        }
        // --- literal/length symbol ---
        // Pull until the root entry at the current index is fully determined
        // (re-reading after every byte, as the reference does); phantom zero
        // bits past the input end only ever extend short codes.
        let e = lensTab[acc & lmask];
        let eb = (e >>> 16) & 0xff;
        while (eb > accBits) {
          if (inPos >= inBuf.length) {
            sync();
            this.starved = true;
            return;
          }
          acc += inBuf[inPos] << accBits;
          inPos += 1;
          accBits += 8;
          e = lensTab[acc & lmask];
          eb = (e >>> 16) & 0xff;
        }
        let op = e >>> 24;
        let val = e & 0xffff;
        if (op !== 0 && (op & 0xf0) === 0) {
          // Sub-table link: op = its index bits, val = sub-table offset.
          const curr = op;
          const smask = POW2[curr] - 1;
          let idx = val + ((acc >>> lbits) & smask);
          for (;;) {
            const e2 = lensTab[idx];
            const b2 = (e2 >>> 16) & 0xff;
            if (lbits + b2 <= accBits) {
              op = e2 >>> 24;
              eb = b2;
              val = e2 & 0xffff;
              break;
            }
            if (inPos >= inBuf.length) {
              sync();
              this.starved = true;
              return;
            }
            acc += inBuf[inPos] << accBits;
            inPos += 1;
            accBits += 8;
            idx = val + ((acc >>> lbits) & smask);
          }
          acc >>>= lbits;
          accBits -= lbits;
        }
        acc >>>= eb;
        accBits -= eb;
        if (op === 0) {
          // Literal.
          outBuf[outPos] = val;
          outPos += 1;
          window[winPos] = val;
          winPos = (winPos + 1) & WMASK;
          totalOut += 1;
          continue;
        }
        if (op & 32) {
          // End of block.
          sync();
          if (this.blockFinal) {
            this.flushOut(true);
            this.mode = M_DONE;
          } else {
            this.mode = M_TYPE;
          }
          return;
        }
        if (op & 64) {
          this.fail('invalid literal/length code');
        }
        lenBase = val;
        lenExtra = op & 31;
        sub = S_LEN_EXTRA;
      }
      if (sub === S_LEN_EXTRA) {
        while (accBits < lenExtra) {
          if (inPos >= inBuf.length) {
            sync();
            this.starved = true;
            return;
          }
          acc += inBuf[inPos] << accBits;
          inPos += 1;
          accBits += 8;
        }
        const ex = acc & (POW2[lenExtra] - 1);
        acc >>>= lenExtra;
        accBits -= lenExtra;
        // Fold the length's extra bits into the base: lenBase is now the full
        // match length. (Re-entering S_LEN_EXTRA after a starvation re-reads the
        // extra bits from the untouched base, so no double-add is possible.)
        lenBase += ex;
        sub = S_DIST;
      }
      if (sub === S_DIST) {
        // --- distance symbol ---
        let e = distTab[acc & dmask];
        let eb = (e >>> 16) & 0xff;
        while (eb > accBits) {
          if (inPos >= inBuf.length) {
            sync();
            this.starved = true;
            return;
          }
          acc += inBuf[inPos] << accBits;
          inPos += 1;
          accBits += 8;
          e = distTab[acc & dmask];
          eb = (e >>> 16) & 0xff;
        }
        let op = e >>> 24;
        let val = e & 0xffff;
        if ((op & 0xf0) === 0) {
          const curr = op;
          const smask = POW2[curr] - 1;
          let idx = val + ((acc >>> dbits) & smask);
          for (;;) {
            const e2 = distTab[idx];
            const b2 = (e2 >>> 16) & 0xff;
            if (dbits + b2 <= accBits) {
              op = e2 >>> 24;
              eb = b2;
              val = e2 & 0xffff;
              break;
            }
            if (inPos >= inBuf.length) {
              sync();
              this.starved = true;
              return;
            }
            acc += inBuf[inPos] << accBits;
            inPos += 1;
            accBits += 8;
            idx = val + ((acc >>> dbits) & smask);
          }
          acc >>>= dbits;
          accBits -= dbits;
        }
        acc >>>= eb;
        accBits -= eb;
        if (op & 64) {
          this.fail('invalid distance code');
        }
        distBase = val;
        distExtra = op & 31;
        sub = S_DIST_EXTRA;
      }
      if (sub === S_DIST_EXTRA) {
        while (accBits < distExtra) {
          if (inPos >= inBuf.length) {
            sync();
            this.starved = true;
            return;
          }
          acc += inBuf[inPos] << accBits;
          inPos += 1;
          accBits += 8;
        }
        const ex = acc & (POW2[distExtra] - 1);
        acc >>>= distExtra;
        accBits -= distExtra;
        const dist = distBase + ex;
        if (dist > totalOut) {
          this.fail('invalid distance too far back');
        }
        sync();
        this.copyMatch(dist, lenBase);
        outPos = this.outPos;
        winPos = this.winPos;
        totalOut = this.totalOut;
        sub = S_FRESH;
      }
    }
  }

  /**
   * Copy one match: `len` bytes from `dist` back. The window is updated first
   * (the source of truth, including the pattern repetition of overlapping
   * matches); the output is then a circular copy of the last `len` window bytes,
   * which is correct for every overlap case. Distance-1 runs — the shape the
   * 4.29 GB windows98.img is mostly made of — take memset paths.
   */
  private copyMatch(dist: number, len: number): void {
    const window = this.window;
    const wp = this.winPos;
    if (dist === 1) {
      const b = window[(wp - 1) & WMASK];
      if (len >= WSIZE) {
        window.fill(b); // every byte of the window is rewritten with b
      } else {
        const n1 = WSIZE - wp;
        if (len <= n1) {
          window.fill(b, wp, wp + len);
        } else {
          window.fill(b, wp, WSIZE);
          window.fill(b, 0, len - n1);
        }
      }
      this.outBuf.fill(b, this.outPos, this.outPos + len);
    } else {
      if (dist >= len) {
        // No overlap: segment copies (copyWithin is memmove-safe regardless).
        let sp = (wp - dist) & WMASK;
        let dp = wp;
        let remaining = len;
        while (remaining > 0) {
          const k = Math.min(remaining, WSIZE - dp, WSIZE - sp);
          window.copyWithin(dp, sp, sp + k);
          sp += k;
          if (sp >= WSIZE) sp -= WSIZE;
          dp += k;
          if (dp >= WSIZE) dp -= WSIZE;
          remaining -= k;
        }
      } else {
        // Overlapping circular copy: byte-by-byte, each read precedes its write
        // (for i >= dist the source byte was written earlier in this match).
        for (let i = 0; i < len; i += 1) {
          window[(wp + i) & WMASK] = window[(wp - dist + i) & WMASK];
        }
      }
      // Output = the last len bytes of the updated window, circularly.
      let remaining = len;
      let sp = wp;
      let dp = this.outPos;
      while (remaining > 0) {
        const k = Math.min(remaining, WSIZE - sp);
        this.outBuf.set(window.subarray(sp, sp + k), dp);
        sp += k;
        if (sp >= WSIZE) sp -= WSIZE;
        dp += k;
        remaining -= k;
      }
    }
    this.winPos = (wp + len) & WMASK;
    this.outPos += len;
    this.totalOut += len;
  }
}