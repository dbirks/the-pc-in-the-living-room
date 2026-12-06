/**
 * jsdos builder unit tests (vitest, memory OPFS, tiny synthetic archives).
 *
 * The two cases the install pipeline actually produces:
 *   1. a single-zip DOS game whose start string carries a folder
 *      (`Busytown/IAFIX.BAT`, the shape Archive's `emulator_start` metadata
 *      gives us);
 *   2. two mounts (game on C:, Windows on D:) with a start string that carries
 *      its own drive (`d:\\runapp SETUP.exe`).
 * Both are checked the way the emulator reads them: the `[autoexec]` block of
 * `.jsdos/dosbox.conf` plus the entry table of the bundle itself. The fixtures
 * and the expectation checks use two different ZIP implementations on purpose:
 * the archives below are written by hand, the built bundle is read back with
 * fflate (which also verifies every CRC).
 */
import { beforeEach, beforeAll, describe, expect, it } from 'vitest';
import { deflateSync, strToU8, unzipSync } from 'fflate';
import type { Recipe } from '../../src/catalog/types';
import { __resetMemoryOpfs, __setOpfsBackend, readFile, writeFile } from '../../src/lib/opfs';
import {
  autoexecLines,
  dosboxConf,
  jsdosBuilder,
  parseJsdosBuild,
  readZipIndex,
  startLines,
} from '../../src/runtime/jsdos-builder';

beforeAll(() => {
  __setOpfsBackend('memory');
});

beforeEach(() => {
  __resetMemoryOpfs();
});

// ---------------------------------------------------------------------------
// fixtures: hand-written ZIPs (so we can produce what archives really contain)
// ---------------------------------------------------------------------------

