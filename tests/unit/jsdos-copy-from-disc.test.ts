import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { __resetMemoryOpfs, __setOpfsBackend, readFile, writeFile } from '../../src/lib/opfs';
import { jsdosBuilder, parseJsdosBuild } from '../../src/runtime/jsdos-builder';
import { SECTOR, writeIso9660, type IsoFileInput } from '../../src/runtime/iso9660';
import type { Recipe } from '../../src/catalog/types';

beforeAll(() => {
  __setOpfsBackend('memory');
});

beforeEach(() => {
  __resetMemoryOpfs();
});

const WIN_ZIP = zipSync({ 'RUN.BAT': strToU8('@echo off\r\n') });

function input(path: string, bytes: Uint8Array): IsoFileInput {
  return {
    path,
    size: bytes.length,
    open: async function* () {
      yield bytes;
    },
  };
}

function blob(bytes: Uint8Array): Blob {
  return new Blob([bytes.slice().buffer as ArrayBuffer]);
}

async function stage(gameId: string, discName: string, disc: Uint8Array): Promise<void> {
  await writeFile(`games/${gameId}/src/win.zip`, blob(WIN_ZIP));
  await writeFile(`games/${gameId}/src/${discName}`, blob(disc));
}

function recipeFor(gameId: string, discName: string, discSize: number, from = 'MATH1/'): Recipe {
  return {
    id: gameId,
    title: 'Copy test',
    edition: 'synthetic',
    year: 2001,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      { name: 'win.zip', size: WIN_ZIP.length, role: 'os' },
      { name: discName, size: discSize, role: 'cd' },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'win.zip' },
        { drive: 'D', source: discName, isoFrom: 'd' },
      ],
      copyFromDisc: [{ from, to: 'c/MATH1/' }],
      backend: 'dosboxX',
    },
    compat: { level: 'C1', saves: 'none', summary: 'synthetic' },
  };
}

async function fixture(): Promise<{ iso: Uint8Array; first: Uint8Array; second: Uint8Array; large: Uint8Array }> {
  const first = new Uint8Array([0, 1, 2, 3, 4, 127, 128, 254, 255, 42]);
  const second = strToU8('second payload\x00with a null');
  const large = new Uint8Array(150_000);
  for (let index = 0; index < large.length; index += 1) large[index] = (index * 31 + 7) & 0xff;
  const files = [
    input('SETUP.EXE', strToU8('setup')),
    input('MATH1/FIRST.BIN', first),
    input('MATH1/SECOND.DAT', second),
    input('MATH1/LARGE.BIN', large),
    input('MATH1/NESTED/IGNORED.TXT', strToU8('not a direct child')),
  ];
  const chunks: Uint8Array[] = [];
  await writeIso9660({ volumeId: 'COPYTEST', files }, (chunk) => {
    chunks.push(chunk.slice());
  });
  const iso = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    iso.set(chunk, at);
    at += chunk.length;
  }
  return { iso, first, second, large };
}

/** Wrap every logical sector in the MODE2/2352 framing used by MB69.bin. */
function wrapMode2352(image: Uint8Array): Uint8Array {
  const sectors = image.length / SECTOR;
  const out = new Uint8Array(sectors * 2352);
  for (let index = 0; index < sectors; index += 1) {
    const at = index * 2352;
    out[at + 12] = 0x02;
    out.set(image.subarray(index * SECTOR, (index + 1) * SECTOR), at + 24);
  }
  return out;
}

async function checkCopy(gameId: string, mode2: boolean): Promise<void> {
  const { iso, first, second, large } = await fixture();
  const disc = mode2 ? wrapMode2352(iso) : iso;
  const discName = mode2 ? 'disc.bin' : 'disc.iso';
  await stage(gameId, discName, disc);
  const calls: Array<[number, string]> = [];
  const built = await jsdosBuilder.build(
    gameId,
    recipeFor(gameId, discName, disc.length),
    (fraction, label) => calls.push([fraction, label]),
  );
  const bundle = await readFile(`games/${gameId}/bundle/game.jsdos`);
  const bytes = new Uint8Array(await bundle.arrayBuffer());
  const entries = unzipSync(bytes);

  expect(Buffer.compare(Buffer.from(entries['c/MATH1/FIRST.BIN']!), Buffer.from(first))).toBe(0);
  expect(Buffer.compare(Buffer.from(entries['c/MATH1/SECOND.DAT']!), Buffer.from(second))).toBe(0);
  expect(Buffer.compare(Buffer.from(entries['c/MATH1/LARGE.BIN']!), Buffer.from(large))).toBe(0);
  expect(entries['c/MATH1/NESTED/IGNORED.TXT']).toBeUndefined();
  expect(entries['c/MATH1/NESTED/']).toBeUndefined();
  expect(entries['d/DISC.IMG']).toBeDefined();
  expect(built.sizeBytes).toBe(bytes.length);
  expect(calls.at(-1)).toEqual([1, 'ready']);
  expect(calls.some(([, label]) => label === 'copying files from disc')).toBe(true);
  expect(calls.every(([fraction]) => Number.isFinite(fraction) && fraction >= 0 && fraction <= 1)).toBe(true);
  expect(calls.every(([fraction], index) => index === 0 || fraction >= calls[index - 1]![0])).toBe(true);
}

describe('jsdos build.copyFromDisc', () => {
  it('copies direct children byte-for-byte from a plain 2048-byte ISO', async () => {
    await checkCopy('copy-plain', false);
  });

  it('reads the same files from a MODE2/2352 raw track', async () => {
    await checkCopy('copy-mode2', true);
  });

  it('fails clearly when the source directory is missing', async () => {
    const { iso } = await fixture();
    await stage('copy-missing', 'disc.iso', iso);
    await expect(
      jsdosBuilder.build('copy-missing', recipeFor('copy-missing', 'disc.iso', iso.length, 'MISSING/')),
    ).rejects.toThrow(/build\.copyFromDisc\[0\].*MISSING.*not found/);
  });

  it('rejects unsafe source and destination paths while parsing', () => {
    const mounts = [{ drive: 'D', source: 'disc.iso', isoFrom: 'd' }];
    expect(() => parseJsdosBuild({
      mounts,
      copyFromDisc: [{ from: '../MATH1', to: 'c/MATH1' }],
    })).toThrow(/copyFromDisc\[0\]\.from/);
    expect(() => parseJsdosBuild({
      mounts,
      copyFromDisc: [{ from: 'MATH1', to: 'MATH1' }],
    })).toThrow(/copyFromDisc\[0\]\.to/);
  });
});
