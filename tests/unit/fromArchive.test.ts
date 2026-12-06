/**
 * recipeFromArchiveItem: Archive's own Emularity hints (emulator /
 * emulator_ext / emulator_start / dosbox_drive_d) mapped onto a jsdos Recipe.
 * Shapes mirror live items measured 2026-12-07 (msdos_Richard_Scarrys_Busytown_1993
 * single mount; dosbox_drive_d items like BLACKHOL_ZIP carry 'item/file').
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchiveItemMetadata } from '../../src/lib/archive';

const getItemMetadata = vi.hoisted(() => vi.fn());
vi.mock('../../src/lib/archive', () => ({ getItemMetadata }));

import { recipeFromArchiveItem } from '../../src/catalog/fromArchive';

function meta(overrides: Partial<ArchiveItemMetadata['metadata']> = {}): ArchiveItemMetadata {
  return {
    identifier: 'msdos_Richard_Scarrys_Busytown_1993',
    files: [
      { name: 'msdos_Richard_Scarrys_Busytown_1993_meta.xml', size: 874 },
      { name: 'Richard_Scarrys_Busytown_1993.zip', size: 1_500_000, md5: 'aabb', sha1: 'ccdd' },
      { name: 'tiny.zip', size: 10 },
    ],
    metadata: {
      title: "Richard Scarry's Busytown (1993)",
      emulator: 'DOSBox', // Archive writes it lower-case; casing must not matter
      emulator_ext: 'zip',
      emulator_start: 'Busytown/IAFIX.BAT',
      ...overrides,
    },
    empty: false,
    accessRestricted: false,
  };
}

beforeEach(() => {
  getItemMetadata.mockReset();
});

describe('recipeFromArchiveItem', () => {
  it('builds a one-mount DOS recipe from Busytown-like metadata', async () => {
    const recipe = await recipeFromArchiveItem('msdos_Richard_Scarrys_Busytown_1993', meta());
    expect(recipe).not.toBeNull();
    expect(recipe?.id).toBe('ia-msdos-richard-scarrys-busytown-1993');
    expect(recipe?.title).toBe("Richard Scarry's Busytown");
    expect(recipe?.year).toBe(1993);
    expect(recipe?.platform).toBe('DOS');
    expect(recipe?.runtime).toBe('jsdos');
    expect(recipe?.coverFrom).toBe('msdos_Richard_Scarrys_Busytown_1993');
    expect(recipe?.compat).toEqual({ level: 'C1', saves: 'unknown', summary: 'Not tested yet' });
    // Largest .zip wins; size/sha1/md5 come straight from the manifest.
    expect(recipe?.sources).toEqual([
      {
        identifier: 'msdos_Richard_Scarrys_Busytown_1993',
        name: 'Richard_Scarrys_Busytown_1993.zip',
        size: 1_500_000,
        sha1: 'ccdd',
        md5: 'aabb',
        role: 'game',
      },
    ]);
    expect(recipe?.build).toEqual({
      mounts: [{ drive: 'C', source: 'Richard_Scarrys_Busytown_1993.zip' }],
      start: 'Busytown/IAFIX.BAT',
    });
    expect(getItemMetadata).not.toHaveBeenCalled();
  });

  it('adds a D: mount from dosbox_drive_d "item/file" (SOLARSYS-like)', async () => {
    getItemMetadata.mockResolvedValueOnce({
      identifier: 'emularity_win31',
      files: [{ name: 'win31_nonshell.zip', size: 2_799_978, md5: 'w2', sha1: 'w1' }],
      metadata: {},
      empty: false,
      accessRestricted: false,
    } satisfies ArchiveItemMetadata);
    const recipe = await recipeFromArchiveItem('SOLARSYS', meta({
      title: 'Solar Systems',
      dosbox_drive_d: 'emularity_win31/win31_nonshell.zip',
    }));
    expect(getItemMetadata).toHaveBeenCalledWith('emularity_win31');
    expect(recipe?.platform).toBe('Win3.1');
    expect(recipe?.year).toBeNull();
    expect(recipe?.sources.map((s) => [s.role, s.identifier, s.size])).toEqual([
      ['game', 'SOLARSYS', 1_500_000],
      ['os', 'emularity_win31', 2_799_978],
    ]);
    expect(recipe?.sources[1]?.sha1).toBe('w1');
    expect(recipe?.id).toBe('ia-solarsys');
    expect(recipe?.build).toEqual({
      mounts: [
        { drive: 'C', source: 'Richard_Scarrys_Busytown_1993.zip' },
        { drive: 'D', source: 'win31_nonshell.zip' },
      ],
      start: 'Busytown/IAFIX.BAT',
    });
  });

  it('returns null without emulator metadata', async () => {
    expect(await recipeFromArchiveItem('SOMEITEM', meta({ emulator: undefined }))).toBeNull();
    expect(await recipeFromArchiveItem('SOMEITEM', meta({ emulator: 'mame' }))).toBeNull();
    expect(await recipeFromArchiveItem('SOMEITEM', meta({ emulator_ext: undefined }))).toBeNull();
  });
});
