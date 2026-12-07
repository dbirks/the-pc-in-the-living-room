/**
 * iso9660 — an ISO 9660 Level 1 writer, and the reader that proves what it wrote.
 *
 * Why this file exists (`research/win31-playtest.md` §4b/§7c, docs/adr/0017): a
 * 1994–96 educational CD asks MSCDEX for *its* disc, and a DOSBox **folder**
 * mounted `-t cdrom` answers "Mounted subdirectory: limited support" — there are
 * no ISO 9660 structures to read at all. The fix is to give the emulator a real
 * CD image: at install time we write our own Level 1 image from the disc's files
 * and `imgmount … -t iso` it, which is the only shape MSCDEX was ever written
 * against. Level 1 and nothing above it — 8.3 uppercase identifiers with `;1`,
 * one extent per file, no Rock Ridge, no Joliet, no boot sector: the behaviour
 * of Microsoft's `CDIMAGE V2.03`, which cut the retail Solar System disc
 * (`research/win31-playtest.md` §8 reads that application id off the disc).
 *
 * **Everything streams.** The layout comes out of `planIso9660()` from *sizes
 * alone* (no byte of file data read), and `iso9660Chunks()` yields one sector
 * group at a time, so a 250 MB disc costs a couple of megabytes of RAM instead
 * of 250 MB. The ZIP entry that carries the image needs its size and CRC *before*
 * its data (the bundle writer clears bit 3 of the general purpose flag; see
 * `jsdos-builder.ts`), which is why the builder takes one pass to CRC and a
 * second to write.
 *
 * The volume, in 2048-byte sectors:
 *
 *    0…15   unused system area (zeros)         16  Primary Volume Descriptor
 *    17     Volume Descriptor Set Terminator    18… Path Table Type L  (+ zero pad)
 *           …      Path Table Type M  (+ zero pad)
 *           …      directory records, breadth-first, root first
 *           …      file extents, each padded up to a sector boundary
 *
 * Every field ECMA-119 calls "both-byte" is written little-endian then
 * big-endian: the same disc has to be readable on a 386 and on a Mac.
 *
 * Field offsets were taken from the standard and then checked byte by byte
 * against four real volumes on this machine (`docs/adr/0017-generated-iso.md`
 * lists the probe output): Volume Space Size at 80, Volume Set Size 120, Volume
 * Sequence Number 124, Logical Block Size 128, Path Table Size 132, Path Table L
 * 140, Path Table M 148, the 34-byte Root Directory Record at **156** (an
 * earlier round read it at 158 and concluded the published Solar ISOs were
 * corrupt — see §8 of the playtest log), File Structure Version at 881.
 *
 * Spec and prior art (read 2026-12-07):
 *   ECMA-119 4th ed., §7.8, 8.4, 9.1 (directory record), 9.3 (path table),
 *     9.4/9.5 (volume descriptors): https://www.ecma-international.org/publications-and-standards/standards/ecma-119/
 *   https://wiki.osdev.org/ISO_9660
 *   DOSBox-X, the reader we must satisfy: `LoadIsoFile` + `ISO9660::read_dir_records`
 *     in the pinned js-dos fork, and the raw-track strides in `cdrom_image.cpp`
 *     L1030-1043 (mirrored by RAW_STRIDES below).
 *   Validation: `parseIso9660`/`checkIso9660` here, `bsdtar -tvf`/`-x` (libarchive
 *     3.8.11) in `docs/adr/0017-generated-iso.md`, and booting one in DOSBox-X.
 */

/** Logical sector size: every ISO 9660 volume uses 2048-byte blocks. */
export const SECTOR = 2048;
/** Sectors of unused system area before the volume descriptor set. */
export const SYSTEM_AREA_SECTORS = 16;
/** LBA of the Primary Volume Descriptor. */
export const PVD_LBA = SYSTEM_AREA_SECTORS;

// Primary Volume Descriptor field offsets (ECMA-119 Table 9/1, 0-based).
const PVD_SYSTEM_ID = 8;
const PVD_VOLUME_ID = 40;
const PVD_SPACE_SIZE = 80;
const PVD_VOLUME_SET_SIZE = 120;
const PVD_VOLUME_SEQ_NUMBER = 124;
const PVD_BLOCK_SIZE = 128;
const PVD_PATH_TABLE_SIZE = 132;
const PVD_PATH_TABLE_L = 140;
const PVD_PATH_TABLE_M = 148;
const PVD_ROOT_RECORD = 156;
const PVD_VOLUME_SET_ID = 190;
const PVD_PUBLISHER = 318;
const PVD_DATA_PREPARER = 446;
const PVD_APPLICATION = 574;
const PVD_CREATION_DATE = 813;
const PVD_FILE_STRUCTURE_VERSION = 881;

/** Where image bytes go. */
export type ByteSink = (chunk: Uint8Array) => void | Promise<void>;

/** Random access into an image: a `File`, an OPFS handle, or a byte array. */
export interface ByteSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** One file of the image, with a stream that can be opened again. */
export interface IsoFileInput {
  /** Path inside the volume, `/`-separated: `MSBSOLAR/MSBSOLAR.CMF`. */
  path: string;
  /** Byte size; must match exactly what `open()` yields. */
  size: number;
  /**
   * A fresh stream of the file's bytes. Opened once per pass — and the builder
   * runs a CRC pass before the write pass — so it has to be re-openable.
   */
  open(): AsyncIterable<Uint8Array>;
}

