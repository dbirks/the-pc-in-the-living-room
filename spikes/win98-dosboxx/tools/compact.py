#!/usr/bin/env python3
"""Compact a FAT32 disk image while consuming its input only once.

The input is a complete MBR-partitioned image.  The output keeps the MBR/gap,
reserved sectors, and allocated data clusters, but puts the allocated clusters
in a dense, order-preserving range.  Directory cluster numbers are patched in
a second, random-access pass over the output file (not over the input).
"""
import argparse
import array
import os
import struct
import sys

MASK = 0x0FFFFFFF
BAD = 0x0FFFFFF7
EOC_MIN = 0x0FFFFFF8
SECTOR = 512


def read_exact(stream, size):
    if size < 0:
        raise ValueError("negative read size")
    parts = []
    while size:
        chunk = stream.read(size)
        if not chunk:
            raise EOFError("unexpected end of input image")
        parts.append(chunk)
        size -= len(chunk)
    return b"".join(parts)


def discard_exact(stream, size):
    while size:
        chunk = stream.read(min(size, 1 << 20))
        if not chunk:
            raise EOFError("unexpected end of input image")
        size -= len(chunk)


def fat_array(data):
    result = array.array("I")
    if result.itemsize != 4:
        raise RuntimeError("this program requires 32-bit array items")
    result.frombytes(data)
    if sys.byteorder != "little":
        result.byteswap()
    return result


def u16(data, offset):
    return struct.unpack_from("<H", data, offset)[0]


def u32(data, offset):
    return struct.unpack_from("<I", data, offset)[0]


def p32(data, offset, value):
    struct.pack_into("<I", data, offset, value & 0xFFFFFFFF)


def parse_partition(gap):
    if len(gap) < SECTOR:
        raise ValueError("MBR is missing")
    for index in range(4):
        entry = gap[446 + index * 16:462 + index * 16]
        if entry[4] in (0x0B, 0x0C):
            start, length = struct.unpack_from("<II", entry, 8)
            if start:
                return index, start, length
    raise ValueError("no FAT32 MBR partition found")


def parse_bpb(boot):
    if len(boot) < SECTOR:
        raise ValueError("boot sector is missing")
    bps = u16(boot, 11)
    spc = boot[13]
    reserved = u16(boot, 14)
    nfats = boot[16]
    root_ent = u16(boot, 17)
    tot16 = u16(boot, 19)
    fatsz16 = u16(boot, 22)
    tot32 = u32(boot, 32)
    fatsz32 = u32(boot, 36)
    if bps != SECTOR:
        raise ValueError("only 512-byte sectors are supported")
    if not spc or spc & (spc - 1):
        raise ValueError("invalid sectors/cluster")
    if nfats != 2:
        raise ValueError("the input must contain two FAT copies")
    if root_ent or tot16 or fatsz16:
        raise ValueError("input is not a FAT32 BPB")
    if not tot32 or not fatsz32:
        raise ValueError("missing FAT32 total-sector or FAT-size field")
    return {
        "bps": bps,
        "spc": spc,
        "reserved": reserved,
        "nfats": nfats,
        "root": u32(boot, 44),
        "fsinfo": u16(boot, 48),
        "bkboot": u16(boot, 50),
        "tot": tot32,
        "fatsz": fatsz32,
        "spt": u16(boot, 24),
        "heads": u16(boot, 26),
    }


def fatgen_fatsz(total_sectors, reserved, spc, nfats):
    # fatgen103's FAT32 formatting calculation, with RootDirSectors == 0.
    # TmpVal2 = (256 * SecPerClus + NumFATs) / 2.
    tmpval2 = (256 * spc + nfats) // 2
    if tmpval2 <= 0:
        raise ValueError("invalid fatgen denominator")
    tmpval1 = total_sectors - reserved
    return (tmpval1 + tmpval2 - 1) // tmpval2


