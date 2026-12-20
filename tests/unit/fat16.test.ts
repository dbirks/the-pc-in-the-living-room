/**
 * fat16 tests — an ISO 9660 disc, carried into a FAT16 hard-disk image, read back.
 *
 * The claim under test is the one the Windows 95 runtime depends on: a disc that
 * `listIso` can walk comes out of `fat16DiskChunks` as an MBR + FAT16 volume whose
 * files carry the same names, the same sizes and the same bytes, at the geometry
 * the emulator is told about. `spikes/win95-hdd/checkfat.py` (an independent Python
 * reader) reaches the same verdict on a real 624 MB disc; what is checked here is
 * the port, so the assertions are byte offsets from the specification rather than
 * whatever this file's own writer happened to emit.
 *
 * The image is never smaller than 306 cylinders — the BIOS legacy geometry below
 * which DOS 6.x refuses to boot — so even a test disc of a few hundred kilobytes
 * makes a ~158 MB volume. That is why the fixture image is built once and shared,
 * why the long-name case overlays the root directory instead of building a second
 * image, and why the rebuild check compares hashes rather than two arrays.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { bytesSource, writeIso9660, type ByteSource, type IsoFileInput } from '../../src/runtime/iso9660';
import {
  fat16DiskChunks,
  fat16FreeClusters,
  fat16ReadDir,
  fat16ReadFile,
  fat16Volume,
  listIso,
  openIsoFile,
  planFat16Disk,
  type BytePatch,
  type Fat16DiskInput,
} from '../../src/runtime/fat16';

const CLUSTER = 32 * 1024; // 64 sectors: the geometry the spike boots with
const BPS = 512;
const START_LBA = 63;
const RES = 32;
const ROOT_BYTES = 512 * 32;
const CYLINDER_BYTES = 16 * 63 * BPS;
const BOOT_AT = START_LBA * BPS;

// ---------------------------------------------------------------------------
// the fixture: a small disc, its image, and the streams between them
// ---------------------------------------------------------------------------

/** Deterministic pseudo-random bytes: the fixture content must not change per run. */
function randomBytes(length: number, seed: number): Uint8Array {
  let state = seed >>> 0;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    out[i] = state >>> 24;
  }
  return out;
}

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const asText = (value: Uint8Array): string => new TextDecoder().decode(value);

/** Every name is already 8.3, which is what the disc this runs on looks like. */
const CONTENT: Record<string, Uint8Array> = {
  'AAA/BBB/CCC/DEEP.TXT': text('deep file for the patch test'),
  'AAA/BBB/MID.LOG': randomBytes(100, 7),
  'CLUSTER.BIN': randomBytes(CLUSTER, 11), // exactly one cluster
  'OVER1.BIN': randomBytes(CLUSTER + 1, 13), // one cluster, and one byte over it
  'RND300K.BIN': randomBytes(300 * 1024, 17), // a file that spans ten clusters
  'ZERO.DAT': new Uint8Array(0), // and one that takes no cluster at all
};

/** What the app adds itself, which is how `PROGRA~1` gets into a FAT name. */
const EXTRA: Record<string, Uint8Array> = {
  'LRPC/RUN.REG': text('[Running]\r\nShell=Explorer.exe\r\n'),
  'PROGRA~1/X': text('a long name goes here'),
};

const PATCH: BytePatch = {
  path: 'AAA/BBB/CCC/DEEP.TXT',
  offset: 0,
  expect: '64656570', // 'deep'
  replace: '44454550', // 'DEEP'
};
const PATCHED = 'DEEP';

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function concat(parts: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    if (chunk.length === 0) continue;
    parts.push(chunk);
    total += chunk.length;
  }
  return concat(parts, total);
}

/** The image's identity without holding the image: length plus FNV-1a. */
async function fingerprint(chunks: AsyncIterable<Uint8Array>): Promise<string> {
  let hash = 0x811c_9dc5;
  let bytes = 0;
  let blocks = 0;
  for await (const chunk of chunks) {
    bytes += chunk.length;
    blocks += 1;
    for (let i = 0; i < chunk.length; i += 1) {
      hash ^= chunk[i];
      hash = Math.imul(hash, 0x0100_0193) >>> 0;
    }
  }
  return `${bytes} bytes, ${blocks} chunks, ${hash.toString(16)}`;
}

/** A byte source that substitutes whole ranges of another one. */
function overlayed(base: ByteSource, ...overlays: { offset: number; bytes: Uint8Array }[]): ByteSource {
  return {
    size: base.size,
    async read(offset, length) {
      let got = await base.read(offset, length);
      for (const one of overlays) {
        const from = Math.max(offset, one.offset);
        const to = Math.min(offset + got.length, one.offset + one.bytes.length);
        if (to <= from) continue;
        const out = new Uint8Array(got.length);
        out.set(got);
        out.set(one.bytes.subarray(from - one.offset, to - one.offset), from - offset);
        got = out;
      }
      return got;
    },
  };
}

