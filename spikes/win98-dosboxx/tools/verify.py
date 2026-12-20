#!/usr/bin/env python3
"""Independent structural and content verification for compact.py output.

The output image is parsed from disk.  The original image is then consumed a
second time from stdin (or --in), retaining only directory clusters and the
clusters of the selected comparison files.  No code is imported from compact.py.
"""
import argparse
import array
import hashlib
import os
import resource
import struct
import sys
import time

MASK = 0x0FFFFFFF
BAD = 0x0FFFFFF7
EOC_MIN = 0x0FFFFFF8
SECTOR = 512
REQUIRED_PATHS = [
    ("IO.SYS",),
    ("MSDOS.SYS",),
    ("COMMAND.COM",),
    ("WINDOWS", "WIN.COM"),
    ("WINDOWS", "SYSTEM.DAT"),
    ("WINDOWS", "USER.DAT"),
]


def read_exact(stream, size):
    parts = []
    while size:
        chunk = stream.read(size)
        if not chunk:
            raise EOFError("unexpected end of original image")
        parts.append(chunk)
        size -= len(chunk)
    return b"".join(parts)


def discard_exact(stream, size):
    while size:
        chunk = stream.read(min(size, 1 << 20))
        if not chunk:
            raise EOFError("unexpected end of original image")
        size -= len(chunk)


def u16(data, offset):
    return struct.unpack_from("<H", data, offset)[0]


def u32(data, offset):
    return struct.unpack_from("<I", data, offset)[0]


def fat_array(data):
    result = array.array("I")
    if result.itemsize != 4:
        raise RuntimeError("32-bit array items are required")
    result.frombytes(data)
    if sys.byteorder != "little":
        result.byteswap()
    return result


def parse_bpb(boot):
    bps = u16(boot, 11)
    spc = boot[13]
    reserved = u16(boot, 14)
    nfats = boot[16]
    if bps != SECTOR or not spc or spc & (spc - 1) or nfats != 2:
        raise ValueError("unsupported FAT32 geometry")
    if u16(boot, 17) or u16(boot, 19) or u16(boot, 22):
        raise ValueError("not a FAT32 BPB")
    return {
        "bps": bps,
        "spc": spc,
        "reserved": reserved,
        "nfats": nfats,
        "root": u32(boot, 44),
        "fsinfo": u16(boot, 48),
        "bkboot": u16(boot, 50),
        "tot": u32(boot, 32),
        "fatsz": u32(boot, 36),
        "spt": u16(boot, 24),
        "heads": u16(boot, 26),
    }


def partition_from_mbr(mbr):
    for index in range(4):
        entry = mbr[446 + index * 16:462 + index * 16]
        if entry[4] in (0x0B, 0x0C):
            start, length = struct.unpack_from("<II", entry, 8)
            if start:
                return index, start, length
    raise ValueError("no FAT32 partition in MBR")


def short_name(raw):
    base = raw[:8].decode("cp437", "replace").rstrip(" ")
    extension = raw[8:11].decode("cp437", "replace").rstrip(" ")
    return base + (("." + extension) if extension else "")


def path_key(path):
    return tuple(part.upper() for part in path)


def display_path(path):
    return "C:\\" + "\\".join(path) if path else "C:\\"


class FatView:
    def __init__(self, fat, cluster_count, cluster_size, root):
        self.fat = fat
        self.cluster_count = cluster_count
        self.cluster_size = cluster_size
        self.root = root
        self.allocated = {
            c for c in range(2, cluster_count + 2)
            if (fat[c] & MASK) not in (0, BAD)
        }
        self._chains = {}

    def chain(self, first):
        if first == 0:
            return []
        if first in self._chains:
            return self._chains[first]
        if first < 2 or first > self.cluster_count + 1 or first not in self.allocated:
            raise ValueError("invalid first cluster %d" % first)
        result = []
        seen = set()
        current = first
        while True:
            if current in seen:
                raise ValueError("cycle at cluster %d" % current)
            if current < 2 or current > self.cluster_count + 1 or current not in self.allocated:
                raise ValueError("invalid cluster %d in chain" % current)
            seen.add(current)
            result.append(current)
            value = self.fat[current] & MASK
            if value >= EOC_MIN:
                break
            if value < 2 or value > self.cluster_count + 1:
                raise ValueError("invalid link %d -> %d" % (current, value))
            current = value
        self._chains[first] = result
        return result