def choose_geometry(used, headroom_mb, cluster_size, bpb):
    headroom_clusters = (headroom_mb * 1024 * 1024 + cluster_size - 1) // cluster_size
    new_count = used + headroom_clusters
    raised = False
    if new_count < 65525:
        new_count = 65525
        raised = True
    entries_per_sector = SECTOR // 4
    minimum_fatsz = (new_count + 2 + entries_per_sector - 1) // entries_per_sector
    fatsz = max(1, minimum_fatsz)
    # The fatgen calculation depends on TotSec32, which itself depends on
    # FATSz32.  Increase until both the entry requirement and fatgen's
    # conservative calculation are satisfied.  The increase is normally 0/1
    # sectors (fatgen103 explicitly permits a few extra sectors).
    for _ in range(100000):
        total = bpb["reserved"] + bpb["nfats"] * fatsz + new_count * bpb["spc"]
        calculated = fatgen_fatsz(total, bpb["reserved"], bpb["spc"], bpb["nfats"])
        if fatsz >= calculated:
            break
        fatsz += 1
    else:
        raise RuntimeError("could not converge on FATSz32")
    total = bpb["reserved"] + bpb["nfats"] * fatsz + new_count * bpb["spc"]
    if fatsz < minimum_fatsz:
        raise AssertionError("FAT is too small for the new cluster count")
    return new_count, fatsz, total, headroom_clusters, raised


def patch_boot(sector, bpb, total, fatsz, root):
    result = bytearray(sector)
    p32(result, 32, total)
    p32(result, 36, fatsz)
    p32(result, 44, root)
    return result


def patch_fsinfo(sector, free_count, next_free):
    result = bytearray(sector)
    p32(result, 488, free_count)
    p32(result, 492, next_free)
    return result


def patch_reserved(reserved, bpb, total, fatsz, root, used, new_count):
    result = bytearray(reserved)
    free_count = new_count - used
    next_free = used + 2
    if next_free > new_count + 1:
        next_free = 0xFFFFFFFF

    def put_sector(index, value):
        if index < 0 or index >= bpb["reserved"]:
            raise ValueError("reserved-sector index is outside the reserved area")
        offset = index * SECTOR
        result[offset:offset + SECTOR] = value

    put_sector(0, patch_boot(result[0:SECTOR], bpb, total, fatsz, root))
    if bpb["fsinfo"]:
        put_sector(
            bpb["fsinfo"],
            patch_fsinfo(result[bpb["fsinfo"] * SECTOR:(bpb["fsinfo"] + 1) * SECTOR], free_count, next_free),
        )
    if bpb["bkboot"]:
        put_sector(bpb["bkboot"], patch_boot(result[bpb["bkboot"] * SECTOR:(bpb["bkboot"] + 1) * SECTOR], bpb, total, fatsz, root))
        # The backup boot record is three sectors long: boot, FSInfo, and a
        # third boot sector.  Its BPB_FSInfo field still points at sector 1.
        backup_fsinfo = bpb["bkboot"] + 1
        put_sector(
            backup_fsinfo,
            patch_fsinfo(result[backup_fsinfo * SECTOR:(backup_fsinfo + 1) * SECTOR], free_count, next_free),
        )
    return result


def short_name(raw):
    base = raw[:8].decode("cp437", "replace").rstrip(" ")
    extension = raw[8:11].decode("cp437", "replace").rstrip(" ")
    return base + (("." + extension) if extension else "")


def directory_chain(f, fat, data_start, spc, cluster_size, first, cluster_count):
    if first < 2 or first > cluster_count + 1:
        raise ValueError("invalid directory first cluster %d" % first)
    result = []
    seen = set()
    while True:
        if first < 2 or first > cluster_count + 1:
            raise ValueError("invalid cluster in directory chain")
        if first in seen:
            raise ValueError("cycle in directory chain")
        seen.add(first)
        result.append(first)
        value = fat[first] & MASK
        if value >= EOC_MIN:
            return result
        if value < 2 or value > cluster_count + 1:
            raise ValueError("invalid directory chain link")
        first = value


