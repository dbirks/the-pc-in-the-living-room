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
import { getRecipe } from '../../src/catalog/recipes';
import type { Recipe } from '../../src/catalog/types';
import { __resetMemoryOpfs, __setOpfsBackend, readFile, writeFile } from '../../src/lib/opfs';
import {
  archiveLayoutFromHint,
  autoexecLines,
  BUNDLE_FILE,
  checkPackedBundle,
  dosboxConf,
  findCdImage,
  jsdosBuilder,
  matchBundlePath,
  parseJsdosBuild,
  quoteMountArg,
  applyIniPatches,
  RECIPE_FILE_CAP,
  readZipIndex,
  resolveBuildSpec,
  startLines,
  writeTextWithGameEnd,
  GAME_END_STEP,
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

  it('carries the mouse keys of ADR 0014 into [sdl]', () => {
    // The default is what a DOS game wants: no capture, no mouse_emulation line
    // (DOSBox-X's default turns our absolute events into mickey deltas), and the
    // runtime forwards the pointer itself.
    const plain = dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }] });
    expect(plain).toContain('autolock=false');
    expect(plain).toContain('sensitivity=100');
    expect(plain).not.toContain('mouse_emulation');
    // A Windows guest needs the captured path, and asking for it turns autolock on
    // because that is the key js-dos itself reads to enter pointer lock.
    const win = dosboxConf({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      pointerForward: 'captured',
      mouseEmulation: 'ps2',
      sensitivity: 400,
    });
    expect(win).toContain('autolock=true');
    expect(win).toContain('mouse_emulation=ps2');
    expect(win).toContain('sensitivity=100'); // clamped: 400 is not a usable sensitivity
  });

  it('parses the mouse keys and refuses nonsense', () => {
    expect(parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], pointerForward: 'captured' }).pointerForward).toBe('captured');
    expect(parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], mouseEmulation: 'integration' }).mouseEmulation).toBe('integration');
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], mouseEmulation: 'magic' })).toThrow(/mouseEmulation/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], pointerForward: 'nope' })).toThrow(/pointerForward/);
  });

  it('pairs mouse_emulation=integration with the [cpu] integration device (ADR 0020)', () => {
    // The mode without the device is a cursor that sits still (0019 measured
    // zero mickeys), so the builder never writes one without the other.
    const conf = dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }], backend: 'dosboxX', mouseEmulation: 'integration' });
    expect(conf).toContain('mouse_emulation=integration');
    const cpu = conf.slice(conf.indexOf('[cpu]'), conf.indexOf('[mixer]'));
    expect(cpu).toContain('integration device=true');
    for (const mouseEmulation of ['ps2', 'absolute', 'dynamic'] as const) {
      const other = dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }], mouseEmulation });
      expect(other, mouseEmulation).not.toContain('integration device');
    }
    expect(dosboxConf({ mounts: [{ drive: 'C', source: 'a.zip' }] })).not.toContain('integration device');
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
      // ADR 0014: what src/runtime/jsdos.ts does with the child's pointer.
      pointerForward: 'absolute',
      mouseCapture: false,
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
      // The end step is always the last line: a game that returns ends the session
      // rather than the DOS prompt (docs/adr/0029-game-ended.md).
      'exit',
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

// ---------------------------------------------------------------------------
// CD layouts inside the zip: the Archive.org `IAFIX.BAT` family
// ---------------------------------------------------------------------------

/** Verbatim from `Busytown/IAFIX.BAT` in Richard_Scarrys_Busytown_1993.zip. */
const BUSYTOWN_IAFIX = [
  '[autoexec]',
  'mount c .\\Games\\Busytown',
  'imgmount d .\\Games\\Busytown\\CD\\BUSYTOWN.CUE -t cdrom',
  'c:',
  'cd BUSYCD',
  '@cls',
  '@call BUSYCD.BAT',
  'exit',
  '======= CD STUFF (REMOVE AFTER EDIT)',
  '        0  2019-06-25 16:39   Busytown/BUSYCD/',
  '440891808  2019-06-25 16:36   Busytown/CD/BUSYTOWN.BIN',
].join('\r\n');

/** Verbatim-ish from `TIncM2/IAFIX.BAT`: the game folder is the zip root itself. */
const TIM2_IAFIX = [
  '[autoexec]',
  '@mount c .\\Games\\',
  'imgmount d .\\Games\\TIncM2\\cd\\tim2.cue -t cdrom',
  'c:',
  'cls',
  '@cd TIncM2',
  'mixer cdaudio 60',
  '@call run',
  'exit',
].join('\r\n');

describe('archiveLayoutFromHint', () => {
  const busytownEntries = [
    'c/Busytown/IAFIX.BAT',
    'c/Busytown/BUSYCD/BUSYCD.BAT',
    'c/Busytown/BUSYCD/BT.PRE',
    'c/Busytown/CD/BUSYTOWN.CUE',
    'c/Busytown/CD/BUSYTOWN.BIN',
  ];

  it('follows the hint past the item folder the archive itself wrote', () => {
    const layout = archiveLayoutFromHint(BUSYTOWN_IAFIX, busytownEntries);
    expect(layout?.root).toBe('c/Busytown');
    expect(layout?.image).toBe('c/Busytown/CD/BUSYTOWN.CUE');
    expect(layout?.imageDrive).toBe('d');
    // `cd BUSYCD` + `@call BUSYCD.BAT`, and the trailing listing / exit are gone.
    expect(layout?.start).toBe('BUSYCD/BUSYCD.BAT');
    expect(layout?.extra).toEqual([]);
  });

  it('keeps a mixer line and a cd folder when the mount names no folder', () => {
    const layout = archiveLayoutFromHint(TIM2_IAFIX, [
      'c/TIncM2/cd/tim2.cue',
      'c/TIncM2/cd/tim2.bin',
      'c/TIncM2/run.bat',
    ]);
    expect(layout?.root).toBeUndefined(); // `mount c .\Games\` → nothing to root at
    expect(layout?.image).toBe('c/TIncM2/cd/tim2.cue');
    expect(layout?.start).toBe('TIncM2/run');
    expect(layout?.extra).toEqual(['mixer cdaudio 60']);
  });

  it('returns null for an ordinary batch file so its start is left alone', () => {
    expect(archiveLayoutFromHint('@echo off\r\nGAME.EXE\r\n', ['c/GAME.EXE'])).toBeNull();
    expect(archiveLayoutFromHint('D:\\BUSYTOWN\\BUSYTOWN.EXE /pC:\\BUSYCD\\BT.PRE\r\n', busytownEntries)).toBeNull();
  });

  it('ignores an unmount and survives a hint without an [autoexec] header', () => {
    const layout = archiveLayoutFromHint(
      'imgmount -u d\r\nmount c .\\Games\\Busytown\r\nimgmount d .\\Games\\Busytown\\CD\\BUSYTOWN.CUE -t cdrom\r\ncall BUSYCD.BAT\r\n',
      busytownEntries,
    );
    expect(layout?.image).toBe('c/Busytown/CD/BUSYTOWN.CUE');
    expect(layout?.start).toBe('BUSYCD.BAT');
  });
});

