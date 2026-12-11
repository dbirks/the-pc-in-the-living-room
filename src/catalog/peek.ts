/**
 * Read just enough of a big Archive.org file to answer "what is this?" — a few kilobytes at a
 * time, through the same relay that installs use.
 *
 * Why it is affordable: `Range` is forwarded by both relays (server/archive-relay.mjs and
 * worker/index.mjs allow exactly one `bytes=a-b`) and every file's size is already in the item
 * manifest, so a suffix range is expressible without a HEAD. What we go looking for:
 *
 *  - a **zip**: the End Of Central Directory record near the end and the central directory it
 *    points at, which lists every member name without unpacking anything;
 *  - an **ISO 9660** image (`.iso`/`.img`, or a raw `.bin` track dump at stride 2352/2336/2448):
 *    the Primary Volume Descriptor at LBA 16 and the root directory it names;
 *  - the **first 512 bytes of up to a handful of executables**, which is what separates DOS from
 *    Windows 3.1 from Windows 95: `MZ` alone is a DOS program, `MZ`+`NE` is 16-bit Windows,
 *    `MZ`+`PE` is 32-bit Windows and its `MajorSubsystemVersion` says which Windows (4 = 95/NT4).
 *
 * Measured 2026-12-10 against live items: `DKMMMAHB.iso` (624 MB) answered in 12 requests /
 * ~30 kB — volume `DKMMMAHB`, `DKCODE/MAHB.EXE` PE32 subsystem 4.0 — where the item's own
 * metadata says nothing at all about a platform.
 *
 * Everything here is bounded and every failure is a `note`, never an exception: the caller must
 * be able to say "we could not tell" when Archive.org is slow or the layout is unusual.
 */
import { relayUrl, type ArchiveFileEntry } from '../lib/archive';

export type ExeKind = 'dos' | 'win16' | 'win32' | 'unknown';

export interface PeekExe {
  /** Path inside the image (`DKCODE/MAHB.EXE`). */
  path: string;
  size: number;
  kind: ExeKind;
  /** PE `MajorSubsystemVersion`: 3 = Win3.1/Win32s era, 4 = Windows 95 / NT 4. */
  subsystemVersion?: number;
  /** PE machine (`0x14c` = i386). */
  machine?: number;
}

export interface ItemPeek {
  ok: boolean;
  /** The file that was peeked at. */
  file: string;
  kind: 'zip' | 'iso' | 'none';
  /** Volume label for an ISO, archive name for nothing else. */
  volumeId?: string;
  /** Member / file paths, `/`-separated, upper case as ISO 9660 writes them. */
  members: string[];
  exes: PeekExe[];
  /** What went wrong, in parent-facing words, when `ok` is false. */
  note?: string;
  /** Requests made and bytes moved, for the diagnostics panel and the tests. */
  requests: number;
  bytes: number;
}

/** Never fetch more than this in one peek (a zip's central directory is capped below it). */
export const PEEK_BYTE_CAP = 256 * 1024;
/** Directories walked in an ISO, and entries kept. */
export const PEEK_MAX_DIRS = 6;
export const PEEK_MAX_ENTRIES = 400;
/** Executables whose header we read. */
export const PEEK_MAX_EXES = 8;
/** Largest central directory we will read out of a zip. */
export const PEEK_ZIP_CDIR_CAP = 128 * 1024;

/** Byte offsets of a raw MODE2/2352-style dump: stride, and where the user data starts. */
export const RAW_STRIDES: readonly { stride: number; dataOffset: number }[] = [
  { stride: 2048, dataOffset: 0 },
  { stride: 2352, dataOffset: 24 },
  { stride: 2336, dataOffset: 8 },
  { stride: 2448, dataOffset: 96 },
];

/** Anything that can hand us bytes at an offset — the relay, a File, a test fixture. */
export interface RangeReader {
  read(offset: number, length: number): Promise<Uint8Array>;
  size: number;
}

/** A reader over the same-origin Archive relay; the manifest's own size bounds every request. */
export function relayRangeReader(
  identifier: string,
  file: ArchiveFileEntry,
  init: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): RangeReader {
  const fetchImpl = init.fetchImpl ?? fetch;
  const url = relayUrl(identifier, file.name);
  return {
    size: file.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      const start = Math.max(0, Math.floor(offset));
      const end = Math.min(file.size, start + Math.max(1, Math.ceil(length))) - 1;
      if (end < start) return new Uint8Array(0);
      const response = await fetchImpl(url, {
        signal: init.signal,
        headers: { Range: `bytes=${start}-${end}` },
      });
      if (!response.ok && response.status !== 206) throw new Error(`HTTP ${response.status}`);
      // The byte count is the caller's `counted` wrapper's business (peekItem), not ours.
      return new Uint8Array(await response.arrayBuffer());
    },
  };
}

