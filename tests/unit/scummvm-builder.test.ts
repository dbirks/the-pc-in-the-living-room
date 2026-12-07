/**
 * scummvm-builder.ts tests: a synthetic archive in the memory OPFS backend, the
 * manifests on the other side. Everything the runtime needs to know about a
 * bundle — the index.json files, the launch config, which bytes landed where —
 * is checked against the archive we built by hand, so nothing here trusts the
 * spike's game media.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { clearAllTables } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import type { Recipe } from '../../src/catalog/types';
import {
  GAME_DIR,
  ScummvmBuildError,
  blobOf,
  httpIndex,
  normalizeEntryPath,
  parseScummvmBuild,
  scummvmBuilder,
} from '../../src/runtime/scummvm-builder';
import {
  SAVE_ARCHIVE_MAGIC,
  packScummvmSaves,
  scummvmLaunchOf,
  unpackScummvmSaves,
} from '../../src/runtime/scummvm';

const MOON = new Uint8Array([1, 2, 3, 4, 5]);
const TLK = new TextEncoder().encode('talk data'.repeat(10));
const README = new TextEncoder().encode('Putt-Putt Goes to the Moon');

/**
 * jsdom hands us its own typed arrays, but TextEncoder here is Node's, and
 * fflate only treats a zip member as a file when `x instanceof Uint8Array` of
 * *its* realm holds (otherwise it iterates the numbers as chunks and invents a
 * folder per byte). Everything that goes into an archive is therefore rebuilt
 * through the global constructor. In a browser there is only one realm, so this
 * is a test-environment detail, not a property of the builder.
 */
function u8(input: Uint8Array | number[]): Uint8Array {
  return Uint8Array.from(Array.from(input));
}

/** An ArrayBuffer of this realm, for the save files the runtime takes. */
function ab(input: Uint8Array | number[]): ArrayBuffer {
  return Uint8Array.from(Array.from(input)).buffer as ArrayBuffer;
}

const MOON_BYTES = u8(MOON);
const TLK_BYTES = u8(TLK);
const README_BYTES = u8(README);

function recipe(overrides: Partial<Recipe> = {}): Recipe {
  const base: Recipe = {
    id: 'putt-putt-moon',
    title: 'Putt-Putt Goes to the Moon',
    edition: 'DOS 1993',
    year: 1993,
    platform: 'DOS',
    runtime: 'scummvm',
    sources: [],
    build: { target: 'puttmoon', subdir: 'PUTTMOON' },
    compat: { level: 'C1', saves: 'unknown', summary: 'test' },
  };
  return { ...base, ...overrides };
}

/** The retail layout: a launcher BAT next to a PUTTMOON/ folder of data. */
function retailZip(): Uint8Array {
  return zipSync({
    'PUTTMOON.BAT': u8(new TextEncoder().encode('@echo off\r\nPUTTMOON\\PUTTMOON.EXE\r\n')),
    'PUTTMOON/PUTTMOON.HE0': MOON_BYTES,
    'PUTTMOON/PUTTMOON.HE1': TLK_BYTES,
    'PUTTMOON/PUTTMOON.TLK': TLK_BYTES,
    'PUTTMOON/PUTTMOON.INI': README_BYTES,
    'PUTTMOON/PUTTMOON/NESTED.DAT': MOON_BYTES,
  });
}

/** The demo layout: everything loose in the archive root. */
function demoZip(): Uint8Array {
  return zipSync({
    'moondemo.he0': MOON_BYTES,
    'moondemo.he1': TLK_BYTES,
    'moondemo.drv': TLK_BYTES,
    'readme.txt': README_BYTES,
  });
}

async function staged(gameId: string, name: string, bytes: Uint8Array): Promise<void> {
  await opfs.writeFile(`games/${gameId}/src/${name}`, blobOf(bytes));
}

async function readText(path: string): Promise<string> {
  return await (await opfs.readFile(path)).text();
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readText(path)) as T;
}

async function exists(path: string): Promise<boolean> {
  return await opfs.exists(path);
}

beforeAll(() => {
  opfs.__setOpfsBackend('memory');
});

beforeEach(async () => {
  opfs.__resetMemoryOpfs();
  await clearAllTables();
});

afterEach(() => {
  opfs.__resetMemoryOpfs();
});