/** What to write. */
export interface IsoImageInput {
  /**
   * Volume Identifier: the label MSCDEX reports and a media check compares, so
   * a recipe carries the disc's own — `MSBSOLAR`, `MSBHUMAN`, `MB4_6`.
   */
  volumeId: string;
  files: IsoFileInput[];
  /** Application Identifier; names this writer unless a recipe says otherwise. */
  applicationId?: string;
  /** Publisher / volume-set identifiers; space-padded like the real discs. */
  publisherId?: string;
  /** Volume Creation Date and Time. A fixed date keeps rebuilds byte-identical. */
  created?: Date;
  /** Extra zero sectors after the last extent (two is what some rips carry). */
  tailSectors?: number;
}

// ---------------------------------------------------------------------------
// CRC32 — the bundle entry that carries the image needs it before the data
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 0 ? c >>> 1 : 0xedb88320 ^ (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

/** Rolling CRC32 so a streamed image can be checksummed without holding it. */
export class Crc32 {
  private crc = 0xffffffff;
  update(bytes: Uint8Array): void {
    let { crc } = this;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff] ^ (crc >>> 8);
    this.crc = crc >>> 0;
  }
  get value(): number {
    return (this.crc ^ 0xffffffff) >>> 0;
  }
}

// ---------------------------------------------------------------------------
// Level 1 names
// ---------------------------------------------------------------------------

/** Characters ECMA-119 8.4 allows in a file or directory identifier. */
const NOT_A_CHAR = /[^A-Z0-9_-]/g;

/** Upper-case; anything outside the Level 1 character set becomes `_`. */
export function sanitizeName(text: string): string {
  return text.toUpperCase().replace(NOT_A_CHAR, '_').replace(/^_+/, '');
}

/**
 * `NAME.EXT` split at the *last* dot, with the parts unsanitised: the dot is
 * the separator between an ISO 9660 name and its extension, so treating it as
 * an illegal character would turn `SETUP.EXE` into `SETUP_EX` and the game
 * would look for a file the disc does not have.
 */
export function splitName(name: string): { base: string; ext: string } {
  const clean = name.replace(/;1$/, '');
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return { base: clean, ext: '' };
  return { base: clean.slice(0, dot), ext: clean.slice(dot + 1) };
}

/**
 * The Level 1 identifier of `name`: `BASE.EXT;1`, or `BASE;1` when it has no
 * extension (ECMA-119 8.4.2: a directory identifier has no extension and no
 * version, a file identifier carries `;VVV`, and the only version we write is 1).
 * `taken` makes a truncation collision deterministic instead of silent.
 */
export function isoIdentifierFor(name: string, taken?: Set<string>): { iso: string; mangled: boolean } {
  const { base, ext } = splitName(name);
  const head = sanitizeName(base).slice(0, 8);
  const tail = ext === '' ? '' : sanitizeName(ext).slice(0, 3);
  const withVersion = (stem: string): string => stem + (tail === '' ? '' : `.${tail}`) + ';1';
  const iso = withVersion(head);
  // Mangled = we changed something a 1995 disc would have had. Case alone is not
  // a change (Level 1 asks for uppercase); truncation and `_` substitution are.
  const mangled =
    sanitizeName(base) !== base.toUpperCase()
    || sanitizeName(ext) !== ext.toUpperCase()
    || base.length > 8
    || ext.length > 3
    || base.includes('.')
    || (ext === '' && name.includes('.'));
  if (taken === undefined || !taken.has(iso.toUpperCase())) return { iso, mangled };
  // Truncation collided: number the tail so the mapping stays deterministic.
  for (let n = 1; n <= 999; n += 1) {
    const candidate = withVersion(`${head.slice(0, Math.max(1, 8 - String(n).length))}${n}`);
    if (!taken.has(candidate.toUpperCase())) return { iso: candidate, mangled: true };
  }
  throw new Error(`${name}: no Level 1 name left in this directory`);
}

/** A directory component: at most 8 characters (ECMA-119 8.4.2.1). */
export function isoDirName(segment: string): string {
  return sanitizeName(segment).slice(0, 8) || 'NONAME';
}

/** Volume Identifier: d-characters, at most 31 (ECMA-119 8.4.17). */
export function isoVolumeId(label: string): string {
  const clean = sanitizeName(label).slice(0, 31);
  if (clean === '') throw new Error('an ISO 9660 volume identifier cannot be empty');
  return clean;
}

// ---------------------------------------------------------------------------
// the layout
// ---------------------------------------------------------------------------

interface DirNode {
  /** Identifier as written ('' for the root). */
  name: string;
  /** `/`-joined identifiers above (not) including this one, for diagnostics. */
  path: string;
  parent: DirNode | null;
  /** Path-table directory number; the root is 1 and a parent is always smaller. */
  number: number;
  dirs: DirNode[];
  files: FileNode[];
  lba: number;
  sectors: number;
  /** The record stream, padded up to a sector boundary. */
  bytes?: Uint8Array;
}

interface FileNode {
  name: string;
  input: IsoFileInput;
  lba: number;
  sectors: number;
}

/** A planned image: every extent known, no file byte read yet. */
export interface IsoImagePlan {
  volumeId: string;
  /** Image size in bytes (sectors × 2048) — known before any file is read. */
  bytes: number;
  sectors: number;
  /** The number written as the volume space size. */
  volumeSpaceSize: number;
  pathTableBytes: number;
  pathTableL: number;
  pathTableM: number;
  root: DirNode;
  /** Directories in write order (breadth-first, root first). */
  dirs: DirNode[];
  /** Files in write order (by extent). */
  files: FileNode[];
  /** Original path → identifier written, for every name Level 1 forced us to change. */
  mangled: { from: string; to: string }[];
}

const DIR_REC_FIXED = 33;
/** 2024-01-01T00:00:00Z: a fixed stamp keeps a rebuilt bundle byte-identical. */
const FIXED_DATE = new Date(Date.UTC(2024, 0, 1, 0, 0, 0));