def parse_tree(view, read_cluster):
    """Parse active short-name entries and claim every real data chain."""
    entries = []
    dot_entries = []
    directories = []
    ownership = {}

    def claim(chain, label):
        for cluster in chain:
            if cluster in ownership:
                raise ValueError("cluster %d used by both %s and %s" % (cluster, ownership[cluster], label))
            ownership[cluster] = label

    root_chain = view.chain(view.root)
    claim(root_chain, "<root>")
    pending = [(view.root, (), True)]
    visited = set()
    while pending:
        first, parent, is_root = pending.pop(0)
        if first in visited:
            raise ValueError("directory %d visited twice" % first)
        visited.add(first)
        chain = view.chain(first)
        directories.append({"first": first, "path": parent, "chain": chain})
        stop = False
        for cluster in chain:
            if stop:
                break
            data = read_cluster(cluster)
            if len(data) != view.cluster_size:
                raise ValueError("short cluster %d" % cluster)
            for offset in range(0, view.cluster_size, 32):
                entry = data[offset:offset + 32]
                if entry[0] == 0x00:
                    stop = True
                    break
                attr = entry[11]
                if entry[0] == 0xE5 or attr == 0x0F or (attr & 0x08):
                    continue
                name = short_name(entry[:11])
                first_cluster = (u16(entry, 20) << 16) | u16(entry, 26)
                if name in (".", ".."):
                    # Dot entries are aliases, not additional owners of a chain.
                    dot_entries.append({
                        "name": name,
                        "parent": parent,
                        "path": parent + (name,),
                        "first": first_cluster,
                        "is_root": is_root,
                    })
                    if first_cluster:
                        view.chain(first_cluster)
                    elif name != "..":
                        raise ValueError("zero first cluster in dot entry %s in %s" % (name, display_path(parent)))
                    continue
                path = parent + (name,)
                record = {
                    "name": name,
                    "path": path,
                    "parent": parent,
                    "attr": attr,
                    "first": first_cluster,
                    "size": u32(entry, 28),
                    "is_dir": bool(attr & 0x10),
                }
                entries.append(record)
                if record["is_dir"]:
                    if first_cluster < 2:
                        raise ValueError("directory %s has no data cluster" % display_path(path))
                    subchain = view.chain(first_cluster)
                    claim(subchain, display_path(path))
                    pending.append((first_cluster, path, False))
                else:
                    expected = (record["size"] + view.cluster_size - 1) // view.cluster_size
                    file_chain = view.chain(first_cluster) if first_cluster else []
                    if len(file_chain) != expected:
                        raise ValueError(
                            "file %s has %d clusters, expected %d"
                            % (display_path(path), len(file_chain), expected)
                        )
                    claim(file_chain, display_path(path))
    return {"entries": entries, "dot_entries": dot_entries, "directories": directories, "ownership": ownership}