describe('parseScummvmBuild', () => {
  it('defaults engine, platform and language', () => {
    expect(parseScummvmBuild({ target: 'puttmoon' })).toEqual({
      target: 'puttmoon',
      engine: 'scumm',
      platform: 'dos',
      language: 'en',
    });
  });

  it('refuses a target that is not a simple game id', () => {
    for (const bad of [{}, { target: '' }, { target: '../etc' }, { target: 'a/b' }, { target: 7 }]) {
      expect(() => parseScummvmBuild(bad)).toThrow(ScummvmBuildError);
    }
  });

  it('refuses extra arguments with spaces (the fragment splits on them)', () => {
    expect(() => parseScummvmBuild({ target: 'x', extraArgs: ['--theme=modern'] })).not.toThrow();
    expect(() => parseScummvmBuild({ target: 'x', extraArgs: ['--talk speed 3'] })).toThrow(ScummvmBuildError);
  });

  it('rejects an unsafe subdir', () => {
    expect(() => parseScummvmBuild({ target: 'x', subdir: '../escape' })).toThrow(ScummvmBuildError);
  });
});

describe('normalizeEntryPath', () => {
  it('keeps ordinary relative paths', () => {
    expect(normalizeEntryPath('PUTTMOON/PUTTMOON.HE0')).toBe('PUTTMOON/PUTTMOON.HE0');
    expect(normalizeEntryPath('a\\b\\c.d')).toBe('a/b/c.d');
    expect(normalizeEntryPath('./dir//file')).toBe('dir/file');
  });

  it('rejects anything that could leave the game directory', () => {
    expect(normalizeEntryPath('/etc/passwd')).toBeNull();
    expect(normalizeEntryPath('../outside')).toBeNull();
    expect(normalizeEntryPath('./x/../y/z')).toBeNull(); // we do not resolve .., we refuse it
    expect(normalizeEntryPath('C:/WINDOWS/notepad.exe')).toBeNull();
    expect(normalizeEntryPath('with\0nul')).toBeNull();
  });
});

describe('httpIndex', () => {
  it('writes files as sizes and directories as objects, sorted', () => {
    const children = new Map<string, number | true>([
      ['b.txt', 12],
      ['sub', true],
      ['a.bin', 1],
    ]);
    expect(JSON.stringify(httpIndex(children))).toBe('{"a.bin":1,"b.txt":12,"sub":{}}');
  });
});

