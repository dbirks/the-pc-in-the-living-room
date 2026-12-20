import { describe, expect, it } from 'vitest';
import { compactFat32 } from '../../src/runtime/fat32compact';

const SECTOR = 512;
const START = 63;
const RESERVED = 32;
const SPC = 1;
const MIN_CLUSTERS = 65525;
const OLD_CLUSTERS = 70000;
const OLD_FAT_SECTORS = 552;
const OLD_TOTAL = RESERVED + 2 * OLD_FAT_SECTORS + OLD_CLUSTERS * SPC;
const OLD_ROOT = 25;
const MASK = 0x0fffffff;
const BAD = 0x0ffffff7;
const EOC_MIN = 0x0ffffff8;
const EOC = 0x0fffffff;

function put16(data: Uint8Array, offset: number, value: number): void {
  data[offset] = value & 0xff;
  data[offset + 1] = (value >>> 8) & 0xff;
}

function put32(data: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  data[offset] = v & 0xff;
  data[offset + 1] = (v >>> 8) & 0xff;
  data[offset + 2] = (v >>> 16) & 0xff;
  data[offset + 3] = (v >>> 24) & 0xff;
}

function get16(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function get32(data: Uint8Array, offset: number): number {
  return (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0;
}

function ascii(value: string): Uint8Array {
  const result = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i += 1) result[i] = value.charCodeAt(i) & 0xff;
  return result;
}

function pattern(length: number, seed: number): Uint8Array {
  const result = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    result[i] = state >>> 24;
  }
  return result;
}

function directoryEntry(name: string, extension: string, attr: number, first: number, size: number): Uint8Array {
  const entry = new Uint8Array(32);
  const rawName = `${name.padEnd(8, ' ').slice(0, 8)}${extension.padEnd(3, ' ').slice(0, 3)}`;
  entry.set(ascii(rawName), 0);
  entry[11] = attr;
  put16(entry, 20, (first >>> 16) & 0xffff);
  put16(entry, 26, first & 0xffff);
  put32(entry, 28, size);
  return entry;
}

function deletedEntry(name = 'DELETED', extension = 'TXT', first = 40): Uint8Array {
  const entry = directoryEntry(name, extension, 0x20, first, 10);
  entry[0] = 0xe5;
  return entry;
}

function longNameEntry(): Uint8Array {
  const entry = new Uint8Array(32);
  entry.fill(0x20);
  entry[0] = 0x41;
  entry[11] = 0x0f;
  // These fields would be invalid if the LFN record were patched as a file.
  put16(entry, 20, 0);
  put16(entry, 26, 40);
  return entry;
}

const FRAG = pattern(1200, 0x1234);
const OTHER = pattern(100, 0x5678);
const INNER = pattern(600, 0x9abc);

function writeFile(
  image: Uint8Array,
  dataStart: number,
  clusters: readonly number[],
  contents: Uint8Array,
): void {
  let sourceOffset = 0;
  for (const cluster of clusters) {
    const amount = Math.min(SECTOR, contents.length - sourceOffset);
    if (amount > 0) {
      image.set(contents.subarray(sourceOffset, sourceOffset + amount), dataStart + (cluster - 2) * SECTOR);
    }
    sourceOffset += amount;
  }
  if (sourceOffset !== contents.length) throw new Error('fixture file does not fit its chain');
}

function writeEntries(image: Uint8Array, cluster: number, entries: readonly Uint8Array[]): void {
  let offset = (cluster - 2) * SECTOR + (START + RESERVED + 2 * OLD_FAT_SECTORS) * SECTOR;
  for (const entry of entries) {
    image.set(entry, offset);
    offset += entry.length;
  }
}