/** A directory record for the small, deliberately two-tree ISO fixture below. */
function testIsoRecord(extent: number, size: number, identifier: Uint8Array, dir: boolean): Uint8Array {
  const length = 33 + identifier.length + ((33 + identifier.length) % 2);
  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  out[0] = length;
  view.setUint32(2, extent, true);
  view.setUint32(6, extent, false);
  view.setUint32(10, size, true);
  view.setUint32(14, size, false);
  out[25] = dir ? 0x02 : 0;
  view.setUint16(28, 1, true);
  view.setUint16(30, 1, false);
  out[32] = identifier.length;
  out.set(identifier, 33);
  return out;
}

function testIsoDirectory(records: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(2048);
  let at = 0;
  for (const record of records) {
    expect(at + record.length).toBeLessThanOrEqual(out.length);
    out.set(record, at);
    at += record.length;
  }
  return out;
}

function testIsoIdentifier(value: string, joliet = false): Uint8Array {
  if (!joliet) return text(value);
  const out = new Uint8Array(value.length * 2);
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    out[i * 2] = code >> 8;
    out[i * 2 + 1] = code & 0xff;
  }
  return out;
}

function testIsoDescriptor(type: number, root?: Uint8Array): Uint8Array {
  const out = new Uint8Array(2048);
  out[0] = type;
  out.set(text('CD001'), 1);
  out[6] = 1;
  out.set(text('JOLIETTEST'.padEnd(32, ' ')), 40);
  if (root !== undefined) out.set(root, 156);
  return out;
}

/**
 * A minimal ISO with separate primary and Joliet directory extents, but shared
 * file-data extents (the layout real Joliet discs use). Sector 17 is a
 * non-Joliet SVD, so detection must scan past it to the Joliet SVD at 18.
 */
function makeJolietIso(): { iso: Uint8Array; contents: Record<string, Uint8Array> } {
  const contents = {
    'AFTERDAR.EXE': text('after dark game bytes'),
    'LONGDIR/LONGFILE.TXT': text('long file bytes'),
    'SAME.TXT': text('same bytes'),
  };
  const primaryRoot = testIsoDirectory([
    testIsoRecord(20, 2048, new Uint8Array([0]), true),
    testIsoRecord(20, 2048, new Uint8Array([1]), true),
    testIsoRecord(21, 2048, testIsoIdentifier('LONGDIR'), true),
    testIsoRecord(24, contents['AFTERDAR.EXE'].length, testIsoIdentifier('AFTERDAR.EXE;1'), false),
    testIsoRecord(26, contents['SAME.TXT'].length, testIsoIdentifier('SAME.TXT;1'), false),
  ]);
  const primaryDirectory = testIsoDirectory([
    testIsoRecord(21, 2048, new Uint8Array([0]), true),
    testIsoRecord(20, 2048, new Uint8Array([1]), true),
    testIsoRecord(25, contents['LONGDIR/LONGFILE.TXT'].length, testIsoIdentifier('LONGFILE.TXT;1'), false),
  ]);
  const jolietRoot = testIsoDirectory([
    testIsoRecord(22, 2048, new Uint8Array([0]), true),
    testIsoRecord(22, 2048, new Uint8Array([1]), true),
    testIsoRecord(23, 2048, testIsoIdentifier('A Very Long Directory Name', true), true),
    testIsoRecord(24, contents['AFTERDAR.EXE'].length, testIsoIdentifier('After Dark Games.exe;1', true), false),
    testIsoRecord(26, contents['SAME.TXT'].length, testIsoIdentifier('same.txt;1', true), false),
  ]);
  const jolietDirectory = testIsoDirectory([
    testIsoRecord(23, 2048, new Uint8Array([0]), true),
    testIsoRecord(22, 2048, new Uint8Array([1]), true),
    testIsoRecord(25, contents['LONGDIR/LONGFILE.TXT'].length, testIsoIdentifier('A File With A Very Long Name.txt;1', true), false),
  ]);

  const pvd = testIsoDescriptor(1, testIsoRecord(20, 2048, new Uint8Array([0]), true));
  const otherSvd = testIsoDescriptor(2);
  otherSvd.set([0x25, 0x2f, 0x46], 88); // %/F is not one of the Joliet escapes
  const jolietSvd = testIsoDescriptor(2, testIsoRecord(22, 2048, new Uint8Array([0]), true));
  jolietSvd.set([0x25, 0x2f, 0x45], 88); // %/E
  const iso = new Uint8Array(27 * 2048);
  iso.set(pvd, 16 * 2048);
  iso.set(otherSvd, 17 * 2048);
  iso.set(jolietSvd, 18 * 2048);
  iso.set(testIsoDescriptor(255), 19 * 2048);
  iso.set(primaryRoot, 20 * 2048);
  iso.set(primaryDirectory, 21 * 2048);
  iso.set(jolietRoot, 22 * 2048);
  iso.set(jolietDirectory, 23 * 2048);
  iso.set(contents['AFTERDAR.EXE'], 24 * 2048);
  iso.set(contents['LONGDIR/LONGFILE.TXT'], 25 * 2048);
  iso.set(contents['SAME.TXT'], 26 * 2048);
  return { iso, contents };
}

interface Fixture {
  iso: Uint8Array;
  image: Uint8Array;
  disc: Awaited<ReturnType<typeof listIso>>;
  input: Fat16DiskInput;
}

