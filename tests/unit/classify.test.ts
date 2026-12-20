/**
 * The classifier (src/catalog/classify.ts). Every fixture here is real Archive.org metadata
 * fetched 2026-12-10 with UA `retro-learning-research/0.1` from
 * https://archive.org/metadata/<identifier> (trimmed to the fields the classifier reads and the
 * files it looks at); the peek results are what src/catalog/peek.ts actually returned for those
 * same files over Range requests, hand-recorded here so the test is about the decision.
 *
 * The point of the file: a parent must always learn *why*, and the year alone must never decide.
 */
import { describe, expect, it } from 'vitest';
import type { ArchiveItemMetadata } from '../../src/lib/archive';
import { classifyHit, classifyItem, gameFileCandidates, KIND_TEXT } from '../../src/catalog/classify';
import type { ItemPeek } from '../../src/catalog/peek';
import type { Recipe } from '../../src/catalog/types';

function meta(overrides: Partial<ArchiveItemMetadata> & { metadata?: ArchiveItemMetadata['metadata'] } = {}): ArchiveItemMetadata {
  return {
    identifier: overrides.identifier ?? 'fixture',
    files: overrides.files ?? [],
    metadata: overrides.metadata ?? {},
    empty: overrides.empty ?? (overrides.files ?? []).length === 0,
    accessRestricted: overrides.accessRestricted ?? false,
  };
}

const CURATED: Recipe = {
  id: 'msb-human-body',
  title: 'Magic School Bus: Human Body',
  edition: 'Scholastic 1994, Windows 3.1 CD',
  year: 1994,
  platform: 'Win3.1',
  runtime: 'jsdos',
  sources: [{ identifier: 'HUMANBODY_WIN', name: 'HUMANBODY.zip', size: 197822152, sha1: 'x', role: 'cd' }],
  build: { mounts: [{ drive: 'C', source: 'win31_nonshell.zip' }] },
  coverFrom: 'HUMANBODY_WIN',
  compat: { level: 'C5', saves: 'snapshot', summary: 'Plays.' },
};

/** Peek as measured against `DKMMMAHB.iso` (12 requests, ~30 kB, no download). */
const DK_PEEK: ItemPeek = {
  ok: true,
  file: 'DKMMMAHB.iso',
  kind: 'iso',
  volumeId: 'DKMMMAHB',
  members: [
    'AUTORUN.EXE',
    'AUTORUN.INF',
    'DKCODE/',
    'DKCODE/DIRECTX/',
    'DKCODE/DIRECTX/DXSETUP.EXE',
    'DKCODE/MAHB.EXE',
    'DKSETUP/',
    'DKSETUP/_INST32I.EX_',
    'DKSETUP/SETUP2.EXE',
    'SETUP.EXE',
  ],
  exes: [
    { path: 'AUTORUN.EXE', size: 21504, kind: 'win32', subsystemVersion: 4, machine: 0x14c },
    { path: 'SETUP.EXE', size: 14968, kind: 'win16' },
    { path: 'DKCODE/MAHB.EXE', size: 2382848, kind: 'win32', subsystemVersion: 4, machine: 0x14c },
    { path: 'DKCODE/DIRECTX/DXSETUP.EXE', size: 37888, kind: 'win32', subsystemVersion: 4, machine: 0x14c },
  ],
  requests: 12,
  bytes: 30_720,
};

/** `msdos_Tonic_Carnival`-style zip listing: names, no executable-format information. */
const ZIP_PEEK: ItemPeek = {
  ok: true,
  file: 'game.zip',
  kind: 'zip',
  members: ['GAME/GAME.EXE', 'GAME/SETUP.BAT', 'GAME/DATA/A.DAT'],
  exes: [],
  requests: 1,
  bytes: 4096,
};