/** Build a complete, valid-enough FAT32 image with deliberately awkward allocation. */
function makeFixture(): Uint8Array {
  const image = new Uint8Array((START + OLD_TOTAL) * SECTOR);
  const dataStart = (START + RESERVED + 2 * OLD_FAT_SECTORS) * SECTOR;

  // MBR and the gap.  Partition slot zero is FAT32 LBA, type 0x0c.
  image[447] = 1;
  image[448] = 1;
  image[450] = 0x0c;
  image[451] = 0xfe;
  image[452] = 0xff;
  image[453] = 0xff;
  put32(image, 454, START);
  put32(image, 458, OLD_TOTAL);
  image[510] = 0x55;
  image[511] = 0xaa;
  for (let sector = 1; sector < START; sector += 1) image[sector * SECTOR] = sector;

  const boot = new Uint8Array(SECTOR);
  boot.set([0xeb, 0x58, 0x90], 0);
  boot.set(ascii('MSWIN4.1'), 3);
  put16(boot, 11, SECTOR);
  boot[13] = SPC;
  put16(boot, 14, RESERVED);
  boot[16] = 2;
  boot[21] = 0xf8;
  put16(boot, 24, 63);
  put16(boot, 26, 255);
  put32(boot, 28, START);
  put32(boot, 32, OLD_TOTAL);
  put32(boot, 36, OLD_FAT_SECTORS);
  put32(boot, 44, OLD_ROOT);
  put16(boot, 48, 1);
  put16(boot, 50, 6);
  boot[64] = 0x80;
  boot[66] = 0x29;
  boot[510] = 0x55;
  boot[511] = 0xaa;

  const reservedStart = START * SECTOR;
  image.set(boot, reservedStart);
  image.set(boot, reservedStart + 6 * SECTOR);
  const fsinfo = new Uint8Array(SECTOR);
  put32(fsinfo, 0, 0x41615252);
  put32(fsinfo, 484, 0x61417272);
  put32(fsinfo, 508, 0xaa550000);
  // Deliberately stale values: compaction must replace both copies.
  put32(fsinfo, 488, 123);
  put32(fsinfo, 492, 456);
  image.set(fsinfo, reservedStart + SECTOR);
  image.set(fsinfo, reservedStart + 7 * SECTOR);

  const fat = new Uint32Array(OLD_FAT_SECTORS * (SECTOR / 4));
  fat[0] = 0x0ffffff8;
  fat[1] = 0xffffffff;
  const links: Record<number, number> = {
    7: 12,
    10: 7,
    12: EOC,
    15: 18,
    18: EOC,
    20: EOC,
    25: EOC,
    30: 31,
    31: EOC,
    50: BAD,
  };
  for (const [cluster, value] of Object.entries(links)) fat[Number(cluster)] = value;
  for (let copy = 0; copy < 2; copy += 1) {
    const fatStart = (START + RESERVED + copy * OLD_FAT_SECTORS) * SECTOR;
    for (let i = 0; i < fat.length; i += 1) put32(image, fatStart + i * 4, fat[i]);
  }

  // The fragmented file is 10 -> 7 -> 12.  Its neighbors are free, and the
  // directory and root clusters are also outside the dense output order.
  writeFile(image, dataStart, [10, 7, 12], FRAG);
  writeFile(image, dataStart, [20], OTHER);
  writeFile(image, dataStart, [15, 18], INNER);

  const rootEntries = [
    directoryEntry('VOLUME', '', 0x08, 40, 0),
    longNameEntry(),
    directoryEntry('FRAG', 'BIN', 0x20, 10, FRAG.length),
    directoryEntry('OTHER', 'BIN', 0x20, 20, OTHER.length),
    directoryEntry('ZERO', 'DAT', 0x20, 0, 0),
    directoryEntry('SUBDIR', '', 0x10, 30, 0),
    deletedEntry(),
  ];
  writeEntries(image, OLD_ROOT, rootEntries);

  // Fill the first subdirectory cluster completely: deleted records are skipped,
  // not treated as the end-of-directory marker, so the second cluster is walked.
  const subdirectoryEntries = [
    directoryEntry('.', '', 0x10, 30, 0),
    directoryEntry('..', '', 0x10, OLD_ROOT, 0),
  ];
  while (subdirectoryEntries.length < SECTOR / 32) subdirectoryEntries.push(deletedEntry('PAD', '', 0));
  writeEntries(image, 30, subdirectoryEntries);
  writeEntries(image, 31, [directoryEntry('INNER', 'TXT', 0x20, 15, INNER.length), new Uint8Array(32)]);

  return image;
}

async function* oddChunks(image: Uint8Array, size = 7777): AsyncIterable<Uint8Array> {
  for (let offset = 0; offset < image.length; offset += size) {
    yield image.subarray(offset, Math.min(offset + size, image.length));
  }
}

interface Layout {
  start: number;
  reserved: number;
  nfats: number;
  fatsz: number;
  total: number;
  root: number;
  spc: number;
  clusterCount: number;
  fatOffset: number;
  dataStart: number;
}

interface Entry {
  name: string;
  attr: number;
  first: number;
  size: number;
}

