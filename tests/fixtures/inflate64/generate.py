#!/usr/bin/env python3
"""Generate the Deflate64 (zip method 9) fixtures for tests/unit/inflate64.test.ts.

Run once from the repo root:

    uv run -q --no-project --with inflate64 python -I tests/fixtures/inflate64/generate.py

Fixtures land beside this script with a manifest.json (sha256 + length of the
decoded output for every fixture).

Why two generators:
  * Python's `inflate64` package (miurahr/inflate64) provides `Deflater` and the
    reference `Inflater`. Its Deflater, however, only ever emits distance-1
    matches (its hash-chain search finds nothing else — verified empirically:
    repeated content at any distance > 1 is stored as literals, e.g. "abc"*20000
    compresses to pure literals). So the Deflater covers stored blocks, fixed and
    dynamic literal blocks, and length code 285 with large extra bits (long
    zero runs), but NOT matches at distances > 32 KiB / distance codes 30 and 31.
  * Those cases are covered by `far_dist.d64` and `code286.d64`, hand-built here
    bit by bit and then VERIFIED with the reference `Inflater` (far_dist decodes
    to exactly the expected bytes; code286 is rejected), so both fixtures are
    proven against the reference implementation itself.
"""
import hashlib
import json
import os
import random

from inflate64 import Deflater, Inflater

HERE = os.path.dirname(os.path.abspath(__file__))


def ref_inflate(data: bytes) -> bytes:
    return Inflater().inflate(data)


def ref_deflate(data: bytes) -> bytes:
    d = Deflater()
    return d.deflate(data) + d.flush()


# ---------------------------------------------------------------------------
# bit writer for the hand-built streams (deflate: LSB-first bytes, MSB-first
# Huffman codes, LSB-first extra bits)
# ---------------------------------------------------------------------------
class BitWriter:
    def __init__(self):
        self.out = bytearray()
        self.acc = 0
        self.nbits = 0

    def bits(self, value: int, n: int):
        """Emit n bits of value, least-significant bit first."""
        self.acc |= (value & ((1 << n) - 1)) << self.nbits
        self.nbits += n
        while self.nbits >= 8:
            self.out.append(self.acc & 0xFF)
            self.acc >>= 8
            self.nbits -= 8

    def code(self, value: int, n: int):
        """Emit an n-bit Huffman code, most-significant bit first."""
        for i in range(n - 1, -1, -1):
            self.bits((value >> i) & 1, 1)

    def finish(self) -> bytes:
        if self.nbits > 0:
            self.out.append(self.acc & 0xFF)
            self.acc = 0
            self.nbits = 0
        return bytes(self.out)


# ---------------------------------------------------------------------------
# Deflate64 tables (same as src/runtime/inflate64.ts)
# ---------------------------------------------------------------------------
LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
               35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 3]
LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3,
                4, 4, 4, 4, 5, 5, 5, 5, 16]
DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257,
             385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289,
             16385, 24577, 32769, 49153]
DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9,
              10, 10, 11, 11, 12, 12, 13, 13, 14, 14]
ORDER19 = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

# Fixed-Huffman lit/len lengths (RFC 1951 §3.2.6)
FIXED_LENS = [0] * 288
for i in range(0, 144):
    FIXED_LENS[i] = 8
for i in range(144, 256):
    FIXED_LENS[i] = 9
for i in range(256, 280):
    FIXED_LENS[i] = 7
for i in range(280, 288):
    FIXED_LENS[i] = 8


def fixed_canonical_codes(lens):
    """Canonical (code, length) per symbol — the RFC 1951 §3.2.2 assignment."""
    max_bits = max(lens)
    count = [0] * (max_bits + 1)
    for l in lens:
        if l:
            count[l] += 1
    code = 0
    next_code = [0] * (max_bits + 2)
    for bits in range(1, max_bits + 1):
        code = (code + count[bits - 1]) << 1
        next_code[bits] = code
    codes = {}
    for sym, l in enumerate(lens):
        if l:
            codes[sym] = (next_code[l], l)
            next_code[l] += 1
    return codes


FIXED = fixed_canonical_codes(FIXED_LENS)


def emit_litlen(w: BitWriter, sym: int):
    code, length = FIXED[sym]
    w.code(code, length)


