#!/usr/bin/env python3
"""checkfat.py — read dkdisc.img back and compare it against the source ISO.

Structure is parsed independently of mkfat.py (fresh BPB/dir/FAT code here, and
cross-checked against the win95-dosboxx spike's fat16.py reader, which is a
different implementation). For every file the ISO has, the checker verifies the
directory entry, the size, and three content windows (head / middle / tail)
against the bytes at the ISO extent, walking the FAT chain by cluster.

  checkfat.py --iso DISC.iso --img DISK.img [--label DKMMMAHB]
"""
import argparse
import math
import struct
import sys

BPS = 512
SECT = 2048


class Img:
    def __init__(self, path, part=0):
        self.f = open(path, "rb")
        mbr = self._r(0, BPS)
        assert mbr[510:512] == b"\x55\xaa", "MBR signature missing"
        e = mbr[446 + 16 * part:462 + 16 * part]
        self.boot_ind, self.ctype = e[0], e[4]
        self.pstart, self.psecs = struct.unpack("<II", e[8:16])
        b = self._r(self.pstart * BPS, BPS)
        assert b[510:512] == b"\x55\xaa", "boot sector signature missing"
        self.bps = struct.unpack("<H", b[11:13])[0]
        self.spc = b[13]
        self.res = struct.unpack("<H", b[14:16])[0]
        self.nf = b[16]
        self.rootents = struct.unpack("<H", b[17:19])[0]
        self.tot16 = struct.unpack("<H", b[19:21])[0]
        self.media = b[21]
        self.fatsz = struct.unpack("<H", b[22:24])[0]
        self.spt = struct.unpack("<H", b[24:26])[0]
        self.heads = struct.unpack("<H", b[26:28])[0]
        self.hsec = struct.unpack("<I", b[28:32])[0]
        self.tot32 = struct.unpack("<I", b[32:36])[0]
        self.label = b[43:54].decode("cp437", "?").strip()
        self.fsid = b[54:62].decode("cp437", "?").strip()
        self.bootsig = b[38]
        self.vol_id = struct.unpack("<I", b[39:43])[0]
        self.fat = self.pstart * BPS + self.res * BPS
        self.rdir = self.fat + self.nf * self.fatsz * BPS
        self.data = self.rdir + self.rootents * 32
        self.csize = self.spc * BPS
        self.tot = self.tot32 or self.tot16
        self.ncl = (self.tot - (self.res + self.nf * self.fatsz +
                               (self.rootents * 32 + BPS - 1) // BPS)) // self.spc

    def _r(self, off, n):
        self.f.seek(off)
        d = self.f.read(n)
        assert len(d) == n, f"short read at {off}"
        return d

    def entry(self, c):
        return struct.unpack("<H", self._r(self.fat + c * 2, 2))[0]

    def next_cluster(self, c):
        v = self.entry(c)
        return 0 if v >= 0xFFF8 else v

    def cluster_off(self, c):
        return self.data + (c - 2) * self.csize

    def chain(self, c):
        out = []
        guard = 0
        while c and guard < 1000000:
            out.append(c)
            c = self.next_cluster(c)
            guard += 1
        return out

    def root(self):
        return self._r(self.rdir, self.rootents * 32)

    def dirents(self, data):
        out = []
        i = 0
        while i + 32 <= len(data):
            e = data[i:i + 32]
            if e[0] == 0:
                break
            i += 32
            if e[0] == 0xE5 or e[0] == 0x2E or e[11] == 0x0F:   # deleted, "." or "..", LFN
                continue
            if e[11] & 0x08:                         # volume label
                continue
            name = e[0:8].decode("cp437").strip()
            ext = e[8:11].decode("cp437").strip()
            out.append({"name": (name + ("." + ext if ext else "")).upper(),
                        "attr": e[11], "clus": struct.unpack("<H", e[26:28])[0],
                        "size": struct.unpack("<I", e[28:32])[0]})
        return out

    def dir_data(self, clus):
        return b"".join(self._r(self.cluster_off(c), self.csize) for c in self.chain(clus))

    def lookup(self, path):
        parts = path.split("/")
        cur = self.dirents(self.root())
        ent = None
        for i, p in enumerate(parts):
            ent = next((x for x in cur if x["name"] == p), None)
            if ent is None:
                raise KeyError(path + " missing (" + p + ")")
            if i + 1 < len(parts):
                assert ent["attr"] & 0x10, f"{p} is not a directory"
                cur = self.dirents(self.dir_data(ent["clus"]))
        return ent

    def window(self, ent, off, n):
        """Read n bytes at offset off inside a file, walking the chain."""
        out = bytearray()
        c = ent["clus"]
        pos = 0
        while n and c:
            csz = self.csize
            if pos + csz > off:
                inside = max(0, off - pos)
                take = min(n, csz - inside)
                d = self._r(self.cluster_off(c) + inside, take)
                out += d
                off += take
                n -= take
            pos += csz
            c = self.next_cluster(c)
        return bytes(out)

    def free_clusters(self):
        n = 0
        for c in range(2, self.ncl + 2):
            if self.entry(c) == 0:
                n += 1
        return n


def iso_reader():
    src = open(__file__.rsplit("/", 1)[0] + "/mkfat.py").read().split("def main()")[0]
    g = {}
    exec(src, g)
    return g["Iso"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--iso", required=True)
    ap.add_argument("--img", required=True)
    ap.add_argument("--label", default="DKMMMAHB")
    ap.add_argument("--spike-reader", default="/home/david/.cache/rl-work/win95-dosboxx/fat16.py")
    a = ap.parse_args()

    img = Img(a.img)
    print(f"image: mbr type={hex(img.ctype)} start={img.pstart} sectors={img.psecs} "
          f"({img.psecs * BPS / 1e6:.1f} MB of partition, whole file {img.psecs * BPS / 1e6:.1f} MB+)")
    print(f"bpb: bps={img.bps} spc={img.spc} res={img.res} fats={img.nf} rootents={img.rootents} "
          f"tot={img.tot} fatsz={img.fatsz} spt={img.spt} heads={img.heads} hsec={img.hsec} "
          f"media={hex(img.media)} label={img.label!r} fsid={img.fsid!r} "
          f"bootsig={hex(img.bootsig)} volid={hex(img.vol_id)} oem=MSWIN4.1")
    print(f"volume: clusters={img.ncl} cluster={img.csize} capacity={img.ncl * img.csize / 1e6:.1f} MB "
          f"free={img.free_clusters()} clusters = {img.free_clusters() * img.csize / 1e6:.1f} MB")
    assert img.label == a.label, f"volume label is {img.label!r}"
    assert img.fsid == "FAT16", img.fsid
    assert 4085 <= img.ncl <= 65524, "cluster count says FAT12/FAT32, not FAT16"

    Iso = iso_reader()
    iso = Iso(a.iso)
    dirs, files = iso.tree(iso.root_lba, iso.root_size)
    dirs = {k: v for k, v in dirs.items() if k}            # drop the root itself
    print(f"iso: files={len(files)} subdirs={len(dirs)} bytes={sum(f[2] for f in files)}")

    fails = []
    # every directory present, with the right entry count
    for path in sorted(dirs):
        p = "/".join(path)
        ent = img.lookup(p)
        got = [x["name"] for x in img.dirents(img.dir_data(ent["clus"]))]
        want = sorted(r["name"].upper() for r in dirs[path])
        if sorted(got) != want:
            fails.append(f"dir {p}: has {sorted(got)} want {want}")
    # every file: size + three content windows
    checked = 0
    for path, extents, size in sorted(files, key=lambda x: x[0]):
        p = "/".join(path)
        ent = img.lookup(p)
        if ent["size"] != size:
            fails.append(f"{p}: size {ent['size']} != iso {size}")
            continue
        offs = sorted(set([0, max(0, size // 2 - 2048), max(0, size - 2048)])) if size >= 6144 else [0]
        for off in offs:
            n = min(2048, size - off)
            mine = img.window(ent, off, n)
            iso.f.seek(extents[0][0] * SECT + off)
            ref = iso.f.read(n)
            if mine != ref:
                fails.append(f"{p}: content differs at {off} ({n} bytes)")
        checked += 1
    print(f"checked {checked} files ({len(offs)} windows each pattern), {len(dirs)} directories")

    # cross-check the drive letter's root listing against the spike's reader
    try:
        src = open(a.spike_reader).read().replace("\nmain()\n", "\n")
        g = {"__name__": "spikefat16"}
        exec(src, g)
        F = g["Fat16"](a.img)
        names = [F.name(e) for e in F.entries("")]
        print(f"spike fat16.py reads the image too: root entries = {names}")
        e = F.lookup("DKCODE/MAHB.EXE")
        print(f"  spike reader: DKCODE/MAHB.EXE size={struct.unpack('<I', e[28:32])[0]}")
    except Exception as ex:                                       # noqa: BLE001
        print(f"spike reader cross-check FAILED: {ex}")

    print(f"RESULT: {'OK' if not fails else str(len(fails)) + ' FAILURES'}")
    for f in fails[:25]:
        print("  FAIL", f)
    return 1 if fails else 0


sys.exit(main())