function readLayout(image: Uint8Array): Layout {
  const start = get32(image, 454);
  const boot = start * SECTOR;
  const reserved = get16(image, boot + 14);
  const nfats = image[boot + 16];
  const fatsz = get32(image, boot + 36);
  const total = get32(image, boot + 32);
  const spc = image[boot + 13];
  const dataSectors = total - (reserved + nfats * fatsz);
  return {
    start,
    reserved,
    nfats,
    fatsz,
    total,
    root: get32(image, boot + 44),
    spc,
    clusterCount: Math.floor(dataSectors / spc),
    fatOffset: (start + reserved) * SECTOR,
    dataStart: (start + reserved + nfats * fatsz) * SECTOR,
  };
}

function readChain(image: Uint8Array, layout: Layout, first: number): number[] {
  if (first === 0) return [];
  const chain: number[] = [];
  const seen = new Set<number>();
  let current = first;
  for (;;) {
    if (current < 2 || current > layout.clusterCount + 1 || seen.has(current)) {
      throw new Error(`invalid output chain at ${current}`);
    }
    seen.add(current);
    chain.push(current);
    const value = get32(image, layout.fatOffset + current * 4) & MASK;
    if (value >= EOC_MIN) return chain;
    if (value < 2 || value > layout.clusterCount + 1) throw new Error(`invalid output link ${current} -> ${value}`);
    current = value;
  }
}

function entryName(image: Uint8Array, offset: number): string {
  let baseEnd = 8;
  while (baseEnd > 0 && image[offset + baseEnd - 1] === 0x20) baseEnd -= 1;
  let extensionEnd = 11;
  while (extensionEnd > 8 && image[offset + extensionEnd - 1] === 0x20) extensionEnd -= 1;
  let name = '';
  for (let i = 0; i < baseEnd; i += 1) name += String.fromCharCode(image[offset + i]);
  if (extensionEnd > 8) {
    name += '.';
    for (let i = 8; i < extensionEnd; i += 1) name += String.fromCharCode(image[offset + i]);
  }
  return name;
}

/** A small independent output reader; it does not use the compactor's mapping. */
function readDirectory(image: Uint8Array, layout: Layout, first: number): Entry[] {
  const result: Entry[] = [];
  let stop = false;
  for (const cluster of readChain(image, layout, first)) {
    if (stop) break;
    const clusterOffset = layout.dataStart + (cluster - 2) * layout.spc * SECTOR;
    for (let entryOffset = 0; entryOffset < layout.spc * SECTOR; entryOffset += 32) {
      const at = clusterOffset + entryOffset;
      const firstByte = image[at];
      if (firstByte === 0) {
        stop = true;
        break;
      }
      const attr = image[at + 11];
      if (firstByte === 0xe5 || attr === 0x0f || (attr & 0x08) !== 0) continue;
      result.push({
        name: entryName(image, at),
        attr,
        first: get16(image, at + 20) * 0x10000 + get16(image, at + 26),
        size: get32(image, at + 28),
      });
    }
  }
  return result;
}

function readFile(image: Uint8Array, layout: Layout, entry: Entry): Uint8Array {
  if (entry.size === 0) return new Uint8Array(0);
  const chain = readChain(image, layout, entry.first);
  const bytes = new Uint8Array(chain.length * layout.spc * SECTOR);
  let offset = 0;
  for (const cluster of chain) {
    const clusterOffset = layout.dataStart + (cluster - 2) * layout.spc * SECTOR;
    const amount = layout.spc * SECTOR;
    bytes.set(image.subarray(clusterOffset, clusterOffset + amount), offset);
    offset += amount;
  }
  if (bytes.length < entry.size) throw new Error(`short file ${entry.name}`);
  return bytes.subarray(0, entry.size);
}

const fixture = makeFixture();