class OutputVolume:
    def __init__(self, path):
        self.path = path
        self.f = open(path, "rb")
        self.file_size = os.path.getsize(path)
        mbr = read_exact(self.f, SECTOR)
        self.partition_index, self.start, self.partition_length = partition_from_mbr(mbr)
        self.f.seek(self.start * SECTOR)
        boot = read_exact(self.f, SECTOR)
        self.bpb = parse_bpb(boot)
        self.reserved = bytearray(boot + read_exact(self.f, (self.bpb["reserved"] - 1) * SECTOR))
        fat_offset = (self.start + self.bpb["reserved"]) * SECTOR
        self.f.seek(fat_offset)
        self.fat1_bytes = read_exact(self.f, self.bpb["fatsz"] * SECTOR)
        self.fat2_bytes = read_exact(self.f, self.bpb["fatsz"] * SECTOR)
        self.fat = fat_array(self.fat1_bytes)
        data_sectors = self.bpb["tot"] - (self.bpb["reserved"] + self.bpb["nfats"] * self.bpb["fatsz"])
        if data_sectors < 0:
            raise ValueError("negative output data area")
        self.cluster_count = data_sectors // self.bpb["spc"]
        self.cluster_size = self.bpb["bps"] * self.bpb["spc"]
        self.data_start = self.start + self.bpb["reserved"] + self.bpb["nfats"] * self.bpb["fatsz"]
        if len(self.fat) < self.cluster_count + 2:
            raise ValueError("output FAT is too short")
        self.view = FatView(self.fat, self.cluster_count, self.cluster_size, self.bpb["root"])
        self._check_layout()

    def _check_layout(self):
        b = self.bpb
        if self.partition_length != b["tot"]:
            raise ValueError("MBR length and BPB TotSec32 differ")
        if self.cluster_count < 65525:
            raise ValueError("output has fewer than 65,525 clusters")
        if self.fat1_bytes != self.fat2_bytes:
            raise ValueError("FAT copies differ")
        minimum_fatsz = (self.cluster_count + 2 + 127) // 128
        if b["fatsz"] < minimum_fatsz:
            raise ValueError("FAT is too small for output clusters")
        if b["root"] not in self.view.allocated:
            raise ValueError("output root is not allocated")
        # Both boot records must carry the new geometry and root cluster.
        for index in (0, b["bkboot"]):
            if not index:
                continue
            sector = self.reserved[index * SECTOR:(index + 1) * SECTOR]
            if len(sector) != SECTOR:
                raise ValueError("missing backup boot sector")
            if u32(sector, 32) != b["tot"] or u32(sector, 36) != b["fatsz"] or u32(sector, 44) != b["root"]:
                raise ValueError("backup BPB was not updated")
        # Check FSInfo signatures and values in both copies.
        fsinfo_sectors = [b["fsinfo"]]
        if b["bkboot"]:
            fsinfo_sectors.append(b["bkboot"] + 1)
        for index in fsinfo_sectors:
            sector = self.reserved[index * SECTOR:(index + 1) * SECTOR]
            if len(sector) != SECTOR:
                raise ValueError("missing FSInfo sector")
            if u32(sector, 0) != 0x41615252 or u32(sector, 484) != 0x61417272 or u32(sector, 508) != 0xAA550000:
                raise ValueError("bad FSInfo signature")
        heads = b["heads"] if b["heads"] in (16, 255) else 255
        cylinder_sectors = heads * 63
        expected_sectors = ((self.start + b["tot"] + cylinder_sectors - 1) // cylinder_sectors) * cylinder_sectors
        if self.file_size != expected_sectors * SECTOR:
            raise ValueError("output is not rounded to the reported cylinder geometry")
        self.heads = heads
        self.cylinders = expected_sectors // cylinder_sectors

    def read_cluster(self, cluster):
        if cluster < 2 or cluster > self.cluster_count + 1:
            raise ValueError("invalid output cluster %d" % cluster)
        self.f.seek((self.data_start + (cluster - 2) * self.bpb["spc"]) * SECTOR)
        data = self.f.read(self.cluster_size)
        if len(data) != self.cluster_size:
            raise EOFError("short output cluster")
        return data

    def check_chains_and_fsinfo(self):
        view = self.view
        allocated = view.allocated
        incoming = {c: 0 for c in allocated}
        for c in allocated:
            value = view.fat[c] & MASK
            if value >= EOC_MIN:
                continue
            if value < 2 or value > self.cluster_count + 1 or value not in allocated:
                raise ValueError("invalid FAT link %d -> %d" % (c, value))
            incoming[value] += 1
        state = {}
        chain_count = 0

        def walk(start):
            nonlocal chain_count
            path = []
            local = set()
            current = start
            while True:
                if current in local:
                    raise ValueError("FAT cycle at cluster %d" % current)
                if current in state:
                    raise ValueError("cluster %d belongs to two FAT chains" % current)
                if current not in allocated:
                    raise ValueError("FAT chain enters unallocated cluster %d" % current)
                local.add(current)
                path.append(current)
                value = view.fat[current] & MASK
                if value >= EOC_MIN:
                    break
                current = value
            for cluster in path:
                state[cluster] = chain_count
            chain_count += 1

        for c in sorted(allocated):
            if incoming[c] == 0:
                walk(c)
        # This also diagnoses cycles which have no chain head.
        for c in sorted(allocated):
            if c not in state:
                walk(c)
        if len(state) != len(allocated):
            raise ValueError("not every allocated cluster was chained")
        used = len(allocated)
        expected_free = self.cluster_count - used
        fsinfo_sectors = [self.bpb["fsinfo"]]
        if self.bpb["bkboot"]:
            fsinfo_sectors.append(self.bpb["bkboot"] + 1)
        first_free = next((c for c in range(2, self.cluster_count + 2) if c not in allocated), None)
        expected_next = first_free if first_free is not None else 0xFFFFFFFF
        for index in fsinfo_sectors:
            sector = self.reserved[index * SECTOR:(index + 1) * SECTOR]
            free_count = u32(sector, 488)
            next_free = u32(sector, 492)
            if free_count != expected_free:
                raise ValueError("FSInfo sector %d free count %d, expected %d" % (index, free_count, expected_free))
            if next_free != expected_next:
                raise ValueError("FSInfo sector %d next free %d, expected %d" % (index, next_free, expected_next))
        print("FAT chains: %d; chained clusters: %d; used clusters: %d" % (chain_count, len(state), used))
        print("FSInfo free count: %d (expected %d); next free: %d; copies: %d" % (
            expected_free, expected_free, expected_next, len(fsinfo_sectors)
        ))
        return used

    def close(self):
        self.f.close()


def read_original_prefix(stream):
    first = read_exact(stream, SECTOR)
    _, start, _ = partition_from_mbr(first)
    discard_exact(stream, (start - 1) * SECTOR)
    boot = read_exact(stream, SECTOR)
    bpb = parse_bpb(boot)
    discard_exact(stream, (bpb["reserved"] - 1) * SECTOR)
    fat_bytes = read_exact(stream, bpb["fatsz"] * SECTOR)
    discard_exact(stream, (bpb["nfats"] - 1) * bpb["fatsz"] * SECTOR)
    fat = fat_array(fat_bytes)
    data_sectors = bpb["tot"] - (bpb["reserved"] + bpb["nfats"] * bpb["fatsz"])
    if data_sectors < 0:
        raise ValueError("invalid original geometry")
    count = data_sectors // bpb["spc"]
    if len(fat) < count + 2:
        raise ValueError("original FAT is too short")
    allocated = []
    for c in range(2, count + 2):
        value = fat[c] & MASK
        if value in (0, BAD):
            continue
        if value < 2 and value < EOC_MIN:
            raise ValueError("reserved original FAT entry")
        allocated.append(c)
    mapping = {c: i + 2 for i, c in enumerate(allocated)}
    if bpb["root"] not in mapping:
        raise ValueError("original root is not allocated")
    for c in allocated:
        value = fat[c] & MASK
        if value >= EOC_MIN:
            continue
        if value < 2 or value > count + 1 or value not in mapping:
            raise ValueError("invalid original FAT link")
    return bpb, fat, count, mapping


def select_sample(tree):
    files = [e for e in tree["entries"] if not e["is_dir"]]
    if len(files) < 200:
        raise ValueError("fewer than 200 files are available for the required sample")
    files.sort(key=lambda e: path_key(e["path"]))
    selected = {}
    for required in REQUIRED_PATHS:
        matches = [e for e in files if path_key(e["path"]) == path_key(required)]
        if len(matches) != 1:
            raise ValueError("required file %s was not found exactly once" % display_path(required))
        selected[path_key(required)] = matches[0]
    # Evenly spaced paths give a deterministic, non-contiguous sample; required
    # files are added even when they are not in those positions.
    for i in range(200):
        index = (i * (len(files) - 1)) // 199
        entry = files[index]
        selected.setdefault(path_key(entry["path"]), entry)
    if len(selected) < 200:
        raise ValueError("sample selection collapsed below 200 files")
    return list(selected.values())


def find_file(tree, path):
    matches = [e for e in tree["entries"] if not e["is_dir"] and path_key(e["path"]) == path_key(path)]
    if len(matches) != 1:
        raise ValueError("file %s was not found exactly once" % display_path(path))
    return matches[0]


def find_directory(tree, path):
    matches = [d for d in tree["directories"] if path_key(d["path"]) == path_key(path)]
    if len(matches) != 1:
        raise ValueError("directory %s was not found exactly once" % display_path(path))
    return matches[0]


def listing_entries(tree, target):
    target = path_key(target)
    result = [e for e in tree["entries"] if path_key(e["parent"]) == target]
    return sorted(result, key=lambda e: (e["name"].upper(), e["name"], e["size"], e["is_dir"]))


def listing_signature(tree, target):
    return [(e["name"], e["size"], e["is_dir"]) for e in listing_entries(tree, target)]


def print_listing(label, tree, target):
    print("%s %s" % (label, display_path(target)))
    for entry in listing_entries(tree, target):
        kind = "DIR" if entry["is_dir"] else "FILE"
        print("  %s | %s | %d bytes" % (entry["name"], kind, entry["size"]))


def compare_directory_metadata(output_tree, original_tree, old_mapping):
    """Check every active entry and dot entry, not just the content sample."""
    output_entries = {path_key(e["path"]): e for e in output_tree["entries"]}
    original_entries = {path_key(e["path"]): e for e in original_tree["entries"]}
    if set(output_entries) != set(original_entries):
        raise ValueError("active directory entry sets differ")
    for key, original in original_entries.items():
        output = output_entries[key]
        expected_first = 0 if original["first"] == 0 else old_mapping.get(original["first"])
        if expected_first is None or output["first"] != expected_first:
            raise ValueError("first-cluster remap mismatch for %s" % display_path(original["path"]))
        if output["name"] != original["name"] or output["size"] != original["size"] or output["attr"] != original["attr"]:
            raise ValueError("directory metadata mismatch for %s" % display_path(original["path"]))
    output_dots = {(path_key(e["parent"]), e["name"]): e for e in output_tree["dot_entries"]}
    original_dots = {(path_key(e["parent"]), e["name"]): e for e in original_tree["dot_entries"]}
    if set(output_dots) != set(original_dots):
        raise ValueError("dot-entry sets differ")
    for key, original in original_dots.items():
        output = output_dots[key]
        expected_first = 0 if original["first"] == 0 else old_mapping.get(original["first"])
        if expected_first is None or output["first"] != expected_first:
            raise ValueError("dot-entry remap mismatch in %s" % display_path(original["path"]))
    print("DIRECTORY METADATA MATCH: %d active entries and %d dot entries" % (
        len(original_entries), len(original_dots)
    ))


def read_file(view, entry, read_cluster):
    size = entry["size"]
    if not size:
        return b""
    chain = view.chain(entry["first"])
    data = b"".join(read_cluster(c) for c in chain)
    if len(data) < size:
        raise ValueError("file %s is shorter than its directory size" % display_path(entry["path"]))
    return data[:size]


def verify(output_path, original_stream):
    started = time.monotonic()
    output = OutputVolume(output_path)
    try:
        used = output.check_chains_and_fsinfo()
        output_tree = parse_tree(output.view, output.read_cluster)
        print("OUTPUT directory chains: %d; owned data clusters: %d" % (
            len(output_tree["directories"]), len(output_tree["ownership"])
        ))
        sample = select_sample(output_tree)
        print("comparison sample: %d files, %d bytes" % (len(sample), sum(e["size"] for e in sample)))
        # Build the old->new inverse map only after the original FAT has been
        # read.  The output tree tells us exactly which old clusters to retain.
        # The original prefix is read below before any data clusters are kept.
        # We first need a planning pass over the output, then read the prefix.
        # (The stream is still at its beginning here.)
        # Read the prefix now and use its map to make the capture set.
        bpb, old_fat, old_count, old_mapping = read_original_prefix(original_stream)
        inverse = {new: old for old, new in old_mapping.items()}
        wanted = set()
        for directory in output_tree["directories"]:
            for new_cluster in directory["chain"]:
                if new_cluster not in inverse:
                    raise ValueError("output directory cluster has no original mapping")
                wanted.add(inverse[new_cluster])
        for entry in sample:
            if entry["size"]:
                for new_cluster in output.view.chain(entry["first"]):
                    if new_cluster not in inverse:
                        raise ValueError("output file cluster has no original mapping")
                    wanted.add(inverse[new_cluster])
        captured = {}
        cluster_size = bpb["bps"] * bpb["spc"]
        for old_cluster in range(2, old_count + 2):
            data = read_exact(original_stream, cluster_size)
            if old_cluster in wanted:
                captured[old_cluster] = data
        while True:
            chunk = original_stream.read(1 << 20)
            if not chunk:
                break
        print("original second pass retained: %d directory/file clusters (%d bytes)" % (
            len(captured), sum(len(v) for v in captured.values())
        ))

        def original_cluster(cluster):
            if cluster not in captured:
                raise ValueError("original cluster %d was not retained" % cluster)
            return captured[cluster]

        original_view = FatView(old_fat, old_count, cluster_size, bpb["root"])
        original_tree = parse_tree(original_view, original_cluster)
        compare_directory_metadata(output_tree, original_tree, old_mapping)
        for target in ((), ("WINDOWS",)):
            find_directory(output_tree, target)
            find_directory(original_tree, target)
            output_signature = listing_signature(output_tree, target)
            original_signature = listing_signature(original_tree, target)
            print_listing("OUTPUT LIST", output_tree, target)
            print_listing("ORIGINAL LIST", original_tree, target)
            if output_signature != original_signature:
                raise ValueError("directory listing differs at %s" % display_path(target))
            print("LISTING MATCH %s: %d entries" % (display_path(target), len(output_signature)))

        matched = 0
        for output_entry in sample:
            original_entry = find_file(original_tree, output_entry["path"])
            original_data = read_file(original_view, original_entry, original_cluster)
            output_data = read_file(output.view, output_entry, output.read_cluster)
            original_hash = hashlib.sha256(original_data).hexdigest()
            output_hash = hashlib.sha256(output_data).hexdigest()
            if original_data != output_data or original_hash != output_hash:
                raise ValueError("content mismatch for %s" % display_path(output_entry["path"]))
            matched += 1
            print("BYTE MATCH %s | %d bytes | %s" % (
                display_path(output_entry["path"]), len(output_data), output_hash
            ))
        print("BYTE COMPARE: %d/%d files match exactly" % (matched, len(sample)))
        print("used clusters: %d" % used)
        print("verify elapsed seconds: %.3f" % (time.monotonic() - started))
        print("verify peak RSS KiB: %d" % resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    finally:
        output.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    parser.add_argument("--in", dest="input_path")
    args = parser.parse_args()
    if args.input_path:
        with open(args.input_path, "rb") as stream:
            verify(args.output, stream)
    else:
        verify(args.output, sys.stdin.buffer)


if __name__ == "__main__":
    main()
