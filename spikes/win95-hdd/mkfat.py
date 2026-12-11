#!/usr/bin/env python3
"""mkfat.py — build one MBR + FAT16 hard-disk image out of an ISO 9660 disc.

  mkfat.py --iso DISC.iso --out DISK.img [--label DKMMMAHB]
           [--heads 16 --spt 63 --spc 64 --res 32 --rootents 512]
           [--margin 1.15] [--cyl N] [--check]

Why: DOSBox-X's `-t iso` imgmount only ever becomes an emulated MSCDEX letter in
the js-dos wasm build (docs/adr/0032), so the Windows guest never sees the disc.
An IDE *hard disk* does reach it. So: put the disc's files on a FAT16 volume and
attach it as the second hard disk.

Only the standard library. The ISO is read with a small ISO 9660 reader (same
record layout as src/runtime/iso9660.ts and the spike's iso.py, plus multi-extent
records) so no scratch copy of the 624 MB disc is needed; the FAT is written by
hand so the geometry is exactly the one imgmount is told about.

Layout: MBR at LBA 0 with one partition (type 0x06) starting at LBA 63 = head 1
sector 1 of cylinder 0, ending on a cylinder boundary; the partition is a FAT16
boot sector + 2 FATs + a fixed root directory + data.
"""
import argparse
import math
import struct
import sys
import time

BPS = 512
SECT = 2048


