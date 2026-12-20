/**
 * The recipe the Try-it form builds (src/catalog/tryIt.ts), for each template. Every recipe is
 * pushed through the *real* builder parser (`parseJsdosBuild`) and the real `[autoexec]` writer
 * (`autoexecLines`) — the claim being tested is not "the object has the right shape" but "the
 * DOSBox commands that come out of it are the ones we want", which is the only claim a
 * not-tested-yet install can honestly make before anyone plays it.
 */
import { describe, expect, it } from 'vitest';
import { parseJsdosBuild, autoexecLines } from '../../src/runtime/jsdos-builder';
import type { ArchiveItemMetadata } from '../../src/lib/archive';
import { WIN98_FIRST_BOOT, WIN98_OS_ENTRY, WIN98_OS_FILE, WIN98_OS_SOURCE, type Win95PrepareStep } from '../../src/catalog/win95Steps';
import {
  buildTryItRecipe,
  fetchWin31GuestSource,
  imageAlias,
  isoLabel,
  normalizeProgram,
  sourceFromFile,
  templateOfferable,
  TryItError,
  WIN31_OS_FILE,
  WIN31_OS_ITEM,
} from '../../src/catalog/tryIt';

const GUEST = {
  identifier: WIN31_OS_ITEM,
  name: WIN31_OS_FILE,
  size: 2799978,
  sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
  md5: '1a975bce9d353fc9456fb3312061cd90',
  role: 'os' as const,
};

function meta(files: ArchiveItemMetadata['files'], metadata: ArchiveItemMetadata['metadata'] = {}): ArchiveItemMetadata {
  return {
    identifier: metadata.title === undefined ? 'item' : 'item',
    files,
    metadata: { title: 'Some Game (1993)', ...metadata },
    empty: files.length === 0,
    accessRestricted: false,
  };
}

const lines = (recipe: ReturnType<typeof buildTryItRecipe>): string[] => autoexecLines(parseJsdosBuild(recipe.build));

describe('buildTryItRecipe: DOS game', () => {
  // Real item/file: https://archive.org/metadata/msdos_Richard_Scarrys_Busytown_1993
  const busytown = meta(
    [
      { name: 'Richard_Scarrys_Busytown_1993.zip', size: 371_415_443, md5: '0b4b', sha1: '2a3b' },
      { name: '__ia_thumb.jpg', size: 34_000 },
    ],
    { title: "Richard Scarry's Busytown (1993)", emulator: 'dosbox', emulator_start: 'Busytown/IAFIX.BAT' },
  );

  it('mounts the zip as C: and starts the program the parent picked', () => {
    const recipe = buildTryItRecipe({
      identifier: 'msdos_Richard_Scarrys_Busytown_1993',
      meta: busytown,
      fileName: 'Richard_Scarrys_Busytown_1993.zip',
      template: 'dos',
      program: 'Busytown/IAFIX.BAT',
    });
    expect(recipe.id).toBe('ia-msdos-richard-scarrys-busytown-1993');
    expect(recipe.platform).toBe('DOS');
    expect(recipe.runtime).toBe('jsdos');
    expect(recipe.title).toBe("Richard Scarry's Busytown");
    expect(recipe.year).toBe(1993);
    expect(recipe.coverFrom).toBe('msdos_Richard_Scarrys_Busytown_1993');
    expect(recipe.compat).toEqual({ level: 'C1', saves: 'unknown', summary: 'Not tested yet' });
    expect(recipe.sources).toEqual([
      {
        identifier: 'msdos_Richard_Scarrys_Busytown_1993',
        name: 'Richard_Scarrys_Busytown_1993.zip',
        size: 371_415_443,
        sha1: '2a3b',
        md5: '0b4b',
        role: 'game',
      },
    ]);
    expect(lines(recipe)).toEqual(['echo off', 'mount c c', 'c:', 'cd Busytown', 'IAFIX.BAT', 'exit']);
  });

  it('takes a backslash path and a stray drive letter without complaining twice', () => {
    const recipe = buildTryItRecipe({
      identifier: 'item',
      meta: busytown,
      fileName: 'Richard_Scarrys_Busytown_1993.zip',
      template: 'dos',
      program: 'C:\\Busytown\\GAME.EXE',
    });
    expect(recipe.build['start']).toBe('Busytown/GAME.EXE');
  });

  it('refuses a disc image under the DOS-game template', () => {
    expect(() =>
      buildTryItRecipe({
        identifier: 'item',
        meta: meta([{ name: 'disc.iso', size: 650_000_000, md5: 'aa' }]),
        fileName: 'disc.iso',
        template: 'dos',
        program: 'SETUP.EXE',
      }),
    ).toThrowError(/not a DOS hard-disk game/i);
  });
});