interface FixtureEntry {
  name: string;
  content: string;
  /** 0 = stored, 8 = deflate. */
  method?: 0 | 8;
  /** General purpose bit 3: sizes and CRC live in a data descriptor. */
  dataDescriptor?: boolean;
  /** Force the stored method/flags without a real deflated stream. */
  rawMethod?: number;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 0 ? c >>> 1 : 0xedb88320 ^ (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function joinBytes(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** A real ZIP archive, written here so the tests own every header bit. */
function makeZip(entries: FixtureEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const content = strToU8(entry.content);
    const method = entry.rawMethod ?? entry.method ?? 0;
    const payload = method === 8 ? deflateSync(content) : content;
    const descriptor = entry.dataDescriptor === true;
    const flags = descriptor ? 0x08 : 0;
    const crc = crc32(content);
    const name = strToU8(entry.name);

    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, flags, true);
    localView.setUint16(8, method, true);
    localView.setUint32(14, descriptor ? 0 : crc, true);
    localView.setUint32(18, descriptor ? 0 : payload.length, true);
    localView.setUint32(22, descriptor ? 0 : content.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    parts.push(local, payload);
    let written = local.length + payload.length;
    if (descriptor) {
      const tail = new Uint8Array(16);
      const tailView = new DataView(tail.buffer);
      tailView.setUint32(0, 0x08074b50, true);
      tailView.setUint32(4, crc, true);
      tailView.setUint32(8, payload.length, true);
      tailView.setUint32(12, content.length, true);
      parts.push(tail);
      written += tail.length;
    }

    const record = new Uint8Array(46 + name.length);
    const view = new DataView(record.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, flags, true);
    view.setUint16(10, method, true);
    view.setUint32(16, crc, true);
    view.setUint32(20, payload.length, true);
    view.setUint32(24, content.length, true);
    view.setUint16(28, name.length, true);
    view.setUint32(42, offset, true);
    record.set(name, 46);
    central.push(record);
    offset += written;
  }

  const centralBytes = joinBytes(central);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, central.length, true);
  eocdView.setUint16(10, central.length, true);
  eocdView.setUint32(12, centralBytes.length, true);
  eocdView.setUint32(16, offset, true);
  return joinBytes([...parts, centralBytes, eocd]);
}

async function stageSource(gameId: string, name: string, bytes: Uint8Array, type = 'application/zip'): Promise<void> {
  await writeFile(`games/${gameId}/src/${name}`, new Blob([bytes as unknown as ArrayBuffer], { type }));
}

function recipeFor(build: Record<string, unknown>, sizes: Record<string, number>): Recipe {
  return {
    id: 'unit-game',
    title: 'Unit Game',
    edition: 'unit',
    year: 1993,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: Object.entries(sizes).map(([name, size]) => ({ name, size, role: 'game' as const })),
    build,
    compat: { level: 'C1', saves: 'native-fs', summary: 'unit' },
  };
}

/** The bundle as it lies in OPFS: entry names (fflate verifies CRCs), conf, bytes. */
async function bundleOf(gameId: string): Promise<{ bytes: Uint8Array; names: string[]; conf: string }> {
  const file = await readFile(`games/${gameId}/bundle/game.jsdos`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = unzipSync(bytes);
  return {
    bytes,
    names: Object.keys(entries).sort(),
    conf: new TextDecoder().decode(entries['.jsdos/dosbox.conf']),
  };
}

function autoexecOf(conf: string): string[] {
  return conf
    .slice(conf.indexOf('[autoexec]'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

// ---------------------------------------------------------------------------
// start / autoexec semantics (mirrors Emularity's build_dosbox_arguments)
// ---------------------------------------------------------------------------

describe('startLines', () => {
  it('switches to c: and cds into the folder of the start file', () => {
    expect(startLines('Busytown/IAFIX.BAT')).toEqual(['c:', 'cd Busytown', 'IAFIX.BAT']);
  });

  it('honours an explicit drive and keeps arguments with the program', () => {
    expect(startLines('d:\\runapp SETUP.exe')).toEqual(['d:', 'runapp SETUP.exe']);
    expect(startLines('GAMES/MY GAME/PLAY.EXE -p')).toEqual(['c:', 'cd GAMES/MY GAME', 'PLAY.EXE -p']);
  });

  it('runs a bare program without a cd', () => {
    expect(startLines('COUNTER.COM')).toEqual(['c:', 'COUNTER.COM']);
  });
});

describe('parseJsdosBuild', () => {
  it('accepts the shape src/catalog/fromArchive.ts produces', () => {
    const spec = parseJsdosBuild({
      mounts: [{ drive: 'C', source: 'game.zip' }, { drive: 'D', source: 'win31.zip' }],
      start: 'd:\\runapp SETUP.exe',
    });
    expect(spec.mounts).toEqual([
      { drive: 'C', source: 'game.zip' },
      { drive: 'D', source: 'win31.zip' },
    ]);
    expect(spec.start).toBe('d:\\runapp SETUP.exe');
    expect(spec.backend).toBeUndefined();
  });

  it('rejects duplicated drives, multi-letter drives and no mounts', () => {
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }, { drive: 'c', source: 'b' }] })).toThrow(/twice/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'HD', source: 'a' }] })).toThrow(/one letter/);
    expect(() => parseJsdosBuild({ mounts: [] })).toThrow(/no mounts/);
  });
});

describe('dosboxConf', () => {
  it('mounts every drive and passes cycles/memsize through', () => {
    const conf = dosboxConf({
      mounts: [{ drive: 'C', source: 'a.zip' }, { drive: 'D', source: 'b.zip', type: 'cdrom' }],
      start: 'PLAY.BAT',
      cycles: '30000',
      memsize: 32,
    });
    expect(conf).toContain('cycles=30000');
    expect(conf).toContain('memsize=32');
    expect(autoexecOf(conf)).toEqual(expect.arrayContaining(['mount c c', 'mount d d -t cdrom', 'c:', 'PLAY.BAT']));
  });

  it('keeps autolock off by default so the Home button stays clickable', () => {
    expect(dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }] })).toContain('autolock=false');
    expect(dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }], autolock: true })).toContain('autolock=true');
  });

  it('appends curated autoexec lines before the start command', () => {
    const lines = autoexecLines({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      autoexec: ['imgmount d c:\\cd\\game.cue -t iso -fs iso'],
      start: 'INSTALL.EXE',
    });
    expect(lines.indexOf('imgmount d c:\\cd\\game.cue -t iso -fs iso')).toBeLessThan(lines.indexOf('INSTALL.EXE'));
  });
});

