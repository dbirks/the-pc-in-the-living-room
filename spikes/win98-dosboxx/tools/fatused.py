# Stream windows98.img from the zip (no extraction) and count allocated FAT clusters.
import sys, zipfile, struct
name = "windows98.img"
f = sys.stdin.buffer
mbr = f.read(512); pos = 512
for i in range(4):
    e = mbr[446+i*16:462+i*16]
    if e[4]: print('part', i, 'type', hex(e[4]), 'boot', hex(e[0]), 'lba', *struct.unpack('<II', e[8:16]))
lba = struct.unpack('<I', mbr[454:458])[0]
f.read(lba*512 - pos); pos = lba*512
bs = f.read(512); pos += 512
bps, spc, res, nf = struct.unpack_from('<HBHB', bs, 11); tot16 = struct.unpack_from('<H', bs, 19)[0]; tot32 = struct.unpack_from('<I', bs, 32)[0]
spf16 = struct.unpack_from('<H', bs, 22)[0]; spf32 = struct.unpack_from('<I', bs, 36)[0]
fat32 = spf16 == 0; spf = spf32 if fat32 else spf16
print('OEM', bs[3:11], 'bps', bps, 'spc', spc, 'res', res, 'fats', nf, 'total sectors', tot32 or tot16, 'spf', spf, 'FAT32' if fat32 else 'FAT16', 'label', bs[71 if fat32 else 43:82 if fat32 else 54])
f.read((res-1)*bps); fat = f.read(spf*bps)
w = 4 if fat32 else 2; n = len(fat)//w
vals = struct.unpack(f'<{n}{"I" if fat32 else "H"}', fat[:n*w])
used = sum(1 for v in vals[2:] if (v & 0x0FFFFFFF if fat32 else v) != 0)
clus = spc*bps
print(f'clusters {n-2}, used {used}, used bytes {used*clus/1e6:.1f} MB, cluster {clus} B')
# highest used cluster (how far data reaches)
hi = max((i for i, v in enumerate(vals) if i >= 2 and (v & 0x0FFFFFFF if fat32 else v) != 0), default=0)
print('highest used cluster', hi, f'-> data reaches {(hi*clus)/1e6:.1f} MB into the data area')
