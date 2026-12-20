/**
 * Random access to the logical 2048-byte sectors of a raw CD track.
 *
 * `isoFrom` accepts plain ISO images as well as MODE1/MODE2 raw dumps. The
 * directory and file readers in `fat16.ts` work in logical ISO offsets, so this
 * small view lets them read the original OPFS file without first writing a
 * second, re-framed copy of the disc. Reads are coalesced into roughly 2 MiB
 * raw blocks; no file payload is held whole.
 */
import { fileSource, SECTOR, type ByteSource, type RawIsoShape } from './iso9660';

const MAX_RAW_BLOCK = 2 * 1024 * 1024;

/** A logical ISO view over a raw track described by `shape`. */
export function rawIsoByteSource(file: File, shape: RawIsoShape, sectors: number): ByteSource {
  const raw = fileSource(file);
  const size = sectors * SECTOR;
  return {
    size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      if (length <= 0 || offset >= size) return new Uint8Array(0);
      const start = Math.max(0, Math.trunc(offset));
      const end = Math.min(size, Math.trunc(offset + length));
      if (end <= start) return new Uint8Array(0);
      const out = new Uint8Array(end - start);
      let at = start;
      while (at < end) {
        const firstSector = Math.floor(at / SECTOR);
        const lastSector = Math.floor((end - 1) / SECTOR);
        const maxSectors = Math.max(1, Math.floor(MAX_RAW_BLOCK / shape.stride));
        const count = Math.min(maxSectors, lastSector - firstSector + 1);
        const rawStart = firstSector * shape.stride;
        const rawEnd = (firstSector + count - 1) * shape.stride + shape.offset + SECTOR;
        const rawBytes = await raw.read(rawStart, rawEnd - rawStart);
        if (rawBytes.length !== rawEnd - rawStart) {
          throw new Error(`short read in raw ISO at sector ${firstSector}`);
        }
        const chunkEnd = Math.min(end, (firstSector + count) * SECTOR);
        for (let sector = firstSector; sector < firstSector + count; sector += 1) {
          const logicalStart = sector * SECTOR;
          const from = Math.max(logicalStart, at);
          const to = Math.min(logicalStart + SECTOR, chunkEnd);
          if (from >= to) continue;
          const index = sector - firstSector;
          const dataStart = index * shape.stride + shape.offset + (from - logicalStart);
          out.set(rawBytes.subarray(dataStart, dataStart + (to - from)), from - start);
        }
        at = chunkEnd;
      }
      return out;
    },
  };
}