/** The 7-byte recording timestamp of a directory record (ECMA-119 8.4.26.3). */
function writeDate7(out: Uint8Array, at: number, date: Date): void {
  out[at] = Math.min(255, Math.max(0, date.getUTCFullYear() - 1900));
  out[at + 1] = date.getUTCMonth() + 1;
  out[at + 2] = date.getUTCDate();
  out[at + 3] = date.getUTCHours();
  out[at + 4] = date.getUTCMinutes();
  out[at + 5] = date.getUTCSeconds();
  out[at + 6] = 0; // offset from GMT in quarter-hours: 0 = not specified
}

/** The 17-byte volume date: 16 ASCII digits (CCYYMMDDHHMMSSFF) + a GMT byte. */
function writeDate17(out: Uint8Array, at: number, date: Date): void {
  const digits = [
    date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), 0,
  ];
  const text = digits.map((n) => String(n).padStart(2, '0')).join('').slice(0, 16);
  out.set(new TextEncoder().encode(text), at);
  out[at + 16] = 0;
}

/** One directory record (ECMA-119 9.1); `identifier` is the raw file identifier. */
function dirRecord(extent: number, size: number, identifier: Uint8Array, isDir: boolean, date: Date): Uint8Array {
  // A directory record has an even length (ECMA-119 9.1): the 33-byte head plus
  // the identifier, plus one padding byte when that came out odd. The root's
  // record is therefore 34 bytes, which is what the retail discs carry.
  const padding = (DIR_REC_FIXED + identifier.length) % 2;
  const length = DIR_REC_FIXED + identifier.length + padding;
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  out[0] = length;
  out[1] = 0; // extended attribute record length
  view.setUint32(2, extent >>> 0, true);
  view.setUint32(6, extent >>> 0, false);
  view.setUint32(10, size >>> 0, true);
  view.setUint32(14, size >>> 0, false);
  writeDate7(out, 18, date);
  out[25] = isDir ? 0x02 : 0x00;
  view.setUint16(28, 1, true); // volume sequence number, both-byte
  view.setUint16(30, 1, false);
  out[32] = identifier.length;
  out.set(identifier, 33);
  return out;
}

/** Records as they will be laid out: `.` then `..` then subdirs then files. */
function dirRecordList(dir: DirNode): Uint8Array[] {
  const enc = new TextEncoder();
  const size = dir.sectors * SECTOR;
  const parent = dir.parent ?? dir;
  const parts = [
    dirRecord(dir.lba, size, new Uint8Array([0]), true, FIXED_DATE),
    dirRecord(parent.lba, parent.sectors * SECTOR, new Uint8Array([1]), true, FIXED_DATE),
  ];
  for (const child of [...dir.dirs].sort((a, b) => a.name.localeCompare(b.name))) {
    parts.push(dirRecord(child.lba, child.sectors * SECTOR, enc.encode(child.name), true, FIXED_DATE));
  }
  for (const child of [...dir.files].sort((a, b) => a.name.localeCompare(b.name))) {
    parts.push(dirRecord(child.lba, child.input.size, enc.encode(child.name), false, FIXED_DATE));
  }
  return parts;
}

/**
 * Lay the records out in a sector stream. ECMA-119 9.1 forbids a directory
 * record from crossing a sector boundary, so a record that does not fit moves to
 * the next sector and the gap is a zero length byte — which is exactly what
 * `readIsoDirectory` skips over again.
 */
function dirRecordStream(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) total += padUpAt(part.length, total);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    const room = SECTOR - (at % SECTOR);
    if (room < part.length) {
      out[at] = 0; // the record-terminating zero, then the next sector
      at += room;
    }
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function padUpAt(length: number, at: number): number {
  const room = SECTOR - (at % SECTOR);
  return (room < length ? SECTOR : 0) + length;
}

/** One path table record (ECMA-119 9.4); a padding byte follows an odd identifier. */
function pathRecord(dir: DirNode, bigEndian: boolean): Uint8Array {
  const id = dir.parent === null ? new Uint8Array([0]) : new TextEncoder().encode(dir.name);
  const padding = (id.length & 1) === 1 ? 1 : 0;
  const out = new Uint8Array(8 + id.length + padding);
  const view = new DataView(out.buffer);
  out[0] = id.length;
  out[1] = 0; // extended attribute record length
  view.setUint32(2, dir.lba >>> 0, !bigEndian);
  view.setUint16(6, dir.parent === null ? 1 : dir.parent.number, !bigEndian);
  out.set(id, 8);
  return out;
}

function bothEndian32(value: number): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setUint32(0, value >>> 0, true);
  view.setUint32(4, value >>> 0, false);
  return out;
}

function bothEndian16(value: number): Uint8Array {
  const out = new Uint8Array(4);
  const view = new DataView(out.buffer);
  view.setUint16(0, value & 0xffff, true);
  view.setUint16(2, value & 0xffff, false);
  return out;
}

/** A PVD text field, space-padded to its exact width and nothing longer. */
function field(text: string, length: number): Uint8Array {
  const bytes = new TextEncoder().encode(text.slice(0, length));
  const out = new Uint8Array(length).fill(0x20);
  out.set(bytes, 0);
  return out;
}

/**
 * Plan an image from sizes alone: nothing reads a byte of file data, so this is
 * cheap enough to run before every write, and in a unit test.
 */
