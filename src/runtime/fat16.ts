/**
 * fat16 — hand an ISO 9660 disc to a Windows guest as a *hard disk*.
 *
 * Why this file exists: the Windows 95 runtime (DOSBox-X in js-dos) gives the
 * guest no CD drive at all — `imgmount … -t iso` in the wasm build only ever
 * becomes an emulated MSCDEX letter, which a Windows guest does not see
 * (docs/adr/0032). An IDE *hard disk* does reach it, so a CD game's disc is
 * copied into an MBR + FAT16 image and attached as the second drive, where
 * Windows shows it as `D:` and the game runs from it. `spikes/win95-hdd/mkfat.py`
 * proved that shape on the real DK Multiply disc; this is its TypeScript port,
 * streaming: the ISO is read out of OPFS a slice at a time and the image comes
 * out a chunk at a time, so a 624 MB disc never lands in RAM (its image is
 * bigger than that, and a phone gives a tab far less).
 *
 * The layout mirrors mkfat.py field for field, so both tools agree byte for byte
 * on one disc with one set of options:
 *
 *   LBA 0            MBR, one bootable partition, type 0x06, start LBA 63
 *                    (= head 1 sector 1 of cylinder 0), ending on a cylinder
 *                    boundary; CHS saturated at 1023/254/63.
 *   LBA 63           FAT16 boot sector: OEM `MSWIN4.1`, media 0xF8, two FATs,
 *                    512 root entries, `FAT16   ` file system id, extended boot
 *                    signature 0x29.
 *   + 32 reserved    FAT1, FAT2, the fixed root directory, then the data area in
 *                    32 KiB clusters (64 sectors).
 *
 * Geometry defaults are the ones the spike boots with (heads 16, 63 spt, 64 spc,
 * 32 reserved, 512 root entries, margin 1.01, partition type 0x06 at LBA 63). The
 * cylinder count comes from the same deliberately over-generous formula as the
 * Python, including its `want * spc` term: an image that is too small fails at
 * boot, one that is too big only wastes a little OPFS.
 *
 * Directory entries keep the primary 8.3 name exactly as mkfat.py's `fat_name()`
 * makes it. When `listIso` found a differing Joliet name, standard VFAT LFN
 * records are written before that short entry; a disc without Joliet retains
 * the old bytes. All timestamps are the fixed 1997-09-12 00:00:00 so rebuilds
 * are byte identical. mkfat.py also gives the *root* directory a cluster
 * allocation even though its records live in the fixed region, and points every top-level `..`
 * at it; that quirk is ported too, because it moves every other cluster number.
 *
 * The reader (`fat16ReadDir` / `fat16ReadFile`) is deliberately more tolerant
 * than the writer: it decodes VFAT long names as well, since the same call is
 * used to verify a *prepared Windows C: drive*, which Microsoft's setup wrote and
 * which is full of `PROGRA~1`-style pairs.
 *
 * Offsets and structure: MS "Microsoft FAT Specification" (r07.pdf) §3 FAT,
 * §4 directory, §5 boot sector; https://wiki.osdev.org/FAT ;
 * https://wiki.osdev.org/ISO_9660 ; the two independent readers this port is
 * checked against are `spikes/win95-hdd/checkfat.py` and the spike's
 * `fat16.py`. ECMA-130's multi-extent directory records are resolved the same way
 * mkfat.py's `Iso` class does, which is what makes the disc's largest files
 * arrive whole.
 */

import type { ByteSource } from './iso9660';

// ---------------------------------------------------------------------------
// constants: the geometry the spike boots with
// ---------------------------------------------------------------------------

/** Bytes per sector on the disk image. */
const BPS = 512;
/** Bytes per sector in an ISO 9660 image (ECMA-119 §7.7 — always 2048). */
const SECT = 2048;
/** Heads reported to the BIOS and used for the CHS fields. */
const HEADS = 16;
/** Sectors per track. */
const SPT = 63;
/** Sectors per cluster: 64 * 512 = a 32 KiB cluster. */
const SPC = 64;
/** Reserved sectors before the first FAT, which hold the boot sector. */
const RES = 32;
/** Root directory entries; FAT16 keeps them in a fixed region. */
const ROOTENTS = 512;
/** First sector of the partition: head 1, sector 1 of cylinder 0. */
const START_LBA = 63;
/** Headroom on the cluster need; 1.01 is what the shipped image used. */
const DEFAULT_MARGIN = 1.01;
/** The BIOS legacy geometry floor: DOS 6.x will not boot a smaller disk. */
const MIN_CYLINDERS = 306;

const SECTORS_PER_CYLINDER = HEADS * SPT;
const CYLINDER_BYTES = SECTORS_PER_CYLINDER * BPS;
const CLUSTER_BYTES = SPC * BPS;
const ROOT_DIR_SECTORS = Math.ceil((ROOTENTS * 32) / BPS);
/** 00:00:00 and 1997-09-12, packed the DOS way. */
const DOS_TIME = 0;
const DOS_DATE = ((1997 - 1980) << 9) | (9 << 5) | 12;
/** Cluster values that end a chain, and the largest cluster FAT16 addresses. */
const FREE_CLUSTER = 0x0000;
const END_OF_CHAIN = 0xfff8;
const MAX_CLUSTERS = 65534;
/** File bytes are handed to the consumer in blocks of at most this much. */
const BLOCK = 64 * 1024;
/** Structures and zero runs are cut into chunks of at most this much. */
const CHUNK = 1024 * 1024;

// ---------------------------------------------------------------------------
// byte helpers
// ---------------------------------------------------------------------------

/**
 * Decode an on-volume identifier. Level 1 ISO names and FAT 8.3 names are 7-bit;
 * the control bytes are kept as they are, because a directory record's `.` is
 * literally the byte 0x00 and `..` is 0x01, and a byte at or above 0x80 becomes
 * U+FFFD — which then fails the FAT name check loudly instead of quietly writing
 * a name the guest cannot find.
 */
function decodeName(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte < 0x80 ? String.fromCharCode(byte) : '\uFFFD';
  return out;
}

/** Joliet identifiers are big-endian UCS-2, unlike the FAT reader's UTF-16LE. */
function decodeJolietName(bytes: Uint8Array): string {
  let out = '';
  for (let at = 0; at + 1 < bytes.length; at += 2) {
    out += String.fromCharCode((bytes[at] << 8) | bytes[at + 1]);
  }
  return out;
}