def emit_length(w: BitWriter, length: int):
    """Emit a match length with the Deflate64 length table (code 285 = 3+16 extra)."""
    if 3 <= length <= 258:
        for sym in range(257, 285):
            base = LENGTH_BASE[sym - 257]
            extra = LENGTH_EXTRA[sym - 257]
            top = base + (1 << extra) - 1
            if base <= length <= top:
                emit_litlen(w, sym)
                if extra:
                    w.bits(length - base, extra)
                return
        raise ValueError(f"length {length} not encodable with codes 257..284")
    # code 285: base 3, 16 extra bits (Deflate64)
    emit_litlen(w, 285)
    w.bits(length - 3, 16)


def emit_distance(w: BitWriter, dist: int):
    """Emit a distance with the Deflate64 distance table (codes 30/31 extended)."""
    for sym in range(32):
        lo = DIST_BASE[sym]
        extra = DIST_EXTRA[sym]
        hi = lo + (1 << extra) - 1 if extra else lo
        if lo <= dist <= hi:
            w.code(sym, 5)  # distance codes are 5 bits in the fixed table
            if extra:
                w.bits(dist - lo, extra)
            return
    raise ValueError(f"distance {dist} not encodable")


def build_far_dist() -> bytes:
    """
    Hand-built fixed-Huffman stream exercising what the reference Deflater
    cannot produce: matches at distances > 32 KiB via distance codes 30 and 31,
    on top of length code 285 with large extra bits and distance-1 runs.

    Output (all zeros, 50200 bytes):
      3 zero literals, d=1 match of 39997        -> 40000 zeros
      match at distance 40000 (code 30), len 300 -> 40300 zeros
      d=1 match of 9700                          -> 50000 zeros
      match at distance 50000 (code 31), len 200 -> 50200 zeros
      EOB
    """
    w = BitWriter()
    w.bits(1, 1)   # BFINAL
    w.bits(1, 2)   # BTYPE = 01 (fixed)
    for _ in range(3):
        emit_litlen(w, 0)          # literal 0x00
    emit_length(w, 39997)          # 39997 = 3 + 39994 (code 285, 16 extra bits)
    emit_distance(w, 1)            # distance code 0
    emit_length(w, 300)            # 300 = 3 + 297 (code 285)
    emit_distance(w, 40000)        # 40000 = 32769 + 7231 -> code 30, 14 extra bits
    emit_length(w, 9700)           # 9700 = 3 + 9697 (code 285)
    emit_distance(w, 1)
    emit_length(w, 200)            # 200 -> code 283 + 5 extra (standard table)
    emit_distance(w, 50000)        # 50000 = 49153 + 847 -> code 31, 14 extra bits
    emit_litlen(w, 256)            # EOB
    return w.finish()


def build_code286() -> bytes:
    """
    A dynamic block whose literal/length code assigns a real code to symbol 286
    — invalid in both Deflate and Deflate64 (codes 286/287 have no length or
    distance meaning). Corrupt-input fixture; the reference Inflater rejects it.

    Layout: HLIT field 30 (287 lit/len symbols 0..286), HDIST field 1 (2 distance
    symbols), HCLEN field 14 (18 code-length codes). The code-length code holds
    symbols 0, 1 and 18 (lengths 1, 2, 2 — a complete set): 0 -> 1-bit code 0,
    1 -> 2-bit code 10, 18 -> 2-bit code 11. Lit/len lengths: 256 zeros (two
    code-18 repeats: 138 + 118), 1 (symbol 256), 29 zeros (code 18), 1 (symbol
    286). Distance lengths: 1, 1 (complete 1-bit set). Block data: symbol 286's
    1-bit code (value 1) -> "invalid literal/length code".
    """
    w = BitWriter()
    w.bits(1, 1)   # BFINAL
    w.bits(2, 2)   # BTYPE = 10 (dynamic)
    w.bits(30, 5)  # HLIT field -> 287 lit/len symbols (0..286)
    w.bits(1, 5)   # HDIST field -> 2 distance symbols
    w.bits(14, 4)  # HCLEN field -> 18 code-length codes (ORDER19[0..17])
    # code-length lengths in ORDER19 order: symbol 0 (index 3) -> 1,
    # symbol 1 (index 17) -> 2, symbol 18 (index 2) -> 2, rest 0.
    cl = [0] * 19
    cl[0] = 1    # symbol 0
    cl[1] = 2    # symbol 1
    cl[18] = 2   # symbol 18
    for i in range(18):
        w.bits(cl[ORDER19[i]], 3)
    # code-length code (canonical): symbol 0 (1 bit) -> 0; symbol 1 (2 bits) -> 10;
    # symbol 18 (2 bits) -> 11.
    # lit/len lengths (287 values): 256 zeros, then 1 (256), 29 zeros, 1 (286)
    w.code(3, 2); w.bits(127, 7)   # code 18: 11 + 127 = 138 zeros
    w.code(3, 2); w.bits(107, 7)   # code 18: 11 + 107 = 118 zeros (256 total)
    w.code(2, 2)                   # code-length symbol 1: value 1 (symbol 256)
    w.code(3, 2); w.bits(18, 7)    # code 18: 11 + 18 = 29 zeros (257..285)
    w.code(2, 2)                   # code-length symbol 1: value 1 (symbol 286)
    # distance lengths (2 values): both 1 -> code-length symbol 1 (code 10)
    w.code(2, 2)
    w.code(2, 2)
    # block data: emit symbol 286 — lit/len table has two 1-bit codes:
    # symbol 256 -> 0, symbol 286 -> 1. Emit 1.
    w.code(1, 1)
    return w.finish()