# ---------------------------------------------------------------- ISO reader
class Iso:
    def __init__(self, path):
        self.f = open(path, "rb")
        self.f.seek(16 * SECT)
        pvd = self.f.read(SECT)
        if pvd[0] != 1 or pvd[1:6] != b"CD001":
            raise SystemExit(f"not an ISO 9660 image: {pvd[:8]!r}")
        self.vol = pvd[40:72].decode("cp437").strip()
        self.root_lba = struct.unpack("<I", pvd[158:162])[0]
        self.root_size = struct.unpack("<I", pvd[166:170])[0]
        self.cache = {}
        self.groups = []

    def records(self, lba, size):
        key = (lba, size)
        if key in self.cache:
            return self.cache[key]
        if size > 4 << 20:
            raise SystemExit(f"implausible directory size {size} at LBA {lba}")
        self.f.seek(lba * SECT)
        buf = self.f.read(size)
        out = []
        i = 0
        while i < len(buf):
            ln = buf[i]
            if ln == 0:
                i = (i // SECT + 1) * SECT
                continue
            if i + ln > len(buf):
                break
            ext = struct.unpack("<I", buf[i + 2:i + 6])[0]
            sz = struct.unpack("<I", buf[i + 10:i + 14])[0]
            flags = buf[i + 25]
            nlen = buf[i + 32]
            name = buf[i + 33:i + 33 + nlen].decode("cp437", "replace")
            out.append({"lba": ext, "size": sz, "flags": flags, "name": name})
            i += ln
        # ECMA-130 allows several directory records for one file: "extension"
        # records (flag 0x04, and on this disc a trailing 0-byte twin) and true
        # multi-extent chains (flag 0x08). Group consecutive records by name and
        # resolve each group to one entry.
        groups = []
        for r in out:
            nm = r["name"].split(";")[0]
            if groups and groups[-1]["name"] == nm:
                groups[-1]["recs"].append(r)
                continue
            groups.append({"name": nm, "recs": [r]})
        keep = []
        for g in groups:
            multi = any(r["flags"] & 0x08 for r in g["recs"])
            nz = [r for r in g["recs"] if r["size"] > 0]
            if multi and len(nz) > 1:
                chosen = nz[0]
                extents = [(r["lba"], r["size"]) for r in nz]
                size = sum(r["size"] for r in nz)
            else:
                chosen = max(nz, key=lambda r: r["size"]) if nz else g["recs"][0]
                extents = [(chosen["lba"], chosen["size"])]
                size = chosen["size"]
            if len(g["recs"]) > 1:
                g["multi"] = (len(g["recs"]), multi, size)
                self.groups.append((g["multi"], g["name"], size,
                                    [((r["lba"], r["size"]), hex(r["flags"])) for r in g["recs"]]))
            keep.append({"name": g["name"], "flags": chosen["flags"],
                         "is_dir": bool(chosen["flags"] & 0x02), "size": size,
                         "extents": extents})
        keep = [r for r in keep
                if r["name"] not in ("\x00", "\x01", ".") and r["name"]]
        self.cache[key] = keep
        return keep

    def read(self, extents, nbytes):
        out = bytearray()
        left_all = nbytes
        for lba, sz in extents:
            want = min(sz, left_all)
            left_all -= want
            self.f.seek(lba * SECT)
            left = want
            while left:
                chunk = self.f.read(min(1 << 20, left))
                if not chunk:
                    raise SystemExit("short read in ISO")
                out += chunk
                left -= len(chunk)
        return bytes(out)

    def tree(self, lba, size, path=()):
        """-> dict dirpath(tuple) -> list of entries, plus flat file list."""
        dirs = {}
        files = []
        entries = self.records(lba, size)
        print(f"  dir /{'/'.join(path)} lba={lba} size={size} entries={len(entries)}",
              file=sys.stderr, flush=True)
        dirs[path] = entries
        for r in entries:
            p = path + (r["name"],)
            if r["is_dir"]:
                sub, subf = self.tree(r["extents"][0][0], r["size"], p)
                dirs.update(sub)
                files += subf
            else:
                files.append((p, r["extents"], r["size"]))
        return dirs, files


# --------------------------------------------------------------- FAT16 writer
def fat_name(name):
    base, _, ext = name.partition(".")
    base, ext = base.upper(), ext.upper()
    if len(base) > 8 or len(ext) > 3 or not base:
        raise SystemExit(f"name does not fit 8.3: {name!r}")
    for ch in base + ext:
        if ch in "\\/:|<>*?\"\x00," or ord(ch) < 32:
            raise SystemExit(f"illegal FAT character in {name!r}")
    return base.ljust(8).encode("cp437"), ext.ljust(3).encode("cp437")


DOST = (0 << 11) | (0 << 5) | 0                       # 00:00:00
DOSD = ((1997 - 1980) << 9) | (9 << 5) | 12           # 1997-09-12


def dir_entry(nm8, ex3, attr, cluster, size):
    e = bytearray(32)
    e[0:11] = nm8 + ex3
    e[11] = attr
    struct.pack_into("<HHHHH", e, 14, DOST, DOSD, DOSD, (cluster >> 16) & 0xFFFF, DOST)
    struct.pack_into("<H", e, 24, DOSD)               # write date
    struct.pack_into("<H", e, 26, cluster & 0xFFFF)   # first cluster, low word
    struct.pack_into("<I", e, 28, size)
    return bytes(e)


def chs(lba, heads, spt):
    """3-byte CHS as stored in a partition table entry, saturated at 1023/254/63."""
    c, rem = divmod(lba, heads * spt)
    h, s = divmod(rem, spt)
    s += 1
    if c > 1023:
        c, h, s = 1023, heads - 1, spt
    return bytes([h & 0xFF, (((c >> 8) & 3) << 6) | (s & 0x3F), c & 0xFF])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--iso", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--label", default="DKMMMAHB")
    ap.add_argument("--heads", type=int, default=16)
    ap.add_argument("--spt", type=int, default=63)
    ap.add_argument("--spc", type=int, default=64)
    ap.add_argument("--res", type=int, default=32)
    ap.add_argument("--rootents", type=int, default=512)
    ap.add_argument("--margin", type=float, default=1.18)
    ap.add_argument("--cyl", type=int, default=0)
    ap.add_argument("--start", type=int, default=63)
    a = ap.parse_args()

    t0 = time.time()
    iso = Iso(a.iso)
    dirs, files = iso.tree(iso.root_lba, iso.root_size)
    if iso.groups:
        print(f"ISO records resolved (same-name record groups): {len(iso.groups)}", flush=True)
        for (nrec, multi, size, recs) in iso.groups[:40]:
            print(f"  {recs[0][0][0]}@{recs[0][0][0]} x{nrec} records multi={multi} -> size={size} "
                  f"records={recs}", flush=True)
    csize = a.spc * BPS
    total_bytes = sum(f[2] for f in files)
    file_cl = sum(math.ceil(f[2] / csize) for f in files if f[2])
    dir_cl = sum(max(1, math.ceil((2 + len(ch)) * 32 / csize)) for ch in dirs.values())
    need = file_cl + dir_cl
    print(f"iso: volume={iso.vol!r} root@{iso.root_lba} files={len(files)} "
          f"dirs={len(dirs)} bytes={total_bytes} clusters_needed={need} "
          f"(files {file_cl}, dirs {dir_cl}) at {csize} B/cluster")

    rdsecs = (a.rootents * 32 + BPS - 1) // BPS
    spc_cyl = a.heads * a.spt

    def layout_for(ts):
        fat = 4
        for _ in range(8):
            ncl = (ts - a.res - 2 * fat - rdsecs) // a.spc
            fat = max(1, math.ceil((ncl + 2) * 2 / BPS))
        return (ts - a.res - 2 * fat - rdsecs) // a.spc, fat

    if a.cyl:
        cyl = a.cyl
    else:
        want = int(math.ceil(need * a.margin)) + a.res + rdsecs + 16
        cyl = max(306, int(math.ceil((want * a.spc + a.start) / spc_cyl)))
    ts = cyl * spc_cyl - a.start
    ncl, fat = layout_for(ts)
    disk_secs = a.start + ts
    print(f"geometry: heads={a.heads} spt={a.spt} cyl={cyl} -> disk {disk_secs} sectors "
          f"= {disk_secs * BPS / 1e6:.1f} MB; partition {ts} sectors, fatsz={fat}, "
          f"clusters={ncl} ({ncl * csize / 1e6:.1f} MB), free after copy="
          f"{(ncl - need) * csize / 1e6:.1f} MB")
    if ncl < need:
        raise SystemExit("image too small — raise --cyl or --margin")
    if ncl > 65534:
        raise SystemExit("too many clusters for FAT16 — need FAT32")

    # ---- allocate ---------------------------------------------------------
    fatent = [0] * (fat * BPS // 2)
    fatent[0], fatent[1] = 0xFFF8, 0xFFFF
    cur = 2

    def alloc(n):
        nonlocal cur
        if cur + n > ncl + 2:
            raise SystemExit("out of clusters")
        first = cur
        for i in range(n):
            fatent[first + i] = 0xFFFF if i == n - 1 else first + i + 1
        cur += n
        return first

    def dclust(n):
        return max(1, math.ceil((2 + n) * 32 / csize))

    dirc = {p: alloc(dclust(len(ch))) for p, ch in sorted(dirs.items(), key=lambda x: x[0])}
    filec = {f[0]: (alloc(math.ceil(f[2] / csize)) if f[2] else 0)
             for f in sorted(files, key=lambda x: x[0])}
    used = cur - 2
    print(f"allocated: {used} clusters ({used * csize / 1e6:.1f} MB)")

    # ---- write ------------------------------------------------------------
    out = open(a.out, "wb")
    out.truncate(disk_secs * BPS)

    def put(off, data):
        out.seek(off)
        out.write(data)

    base = a.start * BPS
    fatoff = base + a.res * BPS
    rdiroff = fatoff + 2 * fat * BPS
    dataoff = rdiroff + rdsecs * BPS

    mbr = bytearray(BPS)
    mbr[446] = 0x80
    mbr[447:450] = chs(a.start, a.heads, a.spt)
    mbr[450] = 0x06
    mbr[451:454] = chs(a.start + ts - 1, a.heads, a.spt)
    struct.pack_into("<II", mbr, 454, a.start, ts)
    mbr[510:512] = b"\x55\xaa"
    put(0, bytes(mbr))

    b = bytearray(BPS)
    b[0:3] = b"\xeb\x3c\x90"
    b[3:11] = b"MSWIN4.1"
    struct.pack_into("<H", b, 11, BPS)
    b[13] = a.spc
    struct.pack_into("<H", b, 14, a.res)
    b[16] = 2
    struct.pack_into("<H", b, 17, a.rootents)
    struct.pack_into("<H", b, 19, ts if ts <= 0xFFFF else 0)
    b[21] = 0xF8
    struct.pack_into("<H", b, 22, fat)
    struct.pack_into("<H", b, 24, a.spt)
    struct.pack_into("<H", b, 26, a.heads)
    struct.pack_into("<I", b, 28, a.start)
    struct.pack_into("<I", b, 32, ts if ts > 0xFFFF else 0)
    b[36] = 0x80
    b[38] = 0x29
    struct.pack_into("<I", b, 39, 0x444B0001)
    b[43:54] = a.label.upper().ljust(11).encode("cp437")
    b[54:62] = b"FAT16   "
    b[510:512] = b"\x55\xaa"
    put(base, bytes(b))

    blob = bytearray()
    for i in range(0, len(fatent), 256):
        blob += struct.pack("<%dH" % min(256, len(fatent) - i), *fatent[i:i + 256])
    assert len(blob) == fat * BPS
    put(fatoff, bytes(blob))
    put(fatoff + fat * BPS, bytes(blob))

    root_entries = [r["name"] for r in dirs[()]]
    by_path = {f[0]: f for f in files}

    def dir_body(path, children):
        data = bytearray()
        if path:                                     # "." and ".." only for subdirs
            data += dir_entry(b".       ", b"   ", 0x10, dirc[path], 0)
            parent = path[:-1]
            data += dir_entry(b"..      ", b"   ", 0x10, dirc.get(parent, 0), 0)
        for r in sorted(children, key=lambda x: x["name"]):
            ch = r["name"]
            cn, cx = fat_name(ch)
            full = path + (ch,)
            data += dir_entry(cn, cx, 0x10 if r["is_dir"] else 0x20,
                              dirc[full] if r["is_dir"] else filec[full],
                              0 if r["is_dir"] else r["size"])
        need_b = dclust(len(children)) * csize
        if len(data) > need_b:
            raise SystemExit(f"directory {path} entries exceed one cluster")
        return bytes(data) + bytes(need_b - len(data))

    rd = bytearray()
    ln, lx = fat_name(a.label)
    rd += dir_entry(ln, lx, 0x08, 0, 0)
    for ch in sorted(root_entries):
        cn, cx = fat_name(ch)
        full = (ch,)
        is_dir = full in dirc
        rd += dir_entry(cn, cx, 0x10 if is_dir else 0x20,
                        dirc[full] if is_dir else filec[full],
                        0 if is_dir else by_path[full][2])
    if len(rd) > rdsecs * BPS:
        raise SystemExit("root directory overflow")
    put(rdiroff, bytes(rd) + bytes(rdsecs * BPS - len(rd)))

    for path, children in dirs.items():
        if not path:
            continue
        body = dir_body(path, children)
        first = dirc[path]
        for i in range(dclust(len(children))):
            put(dataoff + (first - 2 + i) * csize, body[i * csize:(i + 1) * csize])

    written = 0
    marks = 0
    for path, extents, size in sorted(files, key=lambda x: x[0]):
        if not size:
            continue
        first = filec[path]
        off = dataoff + (first - 2) * csize
        left = size
        ncl_used = math.ceil(size / csize)
        iso.f.seek(extents[0][0] * SECT)
        if len(extents) != 1:                       # fragmented on the disc: read whole
            data = iso.read(extents, size)
            for i in range(ncl_used):
                chunk = data[i * csize:(i + 1) * csize]
                put(off + i * csize, chunk + bytes(csize - len(chunk)))
            written += size
            continue
        for i in range(ncl_used):
            want = min(csize, left)
            chunk = bytearray(want)
            pos = 0
            while pos < want:
                got = iso.f.readinto(memoryview(chunk)[pos:])
                if not got:
                    raise SystemExit(f"short read {'/'.join(path)}")
                pos += got
            left -= want
            if want < csize:
                chunk += bytes(csize - want)
            put(off + i * csize, bytes(chunk))
        written += size
        if written // (75 << 20) > marks:
            marks = written // (75 << 20)
            print(f"  {written / 1e6:.0f} MB copied @ {time.time() - t0:.0f}s", flush=True)

    out.flush()
    out.close()
    print(f"BUILT {a.out}: {disk_secs * BPS} bytes, {used} clusters used, "
          f"{written} content bytes, {len(files)} files, {len(dirs)} dirs, "
          f"{time.time() - t0:.1f}s")


main()