describe('compactFat32', () => {
  it('streams odd chunks and preserves every file while densely remapping FAT32', async () => {
    const progress: number[] = [];
    const result = await compactFat32(oddChunks(fixture), {
      headroomBytes: 0,
      totalBytes: fixture.length,
      onProgress: (readBytes) => progress.push(readBytes),
    });

    expect(result.usedClusters).toBe(9);
    expect(result.clusters).toBe(MIN_CLUSTERS);
    expect(result.heads).toBe(255);
    expect(result.sectors).toBe(63);
    expect(result.cylinders).toBe(5);
    expect(result.image.length).toBe(result.cylinders * result.heads * result.sectors * SECTOR);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress.every((value, index) => index === 0 || value > progress[index - 1])).toBe(true);

    const layout = readLayout(result.image);
    expect(layout.clusterCount).toBe(result.clusters);
    expect(layout.total).not.toBe(OLD_TOTAL);
    expect(layout.fatsz).not.toBe(OLD_FAT_SECTORS);
    expect(layout.root).toBe(8); // old root 25 is the eighth allocated cluster
    expect(get32(result.image, 458)).toBe(layout.total);
    expect(result.image[451]).toBe(0xfe);
    expect(result.image[452]).toBe(0xff);
    expect(result.image[453]).toBe(0xff);

    const fatBytes = layout.fatsz * SECTOR;
    expect(result.image.subarray(layout.fatOffset, layout.fatOffset + fatBytes)).toEqual(
      result.image.subarray(layout.fatOffset + fatBytes, layout.fatOffset + 2 * fatBytes),
    );

    const allocated: number[] = [];
    for (let cluster = 2; cluster < layout.clusterCount + 2; cluster += 1) {
      const value = get32(result.image, layout.fatOffset + cluster * 4) & MASK;
      if (value !== 0 && value !== BAD) allocated.push(cluster);
    }
    expect(allocated).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const rootEntries = readDirectory(result.image, layout, layout.root);
    expect(rootEntries.map((entry) => entry.name)).toEqual(['FRAG.BIN', 'OTHER.BIN', 'ZERO.DAT', 'SUBDIR']);
    const frag = rootEntries.find((entry) => entry.name === 'FRAG.BIN');
    const other = rootEntries.find((entry) => entry.name === 'OTHER.BIN');
    const zero = rootEntries.find((entry) => entry.name === 'ZERO.DAT');
    const subdir = rootEntries.find((entry) => entry.name === 'SUBDIR');
    expect(frag).toBeDefined();
    expect(other).toBeDefined();
    expect(zero).toBeDefined();
    expect(subdir).toBeDefined();
    if (!frag || !other || !zero || !subdir) throw new Error('missing fixture entries');

    expect(readFile(result.image, layout, frag)).toEqual(FRAG);
    expect(readFile(result.image, layout, other)).toEqual(OTHER);
    expect(readFile(result.image, layout, zero)).toEqual(new Uint8Array(0));
    expect(zero.first).toBe(0);
    expect(readChain(result.image, layout, frag.first)).toHaveLength(3);
    expect(readChain(result.image, layout, other.first)).toHaveLength(1);

    const subdirectoryEntries = readDirectory(result.image, layout, subdir.first);
    expect(subdirectoryEntries.map((entry) => entry.name)).toEqual(['.', '..', 'INNER.TXT']);
    const dot = subdirectoryEntries.find((entry) => entry.name === '.');
    const dotdot = subdirectoryEntries.find((entry) => entry.name === '..');
    const inner = subdirectoryEntries.find((entry) => entry.name === 'INNER.TXT');
    expect(dot?.first).toBe(subdir.first);
    expect(dotdot?.first).toBe(layout.root);
    expect(inner).toBeDefined();
    if (!inner) throw new Error('missing inner file');
    expect(readFile(result.image, layout, inner)).toEqual(INNER);
    expect(readChain(result.image, layout, inner.first)).toHaveLength(2);

    for (const sector of [1, 7]) {
      const at = (START + sector) * SECTOR;
      expect(get32(result.image, at + 488)).toBe(result.clusters - result.usedClusters);
      expect(get32(result.image, at + 492)).toBe(result.usedClusters + 2);
    }
    for (const sector of [0, 6]) {
      const at = (START + sector) * SECTOR;
      expect(get32(result.image, at + 32)).toBe(layout.total);
      expect(get32(result.image, at + 36)).toBe(layout.fatsz);
      expect(get32(result.image, at + 44)).toBe(layout.root);
    }
  });

  it('rejects a non-FAT32 partition slot zero', async () => {
    const mbr = fixture.slice(0, SECTOR);
    mbr[450] = 0x06;
    await expect(compactFat32(oddChunks(mbr), { headroomBytes: 0 })).rejects.toThrow(/not FAT32/);
  });

  it('rejects a truncated data stream', async () => {
    const dataStart = (START + RESERVED + 2 * OLD_FAT_SECTORS) * SECTOR;
    const truncated = fixture.subarray(0, dataStart + SECTOR);
    await expect(compactFat32(oddChunks(truncated), { headroomBytes: 0 })).rejects.toThrow(/unexpected end/);
  });
});