async function buildFixture(): Promise<Fixture> {
  const files: IsoFileInput[] = Object.entries(CONTENT).map(([path, bytes]) => ({
    path,
    size: bytes.length,
    open: async function* () {
      for (let at = 0; at < bytes.length; at += 4096) yield bytes.subarray(at, at + 4096);
    },
  }));
  const chunks: Uint8Array[] = [];
  const written = await writeIso9660({ volumeId: 'DKTEST', files }, (chunk) => {
    chunks.push(chunk);
  });
  const iso = concat(chunks, written.bytes);
  const disc = await listIso(bytesSource(iso));
  const input: Fat16DiskInput = {
    label: 'DKMMMAHB',
    entries: disc.entries,
    open: (entry) => openIsoFile(bytesSource(iso), entry),
    patches: [PATCH],
    extraFiles: Object.entries(EXTRA).map(([path, bytes]) => ({ path, bytes })),
  };
  return { iso, image: await collect(fat16DiskChunks(input)), disc, input };
}

let fixture: Fixture;
beforeAll(async () => {
  fixture = await buildFixture();
}, 180_000);

const u16 = (bytes: Uint8Array, at: number): number =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(at, true);
const u32 = (bytes: Uint8Array, at: number): number =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
const field = (bytes: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...bytes.subarray(from, to));
const boot = (): Uint8Array => fixture.image.subarray(BOOT_AT, BOOT_AT + BPS);
const fatSectors = (): number => u16(boot(), 22);
const rootAt = (): number => BOOT_AT + RES * BPS + 2 * fatSectors() * BPS;
/** The data area starts after the fixed root directory; the root owns cluster 2. */
const dataAt = (): number => rootAt() + ROOT_BYTES;
const firstDirAt = (): number => dataAt() + CLUSTER;

/** The clusters mkfat.py's allocator hands out for this fixture: one per directory
 *  (the root's own allocation included), ceil(size/cluster) per non-empty file. */
function usedClusters(): number {
  const extraDirs = new Set(Object.keys(EXTRA).map((path) => path.split('/')[0]));
  const dirClusters = fixture.disc.entries.filter((entry) => entry.dir).length + extraDirs.size + 1;
  const fileClusters = Object.values(CONTENT)
    .concat(Object.values(EXTRA))
    .reduce((sum, bytes) => sum + Math.ceil(bytes.length / CLUSTER), 0);
  return dirClusters + fileClusters;
}

// ---------------------------------------------------------------------------
// 1. the disc, the image, and the same files on both sides
// ---------------------------------------------------------------------------

describe('listIso', () => {
  it('reads the volume label and every file and directory, at the sizes the ISO carries', () => {
    expect(fixture.disc.volumeId).toBe('DKTEST');
    const byPath = new Map(fixture.disc.entries.map((entry) => [entry.path, entry]));
    expect([...byPath.keys()].sort()).toEqual([
      'AAA',
      'AAA/BBB',
      'AAA/BBB/CCC',
      'AAA/BBB/CCC/DEEP.TXT',
      'AAA/BBB/MID.LOG',
      'CLUSTER.BIN',
      'OVER1.BIN',
      'RND300K.BIN',
      'ZERO.DAT',
    ]);
    for (const [path, bytes] of Object.entries(CONTENT)) {
      expect(byPath.get(path)?.dir, `${path} is a file`).toBe(false);
      expect(byPath.get(path)?.size, `${path} size`).toBe(bytes.length);
    }
    for (const path of ['AAA', 'AAA/BBB', 'AAA/BBB/CCC']) {
      expect(byPath.get(path)?.dir, `${path} is a directory`).toBe(true);
    }
  });

  it('streams a file back exactly as the ISO holds it, in blocks of at most 64 KiB', async () => {
    for (const [path, bytes] of Object.entries(CONTENT)) {
      const entry = fixture.disc.entries.find((one) => one.path === path)!;
      const parts: Uint8Array[] = [];
      for await (const chunk of openIsoFile(bytesSource(fixture.iso), entry)) {
        expect(chunk.length, `${path} block size`).toBeLessThanOrEqual(64 * 1024);
        parts.push(chunk);
      }
      expect(equalBytes(concat(parts, bytes.length), bytes), `${path} bytes`).toBe(true);
    }
  });
});

