/**
 * ISO 9660 tests — the writer is checked the way a reader would check it.
 *
 * Three layers of proof, because "a file was written" is not "the disc mounts":
 *   1. the reader in `src/runtime/iso9660.ts` parses the image back and reports
 *      no structural problem (`checkIso9660` returns []);
 *   2. hand-written byte assertions at the offsets ECMA-119 gives, so the reader
 *      and the writer cannot agree with each other and both be wrong;
 *   3. an external parser reads the image too, when this machine has one:
 *      `bsdtar`/libarchive, the local stand-in for `isoinfo -l` and
 *      `xorriso -indev`. `docs/adr/0017-generated-iso.md` records that run; the
 *      case below skips itself if the tool is gone.
 *
 * The last group goes through the *builder*, because that is where a recipe asks
 * for an image: `isoFrom` on a mount, and the bundle that comes out is read back
 * with fflate (a second ZIP implementation) and parsed as a disc.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deflateSync, strToU8, unzipSync } from 'fflate';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { __resetMemoryOpfs, readFile, writeFile } from '../../src/lib/opfs';
import {
  Crc32,
  SECTOR,
  bytesSource,
  checkIso9660,
  iso9660Chunks,
  isoIdentifierFor,
  listIso9660,
  parseIso9660,
  planIso9660,
  probeRawIso,
  rawIsoToIsoChunks,
  readIsoDirectory,
  readIsoFile,
  writeIso9660,
  type IsoFileInput,
  type IsoImageInput,
} from '../../src/runtime/iso9660';
import { JsdosBuildError, autoexecLines, jsdosBuilder, parseJsdosBuild } from '../../src/runtime/jsdos-builder';
import type { Recipe } from '../../src/catalog/types';

beforeEach(() => {
  __resetMemoryOpfs();
});

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

function fileInput(path: string, content: Uint8Array): IsoFileInput {
  return {
    path,
    size: content.length,
    open: async function* () {
      for (let at = 0; at < content.length; at += 4096) yield content.subarray(at, at + 4096);
    },
  };
}

function textFile(path: string, text: string): IsoFileInput {
  return fileInput(path, strToU8(text));
}

/** Write an image into memory, with the size and CRC the writer claims. */
async function collect(input: IsoImageInput): Promise<{ bytes: Uint8Array; crc: number; mangled: string[] }> {
  const chunks: Uint8Array[] = [];
  const written = await writeIso9660(input, (chunk) => {
    chunks.push(chunk.slice()); // copy: the writer hands out views it reuses
  });
  const out = new Uint8Array(written.bytes);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  expect(at).toBe(written.bytes);
  return { bytes: out, crc: written.crc, mangled: written.mangled.map((one) => `${one.from}>${one.to}`) };
}