// ---------------------------------------------------------------------------
// building bundles
// ---------------------------------------------------------------------------

describe('jsdosBuilder.build', () => {
  it('builds a single-mount bundle whose autoexec matches Emularity', async () => {
    const zip = makeZip([
      { name: 'Busytown/IAFIX.BAT', content: '@echo off\r\necho hi\r\n', method: 8 },
      { name: 'Busytown/BUSYCD/BUSYCD.BAT', content: 'BUSYTOWN.EXE /pBT.PRE\r\n', method: 8 },
      { name: 'Busytown/CD/BUSYTOWN.BIN', content: 'x'.repeat(5000), method: 8 },
    ]);
    await stageSource('unit-game', 'busytown.zip', zip);

    const built = await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'busytown.zip' }], start: 'Busytown/IAFIX.BAT' }, { 'busytown.zip': zip.length }),
    );

    expect(built.launch).toEqual({
      bundlePath: 'games/unit-game/bundle/game.jsdos',
      bundleUrl: '/opfs/games/unit-game/bundle/game.jsdos',
      backend: 'dosbox',
    });
    const bundle = await bundleOf('unit-game');
    expect(bundle.bytes.length).toBe(built.sizeBytes);
    // Folder records come before the files inside them: js-dos' extractor does
    // not create missing parent directories.
    expect(bundle.names).toEqual([
      '.jsdos/',
      '.jsdos/dosbox.conf',
      '.jsdos/jsdos.json',
      '.jsdos/readme.txt',
      'c/',
      'c/Busytown/',
      'c/Busytown/BUSYCD/',
      'c/Busytown/BUSYCD/BUSYCD.BAT',
      'c/Busytown/CD/',
      'c/Busytown/CD/BUSYTOWN.BIN',
      'c/Busytown/IAFIX.BAT',
    ]);
    expect(autoexecOf(bundle.conf)).toEqual(expect.arrayContaining(['mount c c', 'c:', 'cd Busytown', 'IAFIX.BAT']));
    expect(bundle.conf).toContain('memsize=16');
    expect(bundle.conf).toContain('cycles=auto');
    const entries = unzipSync(bundle.bytes);
    expect(new TextDecoder().decode(entries['c/Busytown/CD/BUSYTOWN.BIN'])).toBe('x'.repeat(5000));
    expect(JSON.parse(new TextDecoder().decode(entries['.jsdos/jsdos.json']))).toEqual({ version: '8' });
  });

  it('mounts a CD image with imgmount and packs its zip only once', async () => {
    // Richard Scarry's Busytown 1993: one 354 MB zip, C: rooted inside it, the
    // CD image imgmounted as D:. Measured in the browser (ADR 0007): a spec
    // that packs the same zip under both letters doubles the bundle to 742 MB.
    const zip = makeZip([
      { name: 'Busytown/BUSYCD/BUSYCD.BAT', content: 'D:\\BUSYTOWN\\BUSYTOWN.EXE\r\n' },
      { name: 'Busytown/CD/BUSYTOWN.CUE', content: 'FILE \\"BUSYTOWN.BIN\\" BINARY\r\n' },
    ]);
    await stageSource('unit-game', 'busytown.zip', zip);
    const built = await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [
            { drive: 'C', source: 'busytown.zip', path: 'c/Busytown' },
            { drive: 'D', source: 'busytown.zip', iso: 'c/Busytown/CD/BUSYTOWN.CUE' },
          ],
          start: 'BUSYCD/BUSYCD.BAT',
        },
        { 'busytown.zip': zip.length },
      ),
    );
    const bundle = await bundleOf('unit-game');
    expect(bundle.conf).toContain('mount c c/Busytown');
    expect(bundle.conf).toContain('imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom');
    expect(autoexecOf(bundle.conf)).toEqual([
      '[autoexec]',
      'echo off',
      'mount c c/Busytown',
      'imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom',
      'c:',
      'cd BUSYCD',
      'BUSYCD.BAT',
    ]);
    // Packed once, into C: — nothing duplicated under d/.
    expect(bundle.names.filter((name) => !name.endsWith('/'))).toEqual([
      '.jsdos/dosbox.conf',
      '.jsdos/jsdos.json',
      '.jsdos/readme.txt',
      'c/Busytown/BUSYCD/BUSYCD.BAT',
      'c/Busytown/CD/BUSYTOWN.CUE',
    ]);
    expect(built.sizeBytes).toBeLessThan(zip.length + 4096);
  });

  it('builds a two-mount bundle and runs the start command from its own drive', async () => {
    const game = makeZip([
      { name: 'DOOM/DOOM.EXE', content: 'doom-bytes' },
      { name: 'DOOM/DOOM.WAD', content: 'wad'.repeat(100) },
    ]);
    const win = makeZip([
      { name: 'RUNAPP.BAT', content: '@C:\\GAME\\%1\r\n', method: 8 },
      { name: 'COMMAND.COM', content: 'a'.repeat(200), method: 8 },
    ]);
    await stageSource('unit-game', 'game.zip', game);
    await stageSource('unit-game', 'win31.zip', win);

    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'game.zip' }, { drive: 'D', source: 'win31.zip' }],
          start: 'd:\\runapp SETUP.exe',
          backend: 'dosboxX',
          memsize: 63,
        },
        { 'game.zip': game.length, 'win31.zip': win.length },
      ),
    );

    const bundle = await bundleOf('unit-game');
    expect(bundle.names).toEqual([
      '.jsdos/',
      '.jsdos/dosbox.conf',
      '.jsdos/jsdos.json',
      '.jsdos/readme.txt',
      'c/',
      'c/DOOM/',
      'c/DOOM/DOOM.EXE',
      'c/DOOM/DOOM.WAD',
      'd/',
      'd/COMMAND.COM',
      'd/RUNAPP.BAT',
    ]);
    // Both drives exist before anything is written into them.
    expect(bundle.names.indexOf('c/')).toBeLessThan(bundle.names.indexOf('c/DOOM/DOOM.EXE'));
    expect(bundle.names.indexOf('d/')).toBeLessThan(bundle.names.indexOf('d/COMMAND.COM'));
    expect(autoexecOf(bundle.conf)).toEqual(
      expect.arrayContaining(['mount c c', 'mount d d', 'd:', 'runapp SETUP.exe']),
    );
    expect(bundle.conf).toContain('memsize=63');
  });

  it('reports progress and copies deflated entries verbatim (no recompression)', async () => {
    const zip = makeZip([{ name: 'GAME/ASSET.BIN', content: 'y'.repeat(20000), method: 8 }]);
    await stageSource('unit-game', 'game.zip', zip);
    const calls: Array<[number, string]> = [];

    await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }] }, { 'game.zip': zip.length }),
      (fraction, label) => calls.push([fraction, label]),
    );

    expect(calls.length).toBeGreaterThan(1);
    expect(calls[calls.length - 1]).toEqual([1, 'ready']);
    expect(calls.every(([fraction]) => Number.isFinite(fraction) && fraction >= 0 && fraction <= 1)).toBe(true);

    const entries = await readZipIndex(await readFile('games/unit-game/bundle/game.jsdos'));
    const asset = entries.find((entry) => entry.name === 'c/GAME/ASSET.BIN');
    expect(asset?.method).toBe(8); // still deflate: transplanted, not re-packed
    expect(asset?.uncompressedSize).toBe(20000);
    const source = await readZipIndex(await readFile('games/unit-game/src/game.zip'));
    expect(asset?.compressedSize).toBe(source[0]?.compressedSize);
  });

  it('reads a data descriptor, skips traversal paths, and keeps one of each duplicate', async () => {
    const zip = makeZip([
      { name: 'GOOD.TXT', content: 'good', method: 8, dataDescriptor: true },
      { name: '../ESCAPE.TXT', content: 'bad' },
      { name: 'A/../B/OK.TXT', content: 'ok' },
      { name: 'DIR/', content: '' },
      { name: 'DUP.TXT', content: 'same' },
      { name: 'dup.txt', content: 'same' }, // case-only duplicate of the line above
    ]);
    await stageSource('unit-game', 'game.zip', zip);
    await jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }] }, { 'game.zip': zip.length }));

    const bundle = await bundleOf('unit-game');
    // Traversal paths are dropped entirely, directories are not needed, and
    // only the first of a case-insensitive duplicate survives.
    expect(bundle.names).toEqual([
      '.jsdos/',
      '.jsdos/dosbox.conf',
      '.jsdos/jsdos.json',
      '.jsdos/readme.txt',
      'c/',
      'c/DUP.TXT',
      'c/GOOD.TXT',
    ]);
    const entries = unzipSync(bundle.bytes);
    expect(new TextDecoder().decode(entries['c/GOOD.TXT'])).toBe('good');
  });

  it('mounts a plain (non-zip) source file under the drive', async () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    await stageSource('unit-game', 'PLAY.EXE', exe, 'application/octet-stream');
    await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'PLAY.EXE' }], start: 'PLAY.EXE' }, { 'PLAY.EXE': exe.length }),
    );
    const bundle = await bundleOf('unit-game');
    expect(bundle.names).toEqual(expect.arrayContaining(['c/', 'c/PLAY.EXE']));
    expect(Array.from(unzipSync(bundle.bytes)['c/PLAY.EXE'] ?? [])).toEqual(Array.from(exe));
    expect(autoexecOf(bundle.conf)).toEqual(expect.arrayContaining(['mount c c', 'c:', 'PLAY.EXE']));
  });

  it('fails loudly on a missing source, a non-zip and an unsupported method', async () => {
    await expect(
      jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'nope.zip' }] }, {})),
    ).rejects.toThrow(/nope.zip is missing/);

    await stageSource('unit-game', 'fake.zip', strToU8('this is not a zip file at all, honestly'));
    await expect(
      jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'fake.zip' }] }, { 'fake.zip': 41 })),
    ).rejects.toThrow(/not a zip/);

    const odd = makeZip([{ name: 'A.TXT', content: 'a', rawMethod: 12 }]);
    await stageSource('unit-game', 'bzip.zip', odd);
    await expect(
      jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'bzip.zip' }] }, { 'bzip.zip': odd.length })),
    ).rejects.toThrow(/unsupported compression method 12/);
  });

  it('drops the stale js-dos bundle cache so a rebuilt bundle is really re-read', async () => {
    const zip = makeZip([{ name: 'A.TXT', content: 'a' }]);
    await stageSource('unit-game', 'game.zip', zip);
    // The file name js-dos derives from the bundle URL (src/host/opfs.ts keyToDirectory).
    const cached = 'jsdos/caches/bundles/_opfs_games_unit-game_bundle_game.jsdos';
    await writeFile(cached, new Blob([zip as unknown as ArrayBuffer]));
    expect((await readFile(cached)).size).toBe(zip.length);

    await jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }] }, { 'game.zip': zip.length }));
    await expect(readFile(cached)).rejects.toThrow();
  });
});