describe('buildTryItRecipe: DOS CD-ROM', () => {
  // Real shape: https://archive.org/metadata/TheMagicSchoolBusExploresTheOcean (spaced .iso name)
  const disc = meta([{ name: 'The Magic School Bus Explores the Ocean.iso', size: 270_077_952, md5: 'b9be', sha1: '4335' }]);

  it('imgmounts the image on D: and names D: in the start line', () => {
    const recipe = buildTryItRecipe({
      identifier: 'TheMagicSchoolBusExploresTheOcean',
      meta: disc,
      fileName: 'The Magic School Bus Explores the Ocean.iso',
      template: 'dos-cd',
      program: 'SETUP/SETUP.EXE',
    });
    const spec = parseJsdosBuild(recipe.build);
    expect(spec.mounts[0]).toMatchObject({ drive: 'D', source: 'The Magic School Bus Explores the Ocean.iso', as: 'DISC.iso', iso: 'd/DISC.iso' });
    expect(lines(recipe)).toEqual(['echo off', 'imgmount d d/DISC.iso -t cdrom', 'd:', 'cd SETUP', 'SETUP.EXE', 'exit']);
    expect(recipe.sources[0]?.role).toBe('cd');
  });

  it('rebuilds a raw track dump into a clean image the way math-blaster-4-6 does', () => {
    const recipe = buildTryItRecipe({
      identifier: 'math-blaster-ages-4-6',
      meta: meta([{ name: 'Math Blaster - Ages 4-6 (USA).bin', size: 302_963_472, md5: '2ee1', sha1: '25a5' }]),
      fileName: 'Math Blaster - Ages 4-6 (USA).bin',
      template: 'dos-cd',
      program: 'MB46.BAT',
    });
    expect(autoexecLines(parseJsdosBuild(recipe.build))[1]).toBe('imgmount d d/DISC.IMG -t iso');
    expect(imageAlias('x.bin')).toBe('DISC.bin');
  });

  it('points a .cue at its .bin instead of mounting an index sheet', () => {
    expect(() =>
      buildTryItRecipe({
        identifier: 'PuzzleBobble2Win9X',
        meta: meta([{ name: 'puzzle-bobble-2x-win.cue', size: 883, md5: 'aa' }]),
        fileName: 'puzzle-bobble-2x-win.cue',
        template: 'dos-cd',
        program: 'PLAY.EXE',
      }),
    ).toThrowError(/\.bin beside it/i);
  });
});