describe('matchBundlePath / findCdImage', () => {
  it('drops leading hint segments before matching', () => {
    expect(matchBundlePath(['c/Busytown/CD/BUSYTOWN.CUE'], ['games', 'busytown', 'cd', 'busytown.cue'], false)).toBe(
      'c/Busytown/CD/BUSYTOWN.CUE',
    );
    expect(matchBundlePath(['c/Busytown/CD/BUSYTOWN.CUE'], ['games', 'busytown'], true)).toBe('c/Busytown');
    expect(matchBundlePath(['c/Busytown/CD/BUSYTOWN.CUE'], ['nope', 'busytown'], true)).toBe('c/Busytown');
    expect(matchBundlePath(['c/a/b.bin'], ['c', 'missing.bin'], false)).toBeUndefined();
  });

  it('prefers a cue over an iso and the largest image of a kind', () => {
    expect(
      findCdImage([
        { name: 'c/disc.iso', size: 500 },
        { name: 'c/CD/SMALL.CUE', size: 10 },
        { name: 'c/CD/BIG.CUE', size: 900 },
        { name: 'c/DATA/STUFF.BIN', size: 1000 },
      ]),
    ).toBe('c/CD/BIG.CUE');
    expect(
      findCdImage([
        { name: 'c/disc.iso', size: 500 },
        { name: 'c/DATA/STUFF.BIN', size: 1000 },
      ]),
    ).toBe('c/disc.iso');
    expect(findCdImage([{ name: 'c/GAME.EXE', size: 1000 }])).toBeUndefined();
  });
});

describe('jsdosBuilder.build with a CD inside the zip', () => {
  const busytownZip = () =>
    makeZip([
      { name: 'Busytown/IAFIX.BAT', content: BUSYTOWN_IAFIX, method: 8 },
      { name: 'Busytown/BUSYCD/BUSYCD.BAT', content: 'D:\\BUSYTOWN\\BUSYTOWN.EXE /pC:\\BUSYCD\\BT.PRE\r\n', method: 8 },
      { name: 'Busytown/BUSYCD/BT.PRE', content: 'PREF\0\0\0\0', method: 8 },
      { name: 'Busytown/CD/BUSYTOWN.CUE', content: 'FILE "BUSYTOWN.BIN" BINARY\r\n  TRACK 01 MODE1/2352\r\n', method: 8 },
      { name: 'Busytown/CD/BUSYTOWN.BIN', content: 'CDIMAGE', method: 0 },
      { name: 'dosbox.conf', content: '[autoexec]\r\nmount d .\\CD\r\n', method: 8 },
    ]);

  it('mounts the disc and runs BUSYCD.BAT for the generic Search recipe', async () => {
    const zip = busytownZip();
    await stageSource('unit-game', 'Richard_Scarrys_Busytown_1993.zip', zip);
    const recipe = recipeFor(
      { mounts: [{ drive: 'C', source: 'Richard_Scarrys_Busytown_1993.zip' }], start: 'Busytown/IAFIX.BAT' },
      { 'Richard_Scarrys_Busytown_1993.zip': zip.length },
    );
    // The spec the builder resolves is what the app would show a curious parent.
    const spec = await resolveBuildSpec('unit-game', recipe);
    expect(spec.mounts).toEqual([
      { drive: 'C', source: 'Richard_Scarrys_Busytown_1993.zip', path: 'c/Busytown' },
      {
        drive: 'D',
        source: 'Richard_Scarrys_Busytown_1993.zip',
        iso: 'c/Busytown/CD/BUSYTOWN.CUE',
      },
    ]);
    expect(spec.start).toBe('BUSYCD/BUSYCD.BAT');

    await jsdosBuilder.build('unit-game', recipe);
    const bundle = await bundleOf('unit-game');
    // The exact layout the spike measured as "the map paints": C: rooted at the
    // game folder, the cue imgmounted, and the launcher the hint calls — no
    // `[autoexec]` line and no reference to IAFIX.BAT, which is what was black.
    expect(autoexecOf(bundle.conf)).toEqual(
      expect.arrayContaining(['mount c c/Busytown', 'imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom', 'c:', 'cd BUSYCD', 'BUSYCD.BAT']),
    );
    expect(bundle.conf).not.toMatch(/IAFIX/);
    // One copy of the disc: the imgmount reads it from inside the C: tree.
    expect(bundle.names.filter((name) => name.startsWith('d/'))).toEqual([]);
    expect(bundle.names).toEqual(
      expect.arrayContaining(['c/Busytown/CD/BUSYTOWN.CUE', 'c/Busytown/BUSYCD/BUSYCD.BAT']),
    );
  });

  it('imgmounts an iso with no hint file and keeps the recipe\u2019s own start', async () => {
    const zip = makeZip([
      { name: 'GAME/Game.exe', content: 'MZ\u0090\u0000' },
      { name: 'GAME/DISC/ITEMS.ISO', content: 'CD001' },
    ]);
    await stageSource('unit-game', 'iso.zip', zip);
    const recipe = recipeFor(
      { mounts: [{ drive: 'C', source: 'iso.zip' }], start: 'GAME/Game.exe' },
      { 'iso.zip': zip.length },
    );
    const spec = await resolveBuildSpec('unit-game', recipe);
    expect(spec.start).toBe('GAME/Game.exe'); // no hint file → the recipe's own start stands
    expect(spec.mounts[1]).toEqual({ drive: 'D', source: 'iso.zip', iso: 'c/GAME/DISC/ITEMS.ISO' });
    await jsdosBuilder.build('unit-game', recipe);
    const conf = autoexecOf((await bundleOf('unit-game')).conf);
    expect(conf).toEqual(
      expect.arrayContaining(['mount c c', 'imgmount d c/GAME/DISC/ITEMS.ISO -t cdrom', 'c:', 'cd GAME', 'Game.exe']),
    );
  });

  it('leaves a curated spec alone: an explicit iso mount, path or autoexec wins', async () => {
    const zip = busytownZip();
    await stageSource('unit-game', 'curated.zip', zip);

    // ADR 0007's curated CD recipe: two mounts, one of them the image.
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [
            { drive: 'C', source: 'curated.zip', path: 'c/Busytown' },
            { drive: 'D', source: 'curated.zip', iso: 'c/Busytown/CD/BUSYTOWN.CUE' },
          ],
          start: 'BUSYCD/BUSYCD.BAT',
          cycles: '30000',
        },
        { 'curated.zip': zip.length },
      ),
    );
    let conf = autoexecOf((await bundleOf('unit-game')).conf);
    expect(conf.filter((line) => line.startsWith('imgmount'))).toEqual(['imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom']);

    // Curated autoexec lines: detection is skipped entirely, so no disc appears.
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        { mounts: [{ drive: 'C', source: 'curated.zip' }], start: 'dosbox.conf', autoexec: ['echo curated'] },
        { 'curated.zip': zip.length },
      ),
    );
    conf = autoexecOf((await bundleOf('unit-game')).conf);
    expect(conf.filter((line) => line.startsWith('imgmount'))).toEqual([]);
    expect(conf).toContain('echo curated');
    expect(conf).toContain('dosbox.conf');
  });
});

