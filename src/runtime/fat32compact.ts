/**
 * Compact an MBR-partitioned FAT32 image in one sequential input pass.
 *
 * The input is not retained: only the MBR/gap, reserved sectors, one FAT, and
 * the old-to-new cluster map are needed while the data area is streamed.  The
 * output is allocated once its geometry is known and is then patched in place
 * while directories are walked.
 */

export interface CompactResult {
  image: Uint8Array;
  cylinders: number;
  heads: number;
  sectors: number;
  usedClusters: number;
  clusters: number;
}

interface Bpb {
  spc: number;
  reserved: number;
  nfats: number;
  root: number;
  fsinfo: number;
  bkboot: number;
  tot: number;
  fatsz: number;
  heads: number;
}

interface Partition {
  index: number;
  start: number;
  length: number;
}

interface Geometry {
  count: number;
  fatsz: number;
  total: number;
}

const SECTOR = 512;
const MASK = 0x0fffffff;
const BAD = 0x0ffffff7;
const EOC_MIN = 0x0ffffff8;
const MIN_FAT32_CLUSTERS = 65525;
const FAT_ENTRIES_PER_SECTOR = SECTOR / 4;
const PROGRESS_INTERVAL = 16 * 1024 * 1024;
const FAT_READ_BLOCK = 64 * 1024;

function u16(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function u32(data: Uint8Array, offset: number): number {
  return (
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24)
  ) >>> 0;
}

function putU16(data: Uint8Array, offset: number, value: number): void {
  data[offset] = value & 0xff;
  data[offset + 1] = (value >>> 8) & 0xff;
}

function putU32(data: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  data[offset] = v & 0xff;
  data[offset + 1] = (v >>> 8) & 0xff;
  data[offset + 2] = (v >>> 16) & 0xff;
  data[offset + 3] = (v >>> 24) & 0xff;
}

function parsePartition(mbr: Uint8Array): Partition {
  if (mbr.length < SECTOR) throw new Error('MBR is missing');
  // The application images have their FAT32 volume in partition slot zero.
  // Do not silently select a different partition when that slot is not FAT32.
  const entry = 446;
  const type = mbr[entry + 4];
  if (type !== 0x0b && type !== 0x0c) {
    throw new Error(`MBR partition 0 is not FAT32 (type 0x${type.toString(16).padStart(2, '0')}; expected 0x0b or 0x0c)`);
  }
  const start = u32(mbr, entry + 8);
  const length = u32(mbr, entry + 12);
  if (start === 0) throw new Error('FAT32 partition starts at sector zero; an MBR gap is required');
  return { index: 0, start, length };
}

function parseBpb(boot: Uint8Array): Bpb {
  if (boot.length < SECTOR) throw new Error('boot sector is missing');
  const bps = u16(boot, 11);
  const spc = boot[13];
  const reserved = u16(boot, 14);
  const nfats = boot[16];
  const rootEnt = u16(boot, 17);
  const tot16 = u16(boot, 19);
  const fatsz16 = u16(boot, 22);
  const tot32 = u32(boot, 32);
  const fatsz32 = u32(boot, 36);
  if (bps !== SECTOR) throw new Error('only 512-byte sectors are supported');
  if (!spc || (spc & (spc - 1)) !== 0) throw new Error('invalid sectors/cluster');
  if (nfats !== 2) throw new Error('the input must contain two FAT copies');
  if (rootEnt || tot16 || fatsz16) throw new Error('input is not a FAT32 BPB');
  if (!tot32 || !fatsz32) throw new Error('missing FAT32 total-sector or FAT-size field');
  if (!reserved) throw new Error('FAT32 reserved-sector count must be nonzero');
  return {
    spc,
    reserved,
    nfats,
    root: u32(boot, 44),
    fsinfo: u16(boot, 48),
    bkboot: u16(boot, 50),
    tot: tot32,
    fatsz: fatsz32,
    heads: u16(boot, 26),
  };
}

/** fatgen103's conservative FAT32 FAT-size calculation (RootDirSectors = 0). */
function fatgenFatsz(totalSectors: number, reserved: number, spc: number, nfats: number): number {
  const tmpval2 = Math.floor((256 * spc + nfats) / 2);
  if (tmpval2 <= 0) throw new Error('invalid fatgen denominator');
  const tmpval1 = totalSectors - reserved;
  return Math.floor((tmpval1 + tmpval2 - 1) / tmpval2);
}