function encodeName(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function joined(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** `length` bytes at `offset`, refusing to accept a short read. */
async function readExact(source: ByteSource, offset: number, length: number): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array(0);
  const out = new Uint8Array(length);
  let at = 0;
  while (at < length) {
    const chunk = await source.read(offset + at, length - at);
    const take = Math.min(chunk.length, length - at);
    if (take === 0) throw new Error(`short read at ${offset + at} of ${length} bytes`);
    out.set(chunk.subarray(0, take), at);
    at += take;
  }
  return out;
}

function hexBytes(text: string): Uint8Array {
  const clean = text.replace(/[\s_]/g, '');
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error(`patch hex is not hex: ${text}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/** A shared block of zeros, so a sparse 100 MB of free space costs 1 MB. */
let zeroBlock: Uint8Array | null = null;
function zeros(length: number): Uint8Array {
  zeroBlock ??= new Uint8Array(CHUNK);
  if (length > zeroBlock.length) {
    const parts: Uint8Array[] = [];
    let left = length;
    while (left > 0) {
      const take = Math.min(left, zeroBlock.length);
      parts.push(zeros(take));
      left -= take;
    }
    return joined(...parts);
  }
  return zeroBlock.subarray(0, length);
}

// ---------------------------------------------------------------------------
// ISO 9660 reading: the record resolution mkfat.py's Iso class does
// ---------------------------------------------------------------------------

/** One file or directory of the source disc. */
export interface IsoEntry {
  /** `/`-separated, upper case, `;1` stripped, no leading `/`. */
  path: string;
  /** File size in bytes; a directory's size is not carried across. */
  size: number;
  /** The disc's extents in order; multi-extent files are joined by `openIsoFile`. */
  extents: { lba: number; size: number }[];
  dir: boolean;
  /**
   * Joliet last-component name, original case and `;1` stripped; only when it
   * differs from the 8.3 name.
   */
  longName?: string;
}

/** A whole disc. */
export interface IsoImage {
  volumeId: string;
  entries: IsoEntry[];
}

interface RawRecord {
  lba: number;
  size: number;
  flags: number;
  name: string;
}

/**
 * One directory extent, with ECMA-130's same-name record groups resolved to one
 * entry each. mkfat.py had to do this because the retail disc carries a 0-byte
 * twin after some files and true multi-extent chains (flag 0x08) for its largest
 * ones; a reader that takes the first record of such a group sees either a
 * 0-byte file or a truncated one.
 */
async function directoryRecords(source: ByteSource, lba: number, size: number, joliet = false): Promise<ResolvedEntry[]> {
  if (size > (4 << 20)) throw new Error(`implausible directory size ${size} at LBA ${lba}`);
  const buf = await readExact(source, lba * SECT, size);
  const raw: RawRecord[] = [];
  let at = 0;
  while (at < buf.length) {
    const length = buf[at];
    if (length === 0) {
      at = (Math.floor(at / SECT) + 1) * SECT; // the gap left by the no-crossing rule
      continue;
    }
    if (at + length > buf.length) break;
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const nameLength = buf[at + 32];
    const identifier = buf.subarray(at + 33, at + 33 + nameLength);
    // The one-byte . and .. identifiers are not UCS-2 strings. For a Joliet
    // file identifier, only a final ;1 version is removed; other semicolons
    // remain part of the long name.
    const name = joliet
      ? (nameLength === 1 && identifier[0] < 2 ? decodeName(identifier) : decodeJolietName(identifier)).replace(/;1$/, '')
      : decodeName(identifier).split(';')[0];
    raw.push({
      lba: view.getUint32(at + 2, true),
      size: view.getUint32(at + 10, true),
      flags: buf[at + 25],
      name,
    });
    at += length;
  }

  const groups: { name: string; recs: RawRecord[] }[] = [];
  for (const record of raw) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.name === record.name) last.recs.push(record);
    else groups.push({ name: record.name, recs: [record] });
  }

  const out: ResolvedEntry[] = [];
  for (const group of groups) {
    const multi = group.recs.some((record) => (record.flags & 0x08) !== 0);
    const sized = group.recs.filter((record) => record.size > 0);
    let chosen: RawRecord;
    let extents: { lba: number; size: number }[];
    let total: number;
    if (multi && sized.length > 1) {
      chosen = sized[0]; // a chain starts at its first extent
      extents = sized.map((record) => ({ lba: record.lba, size: record.size }));
      total = sized.reduce((sum, record) => sum + record.size, 0);
    } else {
      // extension records and 0-byte twins: the biggest record is the whole file.
      chosen = sized.length > 0 ? sized.reduce((best, r) => (r.size > best.size ? r : best)) : group.recs[0];
      extents = [{ lba: chosen.lba, size: chosen.size }];
      total = chosen.size;
    }
    out.push({
      name: group.name,
      dir: (chosen.flags & 0x02) !== 0,
      size: total,
      lba: chosen.lba,
      extents,
    });
  }
  // A self record's identifier is the single byte 0x00, the parent's 0x01; the
  // decoder shows both as control characters, so no control character is ever a
  // name a FAT image may carry.
  return out.filter((entry) => entry.name !== '' && entry.name !== '.' && !hasControlChar(entry.name));
}

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f || code === 0xfffd) return true;
  }
  return false;
}

interface ResolvedEntry {
  name: string;
  dir: boolean;
  size: number;
  /** Where a directory's own records start (the chosen record's extent). */
  lba: number;
  extents: { lba: number; size: number }[];
}

interface IsoDirectoryNode {
  children: IsoDirectoryChild[];
}

interface IsoDirectoryChild {
  record: ResolvedEntry;
  /** Set for the primary tree; the Joliet tree only supplies names. */
  entry: IsoEntry | null;
  directory: IsoDirectoryNode | null;
}

/** Read either directory tree, retaining the parent/child relationships. */
async function readIsoTree(
  source: ByteSource,
  rootLba: number,
  rootSize: number,
  joliet: boolean,
): Promise<{ root: IsoDirectoryNode; entries: IsoEntry[] }> {
  const entries: IsoEntry[] = [];
  const walk = async (lba: number, size: number, prefix: string[]): Promise<IsoDirectoryNode> => {
    const node: IsoDirectoryNode = { children: [] };
    for (const record of await directoryRecords(source, lba, size, joliet)) {
      const path = [...prefix, record.name];
      let entry: IsoEntry | null = null;
      if (!joliet) {
        entry = record.dir
          ? { path: path.join('/'), size: 0, extents: [{ lba: record.lba, size: record.size }], dir: true }
          : { path: path.join('/'), size: record.size, extents: record.extents, dir: false };
        entries.push(entry);
      }
      const child: IsoDirectoryChild = { record, entry, directory: null };
      node.children.push(child);
      if (record.dir) child.directory = await walk(record.lba, record.size, path);
    }
    return node;
  };
  return { root: await walk(rootLba, rootSize, []), entries };
}

/** The first extent is the identity shared by the primary and Joliet file trees. */
function firstExtent(record: ResolvedEntry): number {
  return record.extents[0]?.lba ?? record.lba;
}

/**
 * A directory's contents are a useful second key on real Joliet discs: the SVD
 * has its own directory extents, while both trees point at the same file data.
 * The extent/parent match above remains the first choice; this signature is only
 * used to pair directories within the same already-matched parent.
 */
function directorySignatures(root: IsoDirectoryNode): WeakMap<IsoDirectoryNode, string> {
  const signatures = new WeakMap<IsoDirectoryNode, string>();
  const visiting = new Set<IsoDirectoryNode>();
  const visit = (node: IsoDirectoryNode): string => {
    const cached = signatures.get(node);
    if (cached !== undefined) return cached;
    if (visiting.has(node)) return 'cycle';
    visiting.add(node);
    const files = node.children
      .filter((child) => !child.record.dir)
      .map((child) => firstExtent(child.record))
      .sort((a, b) => a - b);
    const dirs = node.children
      .filter((child) => child.record.dir)
      .map((child) => child.directory === null ? 'missing' : visit(child.directory))
      .sort();
    visiting.delete(node);
    const signature = JSON.stringify([files, dirs]);
    signatures.set(node, signature);
    return signature;
  };
  visit(root);
  return signatures;
}

/** Carry Joliet's last-component names onto the primary entries. */
function correlateJoliet(jolietRoot: IsoDirectoryNode, primaryRoot: IsoDirectoryNode): void {
  const jolietSignatures = directorySignatures(jolietRoot);
  const primarySignatures = directorySignatures(primaryRoot);
  const correlate = (joliet: IsoDirectoryNode, primary: IsoDirectoryNode): void => {
    const used = new Set<IsoDirectoryChild>();
    const matches = new Map<IsoDirectoryChild, IsoDirectoryChild>();
    const extentKey = (child: IsoDirectoryChild): string => `${child.record.dir ? 'd' : 'f'}:${firstExtent(child.record)}`;
    const primaryByExtent = new Map<string, IsoDirectoryChild[]>();
    const jolietByExtent = new Map<string, IsoDirectoryChild[]>();
    const index = (map: Map<string, IsoDirectoryChild[]>, child: IsoDirectoryChild): void => {
      const key = extentKey(child);
      const list = map.get(key) ?? [];
      list.push(child);
      map.set(key, list);
    };
    for (const child of primary.children) index(primaryByExtent, child);
    for (const child of joliet.children) index(jolietByExtent, child);

    // First use the contract's shared extent identity, within this parent only.
    // Zero-byte files can share an extent number; an ambiguous key is left
    // unmatched rather than assigning one file's Joliet name to another.
    for (const jChild of joliet.children) {
      const key = extentKey(jChild);
      const pCandidates = primaryByExtent.get(key) ?? [];
      const jCandidates = jolietByExtent.get(key) ?? [];
      if (pCandidates.length === 1 && jCandidates.length === 1) {
        const match = pCandidates[0]!;
        matches.set(jChild, match);
        used.add(match);
      }
    }

    // A normal Joliet directory has a different extent from its primary twin.
    // Pair those only when their extent-based contents identify one candidate.
    for (const jChild of joliet.children) {
      const jDirectory = jChild.directory;
      if (matches.has(jChild) || !jChild.record.dir || jDirectory === null) continue;
      const candidates = primary.children.filter((pChild) =>
        !used.has(pChild)
        && pChild.record.dir
        && pChild.directory !== null
        && jolietSignatures.get(jDirectory) === primarySignatures.get(pChild.directory));
      // Empty directories can have identical signatures. If more than one
      // candidate remains, leave the name unset rather than guess by order.
      if (candidates.length === 1) {
        const match = candidates[0]!;
        matches.set(jChild, match);
        used.add(match);
      }
    }

    for (const jChild of joliet.children) {
      const pChild = matches.get(jChild);
      if (pChild?.entry == null) continue;
      const longName = jChild.record.name;
      const shortName = tail(pChild.entry.path);
      if (longName !== '' && longName.toUpperCase() !== shortName.toUpperCase()) {
        pChild.entry.longName = longName;
      }
      if (jChild.directory !== null && pChild.directory !== null) correlate(jChild.directory, pChild.directory);
    }
  };
  correlate(jolietRoot, primaryRoot);
}

interface JolietRoot {
  lba: number;
  size: number;
}

/** Find a Joliet SVD in the descriptor set, without assuming it is sector 17. */
async function findJolietRoot(source: ByteSource): Promise<JolietRoot | null> {
  for (let sector = 16; (sector + 1) * SECT <= source.size; sector += 1) {
    const descriptor = await readExact(source, sector * SECT, SECT);
    if (decodeName(descriptor.subarray(1, 6)) !== 'CD001') return null;
    if (descriptor[0] === 255) return null;
    const jolietEscape = descriptor[88] === 0x25 && descriptor[89] === 0x2f
      && (descriptor[90] === 0x40 || descriptor[90] === 0x43 || descriptor[90] === 0x45);
    if (descriptor[0] === 2 && jolietEscape) {
      const view = new DataView(descriptor.buffer, descriptor.byteOffset, descriptor.byteLength);
      return { lba: view.getUint32(158, true), size: view.getUint32(166, true) };
    }
  }
  return null;
}

/**
 * Walk a whole ISO 9660 image: PVD at sector 16, 2048-byte sectors, files joined
 * across their extents. Directories are listed too, with `dir: true`, so the
 * caller can rebuild the tree as well as the contents. A Joliet SVD supplies
 * optional original-case long names without changing the primary paths.
 */
export async function listIso(source: ByteSource): Promise<IsoImage> {
  if (source.size < 17 * SECT) throw new Error(`not an ISO 9660 image: ${source.size} bytes`);
  const pvd = await readExact(source, 16 * SECT, SECT);
  if (pvd[0] !== 1 || decodeName(pvd.subarray(1, 6)) !== 'CD001') {
    throw new Error(`not an ISO 9660 image: ${JSON.stringify(decodeName(pvd.subarray(0, 8)))}`);
  }
  const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
  const volumeId = decodeName(pvd.subarray(40, 72)).trim();
  const rootLba = view.getUint32(158, true); // the both-byte root record at PVD 156
  const rootSize = view.getUint32(166, true);
  const joliet = await findJolietRoot(source);
  const primary = await readIsoTree(source, rootLba, rootSize, false);
  if (joliet !== null) {
    const supplementary = await readIsoTree(source, joliet.lba, joliet.size, true);
    correlateJoliet(supplementary.root, primary.root);
  }
  return { volumeId, entries: primary.entries };
}

/**
 * One ISO file's bytes, joined across its extents, in blocks of at most 64 KiB.
 * Re-opens cleanly: nothing is cached, so two passes read the disc twice.
 */
export async function* openIsoFile(source: ByteSource, entry: IsoEntry): AsyncIterable<Uint8Array> {
  const buffer = new Uint8Array(BLOCK);
  let filled = 0;
  let left = entry.size;
  for (const extent of entry.extents) {
    let want = Math.min(extent.size, left);
    left -= want;
    let at = extent.lba * SECT;
    while (want > 0) {
      const room = BLOCK - filled;
      const take = Math.min(room, want);
      const chunk = await source.read(at, take);
      if (chunk.length === 0) throw new Error(`short read in ISO at LBA ${at / SECT}`);
      buffer.set(chunk.subarray(0, take), filled);
      filled += take;
      at += take;
      want -= take;
      if (filled === BLOCK) {
        yield buffer.slice(0, filled);
        filled = 0;
      }
    }
  }
  if (filled > 0) yield buffer.slice(0, filled);
}

// ---------------------------------------------------------------------------
// 8.3 names and directory entries
// ---------------------------------------------------------------------------

const BAD_NAME_CHARS = '\\/:|<>*?",';

/** mkfat.py's `fat_name()`: the two space-padded fields of a directory entry. */
function fatNameParts(name: string): { base: Uint8Array; ext: Uint8Array } {
  const dot = name.indexOf('.');
  const base = (dot < 0 ? name : name.slice(0, dot)).toUpperCase();
  const ext = dot < 0 ? '' : name.slice(dot + 1).toUpperCase();
  if (base.length > 8 || ext.length > 3 || base === '') throw new Error(`name does not fit 8.3: ${name}`);
  for (const char of base + ext) {
    if (BAD_NAME_CHARS.includes(char) || char.charCodeAt(0) < 32 || char.charCodeAt(0) > 0x7e) {
      throw new Error(`illegal FAT character in ${name}`);
    }
  }
  return {
    base: encodeName(base.padEnd(8, ' ')),
    ext: encodeName(ext.padEnd(3, ' ')),
  };
}

const nameBytes = (name: string): Uint8Array => {
  const parts = fatNameParts(name);
  return joined(parts.base, parts.ext);
};

/** A directory's own record name: `.` or `..`, both fields space padded as DOS writes them. */
function dotName(name: string): Uint8Array {
  const out = new Uint8Array(11).fill(0x20);
  out.set(encodeName(name), 0);
  return out;
}

/** The last segment of a path; always there, because a path never ends in `/`. */
const tail = (path: string): string => path.split('/').pop() ?? path;

/** Python's `sorted()` over a path tuple: segment by segment, shorter first. */
function comparePaths(a: string, b: string): number {
  const one = a === '' ? [] : a.split('/');
  const two = b === '' ? [] : b.split('/');
  for (let i = 0; i < Math.min(one.length, two.length); i += 1) {
    if (one[i] !== two[i]) return one[i] < two[i] ? -1 : 1;
  }
  return one.length - two.length;
}

/** One 32-byte directory entry, the bytes mkfat.py's `dir_entry()` writes. */
function dirEntry(name: Uint8Array, attr: number, cluster: number, size: number): Uint8Array {
  const out = new Uint8Array(32);
  out.set(name, 0);
  out[11] = attr;
  const view = new DataView(out.buffer);
  view.setUint16(14, DOS_TIME, true); // creation time
  view.setUint16(16, DOS_DATE, true); // creation date
  view.setUint16(18, DOS_DATE, true); // last access date
  view.setUint16(20, (cluster >> 16) & 0xffff, true); // high word, unused by FAT16
  view.setUint16(22, DOS_TIME, true); // last write time
  view.setUint16(24, DOS_DATE, true); // last write date
  view.setUint16(26, cluster & 0xffff, true); // first cluster
  view.setUint32(28, size >>> 0, true);
  return out;
}

/** Number of 32-byte VFAT records needed for a UTF-16 code-unit name. */
function lfnRecordCount(longName: string | undefined): number {
  if (longName === undefined || longName.length === 0) return 0;
  return Math.ceil(longName.length / 13);
}

/**
 * Standard VFAT LFN records, physically highest sequence first. Sequence 1
 * owns the first 13 UTF-16 code units and sits immediately before the 8.3
 * record; the highest sequence carries 0x40. The name is NUL terminated and
 * then 0xFFFF padded whenever the final record has room.
 */
function lfnEntries(longName: string, shortName: Uint8Array): Uint8Array[] {
  if (longName.length > 255) throw new Error(`VFAT long name is too long: ${longName}`);
  const count = lfnRecordCount(longName);
  if (count === 0) return [];
  const checksum = shortNameChecksum(shortName);
  const records: Uint8Array[] = [];
  for (let physical = 0; physical < count; physical += 1) {
    const sequence = count - physical;
    const out = new Uint8Array(32);
    out[0] = sequence | (physical === 0 ? 0x40 : 0);
    out[11] = 0x0f;
    out[13] = checksum;
    for (const [at, slots, first] of [[1, 5, 0], [14, 6, 5], [28, 2, 11]] as const) {
      for (let slot = 0; slot < slots; slot += 1) {
        const used = (sequence - 1) * 13 + first + slot;
        const code = used < longName.length
          ? longName.charCodeAt(used)
          : used === longName.length ? 0x0000 : 0xffff;
        out[at + slot * 2] = code & 0xff;
        out[at + slot * 2 + 1] = code >> 8;
      }
    }
    records.push(out);
  }
  return records;
}

/** The 3-byte CHS triple of a partition table entry, saturated the DOS way. */
function chs(lba: number): Uint8Array {
  let cylinder = Math.floor(lba / SECTORS_PER_CYLINDER);
  let head = Math.floor((lba % SECTORS_PER_CYLINDER) / SPT);
  let sector = (lba % SPT) + 1;
  if (cylinder > 1023) {
    cylinder = 1023;
    head = HEADS - 1;
    sector = SPT;
  }
  return new Uint8Array([head & 0xff, ((((cylinder >> 8) & 3) << 6) | (sector & 0x3f)) & 0xff, cylinder & 0xff]);
}

// ---------------------------------------------------------------------------
// the tree, the plan, the layout
// ---------------------------------------------------------------------------

/** A byte range to fix up in a file while it streams into the image. */
export interface BytePatch {
  /** Path of the file inside the image, exactly as it appears in `entries`. */
  path: string;
  /** Offset in that file. */
  offset: number;
  /** Hex; the bytes that had better be there. */
  expect: string;
  /** Hex; the same length as `expect`. */
  replace: string;
}

export interface Fat16DiskInput {
  /** Volume label, 1..11 characters, e.g. `DKMMMAHB`. */
  label: string;
  /** The disc: directories and files, from `listIso` or built by hand. */
  entries: IsoEntry[];
  /** A fresh stream of one file's bytes. */
  open(e: IsoEntry): AsyncIterable<Uint8Array>;
  /** Fixups applied as the file streams; a mismatch aborts the whole build. */
  patches?: BytePatch[];
  /** Small files the app adds itself (`LRPC/RUN.REG`); directories come into being. */
  extraFiles?: { path: string; bytes: Uint8Array }[];
  /** Headroom on the cluster need; the shipped image used 1.01. */
  margin?: number;
}

export interface Fat16Plan {
  /** Image size in bytes: always a whole number of 16*63*512 byte cylinders. */
  totalBytes: number;
  cylinders: number;
  /** Data clusters on the volume. */
  clusters: number;
  /** Always 64: 32 KiB clusters, the geometry the spike boots with. */
  sectorsPerCluster: number;
}

interface FileNode {
  path: string;
  size: number;
  entry: IsoEntry | null;
  bytes: Uint8Array | null;
  cluster: number;
}

interface DirNode {
  path: string;
  children: (DirNode | FileNode)[];
  cluster: number;
  clusters: number;
  longName?: string;
}

/** One subdirectory's records, ready to drop into the data area. */
interface DirBody {
  /** Byte offset of the cluster its records start in. */
  cluster: number;
  bytes: Uint8Array;
}

const isDirNode = (node: DirNode | FileNode): node is DirNode => (node as DirNode).children !== undefined;

function nodeLongName(node: DirNode | FileNode): string | undefined {
  const longName = isDirNode(node) ? node.longName : node.entry?.longName;
  if (longName === undefined || longName.toUpperCase() === tail(node.path).toUpperCase()) return undefined;
  return longName;
}

/** mkfat.py's `dclust()`, plus every VFAT record belonging to a child. */
const dirClusterCount = (children: (DirNode | FileNode)[]): number => {
  const records = children.reduce((sum, child) => sum + 1 + lfnRecordCount(nodeLongName(child)), 2);
  return Math.max(1, Math.ceil((records * 32) / CLUSTER_BYTES));
};

/** The short entry and, when present, its LFN records in on-disk order. */
function childEntries(child: DirNode | FileNode): Uint8Array[] {
  const name = nameBytes(tail(child.path));
  const short = isDirNode(child)
    ? dirEntry(name, 0x10, child.cluster, 0)
    : dirEntry(name, 0x20, child.cluster, child.size);
  return [...lfnEntries(nodeLongName(child) ?? '', name), short];
}

interface Tree {
  dirs: DirNode[];
  files: FileNode[];
}

/** Collect the tree, the extra files and the patch list out of a request. */
function buildTree(input: Fat16DiskInput): Tree {
  const root: DirNode = { path: '', children: [], cluster: 0, clusters: 0 };
  const dirsByPath = new Map<string, DirNode>([['', root]]);
  const files = new Map<string, FileNode>();

  const dirAt = (path: string, longName?: string): DirNode => {
    const existing = dirsByPath.get(path);
    if (existing !== undefined) {
      if (longName !== undefined) existing.longName = longName;
      return existing;
    }
    const segments = path.split('/');
    const parent = dirAt(segments.slice(0, -1).join('/'));
    const node: DirNode = { path, children: [], cluster: 0, clusters: 0 };
    if (longName !== undefined) node.longName = longName;
    dirsByPath.set(path, node);
    parent.children.push(node);
    return node;
  };

  const addFile = (path: string, size: number, entry: IsoEntry | null, bytes: Uint8Array | null): void => {
    if (files.has(path) || dirsByPath.has(path)) throw new Error(`${path}: listed twice for this image`);
    const node: FileNode = { path, size, entry, bytes, cluster: 0 };
    files.set(path, node);
    dirAt(path.split('/').slice(0, -1).join('/')).children.push(node);
  };

  // Directories first, so a file's parent always exists when the file arrives.
  for (const entry of input.entries) {
    if (entry.dir) dirAt(entry.path, entry.longName);
  }
  for (const entry of input.entries) {
    if (!entry.dir) addFile(entry.path, entry.size, entry, null);
  }
  for (const extra of input.extraFiles ?? []) addFile(extra.path, extra.bytes.length, null, extra.bytes);

  return {
    dirs: [...dirsByPath.values()].sort((a, b) => comparePaths(a.path, b.path)),
    files: [...files.values()].sort((a, b) => comparePaths(a.path, b.path)),
  };
}

/** The FAT size that goes with a partition, iterated to a fixed point. */
function fatSize(partitionSectors: number): { clusters: number; fatSectors: number } {
  const clustersWith = (fatSectors: number): number =>
    Math.floor((partitionSectors - RES - 2 * fatSectors - ROOT_DIR_SECTORS) / SPC);
  let fatSectors = 4;
  for (let round = 0; round < 8; round += 1) {
    fatSectors = Math.max(1, Math.ceil(((clustersWith(fatSectors) + 2) * 2) / BPS));
  }
  return { clusters: clustersWith(fatSectors), fatSectors };
}

function clustersNeeded(tree: Tree): number {
  const fileClusters = tree.files.reduce((sum, file) => sum + (file.size === 0 ? 0 : Math.ceil(file.size / CLUSTER_BYTES)), 0);
  const dirClusters = tree.dirs.reduce((sum, dir) => sum + dirClusterCount(dir.children), 0);
  return fileClusters + dirClusters;
}

/**
 * The geometry from sizes alone — no file byte is read, so an installer can ask
 * for the space before it copies anything. Cylinders are rounded up to a whole
 * cylinder and never fall below the 306-cylinder BIOS legacy value, which is why
 * even a test disc produces a ~158 MB image.
 */
export function planFat16Disk(input: Fat16DiskInput): Fat16Plan {
  const need = clustersNeeded(buildTree(input));
  const margin = input.margin ?? DEFAULT_MARGIN;
  // mkfat.py adds clusters and sectors together and multiplies the lot by `spc`,
  // which overestimates the fixed overhead sixty-four-fold. That is the formula
  // the image that boots was cut with, so it is the formula that stays.
  const want = Math.ceil(need * margin) + RES + ROOT_DIR_SECTORS + 16;
  const cylinders = Math.max(MIN_CYLINDERS, Math.ceil((want * SPC + START_LBA) / SECTORS_PER_CYLINDER));
  return {
    totalBytes: cylinders * CYLINDER_BYTES,
    cylinders,
    clusters: fatSize(cylinders * SECTORS_PER_CYLINDER - START_LBA).clusters,
    sectorsPerCluster: SPC,
  };
}

interface Patch extends BytePatch {
  at: number;
  expectBytes: Uint8Array;
  replaceBytes: Uint8Array;
  done: boolean;
}

interface Layout {
  label: string;
  partitionSectors: number;
  fatSectors: number;
  clusters: number;
  fat: Uint16Array;
  root: Uint8Array;
  dirBodies: DirBody[];
  files: FileNode[];
  patches: Map<string, Patch[]>;
}

/** Every structure the writer needs; the file bytes are still unread. */
function buildLayout(input: Fat16DiskInput, plan: Fat16Plan): Layout {
  if (plan.sectorsPerCluster !== SPC) throw new Error(`this writer only does ${SPC} sectors per cluster`);
  const label = input.label.toUpperCase();
  if (label.length === 0 || label.length > 11) throw new Error(`volume label must be 1 to 11 characters: ${input.label}`);
  // A label's directory record is its 11 raw bytes, not an 8.3 name: `PUZZLEBOBBL` is a valid label
  // (Puzzle Bobble 2X's disc, 2026-12-19). For a label of 8 or fewer characters this is the same
  // bytes `nameBytes` gives, so the DKMMMAHB image stays byte-identical to mkfat.py's.
  const labelBytes = encodeName(label.padEnd(11, ' '));

  const tree = buildTree(input);
  const need = clustersNeeded(tree);
  const partitionSectors = plan.cylinders * SECTORS_PER_CYLINDER - START_LBA;
  const { clusters, fatSectors } = fatSize(partitionSectors);
  if (clusters < need) throw new Error(`image too small: ${need} clusters needed, ${clusters} fit — raise the margin`);
  if (clusters > MAX_CLUSTERS) throw new Error('too many clusters for FAT16 — need FAT32');

  const fat = new Uint16Array(fatSectors * (BPS / 2));
  fat[0] = 0xfff8;
  fat[1] = 0xffff;
  let next = 2;
  const allocate = (count: number): number => {
    if (count === 0) return 0;
    if (next + count > clusters + 2) throw new Error('out of clusters');
    const first = next;
    for (let i = 0; i < count; i += 1) fat[first + i] = i === count - 1 ? 0xffff : first + i + 1;
    next += count;
    return first;
  };

  // Directories claim their clusters first, in path order with the root first,
  // then the files in path order: mkfat.py's allocation order, and so the order
  // the data area is written in.
  for (const dir of tree.dirs) {
    dir.clusters = dirClusterCount(dir.children);
    dir.cluster = allocate(dir.clusters);
  }
  for (const file of tree.files) file.cluster = file.size === 0 ? 0 : allocate(Math.ceil(file.size / CLUSTER_BYTES));
  const clusterOfDir = new Map(tree.dirs.map((dir) => [dir.path, dir.cluster]));

  // The fixed root directory: the volume label, then the root's children by name.
  const rootEntries: Uint8Array[] = [dirEntry(labelBytes, 0x08, 0, 0)];
  const rootChildren = [...tree.dirs[0].children].sort((a, b) => comparePaths(a.path, b.path));
  for (const child of rootChildren) rootEntries.push(...childEntries(child));
  // The root is a fixed 512-slot region. If long names would overflow it, the root keeps
  // 8.3 names only (as before Joliet support) rather than failing the whole install.
  if (rootEntries.length * 32 > ROOT_DIR_SECTORS * BPS) {
    rootEntries.length = 1;
    for (const child of rootChildren) rootEntries.push(childEntries(child).at(-1)!);
  }
  const rootBytes = joined(...rootEntries);
  if (rootBytes.length > ROOT_DIR_SECTORS * BPS) throw new Error('root directory overflow');

  // Every subdirectory body: `.`, `..`, then the children by name, zero padded to
  // the whole clusters allocated for it.
  const dirBodies: DirBody[] = [];
  for (const dir of tree.dirs) {
    if (dir.path === '') continue;
    const parentPath = dir.path.split('/').slice(0, -1).join('/');
    const parts: Uint8Array[] = [
      dirEntry(dotName('.'), 0x10, dir.cluster, 0),
      // `..` of a top-level directory names the root, and the root has a cluster
      // allocation of its own even though its records live in the fixed region.
      dirEntry(dotName('..'), 0x10, clusterOfDir.get(parentPath) ?? 0, 0),
    ];
    for (const child of [...dir.children].sort((a, b) => comparePaths(a.path, b.path))) {
      parts.push(...childEntries(child));
    }
    const body = joined(...parts);
    const room = dir.clusters * CLUSTER_BYTES;
    if (body.length > room) throw new Error(`directory ${dir.path} entries exceed one cluster`);
    dirBodies.push({ cluster: dir.cluster, bytes: joined(body, new Uint8Array(room - body.length)) });
  }

  const patches = new Map<string, Patch[]>();
  for (const patch of input.patches ?? []) {
    const expectBytes = hexBytes(patch.expect);
    const replaceBytes = hexBytes(patch.replace);
    if (expectBytes.length !== replaceBytes.length || expectBytes.length === 0) {
      throw new Error(`patch at ${patch.path}@${patch.offset} must be at least one byte and replace the same number`);
    }
    const file = tree.files.find((node) => node.path === patch.path);
    if (file === undefined || patch.offset < 0 || patch.offset + expectBytes.length > file.size) {
      throw new Error(`patch mismatch: ${patch.path}@${patch.offset}`);
    }
    const list = patches.get(patch.path) ?? [];
    list.push({ ...patch, at: patch.offset, expectBytes, replaceBytes, done: false });
    patches.set(patch.path, list);
  }
  for (const list of patches.values()) list.sort((a, b) => a.at - b.at);

  return {
    label,
    partitionSectors,
    fatSectors,
    clusters,
    fat,
    root: joined(rootBytes, new Uint8Array(ROOT_DIR_SECTORS * BPS - rootBytes.length)),
    dirBodies,
    files: tree.files,
    patches,
  };
}

// ---------------------------------------------------------------------------
// the writer
// ---------------------------------------------------------------------------

/** The MBR, with the one bootable FAT16 partition. */
function mbrSector(partitionSectors: number): Uint8Array {
  const out = new Uint8Array(BPS);
  const view = new DataView(out.buffer);
  out[446] = 0x80;
  out.set(chs(START_LBA), 447);
  out[450] = 0x06;
  out.set(chs(START_LBA + partitionSectors - 1), 451);
  view.setUint32(454, START_LBA, true);
  view.setUint32(458, partitionSectors >>> 0, true);
  out[510] = 0x55;
  out[511] = 0xaa;
  return out;
}

/** The FAT16 boot sector / BPB at the head of the partition. */
function bootSector(label: string, partitionSectors: number, fatSectors: number): Uint8Array {
  const out = new Uint8Array(BPS);
  const view = new DataView(out.buffer);
  out.set([0xeb, 0x3c, 0x90], 0); // a short jump over the BPB
  out.set(encodeName('MSWIN4.1'), 3);
  view.setUint16(11, BPS, true);
  out[13] = SPC;
  view.setUint16(14, RES, true);
  out[16] = 2; // two copies of the FAT
  view.setUint16(17, ROOTENTS, true);
  view.setUint16(19, partitionSectors <= 0xffff ? partitionSectors : 0, true);
  out[21] = 0xf8; // fixed media
  view.setUint16(22, fatSectors, true);
  view.setUint16(24, SPT, true);
  view.setUint16(26, HEADS, true);
  view.setUint32(28, START_LBA, true); // hidden sectors: the MBR's headroom
  view.setUint32(32, partitionSectors > 0xffff ? partitionSectors >>> 0 : 0, true);
  out[36] = 0x80; // BIOS drive number
  out[38] = 0x29; // extended boot record signature
  view.setUint32(39, 0x444b_0001, true); // volume id: 'DK' + 1, stable across rebuilds
  out.set(encodeName(label.padEnd(11, ' ')), 43);
  out.set(encodeName('FAT16   '), 54);
  out[510] = 0x55;
  out[511] = 0xaa;
  return out;
}

/**
 * Where the next block of a file ends: the next 64 KiB grid line, pushed out if
 * that would cut a patch in half. Keeping a patch inside one block is what lets
 * the fixup run without a second copy of the file.
 */
function blockEnd(start: number, patches: Patch[]): number {
  let end = (Math.floor(start / BLOCK) + 1) * BLOCK;
  for (let guard = 0; guard < 8; guard += 1) {
    let grew = false;
    for (const patch of patches) {
      if (patch.done || patch.at < start || patch.at >= end) continue;
      if (patch.at + patch.expectBytes.length > end) {
        end = Math.ceil((patch.at + patch.expectBytes.length) / BLOCK) * BLOCK;
        grew = true;
      }
    }
    if (!grew) break;
  }
  return end;
}

function applyPatches(start: number, block: Uint8Array, patches: Patch[]): void {
  for (const patch of patches) {
    if (patch.done || patch.at < start || patch.at + patch.expectBytes.length > start + block.length) continue;
    const here = block.subarray(patch.at - start, patch.at - start + patch.expectBytes.length);
    if (!sameBytes(here, patch.expectBytes)) throw new Error(`patch mismatch: ${patch.path}@${patch.offset}`);
    block.set(patch.replaceBytes, patch.at - start);
    patch.done = true;
  }
}

/** One file's bytes, patched, in blocks; the cluster it ends in is zero padded. */
async function* fileChunks(
  file: FileNode,
  open: (e: IsoEntry) => AsyncIterable<Uint8Array>,
  patches: Patch[],
): AsyncGenerator<Uint8Array, void, void> {
  const bytes = file.bytes;
  const entry = file.entry;
  const source: AsyncIterable<Uint8Array> = (() => {
    if (bytes !== null) {
      return (async function* one(): AsyncIterable<Uint8Array> {
        yield bytes;
      })();
    }
    if (entry !== null) return open(entry);
    throw new Error(`${file.path}: nothing to read`);
  })();
  let buffer: Uint8Array | null = null;
  let filled = 0;
  let start = 0;
  let end = blockEnd(0, patches);
  let streamed = 0;
  for await (const chunk of source) {
    if (chunk.length === 0) continue;
    streamed += chunk.length;
    if (streamed > file.size) throw new Error(`${file.path}: streamed more than its ${file.size} bytes`);
    let cut = 0;
    while (cut < chunk.length) {
      buffer ??= new Uint8Array(end - start);
      const take = Math.min(buffer.length - filled, chunk.length - cut);
      buffer.set(chunk.subarray(cut, cut + take), filled);
      filled += take;
      cut += take;
      if (filled === buffer.length) {
        applyPatches(start, buffer, patches);
        yield buffer;
        start += filled;
        filled = 0;
        buffer = null;
        end = blockEnd(start, patches);
      }
    }
  }
  if (filled > 0 && buffer !== null) {
    applyPatches(start, buffer.subarray(0, filled), patches);
    yield buffer.subarray(0, filled);
    start += filled;
  }
  if (start !== file.size) throw new Error(`${file.path}: streamed ${start} of ${file.size} bytes`);
  const unused = patches.find((patch) => !patch.done);
  if (unused !== undefined) throw new Error(`patch mismatch: ${unused.path}@${unused.offset}`);
  const pad = Math.ceil(file.size / CLUSTER_BYTES) * CLUSTER_BYTES - file.size;
  if (pad > 0) yield zeros(pad);
}

/**
 * The whole image, in order, as chunks: MBR, boot sector, both FATs, the root
 * directory, then the subdirectory bodies and file data in cluster order, then
 * the free space. Nothing here holds more than one block or one chunk at a time,
 * which is the only way a 650 MB image fits in a browser tab.
 */
export async function* fat16DiskChunks(
  input: Fat16DiskInput,
  plan = planFat16Disk(input),
): AsyncGenerator<Uint8Array, void, void> {
  if (plan.totalBytes !== plan.cylinders * CYLINDER_BYTES) {
    throw new Error(`the plan says ${plan.totalBytes} bytes for ${plan.cylinders} cylinders`);
  }
  const layout = buildLayout(input, plan);
  const base = START_LBA * BPS;
  const fatOffset = base + RES * BPS;
  const rootOffset = fatOffset + 2 * layout.fatSectors * BPS;
  const dataOffset = rootOffset + ROOT_DIR_SECTORS * BPS;

  const cursor = { byte: 0 };
  async function* gap(to: number): AsyncGenerator<Uint8Array, void, void> {
    while (cursor.byte < to) {
      const take = Math.min(to - cursor.byte, CHUNK);
      cursor.byte += take;
      yield zeros(take);
    }
  }
  async function* put(bytes: Uint8Array, offset: number): AsyncGenerator<Uint8Array, void, void> {
    yield* gap(offset);
    cursor.byte = offset + bytes.length;
    let cut = 0;
    while (cut < bytes.length) {
      const take = Math.min(bytes.length - cut, CHUNK);
      yield bytes.subarray(cut, cut + take);
      cut += take;
    }
  }

  yield* put(mbrSector(layout.partitionSectors), 0);
  yield* gap(base);
  yield* put(bootSector(layout.label, layout.partitionSectors, layout.fatSectors), base);
  yield* gap(base + RES * BPS);

  const fatBytes = new Uint8Array(layout.fat.length * 2);
  const fatView = new DataView(fatBytes.buffer);
  for (let i = 0; i < layout.fat.length; i += 1) fatView.setUint16(i * 2, layout.fat[i], true);
  yield* put(fatBytes, fatOffset);
  yield* put(fatBytes, fatOffset + layout.fatSectors * BPS);
  yield* put(layout.root, rootOffset);
  cursor.byte = dataOffset;

  for (const dir of layout.dirBodies) yield* put(dir.bytes, dataOffset + (dir.cluster - 2) * CLUSTER_BYTES);
  for (const file of layout.files) {
    if (file.size === 0) continue; // a 0-byte file has no cluster and no data
    const offset = dataOffset + (file.cluster - 2) * CLUSTER_BYTES;
    yield* gap(offset);
    for await (const block of fileChunks(file, input.open, layout.patches.get(file.path) ?? [])) {
      let cut = 0;
      while (cut < block.length) {
        const take = Math.min(block.length - cut, CHUNK);
        cursor.byte += take;
        yield block.subarray(cut, cut + take);
        cut += take;
      }
    }
    if (cursor.byte !== offset + Math.ceil(file.size / CLUSTER_BYTES) * CLUSTER_BYTES) {
      throw new Error(`${file.path}: wrote ${cursor.byte - offset} of the ${Math.ceil(file.size / CLUSTER_BYTES) * CLUSTER_BYTES} bytes its clusters hold`);
    }
  }
  yield* gap(plan.totalBytes);
  if (cursor.byte !== plan.totalBytes) throw new Error(`the image came out ${cursor.byte} bytes, the plan said ${plan.totalBytes}`);
}

// ---------------------------------------------------------------------------
// the reader: FAT16 with VFAT long names, over any ByteSource
// ---------------------------------------------------------------------------

/** One file or directory of the volume. */
export interface Fat16Entry {
  /** The VFAT long name when there is one, the 8.3 name otherwise. */
  name: string;
  /** The 8.3 name as DOS prints it: `NAME` or `NAME.EXT`. */
  shortName: string;
  size: number;
  dir: boolean;
}

/** What the boot sector and the MBR record say about the volume. */
export interface Volume {
  source: ByteSource;
  partitionType: number;
  partitionStart: number;
  partitionSectors: number;
  bytesPerSector: number;
  sectorsPerCluster: number;
  reserved: number;
  fats: number;
  rootEntries: number;
  fatSectors: number;
  media: number;
  totalSectors: number;
  label: string;
  fileSystemId: string;
  fatOffset: number;
  rootDirOffset: number;
  dataOffset: number;
  clusterBytes: number;
  clusters: number;
}

/** One FAT entry, with the FAT read in 8 KiB blocks rather than per cluster. */
async function fatEntry(volume: Volume, cluster: number): Promise<number> {
  const blockBytes = 4096 * 2;
  const byte = cluster * 2; // two bytes per FAT16 entry
  const blockStart = Math.floor(byte / blockBytes) * blockBytes;
  const length = Math.min(blockBytes, volume.fatSectors * BPS - blockStart);
  const raw = await readExact(volume.source, volume.fatOffset + blockStart, length);
  return new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint16(byte - blockStart, true);
}

/** A file's cluster chain, in order; a broken or circular chain throws. */
async function chainOf(volume: Volume, first: number): Promise<number[]> {
  const chain: number[] = [];
  let cluster = first;
  while (cluster >= 2 && cluster < END_OF_CHAIN) {
    chain.push(cluster);
    if (chain.length > volume.clusters + 1) throw new Error(`cluster chain from ${first} does not end`);
    cluster = await fatEntry(volume, cluster);
  }
  if (chain.length === 0 && first !== 0) throw new Error(`cluster ${first} is not a data cluster`);
  return chain;
}

async function readChain(volume: Volume, first: number, limit = Infinity): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let left = limit;
  for (const cluster of await chainOf(volume, first)) {
    if (left <= 0) break;
    const take = Math.min(left, volume.clusterBytes);
    parts.push(await readExact(volume.source, volume.dataOffset + (cluster - 2) * volume.clusterBytes, take));
    left -= take;
  }
  return joined(...parts);
}

/** Open the MBR's first partition and its boot sector. */
export async function fat16Volume(source: ByteSource): Promise<Volume> {
  const mbr = await readExact(source, 0, BPS);
  if (mbr[510] !== 0x55 || mbr[511] !== 0xaa) throw new Error('MBR signature missing');
  const record = new DataView(mbr.buffer, mbr.byteOffset + 446, 16);
  const partitionStart = record.getUint32(8, true);
  const partitionSectors = record.getUint32(12, true);
  const boot = await readExact(source, partitionStart * BPS, BPS);
  if (boot[510] !== 0x55 || boot[511] !== 0xaa) throw new Error('boot sector signature missing');
  const view = new DataView(boot.buffer, boot.byteOffset, boot.byteLength);
  const bytesPerSector = view.getUint16(11, true);
  const sectorsPerCluster = boot[13];
  const reserved = view.getUint16(14, true);
  const fats = boot[16];
  const rootEntries = view.getUint16(17, true);
  const fatSectors = view.getUint16(22, true);
  const total16 = view.getUint16(19, true);
  const total32 = view.getUint32(32, true);
  const volume: Volume = {
    source,
    partitionType: mbr[450],
    partitionStart,
    partitionSectors,
    bytesPerSector,
    sectorsPerCluster,
    reserved,
    fats,
    rootEntries,
    fatSectors,
    media: boot[21],
    totalSectors: total32 === 0 ? total16 : total32,
    label: decodeName(boot.subarray(43, 54)).trimEnd(),
    fileSystemId: decodeName(boot.subarray(54, 62)),
    fatOffset: (partitionStart + reserved) * bytesPerSector,
    rootDirOffset: (partitionStart + reserved + fats * fatSectors) * bytesPerSector,
    dataOffset: (partitionStart + reserved + fats * fatSectors) * bytesPerSector + rootEntries * 32,
    clusterBytes: sectorsPerCluster * bytesPerSector,
    clusters: Math.floor(
      ((total32 === 0 ? total16 : total32) - reserved - fats * fatSectors - Math.ceil((rootEntries * 32) / bytesPerSector))
      / sectorsPerCluster,
    ),
  };
  return volume;
}

/** The 8.3 name of an entry as DOS prints it. */
function entryShortName(raw: Uint8Array): string {
  const base = decodeName(raw.subarray(0, 8)).trimEnd();
  const ext = decodeName(raw.subarray(8, 11)).trimEnd();
  return ext === '' ? base : `${base}.${ext}`;
}

/** A VFAT long name entry's 13 characters, with terminator and padding removed. */
function longNameChars(raw: Uint8Array): string {
  let out = '';
  for (const at of [1, 14, 28]) {
    for (let i = 0; i < (at === 1 ? 5 : at === 14 ? 6 : 2); i += 1) {
      const code = raw[at + i * 2] | (raw[at + i * 2 + 1] << 8);
      if (code === 0x0000 || code === 0xffff) return out;
      out += String.fromCharCode(code);
    }
  }
  return out;
}

/** VFAT's rotate-right checksum over the eleven raw 8.3 name bytes. */
function shortNameChecksum(raw: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 11; i += 1) {
    sum = ((((sum & 1) << 7) | (sum >>> 1)) + raw[i]) & 0xff;
  }
  return sum;
}

/**
 * The entries of a directory's records: deleted slots, `.`/`..`, volume labels
 * and the long-name half of an entry are not entries; a `Program Files`/`PROGRA~1`
 * pair is one entry with both names.
 *
 * LFN records are physically highest sequence first, with 0x40 on that record;
 * sequence 1 is immediately before the 8.3 entry. Store each piece by sequence
 * number, then join sequence 1 upwards. A long name is used only when every
 * piece is present and its checksum matches the short entry.
 */
function parseEntries(records: Uint8Array): (Fat16Entry & { cluster: number })[] {
  const out: (Fat16Entry & { cluster: number })[] = [];
  let long: { parts: (string | undefined)[]; checksum: number } | null = null;
  for (let at = 0; at + 32 <= records.length; at += 32) {
    const raw = records.subarray(at, at + 32);
    if (raw[0] === 0x00) break; // the end of the directory
    const attr = raw[11];
    if (raw[0] === 0xe5 || attr === 0x08 || raw[0] === 0x2e) {
      long = null;
      continue; // deleted, a volume label, or '.' / '..'
    }
    if (attr === 0x0f) {
      const seq = raw[0] & 0x1f;
      if ((raw[0] & 0x40) !== 0) {
        long = seq === 0 ? null : {
          parts: Array.from({ length: seq }, () => undefined),
          checksum: raw[13],
        };
      }
      if (long !== null) {
        if (seq === 0 || seq > long.parts.length || raw[13] !== long.checksum) {
          long = null; // an incomplete or inconsistent set cannot supply a name
        } else {
          long.parts[seq - 1] = longNameChars(raw);
        }
      }
      continue;
    }
    const view = new DataView(records.buffer, records.byteOffset + at, 32);
    const shortName = entryShortName(raw);
    let name = shortName;
    if (
      long !== null
      && long.checksum === shortNameChecksum(raw)
      && long.parts.every((part) => part !== undefined && part.length > 0)
    ) {
      name = long.parts.join('');
    }
    out.push({
      name,
      shortName,
      size: view.getUint32(28, true),
      dir: (attr & 0x10) !== 0,
      cluster: view.getUint16(26, true),
    });
    long = null;
  }
  return out;
}

const clean = (dirPath: string): string[] => dirPath.split('/').filter((part) => part !== '' && part !== '.');

async function entriesOf(volume: Volume, segments: string[]): Promise<(Fat16Entry & { cluster: number })[]> {
  if (segments.length === 0) return parseEntries(await readExact(volume.source, volume.rootDirOffset, volume.rootEntries * 32));
  let cluster = 0;
  for (let depth = 0; depth < segments.length; depth += 1) {
    const listing = depth === 0
      ? parseEntries(await readExact(volume.source, volume.rootDirOffset, volume.rootEntries * 32))
      : parseEntries(await readChain(volume, cluster));
    const wanted = segments[depth].toUpperCase();
    const found = listing.find(
      (entry) => entry.name.toUpperCase() === wanted || entry.shortName.toUpperCase() === wanted,
    );
    const walked = segments.slice(0, depth + 1).join('/');
    if (found === undefined) throw new Error(`fat16: not found: ${walked}`);
    if (!found.dir) throw new Error(`fat16: not a directory: ${walked}`);
    cluster = found.cluster;
  }
  return parseEntries(await readChain(volume, cluster));
}

/**
 * List a directory of the first partition. `''` is the volume's root. Paths are
 * `/`-separated and case-insensitive, and match a long name or its 8.3 twin.
 */
export async function fat16ReadDir(source: ByteSource, dirPath: string): Promise<Fat16Entry[]> {
  const volume = await fat16Volume(source);
  return (await entriesOf(volume, clean(dirPath))).map(({ name, shortName, size, dir }) => ({ name, shortName, size, dir }));
}

/**
 * A whole file from the first partition, or `null` when the path is not there or
 * is a directory. FAT16 caps a file at 4 GiB and this reads it in one go; the
 * images we verify contain small files and one Windows tree.
 */
export async function fat16ReadFile(source: ByteSource, path: string): Promise<Uint8Array | null> {
  const volume = await fat16Volume(source);
  const segments = clean(path);
  if (segments.length === 0) return null;
  const listing = await entriesOf(volume, segments.slice(0, -1)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith('fat16: not found') || message.startsWith('fat16: not a directory')) return null;
    throw error;
  });
  if (listing === null) return null;
  const wanted = segments[segments.length - 1].toUpperCase();
  const found = listing.find(
    (entry) => entry.name.toUpperCase() === wanted || entry.shortName.toUpperCase() === wanted,
  );
  if (found === undefined || found.dir) return null;
  if (found.size === 0) return new Uint8Array(0);
  return readChain(volume, found.cluster, found.size);
}

/** Free clusters on the volume — the number an installer compares its plan with. */
export async function fat16FreeClusters(source: ByteSource): Promise<number> {
  const volume = await fat16Volume(source);
  const raw = await readExact(volume.source, volume.fatOffset, volume.fatSectors * BPS);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let free = 0;
  for (let cluster = 2; cluster < volume.clusters + 2; cluster += 1) {
    if (view.getUint16(cluster * 2, true) === FREE_CLUSTER) free += 1;
  }
  return free;
}