describe('classifyItem: the dead ends say what they are', () => {
  it('reports Archive.org access restriction first of all', () => {
    // Real: https://archive.org/metadata/psx_ananjari (access-restricted-item: true, emulator psx)
    const klass = classifyItem({
      identifier: 'psx_ananjari',
      meta: meta({
        identifier: 'psx_ananjari',
        files: [{ name: 'playstationdisc.chd', size: 200597473 }, { name: '__ia_thumb.jpg', size: 17405 }],
        metadata: { title: 'A Nanjarin (Jpn)', emulator: 'psx', mediatype: 'software' },
        accessRestricted: true,
      }),
    });
    expect(klass.kind).toBe('restricted');
    expect(klass.label).toBe('Access-restricted on Archive.org');
    expect(klass.evidence.join(' ')).toMatch(/access-restricted/i);
    expect(klass.templates).toEqual([]);
  });

  it('says "no game files" for an item that is only cover art', () => {
    // Real shape: https://archive.org/metadata/myst_20210621 minus its archives.
    const klass = classifyItem({
      identifier: 'myst_20210621',
      meta: meta({
        identifier: 'myst_20210621',
        files: [{ name: 'Myst.jpg', size: 124422 }, { name: '__ia_thumb.jpg', size: 19824 }],
        metadata: { title: 'Myst (For Macintosh)' },
      }),
    });
    expect(klass.kind).toBe('no-files');
    expect(klass.evidence.join(' ')).toMatch(/none of them a game archive/i);
  });

  it('calls a withdrawn / metadata-only item "no game files found"', () => {
    const klass = classifyItem({ identifier: 'gone', meta: meta({ identifier: 'gone', files: [], empty: true }) });
    expect(klass.kind).toBe('no-files');
    expect(klass.label).toBe(KIND_TEXT['no-files'].label);
  });

  it('names the Macintosh files that made it a Mac item', () => {
    // Real: https://archive.org/metadata/myst_20210621 (Myst.sit 392351060, subject mac/macintosh)
    const klass = classifyItem({
      identifier: 'myst_20210621',
      meta: meta({
        identifier: 'myst_20210621',
        files: [
          { name: 'Myst.7z', size: 323768344 },
          { name: 'Myst.sit', size: 392351060 },
          { name: 'Myst.zip', size: 400603212 },
        ],
        metadata: { title: 'Myst (For Macintosh)', subject: ['myst', 'mac', 'macintosh'] },
      }),
    });
    expect(klass.kind).toBe('mac');
    expect(klass.evidence.join(' ')).toMatch(/Macintosh archive files/);
  });

  it('reads the PC side of a disc that says both Windows 95 and Macintosh', () => {
    // Real: https://archive.org/metadata/after-dark-games-1998-berkeley-systems-mac-pc
    const identifier = 'after-dark-games-1998-berkeley-systems-mac-pc';
    const klass = classifyItem({
      identifier,
      meta: meta({
        identifier,
        files: [{ name: 'After Dark Games (1998)(Berkeley Systems)[Mac-PC].iso', size: 320499712 }],
        metadata: {
          title: 'After Dark Games (1998)',
          description: 'CD-ROM collection of desktop games inspired by the After Dark series of screensavers, for Windows 95 and Macintosh.',
        },
      }),
    });
    expect(klass.kind).not.toBe('mac');
    expect(klass.evidence.join(' ')).toMatch(/hybrid disc/);
  });
});

describe('classifyItem: curated items are the only "Tested here"', () => {
  it('quotes the curated recipe rather than a guess', () => {
    // Real: https://archive.org/metadata/HUMANBODY_WIN
    const klass = classifyItem({
      identifier: 'HUMANBODY_WIN',
      curated: CURATED,
      meta: meta({
        identifier: 'HUMANBODY_WIN',
        files: [{ name: 'HUMANBODY.zip', size: 197822152, md5: 'f2', sha1: '82333fa6dcb50bb86582381de57da9417a54e5cd' }],
        metadata: {
          title: 'Magic School Bus Explores the Human Body',
          subject: ['Windows 3.11', 'Magic School Bus'],
          emulator: 'dosbox',
          emulator_ext: 'zip',
          emulator_start: 'd:\\runapp SETUP.exe',
          dosbox_drive_d: 'emularity_win31/win31_nonshell.zip',
        },
      }),
    });
    expect(klass.kind).toBe('curated');
    expect(klass.label).toBe('Tested here');
    expect(klass.templates).toEqual([]); // a tested game needs no form
  });
});