// ---------------------------------------------------------------------------
// quoting, renames, generated files and INI patches (research/win31-playtest.md §6)
// ---------------------------------------------------------------------------

describe('mount line quoting', () => {
  it('quotes imgmount image paths with blanks or parentheses', () => {
    const lines = autoexecLines({
      mounts: [{ drive: 'D', source: 'disc.bin', iso: 'd/Math Blaster - Ages 4-6 (USA).bin' }],
    });
    expect(lines).toContain('imgmount d "d/Math Blaster - Ages 4-6 (USA).bin" -t cdrom');
  });

  it('quotes folder paths that need it and leaves 8.3-clean ones bare', () => {
    expect(autoexecLines({ mounts: [{ drive: 'C', source: 'a.zip' }] })).toContain('mount c c');
    expect(autoexecLines({ mounts: [{ drive: 'C', source: 'a.zip', path: 'c/Game Files (1)' }] })).toContain(
      'mount c "c/Game Files (1)"',
    );
    expect(autoexecLines({ mounts: [{ drive: 'C', source: 'a.zip', path: 'c/Busytown' }] })).toContain('mount c c/Busytown');
  });

  it('emits the cdrom volume label', () => {
    expect(
      autoexecLines({ mounts: [{ drive: 'D', source: 'disc.zip', type: 'cdrom', label: 'MSBSOLAR' }] }),
    ).toContain('mount d d -t cdrom -label MSBSOLAR');
    expect(
      autoexecLines({ mounts: [{ drive: 'D', source: 'disc.zip', type: 'cdrom', label: 'MSEO 101' }] }),
    ).toContain('mount d d -t cdrom -label "MSEO 101"');
  });

  it('quoteMountArg passes DOS-safe paths through and refuses embedded quotes', () => {
    expect(quoteMountArg('d/MB46.BIN')).toBe('d/MB46.BIN');
    expect(quoteMountArg('d/a b.iso')).toBe('"d/a b.iso"');
    expect(() => quoteMountArg('d/ev"il.bin')).toThrow(/cannot quote/);
  });
});

describe('parseJsdosBuild with the Win 3.1 layout keys', () => {
  it('accepts as, label, writes and patches', () => {
    const spec = parseJsdosBuild({
      mounts: [
        { drive: 'C', source: 'win31.zip' },
        { drive: 'D', source: 'disc.zip', type: 'cdrom', label: 'MSBSOLAR' },
        { drive: 'E', source: 'Math Blaster - Ages 4-6 (USA).bin', as: 'MB46.BIN', iso: 'd/MB46.BIN' },
      ],
      writes: [{ path: 'c/W31APP.BAT', text: '@echo off\r\n' }],
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }] }],
    });
    expect(spec.mounts[1]).toEqual({ drive: 'D', source: 'disc.zip', type: 'cdrom', label: 'MSBSOLAR' });
    expect(spec.mounts[2]).toEqual({ drive: 'E', source: 'Math Blaster - Ages 4-6 (USA).bin', as: 'MB46.BIN', iso: 'd/MB46.BIN' });
    expect(spec.writes).toEqual([{ path: 'c/W31APP.BAT', text: '@echo off\r\n' }]);
    expect(spec.patches?.[0]?.set).toEqual([{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }]);
  });

  it('rejects a rename with blanks, a rename on a zip, a label on an image mount and a bad label', () => {
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.bin', as: 'MY BIN.BIN' }] })).toThrow(/8.3-safe/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.zip', as: 'A.BIN' }] })).toThrow(/not a zip|plain files/);
    expect(() =>
      parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.bin', label: 'X', iso: 'c/a.bin' }] }),
    ).toThrow(/folder-mounted cdrom|only/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.zip', label: 'too long label!' }] })).toThrow(/volume label/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.zip' }], writes: [{ path: 'no-folder', text: '' }] })).toThrow(
      /drive folder/,
    );
  });
});