def patch_directories(path, bpb, partition_start, new_count, mapping, new_root):
    """Patch first-cluster fields in directories in the completed output."""
    fatsz = bpb["fatsz"]
    spc = bpb["spc"]
    cluster_size = bpb["bps"] * spc
    data_start = partition_start + bpb["reserved"] + bpb["nfats"] * fatsz
    with open(path, "r+b") as f:
        f.seek((partition_start + bpb["reserved"]) * SECTOR)
        fat = fat_array(f.read(fatsz * SECTOR))
        if len(fat) < new_count + 2:
            raise ValueError("output FAT is too short")

        def cluster_offset(cluster):
            return (data_start + (cluster - 2) * spc) * SECTOR

        visited = set()
        pending = [new_root]
        patched_entries = 0
        while pending:
            first = pending.pop(0)
            if first in visited:
                continue
            visited.add(first)
            chain = directory_chain(f, fat, data_start, spc, cluster_size, first, new_count)
            stop = False
            for cluster in chain:
                if stop:
                    break
                offset = cluster_offset(cluster)
                f.seek(offset)
                data = f.read(cluster_size)
                if len(data) != cluster_size:
                    raise EOFError("short output directory cluster")
                data = bytearray(data)
                for entry_offset in range(0, cluster_size, 32):
                    entry = data[entry_offset:entry_offset + 32]
                    if entry[0] == 0x00:
                        stop = True
                        break
                    if entry[0] == 0xE5 or entry[11] == 0x0F or (entry[11] & 0x08):
                        continue
                    name = short_name(entry[:11])
                    old_first = (u16(entry, 20) << 16) | u16(entry, 26)
                    if old_first == 0:
                        new_first = 0
                    else:
                        if old_first not in mapping:
                            raise ValueError("directory entry points to unallocated old cluster %d" % old_first)
                        new_first = mapping[old_first]
                    struct.pack_into("<H", data, entry_offset + 20, (new_first >> 16) & 0xFFFF)
                    struct.pack_into("<H", data, entry_offset + 26, new_first & 0xFFFF)
                    patched_entries += 1
                    if (entry[11] & 0x10) and name not in (".", "..") and new_first:
                        pending.append(new_first)
                f.seek(offset)
                f.write(data)
    return patched_entries, len(visited)