function chooseGeometry(used: number, headroomBytes: number, clusterSize: number, bpb: Bpb): Geometry {
  const headroomClusters = Math.ceil(headroomBytes / clusterSize);
  let count = used + headroomClusters;
  if (!Number.isSafeInteger(count)) throw new Error('compacted cluster count is too large');
  if (count < MIN_FAT32_CLUSTERS) count = MIN_FAT32_CLUSTERS;

  const minimumFatsz = Math.max(1, Math.ceil((count + 2) / FAT_ENTRIES_PER_SECTOR));
  let fatsz = minimumFatsz;
  for (let attempt = 0; attempt < 100000; attempt += 1) {
    const total = bpb.reserved + bpb.nfats * fatsz + count * bpb.spc;
    const calculated = fatgenFatsz(total, bpb.reserved, bpb.spc, bpb.nfats);
    if (fatsz >= calculated) {
      if (fatsz < minimumFatsz) throw new Error('FAT is too small for the compacted cluster count');
      return { count, fatsz, total };
    }
    fatsz += 1;
  }
  throw new Error('could not converge on FATSz32');
}

/** A sequential reader which never retains more than the current input chunk. */
class SequentialReader {
  private readonly iterator: AsyncIterator<Uint8Array>;
  private readonly onProgress?: (readBytes: number) => void;
  private chunk: Uint8Array = new Uint8Array(0);
  private offset = 0;
  private finished = false;
  private consumed = 0;
  private lastProgress = 0;

  constructor(source: AsyncIterable<Uint8Array>, onProgress?: (readBytes: number) => void) {
    this.iterator = source[Symbol.asyncIterator]();
    this.onProgress = onProgress;
  }

  get bytesRead(): number {
    return this.consumed;
  }

  private async fill(): Promise<boolean> {
    while (this.offset >= this.chunk.length) {
      if (this.finished) return false;
      const next = await this.iterator.next();
      if (next.done) {
        this.finished = true;
        this.chunk = new Uint8Array(0);
        return false;
      }
      if (!(next.value instanceof Uint8Array)) throw new Error('input chunks must be Uint8Array values');
      this.chunk = next.value;
      this.offset = 0;
    }
    return true;
  }

  private note(count: number): void {
    this.consumed += count;
    if (this.onProgress && this.consumed - this.lastProgress >= PROGRESS_INTERVAL) {
      this.lastProgress = this.consumed;
      this.onProgress(this.consumed);
    }
  }

  async readExact(length: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(length) || length < 0) throw new Error('negative or invalid read size');
    const result = new Uint8Array(length);
    await this.copyInto(result, 0, length);
    return result;
  }

  async copyInto(target: Uint8Array, targetOffset: number, length: number): Promise<void> {
    if (!Number.isSafeInteger(length) || length < 0) throw new Error('negative or invalid read size');
    let done = 0;
    while (done < length) {
      if (!(await this.fill())) throw new Error('unexpected end of input image');
      const available = this.chunk.length - this.offset;
      const amount = Math.min(length - done, available);
      target.set(this.chunk.subarray(this.offset, this.offset + amount), targetOffset + done);
      this.offset += amount;
      done += amount;
      this.note(amount);
    }
  }

  async discard(length: number): Promise<void> {
    if (!Number.isSafeInteger(length) || length < 0) throw new Error('negative or invalid discard size');
    let done = 0;
    while (done < length) {
      if (!(await this.fill())) throw new Error('unexpected end of input image');
      const amount = Math.min(length - done, this.chunk.length - this.offset);
      this.offset += amount;
      done += amount;
      this.note(amount);
    }
  }

  async drain(): Promise<void> {
    while (await this.fill()) {
      const amount = this.chunk.length - this.offset;
      this.offset = this.chunk.length;
      this.note(amount);
    }
  }
}