describe('applyIniPatches', () => {
  it('rewrites the assignment in place, keeping the section and the CRLFs', () => {
    const ini = '[386Enh]\r\nPagingFile=D:\\WINDOWS\\WIN386.SWP\r\nMaxPagingFileSize=61440\r\n';
    expect(applyIniPatches(ini, [{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }])).toBe(
      '[386Enh]\r\nPagingFile=R:\\WIN386.SWP\r\nMaxPagingFileSize=61440\r\n',
    );
  });

  it('matches the key case-insensitively and leaves the text alone when the key is absent', () => {
    const ini = '[Boot]\nmouse.drv=mouse.drv\n';
    expect(applyIniPatches(ini, [{ key: 'PAGINGFILE', value: 'x' }])).toBe(ini);
    expect(applyIniPatches('[386Enh]\n  pagingfile =D:\\a\r\n', [{ key: 'PagingFile', value: 'R:\\b' }])).toBe(
      '[386Enh]\nPagingFile=R:\\b\r\n',
    );
  });

  // ADR 0019's warning: the old patching hit the FIRST `mouse.drv` line anywhere,
  // which in a real Win 3.1 SYSTEM.INI only lands in [boot] by file-order luck —
  // the very next section carries a `mouse.drv=` description. With `section` the
  // patch may only touch that section.
  const systemIni =
    '[boot]\r\nmouse.drv=mouse.drv\r\nbeep.cpl=beep.drv\r\n\r\n'
    + '[boot.description]\r\nmouse.drv=Under Windows, version 3 or later\r\n\r\n'
    + '[386Enh]\r\nmouse=PS2MOUSE.386\r\n';

  it('with a section, rewrites only the line inside that section', () => {
    const out = applyIniPatches(systemIni, [{ key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' }]);
    expect(out).toContain('[boot]\r\nmouse.drv=dboxmpi.drv\r\n');
    expect(out).toContain('mouse.drv=Under Windows, version 3 or later'); // the description line stands
    // the match is case-insensitive like the old one (the line is rewritten as
    // `key=value` with the key as given — same contract as ADR 0014's patch)
    expect(applyIniPatches(systemIni, [{ key: 'MOUSE.DRV', value: 'dboxmpi.drv', section: 'BOOT' }]))
      .toBe(applyIniPatches(systemIni, [{ key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' }])
        .replace('mouse.drv=dboxmpi.drv', 'MOUSE.DRV=dboxmpi.drv'));
  });

  it('with a section, adds the key to that section when only another section has it', () => {
    const out = applyIniPatches(systemIni, [{ key: 'mouse', value: '*vmd', section: 'boot' }]);
    expect(out).toMatch(/\[boot\]\r\n[^\r]*\r?\n(?:[^\r\n]*\r?\n)*?mouse=\*vmd/); // added under [boot]
    expect(out).toContain('mouse=PS2MOUSE.386'); // [386Enh] untouched
    expect(out.split('\n').filter((line) => /^mouse=/.test(line))).toHaveLength(2);
  });

  it('with a missing section, creates it and puts the key there (never first-match-anywhere)', () => {
    const out = applyIniPatches(systemIni, [{ key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot2' }]);
    expect(out).toContain('[boot]\r\nmouse.drv=mouse.drv'); // the [boot] line was NOT the target
    expect(out).toContain('[boot2]');
    expect(out).toMatch(/\[boot2\]\r?\nmouse\.drv=dboxmpi\.drv/);
  });

  it('without a section keeps ADR 0014\u2019s first-match-anywhere behaviour, warts and all', () => {
    // The documented trap: this is exactly the call that would have rewritten
    // [boot]\u2019s line by luck \u2014 the patch still hits the first match, anywhere.
    const out = applyIniPatches(systemIni, [{ key: 'mouse.drv', value: 'dboxmpi.drv' }]);
    expect(out).toContain('[boot]\r\nmouse.drv=dboxmpi.drv\r\n');
    expect(out).toContain('mouse.drv=Under Windows, version 3 or later');
  });
});

describe('build.files: app-served binaries into the guest tree (ADR 0020)', () => {
  it('parses files entries and refuses nonsense', () => {
    const spec = parseJsdosBuild({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      files: [{ source: 'dboxmpi.drv', path: 'c/windows/dboxmpi.drv' }],
    });
    expect(spec.files).toEqual([{ source: 'dboxmpi.drv', path: 'c/windows/dboxmpi.drv' }]);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: [{ source: '', path: 'c/x' }] })).toThrow(/files\[0\]\.source/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: [{ source: 'x', path: 'no-folder' }] })).toThrow(/below a drive folder/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: [{ source: 'x', path: 'c/../etc/passwd' }] })).toThrow(/safe bundle path/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: 'nope' })).toThrow(/must be an array/);
  });

  it('packs a plain source verbatim into the named path, beside the mount tree', async () => {
    const osZip = makeZip([{ name: 'windows/system/keyboard.drv', content: 'drv' }, { name: 'windows/win.com', content: 'MZ' }]);
    await stageSource('unit-game', 'os.zip', osZip);
    const drv = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x01]); // not text on purpose
    await stageSource('unit-game', 'dboxmpi.drv', drv, 'application/octet-stream');
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'os.zip' }],
          files: [{ source: 'dboxmpi.drv', path: 'c/windows/dboxmpi.drv' }],
        },
        { 'os.zip': osZip.length, 'dboxmpi.drv': drv.length },
      ),
    );
    const bundle = await bundleOf('unit-game');
    const entries = unzipSync(bundle.bytes);
    expect(new Uint8Array(entries['c/windows/dboxmpi.drv'])).toEqual(drv);
    expect(entries['c/windows/win.com']).toBeDefined(); // the mount tree is intact beside it
    // one c/windows/ directory entry, not a duplicate of the zip's own
    expect(bundle.names.filter((name) => name === 'c/windows/')).toHaveLength(1);
  });

  it('replaces a packed entry of the same name, and writes beats it', async () => {
    const osZip = makeZip([{ name: 'windows/dboxmpi.drv', content: 'imposter' }]);
    await stageSource('unit-game', 'os.zip', osZip);
    await stageSource('unit-game', 'dboxmpi.drv', new Uint8Array([1, 2, 3]), 'application/octet-stream');
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'os.zip' }],
          files: [{ source: 'dboxmpi.drv', path: 'c/windows/dboxmpi.drv' }],
        },
        { 'os.zip': osZip.length, 'dboxmpi.drv': 3 },
      ),
    );
    const bundle = await bundleOf('unit-game');
    expect(bundle.names.filter((name) => name.toLowerCase() === 'c/windows/dboxmpi.drv')).toEqual(['c/windows/dboxmpi.drv']);
    expect(new Uint8Array(unzipSync(bundle.bytes)['c/windows/dboxmpi.drv'])).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('fails loudly on an undeclared source, a lying size and an oversized one', async () => {
    const osZip = makeZip([{ name: 'win.com', content: 'MZ' }]);
    await stageSource('unit-game', 'os.zip', osZip);
    const undeclared = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'ghost.drv', path: 'c/ghost.drv' }] },
      { 'os.zip': osZip.length },
    );
    await expect(jsdosBuilder.build('unit-game', undeclared)).rejects.toThrow(/does not declare/);
    await stageSource('unit-game', 'small.drv', new Uint8Array([1, 2, 3]), 'application/octet-stream');
    const lying = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'small.drv', path: 'c/small.drv' }] },
      { 'os.zip': osZip.length, 'small.drv': 9 },
    );
    await expect(jsdosBuilder.build('unit-game', lying)).rejects.toThrow(/3 bytes on disk.*recipe says 9/);
    const fat = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'small.drv', path: 'c/small.drv' }] },
      { 'os.zip': osZip.length, 'small.drv': RECIPE_FILE_CAP + 1 },
    );
    await expect(jsdosBuilder.build('unit-game', fat)).rejects.toThrow(/cap/);
  });

  it('build.files member: extracts one zip member (deflated) into the named path', async () => {
    const spec = parseJsdosBuild({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      files: [{ source: 'donor.zip', path: 'c/windows/system/mcicda.drv', member: 'WINDOWS/SYSTEM/MCICDA.DRV' }],
    });
    expect(spec.files).toEqual([{ source: 'donor.zip', path: 'c/windows/system/mcicda.drv', member: 'WINDOWS/SYSTEM/MCICDA.DRV' }]);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: [{ source: 'z', path: 'c/x', member: '' }] })).toThrow(/member/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a' }], files: [{ source: 'z', path: 'c/x', member: '../etc/passwd' }] })).toThrow(/member/);

    // A donor zip that looks like win31-bloat.zip: the driver deflated beside
    // a wall of other entries.
    const drv = 'MCICDA driver bytes, not really text but close enough to diff';
    const donor = makeZip([
      { name: 'WINDOWS/README.TXT', content: 'the rest of the tree' },
      { name: 'WINDOWS/SYSTEM/MCICDA.DRV', content: drv, method: 8 },
      { name: 'EXTRA/SHARE.DRV', content: 'other' },
    ]);
    const osZip = makeZip([{ name: 'WINDOWS/PROGMAN.EXE', content: 'MZ' }]);
    await stageSource('unit-game', 'os.zip', osZip);
    await stageSource('unit-game', 'donor.zip', donor);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'os.zip' }],
          files: [{ source: 'donor.zip', path: 'c/WINDOWS/SYSTEM/MCICDA.DRV', member: 'windows\\system\\mcicda.drv' }],
        },
        { 'os.zip': osZip.length, 'donor.zip': donor.length },
      ),
    );
    const bundle = await bundleOf('unit-game');
    const entries = unzipSync(bundle.bytes); // fflate verifies every CRC
    expect(new TextDecoder().decode(entries['c/WINDOWS/SYSTEM/MCICDA.DRV'])).toBe(drv);
    expect(entries['c/WINDOWS/PROGMAN.EXE']).toBeDefined(); // the mount tree is intact beside it
    // the SYSTEM subfolder the member needed exists exactly once
    expect(bundle.names.filter((name) => name === 'c/WINDOWS/SYSTEM/')).toHaveLength(1);
  });

  it('build.files member: a missing member and a lying size fail loudly; the cap is the member', async () => {
    const donor = makeZip([{ name: 'WINDOWS/SYSTEM/OTHER.DRV', content: 'x' }]);
    const osZip = makeZip([{ name: 'WIN.COM', content: 'MZ' }]);
    await stageSource('unit-game', 'os.zip', osZip);
    await stageSource('unit-game', 'donor.zip', donor);
    const missing = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'donor.zip', path: 'c/W/SYS/MCICDA.DRV', member: 'WINDOWS/SYSTEM/MCICDA.DRV' }] },
      { 'os.zip': osZip.length, 'donor.zip': donor.length },
    );
    await expect(jsdosBuilder.build('unit-game', missing)).rejects.toThrow(/member WINDOWS\/SYSTEM\/MCICDA.DRV is not in donor.zip/);

    // A zip source bigger than RECIPE_FILE_CAP is legal (the archive travels
    // the normal verified-source pipeline); the *member* must fit the cap.
    const fatDonor = makeZip([{ name: 'WINDOWS/SYSTEM/MCICDA.DRV', content: 'a'.repeat(2 * 1024 * 1024), method: 8 }]);
    await stageSource('unit-game', 'fat.zip', fatDonor);
    const fat = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'fat.zip', path: 'c/W/SYS/MCICDA.DRV', member: 'WINDOWS/SYSTEM/MCICDA.DRV' }] },
      { 'os.zip': osZip.length, 'fat.zip': fatDonor.length },
    );
    await expect(jsdosBuilder.build('unit-game', fat)).rejects.toThrow(/member .* cap/);

    // The recipe's declared size must agree with the staged archive bytes.
    const crook = makeZip([{ name: 'a/b.drv', content: 'hello' }]);
    await stageSource('unit-game', 'crook.zip', crook);
    const lying = recipeFor(
      { mounts: [{ drive: 'C', source: 'os.zip' }], files: [{ source: 'crook.zip', path: 'c/w/b.drv', member: 'a/b.drv' }] },
      { 'os.zip': osZip.length, 'crook.zip': crook.length + 5 },
    );
    await expect(jsdosBuilder.build('unit-game', lying)).rejects.toThrow(/bytes on disk; the recipe says/);
  });

  it('keeps a single-mount spec with files away from CD auto-detection', async () => {
    const zip = makeZip([{ name: 'CD/GAME.CUE', content: 'FILE "GAME.BIN" BINARY\r\n' }]);
    await stageSource('unit-game', 'game.zip', zip);
    const spec = await resolveBuildSpec(
      'unit-game',
      recipeFor(
        { mounts: [{ drive: 'C', source: 'game.zip' }], files: [{ source: 'game.zip', path: 'c/game.zip' }] },
        { 'game.zip': zip.length },
      ),
    );
    expect(spec.mounts.length).toBe(1); // `files` is a curated spec like writes/patches
  });

  it('the msb-human-body spec really asks for all of it: driver file, sectioned boot patch, integration conf', () => {
    const recipe = getRecipe('msb-human-body')!;
    const spec = parseJsdosBuild(recipe.build);
    expect(spec.files).toEqual([{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }]);
    expect(spec.patches?.[0]?.set).toContainEqual({ key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' });
    expect(spec.mouseEmulation).toBe('integration');
    expect(spec.pointerForward).toBeUndefined(); // absolute is the default; the relative keys are gone
    expect(spec.pointerScale).toBeUndefined();
    expect(dosboxConf(spec)).toContain('integration device=true');
    const source = recipe.sources.find((one) => one.name === 'dboxmpi.drv');
    expect(source?.relayPath).toBe('/vendor/doslib/dboxmpi.drv');
    expect(source?.size).toBe(1470);
    expect(source?.sha1).toBe('1500f19f5cbfe15814c3c78c8c9701e78da834e8');
  });
});