/** A reader over bytes already in memory (tests, and small downloaded files). */
export function memoryReader(bytes: Uint8Array): RangeReader {
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(Math.max(0, offset), Math.min(bytes.length, offset + length));
    },
  };
}

// ---------------------------------------------------------------------------
// zip: names only, from the central directory
// ---------------------------------------------------------------------------

const EOCD_SIGNATURE = 0x06054b50;
const EOCD64_LOCATOR_SIGNATURE = 0x07064b50;
const EOCD64_SIGNATURE = 0x06064b50;
const CDE_SIGNATURE = 0x02014b50;

/**
 * Central-directory member names out of the *tail* of a zip. Names keep their directory
 * (`BUSYTOWN/CD/BUSYTOWN.CUE`) because that path is what the launcher line needs.
 */
export function zipMemberNames(tail: Uint8Array, fileSize = tail.length): string[] {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let at = tail.length - 22; at >= 0 && at >= tail.length - 66; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) {
      eocd = at;
      break;
    }
  }
  if (eocd === -1) return [];
  let cdOffset = view.getUint32(eocd + 16, true);
  let cdSize = view.getUint32(eocd + 12, true);
  let total = view.getUint32(eocd + 10, true);
  // Zip64: the 32-bit fields are 0xFFFFFFFF and the real numbers sit in the Zip64 EOCD.
  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || total === 0xffff) {
    for (let at = eocd - 20; at >= 0; at -= 4) {
      if (view.getUint32(at, true) !== EOCD64_LOCATOR_SIGNATURE) continue;
      const sixAt = Number(view.getUint32(at + 8, true));
      if (sixAt + 56 > tail.length || view.getUint32(sixAt, true) !== EOCD64_SIGNATURE) break;
      const six = new DataView(tail.buffer, tail.byteOffset + sixAt, 56);
      cdOffset = Number(six.getBigUint64(48, true));
      cdSize = Number(six.getBigUint64(40, true));
      total = Number(six.getBigUint64(32, true));
      break;
    }
  }
  if (!Number.isFinite(cdOffset) || !Number.isFinite(cdSize) || cdSize <= 0) return [];
  // The central directory ends `cdSize + 22` bytes before the end of the file; where it starts,
  // relative to *this buffer*, depends on how much of the file the caller handed over.
  const base = tail.length - (fileSize - cdOffset);
  if (base < 0) return []; // the caller did not fetch far enough back
  const out: string[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let at = base;
  const limit = Math.min(tail.length, base + Math.min(cdSize, PEEK_ZIP_CDIR_CAP));
  for (let seen = 0; at + 46 <= limit && seen < total && out.length < PEEK_MAX_ENTRIES; seen += 1) {
    if (view.getUint32(at, true) !== CDE_SIGNATURE) break;
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const raw = tail.subarray(at + 46, at + 46 + nameLength);
    const name = decoder.decode(raw).replace(/\\/g, '/');
    if (name !== '') out.push(name);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}

// ---------------------------------------------------------------------------
// ISO 9660: the PVD, the root directory, and an executable's header
// ---------------------------------------------------------------------------

const SECTOR = 2048;
const PVD_LBA = 16;

/**
 * A `ByteSource` over a raw track dump: ISO-level offsets are 2048-byte logical blocks, the
 * file keeps them in `stride`-sized sectors with `dataOffset` bytes of sync/header in front.
 * Sector-aligned in, de-interleaved out; the ISO reader only ever asks in whole sectors.
 */
export function rawSectorReader(reader: RangeReader, stride: number, dataOffset: number): RangeReader {
  if (stride === SECTOR && dataOffset === 0) return reader;
  return {
    size: Math.floor((reader.size / stride) * SECTOR),
    async read(offset, length) {
      const first = Math.floor(offset / SECTOR);
      const last = Math.ceil((offset + length) / SECTOR);
      const physStart = first * stride;
      const physLength = Math.min(reader.size - physStart, (last - first) * stride);
      if (physLength <= 0) return new Uint8Array(0);
      const raw = await reader.read(physStart, physLength);
      const sectors = Math.floor(raw.length / stride);
      const out = new Uint8Array(sectors * SECTOR);
      for (let sector = 0; sector < sectors; sector += 1) {
        out.set(raw.subarray(sector * stride + dataOffset, sector * stride + dataOffset + SECTOR), sector * SECTOR);
      }
      const skip = offset - first * SECTOR;
      return out.subarray(skip, Math.min(out.length, skip + length));
    },
  };
}

function ascii(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '').trim();
}