export function planIso9660(input: IsoImageInput): IsoImagePlan {
  const label = isoVolumeId(input.volumeId);
  const root: DirNode = { name: '', path: '', parent: null, number: 1, dirs: [], files: [], lba: 0, sectors: 0 };
  const dirsByPath = new Map<string, DirNode>([['', root]]);
  const mangled: { from: string; to: string }[] = [];

  const findDir = (segments: readonly string[], original: readonly string[]): DirNode => {
    if (segments.length > 8) {
      throw new Error(`${original.join('/')}: ISO 9660 Level 1 stops at 8 directory levels`);
    }
    let parent = root;
    const trail: string[] = [];
    for (const segment of segments) {
      trail.push(segment);
      const key = trail.join('/');
      const existing = dirsByPath.get(key);
      if (existing !== undefined) {
        parent = existing;
        continue;
      }
      const node: DirNode = { name: segment, path: key, parent, number: 0, dirs: [], files: [], lba: 0, sectors: 0 };
      parent.dirs.push(node);
      dirsByPath.set(key, node);
      parent = node;
    }
    return parent;
  };

  for (const file of [...input.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = file.path.split('/').filter((part) => part !== '' && part !== '.' && part !== '..');
    if (parts.length === 0) throw new Error(`${file.path}: an ISO file needs a name`);
    const name = parts.pop()!;
    const dir = findDir(parts.map(isoDirName), parts);
    const taken = new Set(dir.files.map((entry) => entry.name.toUpperCase()));
    const { iso, mangled: changed } = isoIdentifierFor(name, taken);
    if (changed) mangled.push({ from: file.path, to: dir.path === '' ? iso : `${dir.path}/${iso}` });
    dir.files.push({ name: iso, input: file, lba: 0, sectors: 0 });
  }
  if (root.files.length === 0 && root.dirs.length === 0) throw new Error('an ISO 9660 image with no files would not mount');

  // Directory numbers, breadth-first: that order makes a parent's number always
  // smaller than its children's, which is what ECMA-119 9.4.2 asks for.
  const dirs: DirNode[] = [];
  const queue: DirNode[] = [root];
  while (queue.length > 0) {
    const node = queue.shift()!;
    node.number = dirs.length + 1;
    dirs.push(node);
    queue.push(...node.dirs);
  }

  // Extents, in the order a reader needs them: the record *lengths* do not
  // depend on any LBA, so every extent can be chosen before a single record is
  // written with its real numbers in it.
  let pathTableBytes = 0;
  for (const dir of dirs) pathTableBytes += pathRecord(dir, false).length;
  const pathTableSectors = Math.ceil(pathTableBytes / SECTOR);

  let lba = PVD_LBA + 2; // the PVD and the Volume Descriptor Set Terminator
  const pathTableL = lba;
  lba += pathTableSectors;
  const pathTableM = lba;
  lba += pathTableSectors;
  const sizes: number[] = [];
  for (const dir of dirs) {
    dir.lba = lba;
    const bytes = dirRecordStream(dirRecordList(dir));
    dir.sectors = Math.ceil(bytes.length / SECTOR);
    sizes.push(dir.sectors);
    lba += dir.sectors;
  }
  const files: FileNode[] = [];
  for (const dir of dirs) files.push(...dir.files);
  files.sort((a, b) => a.input.path.localeCompare(b.input.path));
  for (const file of files) {
    file.lba = lba;
    file.sectors = Math.ceil(file.input.size / SECTOR); // a 0-byte file takes no extent
    lba += file.sectors;
  }
  // Now, and only now, the records: a file's extent is part of its directory
  // record, so building them earlier writes zeros where a reader looks.
  for (let index = 0; index < dirs.length; index += 1) {
    const dir = dirs[index]!;
    const bytes = dirRecordStream(dirRecordList(dir));
    if (Math.ceil(bytes.length / SECTOR) !== sizes[index]) {
      throw new Error(`${dir.path || '/'}: its directory records changed size between passes`);
    }
    dir.bytes = new Uint8Array(bytes.length + (sizes[index]! * SECTOR - bytes.length));
    dir.bytes.set(bytes, 0);
  }
  const sectors = lba + (input.tailSectors ?? 0);

  return {
    volumeId: label,
    bytes: sectors * SECTOR,
    sectors,
    volumeSpaceSize: sectors,
    pathTableBytes,
    pathTableL,
    pathTableM,
    root,
    dirs,
    files,
    mangled,
  };
}

/** The Primary Volume Descriptor (ECMA-119 9.1) of a planned image. */
function primaryVolumeDescriptor(plan: IsoImagePlan, input: IsoImageInput): Uint8Array {
  const out = new Uint8Array(SECTOR);
  const view = new DataView(out.buffer);
  out[0] = 1;
  out.set(new TextEncoder().encode('CD001'), 1);
  out[6] = 1;
  // The retail discs leave the system identifier blank; so do we.
  out.set(field(input.publisherId === undefined ? '' : '', 32), PVD_SYSTEM_ID);
  out.set(field(plan.volumeId, 32), PVD_VOLUME_ID);
  out.set(bothEndian32(plan.volumeSpaceSize), PVD_SPACE_SIZE);
  out.set(bothEndian16(1), PVD_VOLUME_SET_SIZE);
  out.set(bothEndian16(1), PVD_VOLUME_SEQ_NUMBER);
  out.set(bothEndian16(SECTOR), PVD_BLOCK_SIZE);
  out.set(bothEndian32(plan.pathTableBytes), PVD_PATH_TABLE_SIZE);
  view.setUint32(PVD_PATH_TABLE_L, plan.pathTableL, true);
  view.setUint32(PVD_PATH_TABLE_L + 4, 0, true); // optional Type L occurrence
  view.setUint32(PVD_PATH_TABLE_M, plan.pathTableM, false); // Type M: stored big-endian
  view.setUint32(PVD_PATH_TABLE_M + 4, 0, false);
  out.set(dirRecord(plan.root.lba, plan.root.sectors * SECTOR, new Uint8Array([0]), true, FIXED_DATE), PVD_ROOT_RECORD);
  out.set(field(plan.volumeId, 128), PVD_VOLUME_SET_ID);
  out.set(field(input.publisherId ?? 'RETRA LEARNING', 128), PVD_PUBLISHER);
  out.set(field('RETRA LEARNING', 128), PVD_DATA_PREPARER);
  out.set(field(input.applicationId ?? 'RETRA ISO 9660 WRITER', 128), PVD_APPLICATION);
  writeDate17(out, PVD_CREATION_DATE, input.created ?? FIXED_DATE);
  out[PVD_FILE_STRUCTURE_VERSION] = 0x01;
  return out;
}

/** The Volume Descriptor Set Terminator (ECMA-119 9.5). */
function volumeDescriptorTerminator(): Uint8Array {
  const out = new Uint8Array(SECTOR);
  out[0] = 0xff;
  out.set(new TextEncoder().encode('CD001'), 1);
  out[6] = 1;
  return out;
}

/** The path table of one type (ECMA-119 9.3): records in directory-number order. */
function pathTable(plan: IsoImagePlan, bigEndian: boolean): Uint8Array {
  const parts = plan.dirs.map((dir) => pathRecord(dir, bigEndian));
  const out = new Uint8Array(Math.ceil(plan.pathTableBytes / SECTOR) * SECTOR);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * The image as a chunk stream, in sector order. Open one per pass.
 */
export async function* iso9660Chunks(input: IsoImageInput, plan = planIso9660(input)): AsyncGenerator<Uint8Array, void, void> {
  yield new Uint8Array(SECTOR * SYSTEM_AREA_SECTORS); // the unused system area
  yield primaryVolumeDescriptor(plan, input);
  yield volumeDescriptorTerminator();
  yield pathTable(plan, false);
  yield pathTable(plan, true);
  for (const dir of plan.dirs) yield dir.bytes ?? new Uint8Array(dir.sectors * SECTOR);
  const zeros = new Uint8Array(SECTOR);
  for (const file of plan.files) {
    let written = 0;
    for await (const chunk of file.input.open()) {
      if (chunk.length === 0) continue;
      written += chunk.length;
      if (written > file.input.size) throw new Error(`${file.input.path}: streamed more than its ${file.input.size} bytes`);
      yield chunk;
    }
    if (written !== file.input.size) {
      throw new Error(`${file.input.path}: streamed ${written} of ${file.input.size} bytes`);
    }
    const rest = file.sectors * SECTOR - written;
    if (rest > 0) yield zeros.subarray(0, rest);
  }
  for (let n = input.tailSectors ?? 0; n > 0; n -= 1) yield zeros;
}

/** Stream an image into `sink`, collecting the size and CRC a ZIP header needs. */
export async function writeIso9660(
  input: IsoImageInput,
  sink: ByteSink,
  plan = planIso9660(input),
): Promise<{ bytes: number; sectors: number; crc: number; mangled: { from: string; to: string }[] }> {
  const crc = new Crc32();
  let bytes = 0;
  for await (const chunk of iso9660Chunks(input, plan)) {
    crc.update(chunk);
    bytes += chunk.length;
    await sink(chunk);
  }
  if (bytes !== plan.bytes) throw new Error(`the image came out ${bytes} bytes, the plan said ${plan.bytes}`);
  return { bytes, sectors: plan.sectors, crc: crc.value, mangled: plan.mangled };
}

/**
 * The CRC and size of an image, without holding or writing it: the pass the
 * bundle writer needs before it can emit the ZIP local header.
 */
export async function measureIso9660(
  input: IsoImageInput,
): Promise<{ bytes: number; sectors: number; crc: number; mangled: { from: string; to: string }[] }> {
  const plan = planIso9660(input);
  return writeIso9660(input, () => undefined, plan);
}

// ---------------------------------------------------------------------------
// the reader — what the tests, and the honest claim "we wrote a valid disc", rest on
// ---------------------------------------------------------------------------

/** A byte source over a plain array (tests and small images). */
export function bytesSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, Math.min(bytes.length, offset + length));
    },
  };
}