def main():
    fixtures = {}

    # (d) empty stream — reference Deflater on empty input
    empty = ref_deflate(b"")
    assert ref_inflate(empty) == b""
    fixtures["empty"] = (empty, b"", "reference Deflater on b''; fixed-Huffman EOB block")

    # (b) long zero run: forces length code 285 with large extra bits (11 bytes!)
    zeros = bytes(70000)
    zc = ref_deflate(zeros)
    assert ref_inflate(zc) == zeros
    fixtures["zeros70k"] = (zc, zeros, "reference Deflater on 70000 zero bytes; length code 285 + 16 extra bits, distance-1 runs")

    # (c) incompressible random bytes: stored blocks
    rnd = random.Random(20261219)
    blob = bytes(rnd.randrange(256) for _ in range(30000))
    bc = ref_deflate(blob)
    assert ref_inflate(bc) == blob
    assert len(bc) > len(blob), "expected stored (incompressible) output"
    fixtures["random30k"] = (bc, blob, "reference Deflater on 30000 seeded-random bytes; stored blocks")

    # small dynamic-block text sample (literals only — the reference Deflater
    # emits no distance>1 matches, see module docstring)
    text = b"the quick brown fox jumps over the lazy dog. " * 20
    tc = ref_deflate(text)
    assert ref_inflate(tc) == text
    fixtures["text"] = (tc, text, "reference Deflater on repeated text; dynamic-Huffman block of literals")

    # (a) far distances: hand-built, verified with the reference Inflater
    far = build_far_dist()
    expected_far = bytes(50200)
    assert ref_inflate(far) == expected_far, "hand-built far-distance stream failed reference Inflater"
    fixtures["far_dist"] = (far, expected_far, "HAND-BUILT (reference Deflater cannot emit distance>1 matches): distance code 30 at 40000, code 31 at 50000, length code 285; verified with the reference Inflater")

    # corrupt-by-format stream: symbol 286 (invalid in Deflate64)
    bad = build_code286()
    try:
        ref_inflate(bad)
        raise SystemExit("code286 stream unexpectedly decoded — fixture generator bug")
    except Exception as exc:  # noqa: BLE001 — any reference error is fine
        print(f"code286 fixture rejected by reference Inflater: {type(exc).__name__}: {exc}")
    fixtures["code286"] = (bad, None, "HAND-BUILT dynamic block assigning a code to symbol 286 (invalid); the reference Inflater rejects it — corrupt-input fixture")

    manifest = {}
    for name, (comp, plain, note) in fixtures.items():
        path = os.path.join(HERE, f"{name}.d64")
        with open(path, "wb") as fh:
            fh.write(comp)
        entry = {
            "file": f"{name}.d64",
            "compressedBytes": len(comp),
            "note": note,
        }
        if plain is not None:
            entry["plainBytes"] = len(plain)
            entry["plainSha256"] = hashlib.sha256(plain).hexdigest()
            if len(plain) <= 4096:
                with open(os.path.join(HERE, f"{name}.bin"), "wb") as fh:
                    fh.write(plain)
                entry["plainFile"] = f"{name}.bin"
        else:
            entry["expectedError"] = True
        manifest[name] = entry

    with open(os.path.join(HERE, "manifest.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
        fh.write("\n")

    total = sum(
        os.path.getsize(os.path.join(HERE, f))
        for f in os.listdir(HERE)
        if f.endswith((".d64", ".bin", ".json"))
    )
    print(f"wrote {len(fixtures)} fixtures + manifest; total ~{total} bytes")


if __name__ == "__main__":
    main()