/** Primary Volume Descriptor, or null when the image is not ISO 9660 at this stride. */
export async function readPvd(source: RangeReader): Promise<{ volumeId: string; rootExtent: number; rootSize: number } | null> {
  if (source.size < (PVD_LBA + 1) * SECTOR) return null;
  const pvd = await source.read(PVD_LBA * SECTOR, SECTOR);
  if (pvd.length < SECTOR || ascii(pvd.subarray(1, 6)) !== 'CD001' || pvd[0] !== 1) return null;
  const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
  return {
    volumeId: ascii(pvd.subarray(40, 70)),
    rootExtent: view.getUint32(158, true),
    rootSize: view.getUint32(166, true),
  };
}

interface DirRecord {
  name: string;
  isDirectory: boolean;
  extent: number;
  size: number;
}

/** One directory sector's records (`.`, `..` dropped). Mirrors src/runtime/iso9660.ts. */
export function parseIsoDirectory(bytes: Uint8Array): DirRecord[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: DirRecord[] = [];
  let at = 0;
  while (at + 33 <= bytes.length) {
    const length = bytes[at];
    if (length === 0) {
      at = (Math.floor(at / SECTOR) + 1) * SECTOR;
      continue;
    }
    if (length < 33) break;
    const nameLength = bytes[at + 32];
    const raw = bytes.subarray(at + 33, at + 33 + nameLength);
    const self = nameLength === 1 && raw[0] !== undefined && raw[0] < 2;
    if (!self) {
      out.push({
        name: ascii(raw).replace(/;1$/, ''),
        isDirectory: (bytes[at + 25] & 0x02) !== 0,
        extent: view.getUint32(at + 2, true),
        size: view.getUint32(at + 10, true),
      });
    }
    at += length;
  }
  return out;
}

/** What a PE/NE/flat-MZ header says the program is. `head` is the file's first bytes. */
export function classifyExecutableHead(head: Uint8Array): { kind: ExeKind; subsystemVersion?: number; machine?: number } {
  if (head.length < 64 || head[0] !== 0x4d || head[1] !== 0x5a) return { kind: 'unknown' };
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const signatureAt = view.getUint32(0x3c, true);
  if (!Number.isFinite(signatureAt) || signatureAt < 0 || signatureAt + 4 > head.length) return { kind: 'dos' };
  // Byte compares, not text: a real NE header is `NE` followed by its version (0x0500 seen on
  // HUMANBODY's SETUP.EXE), which a decoded-string equality test would never match.
  const b0 = head[signatureAt] ?? 0;
  const b1 = head[signatureAt + 1] ?? 0;
  const b2 = head[signatureAt + 2] ?? 0;
  const b3 = head[signatureAt + 3] ?? 0;
  if (b0 === 0x4e && b1 === 0x45) return { kind: 'win16' };
  if (b0 === 0x50 && b1 === 0x45 && b2 === 0 && b3 === 0) {
    const optional = signatureAt + 4 + 20;
    const machine = view.getUint16(signatureAt + 4, true);
    if (optional + 70 > head.length) return { kind: 'win32', machine };
    const subsystemVersion = view.getUint16(optional + 48, true);
    return { kind: 'win32', subsystemVersion, machine };
  }
  return { kind: 'dos' };
}

export const EMPTY_PEEK: Omit<ItemPeek, 'file'> = {
  ok: false,
  kind: 'none',
  members: [],
  exes: [],
  requests: 0,
  bytes: 0,
  note: 'nothing read',
};

/**
 * Peek at one published file. `reader` is expected to be `relayRangeReader()`; tests pass
 * `memoryReader()`. Only the file's *shape* is decided here — the caller classifies the item.
 */