/** A ZIP with stored and deflated entries, written by hand (fflate writes the bundle). */
function makeZip(entries: { name: string; data: Uint8Array; method: 0 | 8 }[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = strToU8(entry.name);
    const body = entry.method === 8 ? deflateSync(entry.data) : entry.data;
    const crc = new Crc32();
    crc.update(entry.data);
    const local = new Uint8Array(30 + name.length + body.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, entry.method, true);
    lv.setUint32(14, crc.value >>> 0, true);
    lv.setUint32(18, body.length >>> 0, true);
    lv.setUint32(22, entry.data.length >>> 0, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(body, 30 + name.length);
    locals.push(local);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, entry.method, true);
    cv.setUint32(16, crc.value >>> 0, true);
    cv.setUint32(20, body.length >>> 0, true);
    cv.setUint32(24, entry.data.length >>> 0, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset >>> 0, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((sum, one) => sum + one.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize >>> 0, true);
  ev.setUint32(16, offset >>> 0, true);
  const all = [...locals, ...centrals, end];
  const out = new Uint8Array(all.reduce((sum, one) => sum + one.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A raw MODE2/2352 track around an image: 12 sync + 4 header + 8 subheader + data + 288. */
function wrapMode2352(image: Uint8Array): Uint8Array {
  const sectors = image.length / SECTOR;
  const out = new Uint8Array(sectors * 2352);
  for (let index = 0; index < sectors; index += 1) {
    const at = index * 2352;
    out[at + 10] = 0x00;
    for (let sync = 1; sync < 10; sync += 1) out[at + sync] = 0xff;
    out[at + 12] = 0x02; // mode 2
    out[at + 16] = 0x00; // form 1 subheader
    out.set(image.subarray(index * SECTOR, (index + 1) * SECTOR), at + 24);
    out[at + 2344] = index & 0xff; // the EDC/ECC field is nobody's business here
  }
  return out;
}

const DISC: IsoImageInput = {
  volumeId: 'MSBSOLAR',
  files: [
    textFile('SETUP.EXE', 'MZ' + 'x'.repeat(2000)),
    textFile('DISC.INI', '[media]\r\n'),
    fileInput('MEDIA/BIG.CMF', new Uint8Array(5000).fill(0xa5)),
  ],
};

// ---------------------------------------------------------------------------
// the volume descriptor set
// ---------------------------------------------------------------------------

describe('iso9660: the primary volume descriptor', () => {
  it('is where ECMA-119 says, and says what we meant', async () => {
    const image = await collect(DISC);
    const pvd = image.bytes.subarray(SECTOR * 16, SECTOR * 17);
    const view = new DataView(pvd.buffer, pvd.byteOffset, pvd.byteLength);
    expect(image.bytes.length % SECTOR).toBe(0);
    expect(pvd[0]).toBe(1);
    expect(new TextDecoder().decode(pvd.subarray(1, 6))).toBe('CD001');
    expect(pvd[6]).toBe(1);
    expect(new TextDecoder().decode(pvd.subarray(40, 48))).toBe('MSBSOLAR');
    // Both-byte fields: little-endian first, then the big-endian mirror.
    const space = view.getUint32(80, true);
    expect(view.getUint32(84, false)).toBe(space);
    expect(space).toBe(image.bytes.length / SECTOR);
    expect(view.getUint16(128, true)).toBe(SECTOR);
    expect(view.getUint16(130, false)).toBe(SECTOR);
    expect(pvd[881]).toBe(1); // File Structure Version
    // The root directory record, at 156: the offset a reader trusts.
    const root = pvd.subarray(156, 190);
    expect(root[0]).toBe(34);
    expect(root[32]).toBe(1);
    expect(root[33]).toBe(0); // the root's file identifier is (00)
    expect(view.getUint32(158, true)).toBe(view.getUint32(162, false));
    expect(view.getUint32(158, true)).toBeGreaterThanOrEqual(20);
    expect(new TextDecoder().decode(pvd.subarray(574, 702)).trim()).toBe('RETRA ISO 9660 WRITER');
    expect(new TextDecoder().decode(pvd.subarray(318, 446)).trim()).toBe('RETRA LEARNING');
    expect(new TextDecoder().decode(pvd.subarray(813, 829)).trim()).toBe('2024010100000000');
    expect(image.bytes[SECTOR * 17]).toBe(0xff); // the set is terminated
  });

  it('reads back through its own reader with nothing to complain about', async () => {
    const image = await collect(DISC);
    const source = bytesSource(image.bytes);
    const volume = await parseIso9660(source);
    expect(volume.problems).toEqual([]);
    expect(volume.volumeId).toBe('MSBSOLAR');
    expect(await checkIso9660(source, volume)).toEqual([]);
  });

  it('gives every extent to the directory record that points at it', async () => {
    // The bug this catches: records laid out before the file extents are chosen
    // write extent 0, and a disc that looks fine lists nothing readable.
    const image = await collect(DISC);
    const source = bytesSource(image.bytes);
    const volume = await parseIso9660(source);
    const listed = await listIso9660(source);
    // DISC.INI (1 sector), MEDIA/BIG.CMF (3), SETUP.EXE (1), after two directories.
    expect(listed.map((file) => file.extent)).toEqual([22, 23, 26]);
    expect(listed.map((file) => file.size)).toEqual([9, 5000, 2002]);
    for (const file of listed) {
      expect(file.extent).toBeGreaterThan(volume.pathTableM);
    }
  });

  it('lists every file at the size it promised, with the bytes it started with', async () => {
    const image = await collect(DISC);
    const source = bytesSource(image.bytes);
    const listed = await listIso9660(source);
    expect(listed.map((file) => file.path)).toEqual(['DISC.INI', 'MEDIA/BIG.CMF', 'SETUP.EXE']);
    const exe = listed.find((file) => file.path === 'SETUP.EXE')!;
    expect(exe.size).toBe(2002);
    expect(new TextDecoder().decode(await readIsoFile(source, exe.extent, exe.size))).toBe('MZ' + 'x'.repeat(2000));
    const cmf = listed.find((file) => file.path === 'MEDIA/BIG.CMF')!;
    expect(cmf.size).toBe(5000);
    const back = await readIsoFile(source, cmf.extent, cmf.size);
    expect(back).toHaveLength(5000);
    expect(back.every((byte) => byte === 0xa5)).toBe(true);
  });

  it('keeps every directory record inside the sector it starts in', async () => {
    // 40 files at the longest identifier Level 1 allows: records straddle a
    // boundary unless the writer honours ECMA-119 9.1 and moves one whole.
    const files: IsoFileInput[] = [];
    for (let n = 0; n < 40; n += 1) files.push(textFile(`NESTED/FILE${String(n).padStart(3, '0')}.TXT`, `file ${n}\r\n`));
    const image = await collect({ volumeId: 'PADTEST', files });
    const source = bytesSource(image.bytes);
    expect(await checkIso9660(source)).toEqual([]);
    const volume = await parseIso9660(source);
    const root = await readIsoDirectory(source, volume.rootExtent, volume.rootSize);
    const nested = root.find((entry) => entry.name === 'NESTED')!;
    const records = await readIsoDirectory(source, nested.extent, nested.size);
    let at = 0;
    for (let index = 0; index < records.length; index += 1) {
      const length = image.bytes[nested.extent * SECTOR + at]; // the length byte, raw
      expect(length).toBeGreaterThanOrEqual(33);
      expect((at % SECTOR) + length).toBeLessThanOrEqual(SECTOR);
      at += length;
    }
    expect(records.filter((record) => record.name.startsWith('FILE'))).toHaveLength(40);
  });

  it('mirrors the path tables: same directories, same extents, opposite endianness', async () => {
    const image = await collect(DISC);
    const source = bytesSource(image.bytes);
    const volume = await parseIso9660(source);
    const read = async (lba: number, bigEndian: boolean): Promise<string[]> => {
      const bytes = await source.read(lba * SECTOR, Math.ceil(volume.pathTableSize / SECTOR) * SECTOR);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const names: string[] = [];
      let at = 0;
      while (at + 8 <= bytes.length && bytes[at] !== 0) {
        const idLength = bytes[at];
        const id = idLength === 1 && bytes[at + 8] === 0 ? '/' : new TextDecoder().decode(bytes.subarray(at + 8, at + 8 + idLength));
        names.push(`${id}@${view.getUint32(at + 2, !bigEndian)}:${view.getUint16(at + 6, !bigEndian)}`);
        at += 8 + idLength + (idLength % 2 === 1 ? 1 : 0);
      }
      return names;
    };
    const left = await read(volume.pathTableL, false);
    const right = await read(volume.pathTableM, true);
    expect(left).toEqual(right);
    expect(left).toEqual(['/@20:1', 'MEDIA@21:1']); // root first, every parent numbered before its child
  });

  it('is deterministic, so a rebuilt bundle stays byte-identical', async () => {
    const once = await collect(DISC);
    const twice = await collect(DISC);
    expect(Buffer.compare(twice.bytes, once.bytes)).toBe(0);
    expect(twice.crc).toBe(once.crc);
  });

  it('streams: the plan knows the size before any byte, and no chunk is the volume', async () => {
    const big = new Uint8Array(6 * 1024 * 1024).fill(7);
    const files = [fileInput('DISK/BIG.BIN', big), textFile('DISK/SMALL.TXT', 'hi')];
    const input: IsoImageInput = { volumeId: 'STREAM', files };
    const plan = planIso9660(input);
    let biggest = 0;
    let total = 0;
    for await (const chunk of iso9660Chunks(input, plan)) {
      biggest = Math.max(biggest, chunk.length);
      total += chunk.length;
    }
    expect(total).toBe(plan.bytes);
    expect(biggest).toBeLessThanOrEqual(6 * 1024 * 1024); // one file, not the volume
    expect(plan.bytes).toBeLessThan(8 * 1024 * 1024);
    expect(plan.sectors).toBe(plan.bytes / SECTOR);
  });

  it('reports names Level 1 forced us to change', async () => {
    const image = await collect({
      volumeId: 'MANGLE',
      files: [textFile('LONGFILENAME.DAT', 'a'), textFile('with space.dat', 'b'), textFile('JUPITER.4MB', 'c')],
    });
    expect(image.mangled.sort()).toEqual([
      'LONGFILENAME.DAT>LONGFILE.DAT;1',
      'with space.dat>WITH_SPA.DAT;1',
    ]);
    expect(await listIso9660(bytesSource(image.bytes), await parseIso9660(bytesSource(image.bytes))))
      .toEqual(expect.arrayContaining([expect.objectContaining({ path: 'JUPITER.4MB' })]));
    expect(await checkIso9660(bytesSource(image.bytes))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// an independent parser, if this machine has one
// ---------------------------------------------------------------------------

describe('iso9660: libarchive reads what we wrote', () => {
  let bsdtar = '';
  beforeAll(() => {
    try {
      bsdtar = execFileSync('bsdtar', ['--version'], { encoding: 'utf-8' }).trim();
    } catch {
      bsdtar = '';
    }
  });

  // `isoinfo` and `xorriso` are not on this box; libarchive's bsdtar is, and it
  // is an ISO 9660 reader that shares no code with this writer.
  it(`reads the tree with ${bsdtar.split('\n')[0] || 'bsdtar (not installed: this test does nothing)'}`, async () => {
    if (bsdtar === '') return;
    const image = await collect(DISC);
    const dir = mkdtempSync(join(tmpdir(), 'iso9660-'));
    const file = join(dir, 'disc.iso');
    writeFileSync(file, image.bytes);
    const listing = execFileSync('bsdtar', ['-tvf', file], { encoding: 'utf-8' });
    expect(listing).toContain('SETUP.EXE');
    expect(listing).toContain('MEDIA/BIG.CMF');
    expect(listing).toContain('DISC.INI');
    expect(listing).not.toMatch(/broken/);
    const outDir = mkdtempSync(join(tmpdir(), 'iso9660-out-'));
    execFileSync('bsdtar', ['-xf', file, '-C', outDir], { encoding: 'utf-8' });
    expect(readFileSync(join(outDir, 'SETUP.EXE')).toString()).toBe('MZ' + 'x'.repeat(2000));
    expect(readFileSync(join(outDir, 'MEDIA', 'BIG.CMF')).length).toBe(5000);
  });
});

// ---------------------------------------------------------------------------
// raw dumps, which is what Archive.org actually sells
// ---------------------------------------------------------------------------

describe('iso9660: Level 1 names', () => {
  it('passes a disc name through, and says when it did not', () => {
    expect(isoIdentifierFor('MSBSOLAR.CMF')).toEqual({ iso: 'MSBSOLAR.CMF;1', mangled: false });
    expect(isoIdentifierFor('msbsolar.cmf')).toEqual({ iso: 'MSBSOLAR.CMF;1', mangled: false });
    expect(isoIdentifierFor('NOEXT')).toEqual({ iso: 'NOEXT;1', mangled: false });
    expect(isoIdentifierFor('JUPITER.4MB')).toEqual({ iso: 'JUPITER.4MB;1', mangled: false }); // three-letter extension, 8-letter name
    expect(isoIdentifierFor('MSBSOLAR.EX_').iso).toBe('MSBSOLAR.EX_;1');
    expect(isoIdentifierFor('LONGFILENAME.DAT')).toEqual({ iso: 'LONGFILE.DAT;1', mangled: true });
    expect(isoIdentifierFor('with space.dat').iso).toBe('WITH_SPA.DAT;1');
  });

  it('numbers a collision instead of dropping a file', () => {
    const taken = new Set(['LONGFILE.DAT;1']);
    const second = isoIdentifierFor('LONGFILENAME.DAT', taken);
    expect(second.mangled).toBe(true);
    expect(second.iso).not.toBe('LONGFILE.DAT;1');
    expect(second.iso).toMatch(/;1$/);
    expect(second.iso.length).toBeLessThanOrEqual('LONGFILE.DAT;1'.length);
  });

  it('refuses a volume with no files and one with no label', () => {
    expect(() => planIso9660({ volumeId: 'X', files: [] })).toThrow(/no files/);
    expect(() => planIso9660({ volumeId: ' ;; ', files: [textFile('A/B.TXT', 'x')] })).toThrow(/cannot be empty/);
  });
});

describe('iso9660: raw track dumps', () => {
  it('recognises a MODE2/2352 dump by the volume descriptor inside it', async () => {
    const image = await collect({ volumeId: 'MB4_6', files: [textFile('MBJR/MBJR.EXE', 'MZ' + 'a'.repeat(3000))] });
    const wrapped = wrapMode2352(image.bytes);
    const shape = await probeRawIso(bytesSource(wrapped));
    expect(shape).not.toBeNull();
    expect(shape!.name).toBe('MODE2/2352');
    expect(shape!.offset).toBe(24);
    expect(shape!.volumeId).toBe('MB4_6');
    expect(shape!.sectors).toBe(Math.floor(wrapped.length / 2352));
    expect(shape!.volumeSectors).toBe(image.bytes.length / SECTOR);
  });

  it('re-frames a dump into the same image, sector for sector', async () => {
    const image = await collect({ volumeId: 'MB4_6', files: [textFile('MBJR/MBJR.EXE', 'MZ' + 'a'.repeat(3000))] });
    const wrapped = bytesSource(wrapMode2352(image.bytes));
    const shape = await probeRawIso(wrapped);
    const chunks: Uint8Array[] = [];
    for await (const chunk of rawIsoToIsoChunks(wrapped, shape!, shape!.volumeSectors)) chunks.push(chunk);
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const rebuilt = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      rebuilt.set(chunk, at);
      at += chunk.length;
    }
    expect(Buffer.compare(Buffer.from(rebuilt), Buffer.from(image.bytes))).toBe(0);
  });

  it('says no to something that is not a volume', async () => {
    expect(await probeRawIso(bytesSource(new Uint8Array(SECTOR * 20).fill(0x5a)))).toBeNull();
    // A PVD whose root directory points outside the volume is the shape that
    // took a worker's wasm down in round 2 (research/win31-playtest.md §7c): it
    // must read as "not a disc", not as a disc.
    const fake = new Uint8Array(SECTOR * 20);
    fake.set(strToU8('CD001'), 16 * SECTOR + 1);
    const view = new DataView(fake.buffer);
    view.setUint32(16 * SECTOR + 80, 4_000_000, true);
    view.setUint32(16 * SECTOR + 84, 4_000_000, false);
    view.setUint32(16 * SECTOR + 158, 900, true);
    view.setUint32(16 * SECTOR + 162, 900, false);
    view.setUint32(16 * SECTOR + 166, 4096, true);
    view.setUint32(16 * SECTOR + 170, 4096, false);
    expect(await probeRawIso(bytesSource(fake))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// the builder: one mount option, and the bundle it produces
// ---------------------------------------------------------------------------

describe('jsdos-builder: isoFrom', () => {
  it('mounts a generated image with imgmount -t iso and no -label', () => {
    const spec = parseJsdosBuild({
      mounts: [
        { drive: 'C', source: 'win31_nonshell.zip' },
        { drive: 'd', source: 'SOLARSYS.zip', isoFrom: 'd', label: 'MSBSOLAR' },
      ],
      backend: 'dosboxX',
    });
    expect(spec.mounts[1]!.isoFrom).toBe('d');
    expect(autoexecLines(spec)).toEqual(['echo off', 'mount c c', 'imgmount d d/DISC.IMG -t iso']);
  });

  it('rejects isoFrom on a cue sheet, label on a downloaded image, and a nested folder', () => {
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'd', source: 'disc.cue', isoFrom: 'd' }] })).toThrow(/cue/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'd', source: 'x.iso', iso: 'd/x.iso', label: 'NOPE' }] })).toThrow(/label/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'd', source: 'x.zip', isoFrom: 'too/deep' }] })).toThrow(/one bundle folder/);
  });

  it('writes a disc out of a zip, stored and deflated, and the bundle carries a readable CD', async () => {
    const media = new Uint8Array(300_000).fill(0x3c);
    const zip = makeZip([
      { name: 'SETUP.EXE', data: strToU8('MZ' + 'setup'.repeat(500)), method: 8 },
      { name: 'MSBSOLAR/MSBSOLAR.CMF', data: media, method: 0 },
      { name: 'MSBSOLAR/SYSTEM/MSBSOLAR.INI', data: strToU8('[Media]\r\nroot1=D:\\MSBSOLAR\\\r\n'), method: 8 },
    ]);
    await writeFile('games/iso-test/src/SOLARSYS.zip', new Blob([zip.slice().buffer as ArrayBuffer]));
    const recipe = {
      id: 'iso-test',
      title: 'ISO test',
      runtime: 'jsdos',
      sources: [{ identifier: 'x', name: 'SOLARSYS.zip', size: zip.length, role: 'cd' }],
      build: {
        mounts: [{ drive: 'D', source: 'SOLARSYS.zip', isoFrom: 'd', label: 'MSBSOLAR' }],
        backend: 'dosboxX',
      },
    } as unknown as Recipe;
    const built = await jsdosBuilder.build('iso-test', recipe);
    expect(built.launch.backend).toBe('dosboxX');

    const bundle = await readFile('games/iso-test/bundle/game.jsdos');
    const entries = unzipSync(new Uint8Array(await bundle.arrayBuffer()), { filter: (file) => !file.name.endsWith('/') });
    const conf = new TextDecoder().decode(entries['.jsdos/dosbox.conf']!);
    expect(conf).toMatch(/^imgmount d d\/DISC\.IMG -t iso$/m);
    expect(entries['d/SETUP.EXE']).toBeUndefined(); // the loose tree is replaced by the image, not duplicated
    const image = bytesSource(entries['d/DISC.IMG']!);
    expect(entries['d/DISC.IMG']!.length).toBeGreaterThan(zip.length); // a disc is bigger than a deflated zip of it
    const volume = await parseIso9660(image);
    expect(volume.volumeId).toBe('MSBSOLAR');
    expect(volume.problems).toEqual([]);
    expect(await checkIso9660(image, volume)).toEqual([]);
    expect((await listIso9660(image)).map((file) => file.path)).toEqual([
      'MSBSOLAR/MSBSOLAR.CMF',
      'MSBSOLAR/SYSTEM/MSBSOLAR.INI',
      'SETUP.EXE',
    ]);
    // The stored entry and the deflated one both arrive as the disc's own bytes.
    const cmf = (await listIso9660(image)).find((file) => file.path === 'MSBSOLAR/MSBSOLAR.CMF')!;
    expect(Buffer.compare(Buffer.from(await readIsoFile(image, cmf.extent, cmf.size)), Buffer.from(media))).toBe(0);
    const ini = (await listIso9660(image)).find((file) => file.path === 'MSBSOLAR/SYSTEM/MSBSOLAR.INI')!;
    expect(new TextDecoder().decode(await readIsoFile(image, ini.extent, ini.size))).toBe('[Media]\r\nroot1=D:\\MSBSOLAR\\\r\n');
  });

  it('packs a raw MODE2/2352 dump as a clean image it can read back', async () => {
    const small = await collect({ volumeId: 'MB4_6', files: [textFile('SETUP.EXE', 'MZ' + 'q'.repeat(5000))] });
    const bin = wrapMode2352(small.bytes);
    await writeFile('games/iso-raw/src/Math Blaster - Ages 4-6 (USA).bin', new Blob([bin.slice().buffer as ArrayBuffer]));
    const recipe = {
      id: 'iso-raw',
      title: 'ISO raw test',
      runtime: 'jsdos',
      sources: [{ identifier: 'x', name: 'Math Blaster - Ages 4-6 (USA).bin', size: bin.length, role: 'cd' }],
      build: {
        mounts: [{ drive: 'D', source: 'Math Blaster - Ages 4-6 (USA).bin', isoFrom: 'd', label: 'MB4_6' }],
        backend: 'dosboxX',
      },
    } as unknown as Recipe;
    await jsdosBuilder.build('iso-raw', recipe);
    const bundle = await readFile('games/iso-raw/bundle/game.jsdos');
    const entries = unzipSync(new Uint8Array(await bundle.arrayBuffer()), { filter: (file) => !file.name.endsWith('/') });
    const image = bytesSource(entries['d/DISC.IMG']!);
    expect(await checkIso9660(image)).toEqual([]);
    expect((await parseIso9660(image)).volumeId).toBe('MB4_6');
    expect((await listIso9660(image)).map((file) => file.path)).toEqual(['SETUP.EXE']);
  });

  it('tells the parent when a source is not a disc it can rebuild', async () => {
    await writeFile('games/iso-bad/src/disc.bin', new Blob([new Uint8Array(SECTOR * 40).fill(0x5a).buffer as ArrayBuffer]));
    const recipe = {
      id: 'iso-bad',
      title: 'ISO bad test',
      runtime: 'jsdos',
      sources: [{ identifier: 'x', name: 'disc.bin', size: SECTOR * 40, role: 'cd' }],
      build: { mounts: [{ drive: 'D', source: 'disc.bin', isoFrom: 'd' }] },
    } as unknown as Recipe;
    await expect(jsdosBuilder.build('iso-bad', recipe)).rejects.toThrow(JsdosBuildError);
  });
});