/** Read a little-endian FAT into a typed array without retaining a second FAT-sized buffer. */
async function readFat(reader: SequentialReader, bytes: number): Promise<Uint32Array> {
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes % 4 !== 0) throw new Error('invalid FAT size');
  const fat = new Uint32Array(bytes / 4);
  const block = new Uint8Array(Math.min(bytes, FAT_READ_BLOCK));
  let offset = 0;
  while (offset < bytes) {
    const amount = Math.min(block.length, bytes - offset);
    await reader.copyInto(block, 0, amount);
    for (let at = 0; at < amount; at += 4) {
      fat[(offset + at) / 4] = u32(block, at);
    }
    offset += amount;
  }
  return fat;
}

function patchBoot(sector: Uint8Array, offset: number, total: number, fatsz: number, root: number): void {
  putU32(sector, offset + 32, total);
  putU32(sector, offset + 36, fatsz);
  putU32(sector, offset + 44, root);
}

function patchFsInfo(sector: Uint8Array, offset: number, freeCount: number, nextFree: number): void {
  putU32(sector, offset + 488, freeCount);
  putU32(sector, offset + 492, nextFree);
}

function reservedSectorOffset(reservedSectors: number, index: number): number {
  if (!Number.isInteger(index) || index < 0 || index >= reservedSectors) {
    throw new Error('reserved-sector index is outside the reserved area');
  }
  return index * SECTOR;
}

function patchReserved(
  reserved: Uint8Array,
  bpb: Bpb,
  geometry: Geometry,
  root: number,
  used: number,
): void {
  const freeCount = geometry.count - used;
  let nextFree = used + 2;
  if (nextFree > geometry.count + 1) nextFree = 0xffffffff;

  patchBoot(reserved, reservedSectorOffset(bpb.reserved, 0), geometry.total, geometry.fatsz, root);
  if (bpb.fsinfo) {
    patchFsInfo(
      reserved,
      reservedSectorOffset(bpb.reserved, bpb.fsinfo),
      freeCount,
      nextFree,
    );
  }
  if (bpb.bkboot) {
    patchBoot(
      reserved,
      reservedSectorOffset(bpb.reserved, bpb.bkboot),
      geometry.total,
      geometry.fatsz,
      root,
    );
    // The backup boot record is followed by its own FSInfo and third boot sector.
    patchFsInfo(
      reserved,
      reservedSectorOffset(bpb.reserved, bpb.bkboot + 1),
      freeCount,
      nextFree,
    );
  }
}

/** Dot entries are aliases; their names still need their cluster fields patched. */
function isDotEntry(data: Uint8Array, offset: number): boolean {
  let baseEnd = 8;
  while (baseEnd > 0 && data[offset + baseEnd - 1] === 0x20) baseEnd -= 1;
  let extensionEnd = 11;
  while (extensionEnd > 8 && data[offset + extensionEnd - 1] === 0x20) extensionEnd -= 1;
  if (extensionEnd !== 8) return false;
  if (baseEnd === 1) return data[offset] === 0x2e;
  if (baseEnd === 2) return data[offset] === 0x2e && data[offset + 1] === 0x2e;
  return false;
}