export async function peekItem(
  fileName: string,
  reader: RangeReader,
  options: { maxBytes?: number; signal?: AbortSignal } = {},
): Promise<ItemPeek> {
  const cap = options.maxBytes ?? PEEK_BYTE_CAP;
  let moved = 0;
  let requests = 0;
  const counted: RangeReader = {
    size: reader.size,
    async read(offset, length) {
      if (moved >= cap) throw new Error('peek budget used up');
      const bytes = await reader.read(offset, Math.min(length, cap - moved));
      moved += bytes.length;
      requests += 1;
      return bytes;
    },
  };
  const base: ItemPeek = { ok: false, file: fileName, kind: 'none', members: [], exes: [], requests: 0, bytes: 0 };
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith('.zip')) {
      const tailLength = Math.min(reader.size, 1 + PEEK_ZIP_CDIR_CAP + 66);
      const tail = await counted.read(reader.size - tailLength, tailLength);
      const members = zipMemberNames(tail, reader.size);
      return {
        ...base,
        ok: members.length > 0,
        kind: 'zip',
        members,
        note: members.length === 0 ? "the zip's contents index was not readable" : undefined,
        requests,
        bytes: moved,
      };
    }
    if (lower.endsWith('.cue')) {
      const head = await counted.read(0, 2048);
      const text = ascii(head);
      const tracks = [...text.matchAll(/TRACK\s+\d+\s+MODE\d\/(\d+)/gi)].map((match) => Number(match[1]));
      const isRawData = tracks.some((stride) => stride > 2048);
      return {
        ...base,
        ok: true,
        kind: 'none',
        members: [],
        note: isRawData ? 'a cue sheet: the disc is in the .bin beside it' : 'a cue sheet with no data track we can read',
        requests,
        bytes: moved,
      };
    }
    // An image of some kind: find the stride by looking for CD001.
    for (const { stride, dataOffset } of RAW_STRIDES) {
      const source = rawSectorReader(counted, stride, dataOffset);
      const pvd = await readPvd(source);
      if (pvd === null) continue;
      const members: string[] = [];
      const exes: PeekExe[] = [];
      const dirs: { extent: number; size: number; path: string }[] = [{ extent: pvd.rootExtent, size: pvd.rootSize, path: '' }];
      let walked = 0;
      while (dirs.length > 0 && walked < PEEK_MAX_DIRS && members.length < PEEK_MAX_ENTRIES) {
        const dir = dirs.shift()!;
        const bytes = await source.read(dir.extent * SECTOR, Math.ceil(dir.size / SECTOR) * SECTOR);
        for (const record of parseIsoDirectory(bytes)) {
          const path = `${dir.path}${record.name}`;
          members.push(record.isDirectory ? `${path}/` : path);
          if (record.isDirectory && dirs.length < PEEK_MAX_DIRS && walked < PEEK_MAX_DIRS) {
            dirs.push({ extent: record.extent, size: record.size, path: `${path}/` });
          }
        }
        walked += 1;
      }
      members.sort();
      // Header probe, cheapest first: the setup at the root, then anything else.
      const candidates = members
        .map((path) => ({ path }))
        .filter((entry) => /\.(exe|com|bat)$/i.test(entry.path))
        .slice(0, PEEK_MAX_EXES);
      for (const candidate of candidates) {
        const record = candidate.path;
        const found = await findRecord(source, pvd, record);
        if (found === null) continue;
        const head = await source.read(found.extent * SECTOR, Math.min(Math.max(found.size, 512), 512));
        const kind = classifyExecutableHead(head);
        if (kind.kind === 'unknown') continue;
        exes.push({ path: record, size: found.size, ...kind });
        if (exes.length >= PEEK_MAX_EXES) break;
      }
      return {
        ...base,
        ok: members.length > 0,
        kind: 'iso',
        volumeId: pvd.volumeId,
        members,
        exes,
        note: members.length === 0 ? 'the disc has no readable root directory' : undefined,
        requests,
        bytes: moved,
      };
    }
    return { ...base, note: 'not an ISO 9660 disc we can read', requests, bytes: moved };
  } catch (error) {
    return { ...base, note: `the peek stopped early (${String(error instanceof Error ? error.message : error).slice(0, 80)})`, requests, bytes: moved };
  }
}

/** Re-find one directory record by path, so its extent can be read. */
async function findRecord(
  source: RangeReader,
  pvd: { rootExtent: number; rootSize: number },
  path: string,
): Promise<{ extent: number; size: number } | null> {
  const parts = path.split('/');
  let extent = pvd.rootExtent;
  let size = pvd.rootSize;
  for (let index = 0; index < parts.length; index += 1) {
    const bytes = await source.read(extent * SECTOR, Math.ceil(size / SECTOR) * SECTOR);
    const records = parseIsoDirectory(bytes);
    const record = records.find((candidate) => candidate.name === parts[index]);
    if (record === undefined) return null;
    if (index === parts.length - 1) return { extent: record.extent, size: record.size };
    if (!record.isDirectory) return null;
    extent = record.extent;
    size = record.size;
  }
  return null;
}

/** The biggest file worth peeking at: an image or zip, never IA's generated junk. */
export function peekCandidateFile(files: ArchiveFileEntry[]): ArchiveFileEntry | null {
  const peekable = files
    .filter((file) => /\.(zip|iso|img|bin|cue)$/i.test(file.name))
    .filter((file) => file.size > 2048)
    .filter((file) => !/_files\.xml|_meta\.(sqlite|xml)|_archive\.torrent/i.test(file.name))
    .sort((a, b) => b.size - a.size);
  // A .bin whose .cue sibling is published is the disc; the cue is the tiny side of it.
  return peekable.find((file) => !file.name.toLowerCase().endsWith('.cue')) ?? peekable[0] ?? null;
}