describe('the launch config the runtime reads (ADR 0014)', () => {
  const com = makeZip([{ name: 'HELLO.COM', content: '\xc3', method: 0 }]);

  it('defaults to absolute pointer forwarding and no capture', async () => {
    await stageSource('unit-game', 'hello.zip', com);
    const built = await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'hello.zip' }], start: 'HELLO.COM' }, { 'hello.zip': com.length }),
    );
    expect(built.launch['pointerForward']).toBe('absolute');
    expect(built.launch['mouseCapture']).toBe(false);
    expect((await bundleOf('unit-game')).conf).toContain('autolock=false');
  });

  it('says captured when the recipe asks for a captured pointer', async () => {
    await stageSource('unit-game', 'hello.zip', com);
    const built = await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'hello.zip' }],
          start: 'HELLO.COM',
          pointerForward: 'captured',
          mouseEmulation: 'ps2',
        },
        { 'hello.zip': com.length },
      ),
    );
    expect(built.launch['pointerForward']).toBe('captured');
    expect(built.launch['mouseCapture']).toBe(true);
    const conf = (await bundleOf('unit-game')).conf;
    expect(conf).toContain('autolock=true');
    expect(conf).toContain('mouse_emulation=ps2');
  });

  it("carries a recipe's launcher script into the launch config, and gives it to nobody else (ADR 0025)", async () => {
    await stageSource('unit-game', 'hello.zip', com);
    const steps = [{ waitMs: 60_000 }, { waitMs: 4_000, click: { x: 0.625, y: 0.0417 } }, { waitMs: 3_000, key: 'Alt+F' }];
    const built = await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'hello.zip' }], start: 'HELLO.COM', launchSteps: steps }, { 'hello.zip': com.length }),
    );
    // The same steps, in the same order, as authored — the runtime re-checks them
    // against these bounds rather than trusting the file on disk, and this is the
    // only road from `launchSteps:` in a recipe to a key press in a guest.
    expect(built.launch['launchSteps']).toEqual(steps);

    // A game that declares nothing must not gain a script, and the byte-for-byte
    // rule of ADR 0025 ("every other game byte-identical") is about its launch
    // config as much as about its bundle.
    await stageSource('other-game', 'hello.zip', com);
    const plain = await jsdosBuilder.build(
      'other-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'hello.zip' }], start: 'HELLO.COM' }, { 'hello.zip': com.length }),
    );
    expect('launchSteps' in plain.launch).toBe(false);
    expect(JSON.stringify(plain.launch)).not.toMatch(/launchSteps|waitMs/);
  });
});