/** A byte source over a `File` (OPFS), reading only the slice it asks for. */
export function fileSource(file: File): ByteSource {
  return {
    size: file.size,
    async read(offset, length) {
      const end = Math.min(file.size, offset + length);
      if (end <= offset) return new Uint8Array(0);
      return new Uint8Array(await file.slice(offset, end).arrayBuffer());
    },
  };
}

/** One decoded directory record. */
export interface IsoDirectoryEntry {
  /** The identifier as written (`MSBSOLAR.CMF;1`, `MSBSOLAR`, `.` or `..`). */
  identifier: string;
  /** The identifier without its version, and `.`/`..` for the self records. */
  name: string;
  isDirectory: boolean;
  extent: number;
  /** A directory's extent size in bytes, or a file's size. */
  size: number;
  flags: number;
  /** False when the little- and big-endian copies of the numbers differ. */
  mirrorsAgree: boolean;
  date: { year: number; month: number; day: number };
}

/** The decoded Primary Volume Descriptor. */
export interface IsoVolumeDescriptor {
  volumeId: string;
  volumeSpaceSize: number;
  blockSize: number;
  pathTableSize: number;
  pathTableL: number;
  pathTableM: number;
  rootExtent: number;
  rootSize: number;
  applicationId: string;
  publisherId: string;
  creationDate: string;
  fileStructureVersion: number;
  /** Everything a careful reader would complain about, in words. */
  problems: string[];
}

function text(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '').trim();
}

