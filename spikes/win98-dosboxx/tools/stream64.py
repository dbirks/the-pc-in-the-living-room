# Write the raw Deflate64 stream of one zip member, decompressed, to stdout.
import sys, struct, inflate64
zp, member = sys.argv[1], sys.argv[2]
import zipfile
zi = zipfile.ZipFile(zp).getinfo(member)
f = open(zp, 'rb'); f.seek(zi.header_offset); h = f.read(30)
n, e = struct.unpack('<HH', h[26:30]); f.seek(zi.header_offset + 30 + n + e)
left = zi.compress_size; d = inflate64.Inflater(); out = sys.stdout.buffer
while left:
    chunk = f.read(min(left, 1 << 20)); left -= len(chunk)
    try: out.write(d.inflate(chunk))
    except BrokenPipeError: break