describe('classifyItem: Windows 3.1 CDs get a try', () => {
  const humanBodyWithoutRecipe = meta({
    identifier: 'HUMANBODY_WIN',
    files: [{ name: 'HUMANBODY.zip', size: 197822152, md5: 'f2', sha1: '82333fa6dcb50bb86582381de57da9417a54e5cd' }],
    metadata: {
      title: 'Magic School Bus Explores the Human Body',
      emulator: 'dosbox',
      emulator_ext: 'zip',
      emulator_start: 'd:\\runapp SETUP.exe',
      dosbox_drive_d: 'emularity_win31/win31_nonshell.zip',
    },
  });

  it('believes dosbox_drive_d: emularity_win31 over everything but a PE header', () => {
    const klass = classifyItem({ identifier: 'HUMANBODY_WIN', meta: humanBodyWithoutRecipe });
    expect(klass.kind).toBe('try-win31-cd');
    expect(klass.label).toBe('Windows 3.1 CD — try it');
    expect(klass.evidence.join(' ')).toMatch(/dosbox_drive_d: emularity_win31\/win31_nonshell\.zip/);
    expect(klass.templates).toEqual(['win31-cd', 'dos']);
    expect(klass.defaultFile).toBe('HUMANBODY.zip');
    // Archive's start line names its own launcher batch (`d:\runapp …`), which our guest does
    // not carry, so only the program part survives into the form.
    expect(klass.defaultProgram).toBe('SETUP.exe');
  });

  it('reads a 16-bit NE executable as Windows 3.1 with no metadata help at all', () => {
    const klass = classifyItem({
      identifier: 'some_unlabeled_win3_disc',
      meta: meta({
        identifier: 'some_unlabeled_win3_disc',
        files: [{ name: 'disc.iso', size: 154_871_396, md5: 'aa' }],
        metadata: { title: 'Some Disc (1993)' },
      }),
      peek: { ...DK_PEEK, file: 'disc.iso', exes: [{ path: 'SETUP.EXE', size: 14968, kind: 'win16' }] },
    });
    expect(klass.kind).toBe('try-win31-cd');
    expect(klass.evidence.join(' ')).toMatch(/16-bit Windows program/);
  });
});

describe('classifyItem: DOS gets a try, and only DOS when DOS is what we saw', () => {
  it("takes Archive's dosbox hint as a DOS try-it", () => {
    // Real: https://archive.org/metadata/msdos_Richard_Scarrys_Busytown_1993
    const klass = classifyItem({
      identifier: 'msdos_Richard_Scarrys_Busytown_1993',
      meta: meta({
        identifier: 'msdos_Richard_Scarrys_Busytown_1993',
        files: [
          { name: 'Richard_Scarrys_Busytown_1993.zip', size: 371_415_443, md5: '0b', sha1: '2a' },
          { name: '__ia_thumb.jpg', size: 34_000 },
        ],
        metadata: {
          title: "Richard Scarry's Busytown (1993)",
          emulator: 'DOSBox',
          emulator_ext: 'zip',
          emulator_start: 'Busytown/IAFIX.BAT',
        },
      }),
    });
    expect(klass.kind).toBe('try-dos');
    expect(klass.defaultFile).toBe('Richard_Scarrys_Busytown_1993.zip');
    expect(klass.defaultProgram).toBe('Busytown/IAFIX.BAT');
    expect(klass.templates).toContain('dos');
  });

  it('tries a zip with no hints at all, and says that is what it is doing', () => {
    const klass = classifyItem({
      identifier: 'no_hints_here',
      meta: meta({
        identifier: 'no_hints_here',
        files: [{ name: 'game.zip', size: 4_000_000, md5: 'aa' }],
        metadata: { title: 'Mystery Shareware Pack' },
      }),
      peek: ZIP_PEEK,
    });
    expect(klass.kind).toBe('try-dos');
    expect(klass.evidence.join(' ')).toMatch(/The zip lists 3 file\(s\)/);
    expect(klass.evidence.join(' ')).toMatch(/can be tried as a DOS game/);
  });

  it('will not guess about a bare disc image with nothing readable on it', () => {
    const klass = classifyItem({
      identifier: 'blank_disc',
      meta: meta({
        identifier: 'blank_disc',
        files: [{ name: 'disc.iso', size: 650_000_000, md5: 'aa' }],
        metadata: { title: 'Big Unknown Disc' },
      }),
      peek: { ok: false, file: 'disc.iso', kind: 'none', members: [], exes: [], note: 'not an ISO 9660 disc we can read', requests: 4, bytes: 8192 },
    });
    expect(klass.kind).toBe('unknown');
    expect(klass.label).toBe('Could not tell what it needs');
    expect(klass.templates).toEqual([]);
  });
});