/** Patch first-cluster fields in every reachable directory in the output image. */
function patchDirectories(
  image: Uint8Array,
  bpb: Bpb,
  partitionStart: number,
  geometry: Geometry,
  mapping: Uint32Array,
  newRoot: number,
): void {
  const fatOffset = (partitionStart + bpb.reserved) * SECTOR;
  const dataStart = (partitionStart + bpb.reserved + bpb.nfats * geometry.fatsz) * SECTOR;
  const clusterSize = SECTOR * bpb.spc;

  const directoryChain = (first: number): number[] => {
    if (first < 2 || first > geometry.count + 1) {
      throw new Error(`invalid directory first cluster ${first}`);
    }
    const chain: number[] = [];
    const seen = new Set<number>();
    let current = first;
    for (;;) {
      if (current < 2 || current > geometry.count + 1) throw new Error(`invalid cluster in directory chain ${current}`);
      if (seen.has(current)) throw new Error(`cycle in directory chain at cluster ${current}`);
      seen.add(current);
      chain.push(current);
      const value = u32(image, fatOffset + current * 4) & MASK;
      if (value >= EOC_MIN) return chain;
      if (value < 2 || value > geometry.count + 1) {
        throw new Error(`invalid directory chain link ${current} -> ${value}`);
      }
      current = value;
    }
  };

  const visited = new Set<number>();
  const pending = [newRoot];
  for (let pendingAt = 0; pendingAt < pending.length; pendingAt += 1) {
    const first = pending[pendingAt];
    if (visited.has(first)) continue;
    visited.add(first);
    const chain = directoryChain(first);
    let stop = false;
    for (const cluster of chain) {
      if (stop) break;
      const clusterOffset = dataStart + (cluster - 2) * clusterSize;
      for (let entryOffset = 0; entryOffset < clusterSize; entryOffset += 32) {
        const at = clusterOffset + entryOffset;
        const firstByte = image[at];
        if (firstByte === 0x00) {
          stop = true;
          break;
        }
        const attr = image[at + 11];
        if (firstByte === 0xe5 || attr === 0x0f || (attr & 0x08) !== 0) continue;

        const oldFirst = u16(image, at + 20) * 0x10000 + u16(image, at + 26);
        let newFirst = 0;
        if (oldFirst !== 0) {
          if (oldFirst < 2 || oldFirst >= mapping.length || mapping[oldFirst] === 0) {
            throw new Error(`directory entry points to unallocated old cluster ${oldFirst}`);
          }
          newFirst = mapping[oldFirst];
        }
        putU16(image, at + 20, (newFirst >>> 16) & 0xffff);
        putU16(image, at + 26, newFirst & 0xffff);

        if ((attr & 0x10) !== 0 && !isDotEntry(image, at) && newFirst !== 0) {
          pending.push(newFirst);
        }
      }
    }
  }
}

/**
 * Stream and compact a FAT32 disk image.
 *
 * `totalBytes`, when supplied, is the expected complete input length.  The
 * input is drained after the old data area so pipe producers can finish, and
 * both that length and the partition's minimum length are checked.
 */