function mirrorsAgree(view: DataView, at: number, wide: boolean): boolean {
  if (wide) return view.getUint32(at, true) === view.getUint32(at + 4, false);
  return view.getUint16(at, true) === view.getUint16(at + 2, false);
}

/** Parse and check the Primary Volume Descriptor of an image. */
export async function parseIso9660(source: ByteSource): Promise<IsoVolumeDescriptor> {
  const problems: string[] = [];
  if (source.size < (PVD_LBA + 1) * SECTOR) {
    throw new Error(`the image is ${source.size} bytes: no room for a volume descriptor`);
  }
  const pvd = await source.read(PVD_LBA * SECTOR, SECTOR);
  const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
  if (pvd[0] !== 1) problems.push(`volume descriptor type is ${pvd[0]}, expected 1`);
  const standard = text(pvd.subarray(1, 6));
  if (standard !== 'CD001') problems.push(`standard identifier is ${JSON.stringify(standard)}, expected CD001`);
  if (pvd[6] !== 1) problems.push(`volume descriptor version is ${pvd[6]}, expected 1`);
  if (!mirrorsAgree(view, PVD_SPACE_SIZE, true)) problems.push('the volume space size mirrors disagree');
  if (!mirrorsAgree(view, PVD_VOLUME_SET_SIZE, false)) problems.push('the volume set size mirrors disagree');
  if (!mirrorsAgree(view, PVD_VOLUME_SEQ_NUMBER, false)) problems.push('the volume sequence number mirrors disagree');
  if (!mirrorsAgree(view, PVD_BLOCK_SIZE, false)) problems.push('the logical block size mirrors disagree');
  if (view.getUint16(PVD_BLOCK_SIZE, true) !== SECTOR) problems.push(`logical block size is ${view.getUint16(PVD_BLOCK_SIZE, true)}, expected ${SECTOR}`);
  if (!mirrorsAgree(view, PVD_PATH_TABLE_SIZE, true)) problems.push('the path table size mirrors disagree');
  if (!mirrorsAgree(view, PVD_ROOT_RECORD + 2, true)) problems.push('the root directory extent mirrors disagree');
  if (!mirrorsAgree(view, PVD_ROOT_RECORD + 10, true)) problems.push('the root directory size mirrors disagree');
  const rootExtent = view.getUint32(PVD_ROOT_RECORD + 2, true);
  const rootSize = view.getUint32(PVD_ROOT_RECORD + 10, true);
  if (rootSize === 0 || rootSize % SECTOR !== 0) problems.push(`the root directory size ${rootSize} is not a whole number of sectors`);
  if ((rootExtent + Math.ceil(rootSize / SECTOR)) * SECTOR > source.size) {
    problems.push(`the root directory at LBA ${rootExtent} + ${Math.ceil(rootSize / SECTOR)} sectors runs past the end of a ${source.size} byte image`);
  }
  const version = pvd[PVD_FILE_STRUCTURE_VERSION];
  if (version !== 0x01 && version !== 0x31) problems.push(`file structure version is ${version}, expected 1`);
  const pathTableSize = view.getUint32(PVD_PATH_TABLE_SIZE, true);
  const pathTableL = view.getUint32(PVD_PATH_TABLE_L, true);
  const pathTableM = view.getUint32(PVD_PATH_TABLE_M, false);
  const pathSectors = Math.ceil(pathTableSize / SECTOR);
  for (const [name, lba] of [['Type L path table', pathTableL], ['Type M path table', pathTableM]] as const) {
    if ((lba + pathSectors) * SECTOR > source.size) problems.push(`the ${name} at LBA ${lba} runs past the end of the image`);
  }
  const terminator = await source.read((PVD_LBA + 1) * SECTOR, SECTOR);
  if (terminator[0] !== 0xff) problems.push(`the second volume descriptor is type ${terminator[0]}, expected the 255 terminator`);
  return {
    volumeId: text(pvd.subarray(PVD_VOLUME_ID, PVD_VOLUME_ID + 32)),
    volumeSpaceSize: view.getUint32(PVD_SPACE_SIZE, true),
    blockSize: view.getUint16(PVD_BLOCK_SIZE, true),
    pathTableSize,
    pathTableL,
    pathTableM,
    rootExtent,
    rootSize,
    applicationId: text(pvd.subarray(PVD_APPLICATION, PVD_APPLICATION + 128)),
    publisherId: text(pvd.subarray(PVD_PUBLISHER, PVD_PUBLISHER + 128)),
    creationDate: text(pvd.subarray(PVD_CREATION_DATE, PVD_CREATION_DATE + 16)),
    fileStructureVersion: version,
    problems,
  };
}

/** Decode one directory extent into its records. */
export async function readIsoDirectory(source: ByteSource, extent: number, size: number): Promise<IsoDirectoryEntry[]> {
  const bytes = await source.read(extent * SECTOR, Math.ceil(size / SECTOR) * SECTOR);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: IsoDirectoryEntry[] = [];
  let at = 0;
  while (at + DIR_REC_FIXED <= bytes.length) {
    const length = bytes[at];
    if (length === 0) {
      at = (Math.floor(at / SECTOR) + 1) * SECTOR; // the gap left by the no-crossing rule
      continue;
    }
    if (length < DIR_REC_FIXED) {
      out.push({
        identifier: '', name: `<broken record ${length}>`, isDirectory: false, extent: 0, size: 0,
        flags: 0, mirrorsAgree: false, date: { year: 0, month: 0, day: 0 },
      });
      break;
    }
    const nameLength = bytes[at + 32];
    const raw = bytes.subarray(at + 33, at + 33 + nameLength);
    const self = nameLength === 1 && raw[0] !== undefined && raw[0] < 2;
    const identifier = self ? (raw[0] === 0 ? '.' : '..') : text(raw);
    out.push({
      identifier,
      name: self ? identifier : identifier.replace(/;1$/, ''),
      isDirectory: self || (bytes[at + 25] & 0x02) !== 0,
      extent: view.getUint32(at + 2, true),
      size: view.getUint32(at + 10, true),
      flags: bytes[at + 25],
      mirrorsAgree: mirrorsAgree(view, at + 2, true) && mirrorsAgree(view, at + 10, true),
      date: { year: 1900 + bytes[at + 18], month: bytes[at + 19], day: bytes[at + 20] },
    });
    at += length;
  }
  return out;
}