describe('scummvmBuilder.build', () => {
  it('unpacks the subdirectory of the archive and writes an index.json per directory', async () => {
    await staged('putt-putt-moon', 'PUTTMOON.zip', retailZip());
    const built = await scummvmBuilder.build('putt-putt-moon', recipe({ sources: [
      { identifier: 'PUTTMOON-DOS', name: 'PUTTMOON.zip', size: 100, role: 'game' },
    ] }));

    const root = `games/putt-putt-moon/${GAME_DIR}`;
    expect(built.launch).toMatchObject({
      gameDir: root,
      target: 'puttmoon',
      engine: 'scumm',
      platform: 'dos',
      language: 'en',
    });
    expect(built.sizeBytes).toBeGreaterThan(MOON.length * 2 + TLK.length * 2 + README.length);

    // The launcher BAT lives outside the data folder, so it is not part of the game.
    expect(await exists(`${root}/PUTTMOON.BAT`)).toBe(false);

    const index = await readJson<Record<string, number | Record<string, never>>>(`${root}/index.json`);
    expect(index).toEqual({
      'PUTTMOON.HE0': MOON.length,
      'PUTTMOON.HE1': TLK.length,
      'PUTTMOON.INI': README.length,
      'PUTTMOON.TLK': TLK.length,
      'PUTTMOON': {}, // the nested folder, listed as a directory
    });

    const nested = await readJson<Record<string, number>>(`${root}/PUTTMOON/index.json`);
    expect(nested).toEqual({ 'NESTED.DAT': MOON.length });

    const he1 = await opfs.readFile(`${root}/PUTTMOON.HE1`);
    expect(Array.from(new Uint8Array(await he1.arrayBuffer()))).toEqual(Array.from(TLK));
  });

  it('unpacks a flat archive when the recipe names no subdir', async () => {
    await staged('putt-putt-moon-demo', 'puttmoon-dos-demo-us.zip', demoZip());
    const built = await scummvmBuilder.build(
      'putt-putt-moon-demo',
      recipe({
        id: 'putt-putt-moon-demo',
        build: { target: 'puttmoon' },
        sources: [{ relayPath: '/api/x.zip', name: 'puttmoon-dos-demo-us.zip', size: 10, role: 'game' }],
      }),
    );
    const root = `games/putt-putt-moon-demo/${GAME_DIR}`;
    expect(built.launch['gameDir']).toBe(root);
    const index = await readJson<Record<string, number>>(`${root}/index.json`);
    expect(index).toEqual({
      'moondemo.drv': TLK.length,
      'moondemo.he0': MOON.length,
      'moondemo.he1': TLK.length,
      'readme.txt': README.length,
    });
  });

  it('merges several archives into one game directory', async () => {
    // A recipe's `subdir` applies to every archive it unpacks (floppy and CD of
    // one title keep the same folder layout), which is what this test pins.
    await staged('two', 'floppy.zip', retailZip());
    await staged('two', 'cd.zip', zipSync({ 'PUTTMOON/PUTTMOON.BRS': README_BYTES }));
    await scummvmBuilder.build(
      'two',
      recipe({
        build: { target: 'puttmoon', subdir: 'PUTTMOON', sources: ['floppy.zip', 'cd.zip'] },
        sources: [
          { identifier: 'X', name: 'floppy.zip', size: 10, role: 'game' },
          { identifier: 'X', name: 'cd.zip', size: 10, role: 'game' },
        ],
      }),
    );
    const index = await readJson<Record<string, number | Record<string, never>>>('games/two/bundle/game/index.json');
    expect(index['PUTTMOON.HE0']).toBe(MOON.length);
    expect(index['PUTTMOON.BRS']).toBe(README.length);
    expect(index['moondemo.drv']).toBeUndefined();
  });

  it('skips junk and unsafe entries instead of writing them', async () => {
    await staged('junk', 'data.zip', zipSync({
      'good.dat': MOON_BYTES,
      '../escape.dat': MOON_BYTES,
      './PUTTMOON/../escape2.dat': MOON_BYTES,
      '__MACOSX/._good.dat': MOON_BYTES,
      'dir/.hidden': MOON_BYTES,
    }));
    await scummvmBuilder.build('junk', recipe({
      build: { target: 'puttmoon' },
      sources: [{ identifier: 'X', name: 'data.zip', size: 10, role: 'game' }],
    }));
    const index = await readJson<Record<string, number>>('games/junk/bundle/game/index.json');
    expect(Object.keys(index).sort()).toEqual(['good.dat']);
  });

  it('replaces a bundle that was built before', async () => {
    await opfs.writeFile('games/twice/bundle/game/OLD.DAT', blobOf(MOON));
    await staged('twice', 'data.zip', demoZip());
    await scummvmBuilder.build('twice', recipe({
      build: { target: 'puttmoon' },
      sources: [{ identifier: 'X', name: 'data.zip', size: 10, role: 'game' }],
    }));
    expect(await exists('games/twice/bundle/game/OLD.DAT')).toBe(false);
    expect(await exists('games/twice/bundle/game/moondemo.he0')).toBe(true);
  });

  it('reports progress and finishes at 1', async () => {
    await staged('slow', 'data.zip', demoZip());
    const seen: number[] = [];
    await scummvmBuilder.build(
      'slow',
      recipe({
        build: { target: 'puttmoon' },
        sources: [{ identifier: 'X', name: 'data.zip', size: 10, role: 'game' }],
      }),
      (fraction) => seen.push(fraction),
    );
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[0]).toBeGreaterThan(0);
    expect(seen[seen.length - 1]).toBe(1);
    for (let i = 1; i < seen.length; i += 1) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1] ?? 0);
  });

  it('fails with a parent-readable message when the subdir is not in the archive', async () => {
    await staged('missing', 'data.zip', demoZip());
    await expect(
      scummvmBuilder.build('missing', recipe({
        sources: [{ identifier: 'X', name: 'data.zip', size: 10, role: 'game' }],
      })),
    ).rejects.toThrow(/no files under PUTTMOON\//);
  });

  it('fails when the source file was never downloaded', async () => {
    await expect(
      scummvmBuilder.build('absent', recipe({
        sources: [{ identifier: 'X', name: 'PUTTMOON.zip', size: 10, role: 'game' }],
      })),
    ).rejects.toThrow(/source file PUTTMOON.zip is missing/);
  });

  it('ignores a duplicate that only differs in case', async () => {
    await staged('case', 'data.zip', zipSync({ 'A.dat': MOON_BYTES, 'a.dat': TLK_BYTES }));
    await scummvmBuilder.build('case', recipe({
      build: { target: 'puttmoon' },
      sources: [{ identifier: 'X', name: 'data.zip', size: 10, role: 'game' }],
    }));
    const index = await readJson<Record<string, number>>('games/case/bundle/game/index.json');
    expect(index).toEqual({ 'A.dat': MOON.length });
  });
});

