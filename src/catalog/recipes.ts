import type { Recipe } from './types';

/** Curated recipes for the target games. Filled in as each is verified (see research/compatibility/). */
export const recipes: Recipe[] = [
  {
    // Our own 584-byte DOS program (fixtures/dos-counter/, 0BSD): the pipeline
    // test, not a game. `e2e/play-dos.spec.ts` installs and plays it.
    id: 'dos-counter',
    title: 'Counter Test',
    edition: 'dos-counter fixture (ours, 0BSD)',
    year: 2026,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      {
        relayPath: '/fixtures/dos-counter.zip',
        name: 'dos-counter.zip',
        size: 704,
        sha1: '7b37158f1b10d09098da2ff64b0a503da5112ff0',
        role: 'game',
      },
    ],
    build: {
      mounts: [{ drive: 'C', source: 'dos-counter.zip' }],
      start: 'COUNTER.COM',
    },
    compat: {
      level: 'C1',
      saves: 'native-fs',
      summary: 'Plays; writes C:\\SAVE.DAT, which survives a restart',
    },
  },
  {
    // The official ScummVM demo of Putt-Putt Goes to the Moon (freely
    // redistributable, 1.2 MB, downloads.scummvm.org through our relay): the CI
    // game for the ScummVM runtime, played end to end by e2e/play-scummvm.spec.ts.
    id: 'putt-putt-moon-demo',
    title: 'Putt-Putt Moon (demo)',
    edition: 'Putt-Putt Goes to the Moon — official DOS demo (Humongous, 1993)',
    year: 1993,
    platform: 'DOS',
    runtime: 'scummvm',
    sources: [
      {
        relayPath: '/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip',
        name: 'puttmoon-dos-demo-us.zip',
        size: 1258407,
        sha1: '0729966518d9efd9d1f479d9e8f703176db080e6',
        role: 'game',
      },
    ],
    build: { target: 'puttmoon' },
    compat: {
      level: 'C1',
      saves: 'none',
      summary: 'Plays; this demo cannot save, so it is only for trying the game',
    },
  },
  {
    // The retail floppy release: PUTTMOON.zip from Archive.org holds exactly the
    // data files ScummVM needs for the DOS game, under PUTTMOON/.
    id: 'putt-putt-moon',
    title: 'Putt-Putt Goes to the Moon',
    edition: 'Putt-Putt Goes to the Moon (DOS, Humongous Entertainment 1993, Archive.org PUTTMOON-DOS)',
    year: 1993,
    platform: 'DOS',
    runtime: 'scummvm',
    sources: [
      {
        identifier: 'PUTTMOON-DOS',
        name: 'PUTTMOON.zip',
        size: 11636885,
        sha1: 'cfa8a37a11e05b15ed495dbe7cb1c17ee59b545b',
        role: 'game',
      },
    ],
    build: { target: 'puttmoon', subdir: 'PUTTMOON' },
    coverFrom: 'PUTTMOON-DOS',
    compat: {
      level: 'C5',
      saves: 'native-fs',
      summary: 'Plays with sound; saves through the game\'s own save screen and keeps them after a restart',
    },
  },
  {
    // Windows 3.1 CD-ROM title (ADR 0002, executed log in research/win31-playtest.md). C: is the disc's data area as the
    // Archive.org `SOLARSYS_WIN` repack (SETUP.EXE at the root, MSBSOLAR/ media),
    // D: is a folder-mounted Windows 3.1 tree (`emularity_win31`), and the
    // `[autoexec]` hands over to that tree's own `RUNAPP.BAT`, which resets the
    // INI files and starts `WIN <app>`. Verified boot + installer in
    // spikes/win31/ (see research/win31-playtest.md); compat level is set from
    // research/compatibility/msb-solar-system.json.
    id: 'msb-solar-system',
    title: 'Magic School Bus: Solar System',
    edition:
      'The Magic School Bus Explores the Solar System (Scholastic / Microsoft Mean Street, 1994) — Windows 3.1 CD-ROM data via Archive.org SOLARSYS_WIN',
    year: 1994,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'SOLARSYS_WIN',
        name: 'SOLARSYS.zip',
        size: 140708650,
        sha1: '6d517524ce73ed52dc4bb07ad92c048107c3f7a4',
        md5: '821ab9e91f4cfac775cdc90468301ede',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'SOLARSYS.zip' },
        { drive: 'D', source: 'win31_nonshell.zip' },
      ],
      backend: 'dosboxX',
      memsize: 16,
      autoexec: [
        'if exist c:\\mskids\\msbsolar\\msbsolar.exe d:\\runapp c:\\mskids\\msbsolar\\msbsolar.exe',
        'if not exist c:\\mskids\\msbsolar\\msbsolar.exe d:\\runapp c:\\setup.exe',
      ],
    },
    coverFrom: 'SOLARSYS_WIN',
    // Observed 2026-12-06 through this app: Windows 3.1 + Kids Setup + a completed install that
    // survives a full browser restart; the game then refuses to run (media drive check) and no
    // pointer input reaches a Windows guest in js-dos 8.5.4. research/win31-playtest.md, C3.
    compat: {
      level: 'C3',
      saves: 'none',
      summary: 'Starts up to the game\'s own error and cannot be clicked yet; not playable today',
    },
  },
  {
    // Same Windows 3.1 shape as msb-solar-system, HUMANBODY_WIN repack.
    id: 'msb-human-body',
    title: 'Magic School Bus: Human Body',
    edition:
      'Magic School Bus Explores the Human Body (Scholastic / Microsoft Mean Street, 1994) — Windows 3.1 CD-ROM data via Archive.org HUMANBODY_WIN',
    year: 1994,
    platform: 'Win3.1',
    runtime: 'jsdos',
    sources: [
      {
        identifier: 'HUMANBODY_WIN',
        name: 'HUMANBODY.zip',
        size: 197822152,
        sha1: '82333fa6dcb50bb86582381de57da9417a54e5cd',
        role: 'cd',
      },
      {
        identifier: 'emularity_win31',
        name: 'win31_nonshell.zip',
        size: 2799978,
        sha1: '28a5a7afeb51f492cb47dd349a49ea8264e13272',
        md5: '1a975bce9d353fc9456fb3312061cd90',
        role: 'os',
      },
    ],
    build: {
      mounts: [
        { drive: 'C', source: 'HUMANBODY.zip' },
        { drive: 'D', source: 'win31_nonshell.zip' },
      ],
      backend: 'dosboxX',
      memsize: 16,
      autoexec: [
        'if exist c:\\mskids\\msbhuman\\msbhuman.exe d:\\runapp c:\\mskids\\msbhuman\\msbhuman.exe',
        'if not exist c:\\mskids\\msbhuman\\msbhuman.exe d:\\runapp c:\\setup.exe',
      ],
    },
    coverFrom: 'HUMANBODY_WIN',
    // Recipe shape is proven on msb-solar-system; this title was deliberately not installed
    // (198 MB) while the pointer-input blocker in research/win31-playtest.md §4a still stands.
    compat: { level: 'C1', saves: 'unknown', summary: 'Not tested yet' },
  },
];

export function getRecipe(id: string): Recipe | undefined {
  return recipes.find((r) => r.id === id);
}