/** Every file in the volume, as `/`-joined identifiers with their extents. */
export async function listIso9660(
  source: ByteSource,
  volume?: IsoVolumeDescriptor,
): Promise<{ path: string; extent: number; size: number }[]> {
  const descriptor = volume ?? (await parseIso9660(source));
  const out: { path: string; extent: number; size: number }[] = [];
  const walk = async (extent: number, size: number, prefix: string): Promise<void> => {
    for (const entry of await readIsoDirectory(source, extent, size)) {
      if (entry.name === '.' || entry.name === '..') continue;
      const path = prefix + entry.name;
      if (entry.isDirectory) await walk(entry.extent, entry.size, `${path}/`);
      else out.push({ path, extent: entry.extent, size: entry.size });
    }
  };
  await walk(descriptor.rootExtent, descriptor.rootSize, '');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** One file's bytes, read straight out of the image. */
export async function readIsoFile(source: ByteSource, extent: number, size: number): Promise<Uint8Array> {
  return source.read(extent * SECTOR, size);
}

/**
 * Every structural promise this writer makes, checked from the outside: PVD
 * fields and mirrors, the two path tables, the directory tree, and that no two
 * extents overlap or run past the end. `[]` means the image is self-consistent.
 */
export async function checkIso9660(
  source: ByteSource,
  volume?: IsoVolumeDescriptor,
): Promise<string[]> {
  const descriptor = volume ?? (await parseIso9660(source));
  const problems = [...descriptor.problems];
  const entries: { path: string; extent: number; sectors: number; directory: boolean }[] = [];
  const dirPaths: string[] = ['/'];
  const walk = async (extent: number, size: number, prefix: string, depth: number): Promise<void> => {
    if (depth > 8) {
      problems.push(`${prefix}: deeper than Level 1 allows`);
      return;
    }
    for (const entry of await readIsoDirectory(source, extent, size)) {
      if (!entry.mirrorsAgree) problems.push(`${prefix}${entry.name}: its little/big-endian mirrors disagree`);
      if (entry.name === '.' || entry.name === '..') continue;
      const path = prefix + entry.name;
      const sectors = Math.max(1, Math.ceil(entry.size / SECTOR));
      entries.push({ path, extent: entry.extent, sectors, directory: entry.isDirectory });
      if (entry.isDirectory) {
        dirPaths.push(path);
        await walk(entry.extent, entry.size, `${path}/`, depth + 1);
      }
    }
  };
  await walk(descriptor.rootExtent, descriptor.rootSize, '', 1);

  for (const entry of entries) {
    if (entry.extent + entry.sectors > descriptor.volumeSpaceSize) {
      problems.push(`${entry.path}: extent ${entry.extent} + ${entry.sectors} sectors passes the volume space size ${descriptor.volumeSpaceSize}`);
    }
    if ((entry.extent + entry.sectors) * SECTOR > source.size) {
      problems.push(`${entry.path}: its data runs past the end of the image`);
    }
  }
  for (let a = 0; a < entries.length; a += 1) {
    for (let b = a + 1; b < entries.length; b += 1) {
      const one = entries[a]!;
      const two = entries[b]!;
      if (one.directory !== two.directory && one.extent < two.extent + two.sectors && two.extent < one.extent + one.sectors) {
        problems.push(`${one.path} and ${two.path} overlap on the disc`);
      }
    }
  }

  // A path table record carries an identifier and the *number* of its parent, so
  // the two tables can only be compared, or compared with the directory records,
  // once the parent chain is walked back up to the root.
  const pathTableRows = async (lba: number, bigEndian: boolean): Promise<{ path: string; lba: number; parent: number }[]> => {
    const bytes = await source.read(lba * SECTOR, Math.ceil(descriptor.pathTableSize / SECTOR) * SECTOR);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const rows: { name: string; lba: number; parent: number }[] = [];
    let at = 0;
    while (at + 8 <= bytes.length) {
      const idLength = bytes[at];
      if (idLength === 0) break;
      const raw = bytes.subarray(at + 8, at + 8 + idLength);
      rows.push({
        name: idLength === 1 && raw[0] === 0 ? '/' : text(raw),
        lba: view.getUint32(at + 2, !bigEndian),
        parent: view.getUint16(at + 6, !bigEndian),
      });
      at += 8 + idLength + ((idLength & 1) === 1 ? 1 : 0);
    }
    return rows.map((row): { path: string; lba: number; parent: number } => {
      let path = row.name;
      let parent = row.parent;
      for (let guard = 0; parent > 1 && guard < 16; guard += 1) {
        const up = rows[parent - 1];
        if (up === undefined) break;
        path = up.name === '/' ? up.name : `${up.name}/${path}`;
        parent = up.parent;
      }
      return { path, lba: row.lba, parent: row.parent };
    });
  };
  const left = await pathTableRows(descriptor.pathTableL, false);
  const right = await pathTableRows(descriptor.pathTableM, true);
  const shape = (rows: { path: string; lba: number; parent: number }[]): string =>
    rows.map((row) => `${row.path}@${row.lba}:${row.parent}`).join(',');
  if (shape(left) !== shape(right)) problems.push(`the two path tables differ: ${shape(left)} vs ${shape(right)}`);
  const listed = new Set(dirPaths);
  for (const row of left) {
    if (!listed.has(row.path)) problems.push(`the path table lists ${row.path}, which no directory record does`);
  }
  const inTable = new Set(left.map((row) => row.path));
  for (const path of listed) {
    if (!inTable.has(path)) problems.push(`the directory ${path} is missing from the path table`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// raw disc dumps: a retail .bin is not an ISO file, it is a track
// ---------------------------------------------------------------------------

/**
 * The framings a CD-ROM data track gets dumped with — the same list DOSBox-X's
 * `LoadIsoFile` probes (`cdrom_image.cpp` L1030-1043): MODE2/2352 keeps 2352
 * bytes per sector with the user data at 24 (sync + header + subheader),
 * MODE1/2352 at 16, MODE2/2336 at 16, and a plain ISO at 2048/0.
 */
export const RAW_STRIDES: readonly { stride: number; offset: number; name: string }[] = [
  { stride: 2048, offset: 0, name: 'MODE1/2048' },
  { stride: 2352, offset: 24, name: 'MODE2/2352' },
  { stride: 2352, offset: 16, name: 'MODE1/2352' },
  { stride: 2336, offset: 16, name: 'MODE2/2336' },
];

/** A raw dump we can read: which framing holds a sane ISO 9660 volume. */
export interface RawIsoShape {
  stride: number;
  offset: number;
  name: string;
  /** Sectors the file holds at that stride. */
  sectors: number;
  /** Sectors the volume descriptor set claims. */
  volumeSectors: number;
  volumeId: string;
}

/**
 * Identify a raw dump by looking for a Primary Volume Descriptor whose both-byte
 * fields agree and whose root directory lies inside the volume — the check that
 * makes a corrupt dump read as `null` instead of crashing whatever mounts it.
 */
export async function probeRawIso(
  source: ByteSource,
  strides: readonly { stride: number; offset: number; name: string }[] = RAW_STRIDES,
): Promise<RawIsoShape | null> {
  for (const shape of strides) {
    if (source.size < (PVD_LBA + 1) * shape.stride + shape.offset + SECTOR) continue;
    const raw = await source.read(PVD_LBA * shape.stride, shape.stride);
    const pvd = raw.subarray(shape.offset, shape.offset + SECTOR);
    if (pvd.length < SECTOR || pvd[0] !== 1 || text(pvd.subarray(1, 6)) !== 'CD001') continue;
    const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
    const spaceSize = view.getUint32(PVD_SPACE_SIZE, true);
    const rootExtent = view.getUint32(PVD_ROOT_RECORD + 2, true);
    const rootSize = view.getUint32(PVD_ROOT_RECORD + 10, true);
    const problems: string[] = [];
    if (view.getUint32(PVD_SPACE_SIZE, true) !== view.getUint32(PVD_SPACE_SIZE + 4, false)) problems.push('volume space size mirrors disagree');
    if (rootSize === 0 || rootSize % SECTOR !== 0 || rootSize > 4096 * SECTOR) problems.push(`root directory size ${rootSize} is nonsense`);
    if (rootExtent === 0 || rootExtent + Math.ceil(rootSize / SECTOR) > spaceSize) problems.push(`root directory LBA ${rootExtent} is outside the ${spaceSize}-sector volume`);
    if (spaceSize === 0) problems.push('the volume claims no sectors');
    if (problems.length > 0) continue;
    return {
      ...shape,
      sectors: Math.floor(source.size / shape.stride),
      volumeSectors: spaceSize,
      volumeId: text(pvd.subarray(PVD_VOLUME_ID, PVD_VOLUME_ID + 32)),
    };
  }
  return null;
}

/**
 * Re-frame a raw dump into a clean 2048-byte-per-sector image. This copies the
 * disc's own user data sector by sector, so nothing inside the volume changes:
 * the volume descriptor, the path tables and the directory records that a media
 * check reads all survive byte for byte, which a rebuild from a *file listing*
 * would not give. `sectors` is normally the volume's own size — a dump with
 * trailing run-out sectors (the Math Blaster retail bin holds 300 of them) gets
 * those dropped, and the image then matches its volume space size.
 */
export async function* rawIsoToIsoChunks(
  source: ByteSource,
  shape: { stride: number; offset: number },
  sectors: number,
): AsyncGenerator<Uint8Array, void, void> {
  const perChunk = Math.max(1, Math.floor((2 * 1024 * 1024) / shape.stride));
  let done = 0;
  while (done < sectors) {
    const count = Math.min(perChunk, sectors - done);
    const raw = await source.read(done * shape.stride, count * shape.stride);
    const out = new Uint8Array(count * SECTOR);
    for (let index = 0; index < count; index += 1) {
      const from = index * shape.stride + shape.offset;
      if (from + SECTOR > raw.length) break;
      out.set(raw.subarray(from, from + SECTOR), index * SECTOR);
    }
    yield out;
    done += count;
  }
}

/** Stream a raw dump into `sink` as a clean image; returns what a ZIP header wants. */
export async function writeRawIso(
  source: ByteSource,
  shape: { stride: number; offset: number },
  sectors: number,
  sink: ByteSink,
): Promise<{ bytes: number; sectors: number; crc: number }> {
  const crc = new Crc32();
  let bytes = 0;
  for await (const chunk of rawIsoToIsoChunks(source, shape, sectors)) {
    crc.update(chunk);
    bytes += chunk.length;
    await sink(chunk);
  }
  return { bytes, sectors, crc: crc.value };
}