describe('buildTryItRecipe: Windows 3.1 CD', () => {
  // Real item: https://archive.org/metadata/HUMANBODY_WIN (the curated recipe's own item)
  const humanBody = meta(
    [{ name: 'HUMANBODY.zip', size: 197_822_152, md5: '1a97', sha1: '8233' }],
    { title: 'Magic School Bus Explores the Human Body', emulator: 'dosbox', emulator_start: 'd:\\runapp SETUP.exe', dosbox_drive_d: 'emularity_win31/win31_nonshell.zip' },
  );

  const request = (over: Partial<Parameters<typeof buildTryItRecipe>[0]> = {}): Parameters<typeof buildTryItRecipe>[0] => ({
    identifier: 'HUMANBODY_WIN',
    meta: humanBody,
    fileName: 'HUMANBODY.zip',
    template: 'win31-cd',
    program: 'SETUP.exe',
    setupFirst: true,
    win31Guest: GUEST,
    ...over,
  });

  it('copies the curated shape: C from the guest, the disc as D cdrom, the driver, DOSBox-X', () => {
    const recipe = buildTryItRecipe(request());
    expect(recipe.platform).toBe('Win3.1');
    expect(recipe.compat).toEqual({ level: 'C1', saves: 'unknown', summary: 'Not tested yet' });
    expect(recipe.sources.map((source) => source.role)).toEqual(['cd', 'os', 'extra']);
    expect(recipe.sources[1]).toEqual(GUEST);
    expect(recipe.sources[2]).toMatchObject({ relayPath: '/vendor/doslib/dboxmpi.drv', name: 'dboxmpi.drv', size: 1470 });
    const spec = parseJsdosBuild(recipe.build);
    expect(spec.backend).toBe('dosboxX');
    expect(spec.mouseEmulation).toBe('integration');
    expect(spec.memsize).toBe(16);
    expect(spec.mounts[0]).toMatchObject({ drive: 'C', source: WIN31_OS_FILE });
    expect(spec.mounts[1]).toMatchObject({ drive: 'D', source: 'HUMANBODY.zip', type: 'cdrom', label: 'HUMANBODY' });
    // Uppercase c/WINDOWS/ is the contract ADR 0020 §2 measured.
    expect(spec.files).toEqual([{ source: 'dboxmpi.drv', path: 'c/WINDOWS/DBOXMPI.DRV' }]);
    expect(spec.writes?.[0]?.path).toBe('c/W31APP.BAT');
    expect(spec.patches?.[0]).toMatchObject({ path: 'c/INIBACK/SYSTEM.INI' });
    expect(lines(recipe)).toEqual([
      'echo off',
      'mount c c',
      'mount d d -t cdrom -label HUMANBODY',
      'imgmount r -t ram -size 16384',
      'c:\\w31app d:\\setup',
      'exit',
    ]);
  });

  it('starts the program the parent typed once SETUP has run', () => {
    const recipe = buildTryItRecipe(request({ setupFirst: false, program: 'msbhuman.exe' }));
    expect(autoexecLines(parseJsdosBuild(recipe.build))).toContain('c:\\w31app d:\\msbhuman.exe');
  });

  it('imgmounts an ISO disc on D: with its own label, not a folder one', () => {
    const recipe = buildTryItRecipe(
      request({
        meta: meta([{ name: 'DKMMTUHB.ISO', size: 283_084_800, sha1: '1467' }]),
        fileName: 'DKMMTUHB.ISO',
      }),
    );
    const second = autoexecLines(parseJsdosBuild(recipe.build))[2];
    expect(second).toBe('imgmount d d/DISC.iso -t cdrom');
    expect(recipe.build['files']).toBeDefined();
  });

  it('refuses to build the Windows half without the guest manifest entry', () => {
    expect(() => buildTryItRecipe(request({ win31Guest: undefined }))).toThrowError(/Windows 3\.1 guest/i);
  });

  it('fetches the guest entry from emularity_win31 and demands its digest', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          identifier: WIN31_OS_ITEM,
          files: [{ name: WIN31_OS_FILE, size: 2799978, md5: '1a975bce9d353fc9456fb3312061cd90' }],
          metadata: { title: 'Windows 3.1' },
        }),
        { headers: { 'content-type': 'application/json' } },
      )) as unknown as typeof fetch;
    await expect(fetchWin31GuestSource({ fetchImpl })).resolves.toEqual({ ...GUEST, sha1: undefined });
    const noDigest = (async () =>
      new Response(JSON.stringify({ identifier: WIN31_OS_ITEM, files: [{ name: WIN31_OS_FILE, size: 1 }], metadata: {} }), {
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;
    await expect(fetchWin31GuestSource({ fetchImpl: noDigest })).rejects.toBeInstanceOf(TryItError);
  });
});