def compact(input_stream, output_path, headroom_mb):
    # Read the MBR/gap and the complete reserved area before the data area.
    first_sector = read_exact(input_stream, SECTOR)
    partition_index, partition_start, old_partition_length = parse_partition(first_sector)
    if partition_start < 1:
        raise ValueError("partition starts at sector zero; an MBR gap is required")
    gap = bytearray(first_sector + read_exact(input_stream, (partition_start - 1) * SECTOR))
    boot = read_exact(input_stream, SECTOR)
    bpb = parse_bpb(boot)
    reserved = bytearray(boot + read_exact(input_stream, (bpb["reserved"] - 1) * SECTOR))
    old_fat_bytes = read_exact(input_stream, bpb["fatsz"] * SECTOR)
    old_fat = fat_array(old_fat_bytes)
    # FAT #1 has already been consumed.  Discard the other input FAT copy/copies
    # so that the next bytes are exactly the old data area.
    discard_exact(input_stream, (bpb["nfats"] - 1) * bpb["fatsz"] * SECTOR)

    data_sectors = bpb["tot"] - (bpb["reserved"] + bpb["nfats"] * bpb["fatsz"])
    if data_sectors < 0:
        raise ValueError("invalid old FAT32 geometry")
    old_count = data_sectors // bpb["spc"]
    if len(old_fat) < old_count + 2:
        raise ValueError("old FAT does not cover the data area")
    cluster_size = bpb["bps"] * bpb["spc"]
    allocated = []
    for cluster in range(2, old_count + 2):
        value = old_fat[cluster] & MASK
        if value == 0 or value == BAD:
            continue
        if value < 2 and value < EOC_MIN:
            raise ValueError("reserved FAT entry at cluster %d" % cluster)
        allocated.append(cluster)
    used = len(allocated)
    mapping = {cluster: index + 2 for index, cluster in enumerate(allocated)}
    if bpb["root"] not in mapping:
        raise ValueError("root directory cluster is not allocated")
    # Validate all links before writing anything, so a malformed input cannot
    # result in a partially remapped FAT.
    for cluster in allocated:
        value = old_fat[cluster] & MASK
        if value >= EOC_MIN:
            continue
        if value < 2 or value > old_count + 1 or value not in mapping:
            raise ValueError("invalid old FAT link %d -> %d" % (cluster, value))

    new_count, new_fatsz, new_total, headroom_clusters, raised = choose_geometry(
        used, headroom_mb, cluster_size, bpb
    )
    new_root = mapping[bpb["root"]]
    new_fat_bytes = bytearray(new_fatsz * SECTOR)
    p32(new_fat_bytes, 0, old_fat[0])
    p32(new_fat_bytes, 4, old_fat[1])
    for old_cluster in allocated:
        value = old_fat[old_cluster] & MASK
        if value >= EOC_MIN:
            new_value = value
        else:
            new_value = mapping[value]
        p32(new_fat_bytes, mapping[old_cluster] * 4, new_value)

    # Use the BPB's geometry when it is one of the two permitted geometries.
    heads = bpb["heads"] if bpb["heads"] in (16, 255) else 255
    sectors_per_track = 63
    cylinder_sectors = heads * sectors_per_track
    unrounded_sectors = partition_start + new_total
    cylinders = (unrounded_sectors + cylinder_sectors - 1) // cylinder_sectors
    image_sectors = cylinders * cylinder_sectors
    image_bytes = image_sectors * SECTOR

    # Patch only the selected MBR partition entry; all boot code and other
    # partition entries remain byte-for-byte intact.
    mbr = bytearray(gap[:SECTOR])
    entry_offset = 446 + partition_index * 16
    mbr[entry_offset + 5:entry_offset + 8] = b"\xFE\xFF\xFF"
    p32(mbr, entry_offset + 12, new_total)
    gap[:SECTOR] = mbr
    reserved = patch_reserved(reserved, bpb, new_total, new_fatsz, new_root, used, new_count)

    with open(output_path, "wb") as out:
        out.write(gap)
        out.write(reserved)
        out.write(new_fat_bytes)
        out.write(new_fat_bytes)
        expected_data_start = (partition_start + bpb["reserved"] + bpb["nfats"] * new_fatsz) * SECTOR
        if out.tell() != expected_data_start:
            raise AssertionError("output layout offset mismatch")
        for old_cluster in range(2, old_count + 2):
            data = read_exact(input_stream, cluster_size)
            if old_cluster in mapping:
                # mapping is order preserving, so these writes are sequential.
                out.write(data)
        # Consume the small partial-cluster/trailing remainder of the input so
        # a producer writing to a pipe can finish cleanly.
        while True:
            chunk = input_stream.read(1 << 20)
            if not chunk:
                break
        if out.tell() != expected_data_start + used * cluster_size:
            raise AssertionError("allocated data was not written densely")
        remaining = image_bytes - out.tell()
        if remaining < 0:
            raise AssertionError("output geometry is smaller than its data")
        zeroes = bytes(1 << 20)
        while remaining:
            amount = min(remaining, len(zeroes))
            out.write(zeroes[:amount])
            remaining -= amount

    output_bpb = dict(bpb)
    output_bpb["fatsz"] = new_fatsz
    output_bpb["tot"] = new_total
    output_bpb["root"] = new_root
    patched, directories = patch_directories(
        output_path, output_bpb, partition_start, new_count, mapping, new_root
    )
    actual_bytes = os.path.getsize(output_path)
    if actual_bytes != image_bytes:
        raise AssertionError("output size changed while patching directories")
    print("used clusters: %d" % used)
    print("new cluster count: %d" % new_count)
    print("new FATSz32: %d sectors" % new_fatsz)
    print("image bytes: %d" % actual_bytes)
    print("-size 512,63,%d,%d" % (heads, cylinders))
    print("headroom clusters: %d" % headroom_clusters)
    print("free clusters: %d" % (new_count - used))
    print("patched directory entries: %d in %d directories" % (patched, directories))
    if raised:
        print("headroom raised to meet the FAT32 minimum of 65,525 clusters")
    print("partition start: %d; TotSec32: %d; old partition length: %d" % (
        partition_start, new_total, old_partition_length
    ))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--headroom-mb", type=int, default=128)
    parser.add_argument("--out", required=True)
    parser.add_argument("--in", dest="input_path")
    args = parser.parse_args()
    if args.headroom_mb < 0:
        parser.error("--headroom-mb must be non-negative")
    if args.input_path:
        if os.path.abspath(args.input_path) == os.path.abspath(args.out):
            parser.error("--in and --out must differ")
        with open(args.input_path, "rb") as stream:
            compact(stream, args.out, args.headroom_mb)
    else:
        compact(sys.stdin.buffer, args.out, args.headroom_mb)


if __name__ == "__main__":
    main()