describe('jsdosBuilder.build with the Win 3.1 builder keys', () => {
  it('stores a plain disc image under the 8.3 name the recipe asks for', async () => {
    const bin = new Uint8Array([0x00, 0xff, 0xff, 0xff, 0x01]);
    await stageSource('unit-game', 'Math Blaster - Ages 4-6 (USA).bin', bin, 'application/octet-stream');
    const win = makeZip([{ name: 'WINDOWS/WIN.EXE', content: 'MZ' }]);
    await stageSource('unit-game', 'win31.zip', win);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [
            { drive: 'C', source: 'win31.zip' },
            {
              drive: 'D',
              source: 'Math Blaster - Ages 4-6 (USA).bin',
              as: 'MB46.BIN',
              iso: 'd/MB46.BIN',
            },
          ],
        },
        { 'Math Blaster - Ages 4-6 (USA).bin': bin.length, 'win31.zip': win.length },
      ),
    );
    const bundle = await bundleOf('unit-game');
    expect(bundle.names).toContain('d/MB46.BIN');
    expect(Array.from(unzipSync(bundle.bytes)['d/MB46.BIN'] ?? [])).toEqual(Array.from(bin));
    // The generated line needs no quoting once the file is stored 8.3-safe.
    expect(autoexecOf(bundle.conf)).toContain('imgmount d d/MB46.BIN -t cdrom');
  });

  it('adds generated files, and a write replaces a packed entry of the same name', async () => {
    const zip = makeZip([
      { name: 'runapp.bat', content: '@echo off\r\ncopy d:\\iniback\\*.* d:\\windows\\\r\n' },
      { name: 'WINDOWS/WIN.EXE', content: 'MZ' },
    ]);
    await stageSource('unit-game', 'game.zip', zip);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'game.zip' }],
          writes: [
            { path: 'c/runapp.bat', text: '@echo off\r\ncopy c:\\iniback\\*.* c:\\windows\\\r\n' },
            { path: 'r/KEEP.000', text: '' },
          ],
        },
        { 'game.zip': zip.length },
      ),
    );
    const bundle = await bundleOf('unit-game');
    // exactly one c/runapp.bat, and it is ours
    expect(bundle.names.filter((name) => name.toLowerCase() === 'c/runapp.bat')).toEqual(['c/runapp.bat']);
    expect(new TextDecoder().decode(unzipSync(bundle.bytes)['c/runapp.bat'])).toContain('c:\\iniback');
    // the ram-drive folder exists so `mount r r -t ram:…` has something to mount
    expect(bundle.names).toEqual(expect.arrayContaining(['r/', 'r/KEEP.000']));
  });

  it('patches a packed INI entry in place while planning', async () => {
    const systemIni =
      '[boot]\r\ndisplay.drv=SVGA256.DRV\r\n\r\n[386Enh]\r\ndisplay=VDDSVGA.386\r\nPagingFile=D:\\WINDOWS\\WIN386.SWP\r\nMaxPagingFileSize=61440\r\n';
    const zip = makeZip([
      { name: 'iniback/SYSTEM.INI', content: systemIni, method: 8 },
      { name: 'WINDOWS/WIN.EXE', content: 'MZ' },
    ]);
    await stageSource('unit-game', 'game.zip', zip);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor(
        {
          mounts: [{ drive: 'C', source: 'game.zip' }],
          patches: [{ path: 'c/iniBack/system.ini', set: [{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }] }],
        },
        { 'game.zip': zip.length },
      ),
    );
    const patched = new TextDecoder().decode(unzipSync((await bundleOf('unit-game')).bytes)['c/iniback/SYSTEM.INI']);
    expect(patched).toContain('PagingFile=R:\\WIN386.SWP\r\nMaxPagingFileSize=61440\r\n');
    expect(patched).not.toContain('D:\\WINDOWS\\WIN386.SWP');
    expect(patched).toContain('[386Enh]'); // the line was rewritten where it stood
  });

  it('keeps a curated single-mount spec with writes/patches away from CD auto-detection', async () => {
    const zip = makeZip([{ name: 'CD/GAME.CUE', content: 'FILE "GAME.BIN" BINARY\r\n' }]);
    await stageSource('unit-game', 'game.zip', zip);
    const spec = await resolveBuildSpec(
      'unit-game',
      recipeFor(
        { mounts: [{ drive: 'C', source: 'game.zip' }], writes: [{ path: 'c/RUN.BAT', text: 'game\r\n' }] },
        { 'game.zip': zip.length },
      ),
    );
    expect(spec.mounts.length).toBe(1); // no detected disc mount was appended
    expect(spec.start).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// the curated Windows 3.1 recipes as the builder will really use them
// ---------------------------------------------------------------------------

describe('Win 3.1 recipe specs', () => {
  it('msb-solar-system puts Windows on C:, the disc folder as a labelled CD-ROM on D: and the swap on the RAM drive', () => {
    const spec = parseJsdosBuild(getRecipe('msb-solar-system')!.build);
    expect(autoexecLines(spec)).toEqual(
      expect.arrayContaining([
        'mount c c',
        'mount d d -t cdrom -label MSBSOLAR',
        'imgmount r -t ram -size 16384',
        'if exist c:\\mskids\\msbsolar\\msbsolar.exe c:\\w31app c:\\mskids\\msbsolar\\msbsolar.exe',
        'if not exist c:\\mskids\\msbsolar\\msbsolar.exe c:\\w31app d:\\setup',
      ]),
    );
    expect(spec.patches?.[0]?.path).toBe('c/INIBACK/SYSTEM.INI');
    expect(spec.writes?.[0]?.path).toBe('c/W31APP.BAT');
  });

  it('math-blaster-46 re-frames the retail track dump into a built image, unquoted', () => {
    const spec = parseJsdosBuild(getRecipe('math-blaster-4-6')!.build);
    expect(autoexecLines(spec)).toEqual(expect.arrayContaining(['mount c c', 'imgmount d d/DISC.IMG -t iso']));
  });

  // win31-editions (2026-12-08): both titles moved to their Windows 3.1 editions, so
  // each carries the ADR 0020 shape (Windows on C:, the driver packed at UPPERCASE
  // c/WINDOWS/DBOXMPI.DRV, the [boot] mouse.drv patch, integration pointing) and
  // differs only in how its disc reaches D:.
  it('math-blaster-6-9 ships the Windows 3.1 re-master with an install-time MATH1 copy and guarded fallback', () => {
    const recipe = getRecipe('math-blaster-6-9')!;
    expect(recipe.platform).toBe('Win3.1');
    expect(recipe.sources.find((s) => s.role === 'cd')).toMatchObject({
      identifier: 'Math_Blaster_Age6-9_-_Windows95_Eng',
      name: 'MB69.bin',
      size: 177888816,
      sha1: '9ef3be0ff69e76af28055882456a1907de677af1',
    });
    const spec = parseJsdosBuild(recipe.build);
    expect(spec.copyFromDisc).toEqual([{ from: 'MATH1/', to: 'c/MATH1/' }]);
    expect(autoexecLines(spec)).toEqual(expect.arrayContaining([
      'mount c c',
      'imgmount d d/DISC.IMG -t iso',
      'imgmount r -t ram -size 16384',
      // The disc's installer refuses Windows 3.1 (Error 102, no _INST16.EX_). The
      // builder packs D:\MATH1 into C:\MATH1 at install time; this batch retains
      // the guarded copy as a fallback and one line in [autoexec] calls it.
      'c:\\w31mb',
    ]));
    const mbWrites = recipe.build.writes as { path: string; text: string }[];
    expect(mbWrites.map((w) => w.path)).toEqual(['c/W31APP.BAT', 'c/W31MB.BAT', 'c/MATHCFG/MATHB16.INI']);
    const mbBat = mbWrites[1]!.text;
    expect(mbBat).toContain('if exist c:\\math1\\mbedit16.exe goto ini');
    // No xcopy: DOSBox-X has no internal XCOPY (external/FreeDOS only).
    expect(mbBat).toContain('copy d:\\math1\\*.* c:\\math1\\');
    expect(mbBat.toLowerCase()).not.toContain('xcopy');
    expect(mbBat).toContain('c:\\w31app c:\\math1\\mathb16.exe');
    expect(mbBat).toContain('command.com');
    // The INI the batch lays into C:\MATH1 and C:\WINDOWS: window at 0,0 on the
    // guest's 640x480 desktop, and no QATEST development paths.
    const mbIni = mbWrites[2]!.text;
    expect(mbIni).toContain('left=0');
    expect(mbIni).toContain('top=0');
    expect(mbIni.toUpperCase()).not.toContain('QATEST');
    // The driver plus the Video-for-Windows set this title's AVIs need (measured
    // 2026-12-08, spikes/mb69-vfw/README.md): the donor is the same win31-bloat.zip
    // msb-ocean verifies, and every entry is a `member` extraction.
    expect(spec.files).toEqual([
      { source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' },
      ...[
        'MSVIDEO.DLL', 'AVIFILE.DLL', 'MCIAVI.DRV', 'COMPOBJ.DLL', 'MSACM.DLL', 'MSACM.DRV',
        'MSADPCM.ACM', 'IMAADPCM.ACM', 'ACMCMPRS.DLL', 'ICCVID.DRV', 'MSVIDC.DRV', 'MSRLE.DRV',
        'DISPDIB.DLL',
      ].map((name) => ({
        source: 'win31-bloat.zip',
        path: `c/WINDOWS/SYSTEM/${name}`,
        member: `WINDOWS/SYSTEM/${name}`,
      })),
    ]);
    expect(spec.mouseEmulation).toBe('integration');
    expect(spec.pointerForward).toBeUndefined();
    expect(spec.patches?.[0]?.set).toEqual(expect.arrayContaining([
      { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
      // The Video-for-Windows registrations KB Q108362 says a run-time install writes
      // — CVID is the codec every AVI on this disc uses.
      { key: 'VIDC.CVID', value: 'iccvid.drv', section: 'drivers' },
      { key: 'AVIVideo', value: 'mciavi.drv', section: 'mci' },
    ]));
    // ... and WIN.INI gains the `[mci extensions] avi=` half of the same install.
    expect(spec.patches?.[1]?.path).toBe('c/INIBACK/WIN.INI');
    expect(spec.patches?.[1]?.set).toEqual([
      { key: 'avi', value: 'AVIVideo', section: 'mci extensions' },
    ]);
  });

  it('dk-human-body ships the 1994 original: published ISO mounted as-is, C:\\BODY launch target', () => {
    const recipe = getRecipe('dk-human-body')!;
    expect(recipe.platform).toBe('Win3.1');
    expect(recipe.sources.find((s) => s.role === 'cd')).toMatchObject({
      identifier: 'DKMMTUHB',
      name: 'DKMMTUHB.ISO',
      size: 283084800,
      sha1: '14670c505eda3ceed65056dddbf041df71c021cf',
    });
    const spec = parseJsdosBuild(recipe.build);
    expect(autoexecLines(spec)).toEqual(expect.arrayContaining([
      'mount c c',
      'imgmount d d/DKMMTUHB.ISO -t cdrom',
      'imgmount r -t ram -size 16384',
      // The launch chord the disc's own Program Item Properties dictate (measured
      // through the app 2026-12-08): C:\DKMM\BODY\body.exe with the `C:\` argument,
      // and c/W31APP.BAT cds into C:\DKMM\BODY first because body.exe exits before it
      // paints when started from any other working directory.
      'if exist c:\\dkmm\\body\\body.exe c:\\w31app c:\\dkmm\\body\\body.exe c:\\',
      'if not exist c:\\dkmm\\body\\body.exe c:\\w31app d:\\setup',
    ]));
    const w31app = (recipe.build['writes'] as { path: string; text: string }[])[0];
    expect(w31app.path).toBe('c/W31APP.BAT');
    expect(w31app.text).toContain('if exist c:\\dkmm\\body\\body.exe cd c:\\dkmm\\body');
    expect(spec.files).toEqual([{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }]);
    expect(spec.mouseEmulation).toBe('integration');
  });
});

// ---------------------------------------------------------------------------
// the game-ended step (docs/adr/0029-game-ended.md)
// ---------------------------------------------------------------------------

describe('the game-ended step', () => {
  it('ends the autoexec with exit after a start command', () => {
    const lines = autoexecLines({
      mounts: [{ drive: 'C', source: 'wr1.zip' }],
      start: 'WR1.EXE',
    });
    // Word Rescue's shape: mount, cd, run, and then the session is over.
    expect(lines).toEqual(['echo off', 'mount c c', 'c:', 'WR1.EXE', GAME_END_STEP]);
    expect(lines[lines.length - 1]).toBe('exit');
  });

  it('comes after every command a recipe chains, not between them', () => {
    const lines = autoexecLines({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      autoexec: [
        'if exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app c:\\mskids\\msbhuman\\msbhuman.exe',
        'if not exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app d:\\setup',
      ],
    });
    expect(lines.slice(-3)).toEqual([
      'if exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app c:\\mskids\\msbhuman\\msbhuman.exe',
      'if not exist c:\\mskids\\msbhuman\\msbhuman.exe c:\\w31app d:\\setup',
      GAME_END_STEP,
    ]);
  });

  it('does not appear in a bundle that starts no game', () => {
    // Mounts only: an `exit` here would close the emulator before the child saw a
    // pixel, which is the opposite of the bug this step fixes.
    expect(autoexecLines({ mounts: [{ drive: 'C', source: 'a.zip' }] })).not.toContain(GAME_END_STEP);
  });

  it('is optable-out per recipe, in the conf and in the batches alike', () => {
    const spec = parseJsdosBuild({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      start: 'GAME.EXE',
      exitOnEnd: false,
      writes: [{ path: 'c/W31APP.BAT', text: '@echo off\r\nc:\\windows\\win %1\r\n' }],
    });
    expect(autoexecLines(spec)).not.toContain(GAME_END_STEP);
    expect(writeTextWithGameEnd('c/W31APP.BAT', spec.writes![0]!.text, spec))
      .toBe('@echo off\r\nc:\\windows\\win %1\r\n');
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.zip' }], exitOnEnd: 'yes' }))
      .toThrow(/exitOnEnd must be a boolean/);
  });

  it('is appended to the launcher batch in its own line endings', () => {
    const spec = parseJsdosBuild({
      mounts: [{ drive: 'C', source: 'a.zip' }],
      start: 'GAME.EXE',
      writes: [{ path: 'c/W31APP.BAT', text: '@echo off\r\nc:\\windows\\win %1 %2 %3 %4\r\n' }],
    });
    const packed = writeTextWithGameEnd('c/W31APP.BAT', spec.writes![0]!.text, spec);
    // A batch that returns from `win` must reach the end step: this is where a
    // Windows title's QUIT ends up (ADR 0029, the MSB Human Body black stage).
    expect(packed).toBe('@echo off\r\nc:\\windows\\win %1 %2 %3 %4\r\nexit\r\n');
  });

  it('is never doubled, and never lands in a text file that is not a batch', () => {
    const spec = parseJsdosBuild({ mounts: [{ drive: 'C', source: 'a.zip' }], start: 'GAME.EXE' });
    const already = '@echo off\r\nc:\r\ncall game.bat\r\nexit\r\n';
    expect(writeTextWithGameEnd('c/GO.BAT', already, spec)).toBe(already);
    const ini = '[boot]\r\nmouse.drv=dboxmpi.drv\r\n';
    expect(writeTextWithGameEnd('c/INIBACK/SYSTEM.INI', ini, spec)).toBe(ini);
  });

  it('rides the real curated recipes: DOS in the autoexec, Win 3.1 in the batch too', () => {
    const wordRescue = parseJsdosBuild(getRecipe('word-rescue-part-1')!.build);
    expect(autoexecLines(wordRescue).slice(-1)).toEqual([GAME_END_STEP]);

    const humanBody = parseJsdosBuild(getRecipe('msb-human-body')!.build);
    const last = autoexecLines(humanBody).slice(-1);
    // The chain ends in the launcher batch; the appended `exit` runs when the
    // shell returns from it — and inside the batch it always runs.
    expect(last).toEqual([GAME_END_STEP]);
    const batch = humanBody.writes?.find((write) => /w31app\.bat$/i.test(write.path));
    expect(batch, 'the recipe ships a launcher batch').toBeDefined();
    expect(writeTextWithGameEnd(batch!.path, batch!.text, humanBody)).toMatch(/exit\r\n$/);
  });

  it('is written into the bundle the installer really builds', async () => {
    const zip = makeZip([{ name: 'WR1.EXE', content: 'exe' }]);
    await stageSource('unit-game', 'wr1.zip', zip);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'wr1.zip' }], start: 'WR1.EXE' }, { 'wr1.zip': zip.length }),
    );
    const bundle = await bundleOf('unit-game');
    expect(autoexecOf(bundle.conf).slice(-1)).toEqual([GAME_END_STEP]);
  });
});