describe('buildTryItRecipe: Windows 98 CD', () => {
  it('builds a Win98 recipe with the Windows 98 guest and its own prepare script', () => {
    const recipe = buildTryItRecipe({
      identifier: 'windows_98_item',
      meta: meta([{ name: 'game.iso', size: 624_304_128, md5: 'aa' }], { title: 'Windows 98 Game (1998)' }),
      fileName: 'game.iso',
      template: 'win98-cd',
      program: 'GAME/GAME.EXE',
      setupFirst: true,
    });

    expect(recipe.platform).toBe('Win98');
    expect(recipe.sources[0]).toEqual(WIN98_OS_SOURCE);
    expect(recipe.edition).toContain('Windows 98 from Archive.org');
    const spec = recipe.build['win98'] as {
      os: string;
      osEntry: string;
      cd: string;
      label: string;
      extraFiles: { path: string; text: string }[];
      prepare: Win95PrepareStep[];
    };
    expect(spec.os).toBe(WIN98_OS_FILE);
    expect(spec.osEntry).toBe(WIN98_OS_ENTRY);
    expect(spec.cd).toBe('game.iso');
    expect(spec.label).toBe('');
    expect(spec.extraFiles[0]?.path).toBe('LRPC/RUN.REG');
    expect(spec.prepare.slice(0, WIN98_FIRST_BOOT.length)).toEqual(WIN98_FIRST_BOOT);
    expect(spec.prepare[spec.prepare.length - 1]).toEqual({ op: 'shutdown' });
    expect(spec.prepare.some((step) => step.op === 'run' && step.text.includes('control desk.cpl'))).toBe(false);
  });
});

describe('helpers', () => {
  it('normalizes what the form can receive', () => {
    expect(normalizeProgram(' d:\\setup ')).toBe('setup');
    expect(normalizeProgram('"GAME/GAME.EXE"')).toBe('GAME/GAME.EXE');
    expect(normalizeProgram('\\\\')).toBe('');
    expect(normalizeProgram('SETUP.BAT')).toBe('SETUP.BAT');
  });

  it('gives an 8.3 alias for every loose image form', () => {
    expect(imageAlias('My Disc.IMG')).toBe('DISC.iso');
    expect(imageAlias('x.bin')).toBe('DISC.bin');
  });

  it('makes an ISO 9660 label the spec allows, or falls back', () => {
    expect(isoLabel('Magic School Bus Explores the Human Body')).toBe('MAGICSCHOOL');
    expect(isoLabel('1234 ABCD EFGH IJKL')).toBe('1234ABCDEFG');
    expect(isoLabel('!!!')).toBe('RETRO DISC');
  });

  it('only accepts a source Archive.org can checksum', () => {
    expect(sourceFromFile('x', { name: 'a.zip', size: 10 }, 'game')).toBeNull();
    expect(sourceFromFile('x', { name: 'a.zip', size: 10, md5: 'aa' }, 'game')).toEqual({
      identifier: 'x',
      name: 'a.zip',
      size: 10,
      md5: 'aa',
      role: 'game',
    });
  });

  it('knows which templates the item\'s files support', () => {
    expect(templateOfferable('dos', [{ name: 'a.zip', size: 1000 }])).toBe(true);
    expect(templateOfferable('dos', [{ name: 'a.iso', size: 1000 }])).toBe(false);
    expect(templateOfferable('dos-cd', [{ name: 'a.bin', size: 1000 }])).toBe(true);
    expect(templateOfferable('win31-cd', [{ name: 'a.zip', size: 100 }])).toBe(false);
    expect(templateOfferable('win98-cd', [{ name: 'a.iso', size: 1000 }])).toBe(true);
    expect(templateOfferable('win98-cd', [{ name: 'a.zip', size: 1000 }])).toBe(false);
  });
});