describe('classifyItem: Windows 95 and later is explained, and offered on the Windows 95 route (ADR 0033)', () => {
  it("DK My Amazing Human Body (the parent's item) is PE32 with DirectX on the disc", () => {
    // Real: https://archive.org/metadata/DKMMMAHB — 624 MB ISO, no emulator, no platform field,
    // collection cdromsoftware, year 1997. Decided by DKCODE/MAHB.EXE's PE header + DKCODE/DIRECTX.
    const klass = classifyItem({
      identifier: 'DKMMMAHB',
      meta: meta({
        identifier: 'DKMMMAHB',
        files: [
          { name: 'DKMMMAHB.iso', size: 624304128, md5: '26c3c0b02b9e6dd44ed9cabf99d1c124', source: 'original', format: 'ISO Image' },
          { name: '712QS1YNPCL.jpg', size: 214076 },
          { name: 'DKMMMAHB_archive.torrent', size: 25946 },
          { name: '__ia_thumb.jpg', size: 34222 },
        ],
        metadata: {
          title: 'DK My Amazing Human Body (1997)',
          year: '1997',
          creator: 'DK Multimedia',
          subject: 'Dorling Kindersley',
          collection: ['cdromsoftware', 'cd-roms', 'vintagesoftware'],
          mediatype: 'software',
        },
      }),
      peek: DK_PEEK,
    });
    expect(klass.kind).toBe('try-win95');
    expect(klass.label).toBe('Windows 95 — try it');
    expect(klass.evidence.join(' ')).toMatch(/DKCODE\/MAHB\.EXE/i);
    expect(klass.evidence.join(' ')).toMatch(/32-bit Windows program/);
    expect(klass.evidence.join(' ')).toMatch(/subsystem version 4\.0/);
    expect(klass.promise).toMatch(/docs\/adr\/0033/);
    expect(klass.templates).toEqual(['win95-cd', 'win98-cd']);
    expect(klass.defaultFile).toBe('DKMMMAHB.iso');
  });

  it('still says Windows 95 when the PE header could not be read but DirectX is on the disc', () => {
    const klass = classifyItem({
      identifier: 'DKMMMAHB',
      meta: meta({
        identifier: 'DKMMMAHB',
        files: [{ name: 'DKMMMAHB.iso', size: 624304128, md5: '26c3' }],
        metadata: { title: 'DK My Amazing Human Body (1997)', year: '1997' },
      }),
      peek: { ...DK_PEEK, exes: [{ path: 'SETUP.EXE', size: 14968, kind: 'dos' }] },
    });
    expect(klass.kind).toBe('try-win95');
    expect(klass.evidence.join(' ')).toMatch(/DKCODE\/DIRECTX/i);
  });

  it("Puzzle Bobble 2 (Windows/USA) is believed from its own words", () => {
    // Real: https://archive.org/metadata/PuzzleBobble2Win9X — no emulator, no platform, a cue/bin
    // of a raw MODE1/2352 disc, and a description that says "port … to Windows 9X".
    const klass = classifyItem({
      identifier: 'PuzzleBobble2Win9X',
      meta: meta({
        identifier: 'PuzzleBobble2Win9X',
        files: [
          { name: 'puzzle-bobble-2x-win.cue', size: 883, source: 'original', format: 'Cue Sheet' },
          { name: 'puzzle-bobble-2x-win.bin', size: 417155424, source: 'original', format: 'Unknown' },
          { name: 'puzzbob2-cover1.jpg', size: 187805 },
        ],
        metadata: {
          title: 'Puzzle Bobble 2 (Windows/USA)',
          creator: 'Taito Corporation',
          date: '1996',
          year: undefined,
          subject: ['taito', 'puzzle bobble', 'windows', 'japanese pc games'],
          description:
            '<div>This is a port of Taito\'s Puzzle Bobble 2 to Windows 9X. It was released in Japan in 1996 and in the US through Interplay and CyberFront later that same year.</div>',
          collection: ['clearancebin_unsorted', 'clearancebin'],
          mediatype: 'software',
        },
      }),
    });
    expect(klass.kind).toBe('try-win95');
    expect(klass.templates).toEqual(['win95-cd', 'win98-cd']);
    expect(klass.evidence.join(' ')).toMatch(/Windows 95\/98\/ME\/NT program/);
    // The cue is the same disc as the bin, so it is not offered as a second choice.
    const cueBin = meta({
      identifier: 'x',
      files: [
        { name: 'puzzle-bobble-2x-win.cue', size: 883 },
        { name: 'puzzle-bobble-2x-win.bin', size: 417155424 },
      ],
    });
    // The cue is the same disc as the bin, so it is not a second choice of its own.
    expect(gameFileCandidates(cueBin.files)).toEqual([
      { file: { name: 'puzzle-bobble-2x-win.bin', size: 417155424 }, templates: ['dos-cd', 'win31-cd', 'win95-cd', 'win98-cd'] },
    ]);
  });

  it('opens an explicitly Windows 98 item on the Windows 98 template', () => {
    const klass = classifyItem({
      identifier: 'windows_98_game',
      meta: meta({
        identifier: 'windows_98_game',
        files: [{ name: 'game.iso', size: 624_304_128, md5: 'aa' }],
        metadata: { title: 'A Windows 98 Game (1998)', description: 'For Windows 98' },
      }),
      peek: { ...DK_PEEK, file: 'game.iso' },
    });
    expect(klass.kind).toBe('try-win98');
    expect(klass.label).toBe('Windows 98 — try it');
    expect(klass.templates).toEqual(['win98-cd', 'win95-cd']);
    expect(klass.evidence.filter((line) => line === 'The item mentions Windows 98, so it opens on the Windows 98 template.')).toHaveLength(1);
  });

  it('does not call 1997 a Windows year on its own', () => {
    // A DOS item from the same year as the DK title stays a DOS try.
    const klass = classifyItem({
      identifier: 'dos_in_1997',
      meta: meta({
        identifier: 'dos_in_1997',
        files: [{ name: 'thing.zip', size: 2_000_000, md5: 'aa' }],
        metadata: { title: 'Some DOS Thing (1997)', description: 'Runs under MS-DOS 6.22.' },
      }),
    });
    expect(klass.kind).toBe('try-dos');
    expect(klass.evidence.join(' ')).toMatch(/describes itself as DOS/);
  });
});