// ---------------------------------------------------------------------------
// the packed bundle, read back and checked (docs/adr/0030 §4)
// ---------------------------------------------------------------------------

describe('checkPackedBundle — does the bundle we wrote agree with itself', () => {
  /**
   * Flip one byte inside the *data* of one member, leaving every header exactly as it
   * was — the damage docs/adr/0030 §4 measured: a right header over wrong bytes. The
   * member is found through the central directory, so this works on a deflated stream
   * too, where the content is not visible as bytes.
   */
  function damageMember(zip: Uint8Array, name: string): Uint8Array {
    const bytes = Uint8Array.from(zip);
    const view = new DataView(bytes.buffer);
    const local = findLocalHeader(bytes, view, name);
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (dataAt >= bytes.length - 1) throw new Error(`${name}: no data to damage in the fixture`);
    bytes[dataAt + 1] = (bytes[dataAt + 1] ?? 0) ^ 0xff;
    return bytes;
  }

  /** The offset of a member's local file header, read off the central directory. */
  function findLocalHeader(bytes: Uint8Array, view: DataView, name: string): number {
    for (let i = 0; i + 46 <= bytes.length; i += 1) {
      if (view.getUint32(i, true) !== 0x02014b50) continue;
      const nameLength = view.getUint16(i + 28, true);
      if (new TextDecoder().decode(bytes.subarray(i + 46, i + 46 + nameLength)) !== name) continue;
      return view.getUint32(i + 42, true);
    }
    throw new Error(`no central directory record for ${name}`);
  }

  it('says nothing about a bundle the builder just wrote', async () => {
    const zip = makeZip([
      { name: 'GAME/README.TXT', content: 'read me first' },
      { name: 'GAME/LEVEL1.DAT', content: 'p'.repeat(400), method: 8 },
    ]);
    await stageSource('unit-game', 'game.zip', zip);
    await jsdosBuilder.build(
      'unit-game',
      recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }], start: 'GAME\\README.TXT' }, { 'game.zip': zip.length }),
    );
    const check = await checkPackedBundle(await readFile(`games/unit-game/${BUNDLE_FILE}`));
    // The generated `.jsdos/` files and the folder records are members too; only the
    // files among them carry a CRC worth checking.
    expect(check.members).toBeGreaterThanOrEqual(5);
    expect(check.bytes).toBeGreaterThan(0);
    expect(check.bad).toEqual([]);
  });

  it('names a stored member whose bytes disagree with the header beside them', async () => {
    const zip = damageMember(makeZip([{ name: 'WINDOWS/SYSTEM/ARIALBI.TTF', content: 'a'.repeat(500) }]), 'WINDOWS/SYSTEM/ARIALBI.TTF');
    await stageSource('unit-game', 'win31.zip', zip);
    await expect(
      jsdosBuilder.build(
        'unit-game',
        recipeFor({ mounts: [{ drive: 'C', source: 'win31.zip' }] }, { 'win31.zip': zip.length }),
      ),
    ).rejects.toThrow(/damaged[\s\S]*ARIALBI\.TTF[\s\S]*CRC/s);
  });

  it('names a deflated member whose stream will not stop where its header says', async () => {
    const zip = damageMember(makeZip([{ name: 'GAME/DATA.DAT', content: 'b'.repeat(600), method: 8 }]), 'GAME/DATA.DAT');
    await stageSource('unit-game', 'game.zip', zip);
    const check = await checkPackedBundle(new File([zip as unknown as ArrayBuffer], 'game.jsdos'));
    expect(check.bad).toHaveLength(1);
    expect(check.bad[0]).toContain('GAME/DATA.DAT');
    // …and the install refuses the game rather than handing it to a child.
    await expect(
      jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }] }, { 'game.zip': zip.length })),
    ).rejects.toThrow(/came out damaged/);
  });

  it('says how many members it walked over, and fails the install once', async () => {
    const zip = damageMember(makeZip([{ name: 'A.TXT', content: 'c'.repeat(300) }]), 'A.TXT');
    await stageSource('unit-game', 'game.zip', zip);
    await expect(
      jsdosBuilder.build('unit-game', recipeFor({ mounts: [{ drive: 'C', source: 'game.zip' }] }, { 'game.zip': zip.length })),
    ).rejects.toThrow(/came out damaged \(1 of \d+ members[\s\S]*repair rebuilds it/);
  });
});