describe('save generation', () => {
  it('round-trips the files of one save through the archive', async () => {
    const files = [
      { name: 'PUTTMOON.S01', bytes: ab(MONON()) },
      { name: 'PUTTMOON.S02', bytes: ab([9, 9]) },
    ];
    const blob = packScummvmSaves('puttmoon', files);
    const restored = unpackScummvmSaves(await blob.arrayBuffer());
    expect(restored.target).toBe('puttmoon');
    expect(restored.files.map((file) => file.name)).toEqual(['PUTTMOON.S01', 'PUTTMOON.S02']);
    expect(Array.from(new Uint8Array(restored.files[0]!.bytes))).toEqual(Array.from(MONON()));
  });

  it('starts with the magic and a JSON manifest, like saves.ts does', async () => {
    const blob = packScummvmSaves('puttmoon', [{ name: 'PUTTMOON.S01', bytes: ab(MOON) }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe(SAVE_ARCHIVE_MAGIC);
    const manifestLength = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength).getUint32(4, false);
    const manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + manifestLength)));
    expect(manifest).toMatchObject({ format: 1, runtime: 'scummvm', target: 'puttmoon' });
    expect(manifest.files[0]).toMatchObject({ name: 'PUTTMOON.S01', size: MOON.length, offset: 0 });
  });

  it('refuses another runtime archive and drops path tricks from a save', async () => {
    const wrongMagic = new Uint8Array(new TextEncoder().encode('RLS1\0\0\0\x10manifest-junk'));
    expect(() => unpackScummvmSaves(wrongMagic.buffer as ArrayBuffer)).toThrow(/not a ScummVM save archive/);
    expect(() => unpackScummvmSaves(new TextEncoder().encode('short').buffer)).toThrow(/too small/);
    const blob = packScummvmSaves('puttmoon', [
      { name: '../../etc/passwd', bytes: ab(MOON) },
      { name: 'PUTTMOON.S01', bytes: ab(MOON) },
    ]);
    const restored = unpackScummvmSaves(await blob.arrayBuffer());
    expect(restored.files.map((file) => file.name)).toEqual(['passwd', 'PUTTMOON.S01']);
  });

  function MONON(): Uint8Array {
    return u8([1, 2, 3, 4, 5, 6, 7, 8]);
  }
});

describe('scummvmLaunchOf', () => {
  it('reads what the builder wrote', () => {
    // '--theme=modern' is what the *builder* records (its own check only
    // rejects spaced/empty tokens); the runtime-side allow-list (SEC-HOST-
    // QUERY follow-up) then drops it from the launch, as tested in
    // tests/unit/scummvm-hardening.test.ts. '--mute' is allow-listed, so it
    // travels unchanged.
    expect(
      scummvmLaunchOf({
        gameDir: 'games/putt-putt-moon/bundle/game',
        target: 'puttmoon',
        engine: 'scumm',
        extraArgs: ['--mute', '--theme=modern'],
      }),
    ).toEqual({
      gameDir: 'games/putt-putt-moon/bundle/game',
      target: 'puttmoon',
      engine: 'scumm',
      platform: 'dos',
      language: 'en',
      extraArgs: ['--mute'],
    });
  });

  it('is null for a js-dos game and for anything unsafe', () => {
    expect(scummvmLaunchOf({ bundleUrl: '/opfs/games/x/bundle/game.jsdos' })).toBeNull();
    expect(scummvmLaunchOf({ gameDir: 'games/x/bundle/game', target: '../etc' })).toBeNull();
    expect(scummvmLaunchOf({ gameDir: 'games/../x/bundle/game', target: 'x' })).toBeNull();
  });
});