export async function compactFat32(
  source: AsyncIterable<Uint8Array>,
  opts: {
    headroomBytes: number;
    totalBytes?: number;
    onProgress?: (readBytes: number) => void;
  },
): Promise<CompactResult> {
  if (!Number.isSafeInteger(opts.headroomBytes) || opts.headroomBytes < 0) {
    throw new Error('headroomBytes must be a non-negative safe integer');
  }
  if (opts.totalBytes !== undefined && (!Number.isSafeInteger(opts.totalBytes) || opts.totalBytes < 0)) {
    throw new Error('totalBytes must be a non-negative safe integer');
  }

  const reader = new SequentialReader(source, opts.onProgress);
  const firstSector = await reader.readExact(SECTOR);
  const partition = parsePartition(firstSector);

  // Keep the MBR and its gap as metadata until the output size is known.
  const gap = new Uint8Array(partition.start * SECTOR);
  gap.set(firstSector, 0);
  await reader.copyInto(gap, SECTOR, (partition.start - 1) * SECTOR);

  const boot = await reader.readExact(SECTOR);
  const bpb = parseBpb(boot);
  const reserved = new Uint8Array(bpb.reserved * SECTOR);
  reserved.set(boot, 0);
  await reader.copyInto(reserved, SECTOR, (bpb.reserved - 1) * SECTOR);

  const oldFatBytes = bpb.fatsz * SECTOR;
  const oldFat = await readFat(reader, oldFatBytes);
  const dataSectors = bpb.tot - (bpb.reserved + bpb.nfats * bpb.fatsz);
  if (dataSectors < 0) throw new Error('invalid old FAT32 geometry');
  const oldCount = Math.floor(dataSectors / bpb.spc);
  if (oldFat.length < oldCount + 2) throw new Error('old FAT does not cover the data area');
  const clusterSize = SECTOR * bpb.spc;

  // Assign new cluster numbers in original order, then validate every link
  // before allocating or changing the output.
  const mapping = new Uint32Array(oldCount + 2);
  let used = 0;
  for (let cluster = 2; cluster < oldCount + 2; cluster += 1) {
    const value = oldFat[cluster] & MASK;
    if (value === 0 || value === BAD) continue;
    if (value < 2 && value < EOC_MIN) throw new Error(`reserved FAT entry at cluster ${cluster}`);
    mapping[cluster] = used + 2;
    used += 1;
  }
  if (bpb.root < 2 || bpb.root >= mapping.length || mapping[bpb.root] === 0) {
    throw new Error('root directory cluster is not allocated');
  }
  for (let cluster = 2; cluster < oldCount + 2; cluster += 1) {
    if (mapping[cluster] === 0) continue;
    const value = oldFat[cluster] & MASK;
    if (value >= EOC_MIN) continue;
    if (value < 2 || value > oldCount + 1 || mapping[value] === 0) {
      throw new Error(`invalid old FAT link ${cluster} -> ${value}`);
    }
  }

  const geometry = chooseGeometry(used, opts.headroomBytes, clusterSize, bpb);
  const newRoot = mapping[bpb.root];
  // The installer uses the conventional 255-head/63-sector DOS geometry.
  const heads = 255;
  const sectors = 63;
  const cylinderSectors = heads * sectors;
  const cylinders = Math.ceil((partition.start + geometry.total) / cylinderSectors);
  const imageBytes = cylinders * cylinderSectors * SECTOR;
  if (!Number.isSafeInteger(imageBytes)) throw new Error('compacted image is too large');
  const dataStart = (partition.start + bpb.reserved + bpb.nfats * geometry.fatsz) * SECTOR;
  if (dataStart + used * clusterSize > imageBytes) throw new Error('output geometry is smaller than its data');

  // This is the sole output-sized allocation.  It is zero-filled, so the
  // unused tail and all dropped clusters need no separate zero-writing pass.
  const image = new Uint8Array(imageBytes);
  const gapWithPatch = gap;
  const mbrEntry = 446 + partition.index * 16;
  gapWithPatch[mbrEntry + 5] = 0xfe;
  gapWithPatch[mbrEntry + 6] = 0xff;
  gapWithPatch[mbrEntry + 7] = 0xff;
  putU32(gapWithPatch, mbrEntry + 12, geometry.total);
  patchReserved(reserved, bpb, geometry, newRoot, used);
  image.set(gapWithPatch, 0);
  image.set(reserved, gap.length);

  const fat1Offset = gap.length + reserved.length;
  const fat2Offset = fat1Offset + geometry.fatsz * SECTOR;
  putU32(image, fat1Offset, oldFat[0]);
  putU32(image, fat1Offset + 4, oldFat[1]);
  putU32(image, fat2Offset, oldFat[0]);
  putU32(image, fat2Offset + 4, oldFat[1]);
  for (let oldCluster = 2; oldCluster < oldCount + 2; oldCluster += 1) {
    const newCluster = mapping[oldCluster];
    if (newCluster === 0) continue;
    const value = oldFat[oldCluster] & MASK;
    const newValue = value >= EOC_MIN ? value : mapping[value];
    putU32(image, fat1Offset + newCluster * 4, newValue);
    putU32(image, fat2Offset + newCluster * 4, newValue);
  }

  // FAT #1 has been consumed; position the sequential reader at the old data.
  await reader.discard((bpb.nfats - 1) * oldFatBytes);

  for (let oldCluster = 2; oldCluster < oldCount + 2; oldCluster += 1) {
    const newCluster = mapping[oldCluster];
    if (newCluster === 0) {
      await reader.discard(clusterSize);
    } else {
      const outputOffset = dataStart + (newCluster - 2) * clusterSize;
      await reader.copyInto(image, outputOffset, clusterSize);
    }
  }
  await reader.drain();

  const partitionLength = partition.length || bpb.tot;
  const minimumInputBytes = (partition.start + partitionLength) * SECTOR;
  if (reader.bytesRead < minimumInputBytes) {
    throw new Error(`truncated input image: received ${reader.bytesRead} bytes, expected at least ${minimumInputBytes}`);
  }
  if (opts.totalBytes !== undefined && reader.bytesRead !== opts.totalBytes) {
    throw new Error(`input length mismatch: received ${reader.bytesRead} bytes, expected ${opts.totalBytes}`);
  }

  patchDirectories(image, bpb, partition.start, geometry, mapping, newRoot);
  return { image, cylinders, heads, sectors, usedClusters: used, clusters: geometry.count };
}