describe('classifyHit: what the search index alone allows us to say', () => {
  const hit = (over: Partial<{ identifier: string; title: string; emulator: string }>) => ({
    identifier: over.identifier ?? 'x',
    title: over.title ?? 'X',
    mediatype: 'software',
    downloads: 1,
    itemSize: 1000,
    emulator: over.emulator,
  });

  it("promises a DOS try for Archive's own dosbox hint", () => {
    expect(classifyHit(hit({ emulator: 'dosbox', title: 'Whatever' }))).toMatchObject({ label: 'DOS — try it', tone: 'blue' });
  });
  it('flags Windows 9x wording in the title', () => {
    expect(classifyHit(hit({ title: 'Bryce3D (Windows 95/NT)' }))).toMatchObject({ kind: 'try-win95', tone: 'sand', label: 'Windows 95 — try it' });
  });
  it('flags Windows 98 wording before the general Windows 9x badge', () => {
    expect(classifyHit(hit({ title: 'A game for Windows 98' }))).toMatchObject({
      kind: 'try-win98',
      tone: 'sand',
      label: 'Windows 98 — try it',
    });
  });
  it('otherwise points at the panel that will explain it', () => {
    expect(classifyHit(hit({ title: 'Random Pack' }))).toMatchObject({ kind: 'unknown', label: 'Open to see why' });
  });
});