describe('fat16DiskChunks', () => {
  it('writes an MBR whose one bootable partition is FAT16 (0x06) at LBA 63', () => {
    const mbr = fixture.image;
    expect(mbr.length % CYLINDER_BYTES).toBe(0);
    expect(mbr[510]).toBe(0x55);
    expect(mbr[511]).toBe(0xaa);
    expect(mbr[446]).toBe(0x80); // the boot indicator
    expect(mbr[447]).toBe(1); // CHS of the start: head 1 …
    expect(mbr[448]).toBe(1); // … sector 1 …
    expect(mbr[449]).toBe(0); // … cylinder 0
    expect(mbr[450]).toBe(0x06); // FAT16 >= 32 MB
    expect(u32(mbr, 454)).toBe(START_LBA);
    expect(u32(mbr, 458) + START_LBA).toBe(mbr.length / BPS); // ends on a cylinder boundary
  });

  it('writes the boot sector mkfat.py writes: 512 bytes a sector, 64 a cluster, FAT16, the label', () => {
    expect(field(boot(), 0, 3)).toBe(String.fromCharCode(0xeb, 0x3c, 0x90));
    expect(field(boot(), 3, 11)).toBe('MSWIN4.1');
    expect(u16(boot(), 11)).toBe(BPS);
    expect(boot()[13]).toBe(64);
    expect(u16(boot(), 14)).toBe(RES);
    expect(boot()[16]).toBe(2);
    expect(u16(boot(), 17)).toBe(512);
    expect(boot()[21]).toBe(0xf8); // fixed media
    expect(u16(boot(), 24)).toBe(63);
    expect(u16(boot(), 26)).toBe(16);
    expect(u32(boot(), 28)).toBe(START_LBA); // hidden sectors
    expect(u32(boot(), 32)).toBe(fixture.image.length / BPS - START_LBA);
    expect(boot()[36]).toBe(0x80);
    expect(boot()[38]).toBe(0x29);
    expect(field(boot(), 43, 54)).toBe('DKMMMAHB   ');
    expect(field(boot(), 54, 62)).toBe('FAT16   ');
    expect(boot()[510]).toBe(0x55);
    expect(boot()[511]).toBe(0xaa);
  });

  it('writes two identical FATs, and a root directory whose first entry is the label', () => {
    const fat = fixture.image.subarray(BOOT_AT + RES * BPS, BOOT_AT + RES * BPS + fatSectors() * BPS);
    const second = fixture.image.subarray(fat.byteOffset + fatSectors() * BPS, fat.byteOffset + 2 * fatSectors() * BPS);
    expect(equalBytes(fat, second)).toBe(true);
    expect(u16(fat, 0)).toBe(0xfff8); // the media byte, mirrored into the first FAT entry
    expect(u16(fat, 2)).not.toBe(0); // cluster 2 is allocated: the root's own
    const root = fixture.image.subarray(rootAt(), rootAt() + ROOT_BYTES);
    expect(root[11]).toBe(0x08);
    expect(field(root, 0, 11)).toBe('DKMMMAHB   ');
    expect(u16(root, 26)).toBe(0);
    expect(root[32 + 11]).toBe(0x10); // the first child, sorted, is the directory AAA
    expect(field(root, 32, 43)).toBe('AAA        ');
    expect(u16(root, 32 + 26)).toBe(3); // and it starts where the root's cluster left off
  });

  it('pads the . and .. records with spaces, the way DOS reads a directory', () => {
    const body = fixture.image.subarray(firstDirAt(), firstDirAt() + 96);
    expect(field(body, 0, 11)).toBe('.          '); // '.' plus ten spaces, never NULs
    expect(body[11]).toBe(0x10);
    expect(u16(body, 26)).toBe(3);
    expect(field(body, 32, 43)).toBe('..         ');
    expect(body[43]).toBe(0x10);
    expect(u16(body, 26 + 32)).toBe(2); // .. names the root's own cluster
    expect(u32(body, 28)).toBe(0);
    expect(field(body, 72, 75)).toBe('   '); // a child's empty extension is spaces too
  });

  it('lists and reads back every file with the same size and the same bytes', async () => {
    const source = bytesSource(fixture.image);
    const root = await fat16ReadDir(source, '');
    expect(root.map((entry) => entry.name).sort()).toEqual([
      'AAA',
      'CLUSTER.BIN',
      'LRPC',
      'OVER1.BIN',
      'PROGRA~1',
      'RND300K.BIN',
      'ZERO.DAT',
    ]);
    expect(root.find((entry) => entry.name === 'ZERO.DAT')).toEqual({
      name: 'ZERO.DAT',
      shortName: 'ZERO.DAT',
      size: 0,
      dir: false,
    });

    expect((await fat16ReadDir(source, 'aaa')).map((entry) => entry.name)).toEqual(['BBB']);
    expect((await fat16ReadDir(source, 'AAA/BBB')).map((entry) => entry.name).sort()).toEqual(['CCC', 'MID.LOG']);
    expect((await fat16ReadDir(source, 'AAA/BBB/CCC')).map((entry) => entry.name)).toEqual(['DEEP.TXT']);
    await expect(fat16ReadDir(source, 'NOPE')).rejects.toThrow('fat16: not found: NOPE');
    await expect(fat16ReadDir(source, 'ZERO.DAT')).rejects.toThrow('fat16: not a directory: ZERO.DAT');

    for (const [path, bytes] of Object.entries(CONTENT)) {
      const want = path === PATCH.path
        ? concat([text(PATCHED), bytes.subarray(PATCH.expect.length / 2)], bytes.length)
        : bytes;
      expect(await fat16ReadFile(source, path), `${path} is there`).not.toBeNull();
      const got = (await fat16ReadFile(source, path)) ?? new Uint8Array();
      expect(got.length, `${path} size`).toBe(want.length);
      expect(equalBytes(got, want), `${path} bytes`).toBe(true);
    }
    for (const [path, bytes] of Object.entries(EXTRA)) {
      expect(equalBytes((await fat16ReadFile(source, path)) ?? new Uint8Array(), bytes), `${path} bytes`).toBe(true);
    }
    expect(await fat16ReadFile(source, 'NOPE.FILE')).toBeNull();
    expect(await fat16ReadFile(source, 'AAA')).toBeNull(); // a directory is not a file
    expect(await fat16ReadFile(source, 'AAA/BBB/CCC')).toBeNull();

    const volume = await fat16Volume(source);
    expect(volume.bytesPerSector).toBe(BPS);
    expect(volume.sectorsPerCluster).toBe(64);
    expect(volume.fileSystemId).toBe('FAT16   ');
    expect(volume.partitionType).toBe(0x06);
    expect(volume.clusters).toBeGreaterThan(4085); // enough clusters to be FAT16, not FAT12
    expect(volume.clusters).toBeLessThan(65524);
    expect(await fat16FreeClusters(source)).toBe(volume.clusters - usedClusters());
  });
  it('follows a cluster chain past the first 8 KiB of the FAT (cluster 4096 and up)', async () => {
    // A Windows 95 C: drive holds files far up the volume; reading the FAT block for
    // cluster N must start at byte 2N, not N (found 2026-12-11: WING32.DLL looked missing).
    const base = bytesSource(fixture.image);
    const volume = await fat16Volume(base);
    const far = volume.clusters; // the last data cluster, well past 4096
    expect(far).toBeGreaterThan(4096);
    const root = await base.read(volume.rootDirOffset, volume.rootEntries * 32);
    let slot = -1;
    for (let at = 0; at < root.length; at += 32) {
      if (String.fromCharCode(...root.subarray(at, at + 11)) === 'RND300K BIN') slot = at;
    }
    expect(slot).toBeGreaterThanOrEqual(0);
    const size = new DataView(root.buffer, root.byteOffset).getUint32(slot + 28, true);
    const want = (await fat16ReadFile(base, 'RND300K.BIN')) ?? new Uint8Array();
    // Move the file's first cluster to the far end: directory entry, FAT entry, data.
    const first = new DataView(root.buffer, root.byteOffset).getUint16(slot + 26, true);
    const next = new Uint8Array(2);
    next.set(await base.read(volume.fatOffset + first * 2, 2));
    const startField = new Uint8Array([far & 0xff, far >> 8]);
    const source = overlayed(
      base,
      { offset: volume.rootDirOffset + slot + 26, bytes: startField },
      { offset: volume.fatOffset + far * 2, bytes: next },
      { offset: volume.dataOffset + (far - 2) * volume.clusterBytes, bytes: want.subarray(0, volume.clusterBytes) },
    );
    const got = (await fat16ReadFile(source, 'RND300K.BIN')) ?? new Uint8Array();
    expect(got.length).toBe(size);
    expect(equalBytes(got, want)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. byte patches
// ---------------------------------------------------------------------------

describe('patches', () => {
  it('applies a patch while the file streams, so the reader sees the new bytes', async () => {
    const got = (await fat16ReadFile(bytesSource(fixture.image), PATCH.path)) ?? new Uint8Array();
    expect(asText(got.subarray(0, PATCHED.length))).toBe(PATCHED);
    expect(asText(got.subarray(PATCHED.length))).toBe(' file for the patch test');
  });

  it('refuses to build when the bytes there are not the bytes it expected', async () => {
    const input: Fat16DiskInput = { ...fixture.input, patches: [{ ...PATCH, expect: 'ffffffff' }] };
    await expect(collect(fat16DiskChunks(input))).rejects.toThrow(`patch mismatch: ${PATCH.path}@${PATCH.offset}`);
  });

  it('refuses a patch that does not fit inside the file it names', async () => {
    const input: Fat16DiskInput = {
      ...fixture.input,
      patches: [{ path: 'ZERO.DAT', offset: 0, expect: '00', replace: '01' }],
    };
    await expect(collect(fat16DiskChunks(input))).rejects.toThrow('patch mismatch: ZERO.DAT@0');
  });
});

// ---------------------------------------------------------------------------
// 3. extra files
// ---------------------------------------------------------------------------

describe('extraFiles', () => {
  it('lands at its path, with the directory above it created on the way', async () => {
    const source = bytesSource(fixture.image);
    expect((await fat16ReadDir(source, 'LRPC')).map((entry) => entry.name)).toEqual(['RUN.REG']);
    expect((await fat16ReadDir(source, 'lrpc')).length).toBe(1);
    expect(await fat16ReadDir(source, 'PROGRA~1')).toMatchObject([
      { name: 'X', shortName: 'X', size: EXTRA['PROGRA~1/X'].length, dir: false },
    ]);
  });
});

// ---------------------------------------------------------------------------
// 4. VFAT long names, on the reader's side
// ---------------------------------------------------------------------------

/** The eleven bytes of a DOS 8.3 name, including its space padding. */
function shortNameBytes(short: string): Uint8Array {
  const dot = short.indexOf('.');
  const base = dot === -1 ? short : short.slice(0, dot);
  const extension = dot === -1 ? '' : short.slice(dot + 1);
  return text(`${base.padEnd(8, ' ').slice(0, 8)}${extension.padEnd(3, ' ').slice(0, 3)}`);
}

/** The VFAT long-name records for one name, in their on-disk order. */
function longNameEntries(long: string, short: string): Uint8Array {
  // VFAT names are UTF-16LE code units, not Unicode code points.
  const chars = long.split('').map((char) => char.charCodeAt(0));
  const records = Math.ceil(chars.length / 13);
  const checksum = Array.from(shortNameBytes(short)).reduce(
    (sum, byte) => ((((sum & 1) << 7) | (sum >>> 1)) + byte) & 0xff,
    0,
  );
  const out = new Uint8Array(records * 32);
  for (let record = 0; record < records; record += 1) {
    const at = record * 32;
    const sequence = records - record; // highest sequence and 0x40 are physically first
    out[at] = (record === 0 ? 0x40 : 0) | sequence;
    out[at + 11] = 0x0f; // the long-name attribute
    out[at + 12] = 0x00; // reserved
    out[at + 13] = checksum;
    for (const [slot, base] of [[1, 0], [14, 5], [28, 11]] as const) {
      for (let i = 0; i < (slot === 1 ? 5 : slot === 14 ? 6 : 2); i += 1) {
        // Sequence 1 owns the first 13 characters, sequence 2 the next 13, etc.
        const used = (sequence - 1) * 13 + base + i;
        const code = used < chars.length ? chars[used] : used === chars.length ? 0x0000 : 0xffff;
        out[at + slot + i * 2] = code & 0xff;
        out[at + slot + i * 2 + 1] = code >> 8;
      }
    }
  }
  return out;
}

/** The root directory of the fixture image, with long-name records pasted in. */
function withLongNames(
  pairs: { short: string; long: string }[],
  badChecksum = false,
): { offset: number; bytes: Uint8Array } {
  const root = new Uint8Array(fixture.image.subarray(rootAt(), rootAt() + ROOT_BYTES));
  for (const pair of pairs) {
    const shortBytes = shortNameBytes(pair.short);
    let slot = 32; // the volume label owns the first record
    while (slot < root.length && !equalBytes(root.subarray(slot, slot + 11), shortBytes)) slot += 32;
    expect(slot, `${pair.short} is in the root directory`).toBeLessThan(ROOT_BYTES);
    let end = slot;
    while (end < root.length && root[end] !== 0) end += 32;
    const records = longNameEntries(pair.long, pair.short);
    if (badChecksum) {
      for (let at = 0; at < records.length; at += 32) records[at + 13] ^= 0xff;
    }
    root.copyWithin(slot + records.length, slot, end); // make room in front of the 8.3 entry
    root.set(records, slot);
  }
  return { offset: rootAt(), bytes: root };
}

const THREE_RECORD_NAME = 'My Amazing Human Body Readme.txt'; // 32 UTF-16 code units: three records

describe('long names', () => {
  it('assembles one-, two-, and three-record VFAT names by sequence number', async () => {
    // The writer never emits LFN records, so paste them into a copy of the root
    // directory. The fixture helper writes the highest sequence first and puts
    // sequence 1's characters in the record immediately before the 8.3 entry.
    const source = overlayed(
      bytesSource(fixture.image),
      withLongNames([
        { short: 'PROGRA~1', long: 'Program Files' },
        { short: 'LRPC', long: 'Little Games Runtimes' },
        { short: 'ZERO.DAT', long: THREE_RECORD_NAME },
      ]),
    );
    const listing = await fat16ReadDir(source, '');
    expect(listing.find((entry) => entry.shortName === 'PROGRA~1')).toMatchObject({
      name: 'Program Files',
      shortName: 'PROGRA~1',
      dir: true,
    });
    expect(listing.find((entry) => entry.shortName === 'LRPC')).toMatchObject({
      name: 'Little Games Runtimes',
      shortName: 'LRPC',
      dir: true,
    });
    expect(listing.find((entry) => entry.shortName === 'ZERO.DAT')).toMatchObject({
      name: THREE_RECORD_NAME,
      shortName: 'ZERO.DAT',
      dir: false,
    });
    expect(listing.map((entry) => entry.name).sort()).toEqual([
      'AAA',
      'CLUSTER.BIN',
      'Little Games Runtimes',
      THREE_RECORD_NAME,
      'OVER1.BIN',
      'Program Files',
      'RND300K.BIN',
    ]);
    for (const path of ['PROGRAM FILES/X', 'Progra~1/x', 'program files/X', 'PROGRA~1/X']) {
      expect(asText((await fat16ReadFile(source, path)) ?? new Uint8Array()), path).toBe(asText(EXTRA['PROGRA~1/X']));
    }
    expect(asText((await fat16ReadFile(source, 'Little Games Runtimes/RUN.REG')) ?? new Uint8Array()))
      .toBe(asText(EXTRA['LRPC/RUN.REG']));
  });

  it('keeps the 8.3 name when the long-name checksum does not match', async () => {
    const source = overlayed(
      bytesSource(fixture.image),
      withLongNames([{ short: 'ZERO.DAT', long: THREE_RECORD_NAME }], true),
    );
    const listing = await fat16ReadDir(source, '');
    expect(listing.find((entry) => entry.shortName === 'ZERO.DAT')).toMatchObject({
      name: 'ZERO.DAT',
      shortName: 'ZERO.DAT',
    });
  });
});

// ---------------------------------------------------------------------------
// 5. the plan
// ---------------------------------------------------------------------------

describe('planFat16Disk', () => {
  it('sizes the image to the whole number of bytes the writer then produces', async () => {
    const plan = planFat16Disk(fixture.input);
    expect(plan.sectorsPerCluster).toBe(64);
    expect(plan.totalBytes).toBe(fixture.image.length);
    expect(plan.cylinders * CYLINDER_BYTES).toBe(plan.totalBytes);
    expect(Number.isInteger(plan.cylinders)).toBe(true);
    expect(plan.cylinders).toBeGreaterThanOrEqual(306);

    let streamed = 0;
    let blocks = 0;
    for await (const chunk of fat16DiskChunks(fixture.input, plan)) {
      streamed += chunk.length;
      blocks += 1;
    }
    expect(streamed).toBe(plan.totalBytes);
    expect(blocks).toBeLessThan(700); // sparse free space comes out in runs, not in sectors
  });

  it('has room for every cluster it allocates, and says so when it has not', async () => {
    const plan = planFat16Disk(fixture.input);
    expect(plan.clusters).toBeGreaterThan(usedClusters());
    expect(plan.clusters).toBeLessThanOrEqual(65534);

    const huge: Fat16DiskInput = {
      label: 'HUGE',
      entries: [{ path: 'HUGE.BIN', size: 65_000 * CLUSTER, extents: [], dir: false }],
      open: async function* () {
        /* never read: the build stops before the data */
      },
    };
    const big = planFat16Disk(huge);
    expect(big.clusters).toBeGreaterThan(65534);
    await expect(fat16DiskChunks(huge, big).next()).rejects.toThrow('too many clusters for FAT16');
    await expect(fat16DiskChunks(huge, { ...big, cylinders: 400, totalBytes: 400 * CYLINDER_BYTES }).next())
      .rejects.toThrow('image too small');
  });

  it('rejects a name it cannot write, and a source that is not an ISO', async () => {
    const long: Fat16DiskInput = {
      label: 'LBL',
      entries: [{ path: 'SOMEFILEWITHALONGNAME.TXT', size: 1, extents: [], dir: false }],
      open: async function* () {
        yield new Uint8Array(1);
      },
    };
    await expect(collect(fat16DiskChunks(long))).rejects.toThrow('name does not fit 8.3');
    await expect(listIso(bytesSource(new Uint8Array(4096)))).rejects.toThrow('not an ISO 9660 image');
  });

  it('takes an 11-character label with no 8.3 split (Puzzle Bobble 2X: PUZZLEBOBBL)', async () => {
    const input: Fat16DiskInput = {
      label: 'PUZZLEBOBBL',
      entries: [{ path: 'A.TXT', size: 1, extents: [], dir: false }],
      open: async function* () {
        yield new Uint8Array(1);
      },
    };
    const image = await collect(fat16DiskChunks(input));
    const volume = await fat16Volume(bytesSource(image));
    expect(volume.label).toBe('PUZZLEBOBBL');
    const root = image.subarray(volume.rootDirOffset, volume.rootDirOffset + 32);
    expect(String.fromCharCode(...root.subarray(0, 11))).toBe('PUZZLEBOBBL');
    expect(root[11]).toBe(0x08);
  });

  it('writes the same image twice, so a rebuild is byte for byte the old one', async () => {
    const first = await fingerprint(fat16DiskChunks(fixture.input));
    const second = await fingerprint(fat16DiskChunks(fixture.input));
    expect(second).toBe(first);
  });

  it('includes VFAT records when planning directory clusters', () => {
    const entries: Fat16DiskInput['entries'] = [{ path: 'DIR', size: 0, extents: [], dir: true }];
    for (let i = 0; i < 1100; i += 1) {
      entries.push({ path: `DIR/F${i}.TXT`, size: 0, extents: [], dir: false, longName: `A long file name ${i}` });
    }
    const plain = entries.map((entry) => ({ path: entry.path, size: entry.size, extents: entry.extents, dir: entry.dir }));
    const open: Fat16DiskInput['open'] = async function* () {
      yield new Uint8Array(0);
    };
    const withLongNames = planFat16Disk({ label: 'MANY', entries, open, margin: 10_000 });
    const withoutLongNames = planFat16Disk({ label: 'MANY', entries: plain, open, margin: 10_000 });
    expect(withLongNames.cylinders).toBeGreaterThan(withoutLongNames.cylinders);
  });

  it('keeps 8.3 names only in the root when long names would overflow its 512 slots', async () => {
    // 300 root files with 2 LFN records each need 900 slots: the build must still succeed.
    const entries: Fat16DiskInput['entries'] = [];
    for (let i = 0; i < 300; i += 1) {
      entries.push({ path: `F${i}.TXT`, size: 0, extents: [], dir: false, longName: `A root file name ${i}` });
    }
    const open: Fat16DiskInput['open'] = async function* () {
      yield new Uint8Array(0);
    };
    const image = await collect(fat16DiskChunks({ label: 'ROOTFULL', entries, open }));
    const names = (await fat16ReadDir(bytesSource(image), '')).map((entry) => entry.name);
    expect(names).toHaveLength(300);
    expect(names).toContain('F0.TXT');
    expect(names.some((name) => name.startsWith('A root file name'))).toBe(false);
  });

  it('leaves the no-Joliet image byte-identical when optional names are stripped', async () => {
    const withDiscardedNames: Fat16DiskInput = {
      ...fixture.input,
      entries: fixture.input.entries.map((entry) => ({ ...entry, longName: 'Discard this name' })),
    };
    const stripped: Fat16DiskInput = {
      ...withDiscardedNames,
      entries: withDiscardedNames.entries.map((entry) => {
        const copy = { ...entry };
        delete copy.longName;
        return copy;
      }),
    };
    expect(await fingerprint(fat16DiskChunks(stripped))).toBe(await fingerprint(fat16DiskChunks(fixture.input)));
  });
});

interface JolietFixture extends Fixture {
  contents: Record<string, Uint8Array>;
}

let jolietFixture: JolietFixture;

describe('Joliet long names on the writer', () => {
  beforeAll(async () => {
    const { iso, contents } = makeJolietIso();
    const source = bytesSource(iso);
    const disc = await listIso(source);
    const input: Fat16DiskInput = {
      label: 'JOLIET',
      entries: disc.entries,
      open: (entry) => openIsoFile(source, entry),
    };
    jolietFixture = { iso, contents, disc, input, image: await collect(fat16DiskChunks(input)) };
  }, 180_000);

  it('adds only the differing Joliet last-component names to the primary entries', () => {
    const byPath = new Map(jolietFixture.disc.entries.map((entry) => [entry.path, entry]));
    expect([...byPath.keys()].sort()).toEqual(['AFTERDAR.EXE', 'LONGDIR', 'LONGDIR/LONGFILE.TXT', 'SAME.TXT'].sort());
    expect(byPath.get('AFTERDAR.EXE')).toMatchObject({ path: 'AFTERDAR.EXE', longName: 'After Dark Games.exe' });
    expect(byPath.get('LONGDIR')).toMatchObject({ dir: true, longName: 'A Very Long Directory Name' });
    expect(byPath.get('LONGDIR/LONGFILE.TXT')).toMatchObject({ longName: 'A File With A Very Long Name.txt' });
    expect(byPath.get('SAME.TXT')?.longName).toBeUndefined(); // same ignoring case: no LFN needed
  });

  it('writes LFN records and reads files by either their long or 8.3 name', async () => {
    const source = bytesSource(jolietFixture.image);
    const root = await fat16ReadDir(source, '');
    expect(root.map((entry) => entry.name).sort()).toEqual([
      'A Very Long Directory Name',
      'After Dark Games.exe',
      'SAME.TXT',
    ].sort());
    expect(root.find((entry) => entry.shortName === 'AFTERDAR.EXE')).toMatchObject({
      name: 'After Dark Games.exe',
      shortName: 'AFTERDAR.EXE',
      dir: false,
    });
    expect(root.find((entry) => entry.shortName === 'LONGDIR')).toMatchObject({
      name: 'A Very Long Directory Name',
      shortName: 'LONGDIR',
      dir: true,
    });
    expect(root.find((entry) => entry.shortName === 'SAME.TXT')?.name).toBe('SAME.TXT');

    const longDirectory = 'A Very Long Directory Name';
    const longFile = 'A File With A Very Long Name.txt';
    for (const directory of ['LONGDIR', longDirectory]) {
      expect(await fat16ReadDir(source, directory)).toEqual([{
        name: longFile,
        shortName: 'LONGFILE.TXT',
        size: jolietFixture.contents['LONGDIR/LONGFILE.TXT'].length,
        dir: false,
      }]);
    }
    for (const path of ['AFTERDAR.EXE', 'After Dark Games.exe']) {
      const got = await fat16ReadFile(source, path);
      expect(got).not.toBeNull();
      expect(equalBytes(got ?? new Uint8Array(), jolietFixture.contents['AFTERDAR.EXE'])).toBe(true);
    }
    for (const path of ['LONGDIR/LONGFILE.TXT', `${longDirectory}/${longFile}`]) {
      const got = await fat16ReadFile(source, path);
      expect(got).not.toBeNull();
      expect(equalBytes(got ?? new Uint8Array(), jolietFixture.contents['LONGDIR/LONGFILE.TXT'])).toBe(true);
    }
  });

  it('writes the standard sequence, attribute, checksum, UCS-2LE and padding bytes', async () => {
    const source = bytesSource(jolietFixture.image);
    const volume = await fat16Volume(source);
    const root = jolietFixture.image.subarray(volume.rootDirOffset, volume.rootDirOffset + ROOT_BYTES);
    const short = shortNameBytes('AFTERDAR.EXE');
    let slot = -1;
    for (let at = 32; at + 32 <= root.length; at += 32) {
      if (equalBytes(root.subarray(at, at + 11), short)) {
        slot = at;
        break;
      }
    }
    expect(slot).toBeGreaterThanOrEqual(64); // two LFN records precede this short entry
    const highest = root.subarray(slot - 64, slot - 32);
    const first = root.subarray(slot - 32, slot);
    expect(highest[0]).toBe(0x42); // sequence 2, with 0x40 on the physical first record
    expect(first[0]).toBe(0x01);
    expect(highest[11]).toBe(0x0f);
    expect(first[11]).toBe(0x0f);
    expect(highest[12]).toBe(0);
    expect(first[12]).toBe(0);
    const checksum = Array.from(short).reduce(
      (sum, byte) => ((((sum & 1) << 7) | (sum >>> 1)) + byte) & 0xff,
      0,
    );
    expect(highest[13]).toBe(checksum);
    expect(first[13]).toBe(checksum);
    const expected = longNameEntries('After Dark Games.exe', 'AFTERDAR.EXE');
    expect(equalBytes(highest, expected.subarray(0, 32))).toBe(true);
    expect(equalBytes(first, expected.subarray(32, 64))).toBe(true);
  });
});
