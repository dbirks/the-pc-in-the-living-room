/**
 * Build an installable recipe for an Archive.org item **this app has not tested** — the
 * "Try it" path (docs/adr/0031-try-any-item.md).
 *
 * The output is an ordinary C1 `Recipe` and goes through the ordinary installer, the ordinary
 * bundle and the ordinary shelf: one code path, one set of failure modes, and `compat` says
 * `C1 / saves: 'unknown' / 'Not tested yet'` so nothing downstream can mistake it for a game we
 * have played. It borrows the *shape* of two things that already work:
 *
 *  - `recipeFromArchiveItem()` (src/catalog/fromArchive.ts) for a DOS game: one C: folder mount
 *    of the item's zip and a `[autoexec]` start line;
 *  - the curated Windows 3.1 CD recipes (`msb-human-body`, `dk-human-body`, `math-blaster-4-6`)
 *    for a Windows 3.1 CD: C: from Archive's `emularity_win31/win31_nonshell.zip`, the disc on
 *    D:, DOSBox-X as the backend, the vendored `dboxmpi.drv` pointing the guest, the paging file
 *    on the RAM drive and `c:\\w31app` as the launcher batch.
 *
 * Microsoft files are never vendored: the OS comes from Archive.org at install time, digest
 * checked, exactly as the curated recipes do it.
 */
import { getItemMetadata } from '../lib/archive';
import type { ArchiveFileEntry, ArchiveItemMetadata } from '../lib/archive';
import { recipeIdForArchiveItem } from './fromArchive';
import { extensionOf, type TryTemplate } from './classify';
import type { Recipe, SourceFile } from './types';
import {
  LRPC_RUN_REG,
  runAtStartupReg,
  WIN98_FIRST_BOOT,
  WIN98_OS_ENTRY,
  WIN98_OS_FILE,
  WIN98_OS_SOURCE,
  WIN95_BASE_FIX_STEPS,
  WIN95_FIRST_BOOT,
  WIN95_OS_ENTRY,
  WIN95_OS_FILE,
  WIN95_OS_SOURCE,
  type Win95PrepareStep,
} from './win95Steps';

/** Archive.org's own Windows 3.1 guest, the same one msb-human-body boots. */
export const WIN31_OS_ITEM = 'emularity_win31';
export const WIN31_OS_FILE = 'win31_nonshell.zip';
/** DOSBox-X's Windows 3.1 mouse driver, vendored under LGPL (ADR 0020). */
export const DRIVER_FILE: SourceFile = {
  relayPath: '/vendor/doslib/dboxmpi.drv',
  name: 'dboxmpi.drv',
  size: 1470,
  sha1: '1500f19f5cbfe15814c3c78c8c9701e78da834e8',
  role: 'extra',
};

export class TryItError extends Error {}

/**
 * The generic Windows 95 install script: the base fixes, the line that starts the chosen
 * program with Windows, and — when asked — the disc's own installer with Enter pressed
 * through its pages (most InstallShield setups take every default that way). A setup that
 * needs more than Enter is exactly what "not tested here" warns about.
 */
export function genericWin95Prepare(runSetup: boolean): Win95PrepareStep[] {
  const steps: Win95PrepareStep[] = [
    ...WIN95_FIRST_BOOT,
    ...WIN95_BASE_FIX_STEPS,
    { op: 'run', text: `regedit /s d:\\${LRPC_RUN_REG.replace('/', '\\')}` },
  ];
  if (runSetup) {
    steps.push({ op: 'run', text: 'd:\\setup.exe' }, { op: 'settle', minMs: 5000, quietMs: 3000, maxMs: 120_000 });
    for (let page = 0; page < 10; page += 1) {
      steps.push({ op: 'keys', keys: ['ENTER'] }, { op: 'settle', minMs: 3000, quietMs: 5000, maxMs: 300_000 });
    }
  }
  steps.push({ op: 'shutdown' });
  return steps;
}

/**
 * The generic Windows 98 install script. The prepared image already has High Color and a
 * working Sound Blaster, so unlike Windows 95 it needs none of the base display/sound fixes.
 */
export function genericWin98Prepare(runSetup: boolean): Win95PrepareStep[] {
  const steps: Win95PrepareStep[] = [
    ...WIN98_FIRST_BOOT,
    { op: 'run', text: `regedit /s d:\\${LRPC_RUN_REG.replace('/', '\\')}` },
  ];
  if (runSetup) {
    steps.push({ op: 'run', text: 'd:\\setup.exe' }, { op: 'settle', minMs: 5000, quietMs: 3000, maxMs: 120_000 });
    for (let page = 0; page < 10; page += 1) {
      steps.push({ op: 'keys', keys: ['ENTER'] }, { op: 'settle', minMs: 3000, quietMs: 5000, maxMs: 300_000 });
    }
  }
  steps.push({ op: 'shutdown' });
  return steps;
}

/** `true` when the item publishes a file the given template can be built from. */
export function templateOfferable(template: TryTemplate, files: ArchiveFileEntry[]): boolean {
  return files.some((file) => {
    if (file.size < 512) return false;
    const ext = extensionOf(file.name);
    if (template === 'dos') return ext === 'zip' || ext === 'exe' || ext === 'com' || ext === 'bat';
    if (template === 'dos-cd') return ext === 'iso' || ext === 'img' || ext === 'bin' || ext === 'cue';
    if (template === 'win95-cd' || template === 'win98-cd') return ext === 'iso' || ext === 'bin';
    return ext === 'zip' || ext === 'iso' || ext === 'img' || ext === 'bin' || ext === 'cue';
  });
}

/**
 * The Windows 3.1 guest's manifest entry, digest and all. Throws rather than building a recipe
 * the installer would reject for want of a hash — the parent sees one honest sentence.
 */
export async function fetchWin31GuestSource(
  init: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
): Promise<SourceFile> {
  let meta: ArchiveItemMetadata;
  try {
    meta = await getItemMetadata(WIN31_OS_ITEM, init);
  } catch (error) {
    throw new TryItError(`Couldn't read ${WIN31_OS_ITEM} on Archive.org (${String(error instanceof Error ? error.message : error)}).`);
  }
  const file = meta.files.find((candidate) => candidate.name === WIN31_OS_FILE);
  if (file === undefined) throw new TryItError(`${WIN31_OS_ITEM} no longer publishes ${WIN31_OS_FILE}.`);
  const source = sourceFromFile(WIN31_OS_ITEM, file, 'os');
  if (source === null) throw new TryItError(`Archive.org publishes no checksum for ${WIN31_OS_FILE}, so we won't install it.`);
  return source;
}

/** A recipe source from a manifest entry, or null when IA publishes no digest for it. */
export function sourceFromFile(identifier: string, file: ArchiveFileEntry, role: SourceFile['role']): SourceFile | null {
  const hasMd5 = typeof file.md5 === 'string' && file.md5 !== '';
  const hasSha1 = typeof file.sha1 === 'string' && file.sha1 !== '';
  if (!hasMd5 && !hasSha1) return null;
  return {
    identifier,
    name: file.name,
    size: file.size,
    ...(hasSha1 ? { sha1: file.sha1 } : {}),
    ...(hasMd5 ? { md5: file.md5 } : {}),
    role,
  };
}

/**
 * An 8.3-ish name for a loose disc image, so the generated `imgmount` argument needs no
 * quoting: `Math Blaster - Ages 4-6 (USA).bin` → `GAME.BIN` (the curated recipes do the same
 * by hand, `as: 'MSEO.IMG'`).
 */
export function imageAlias(name: string): string {
  const ext = extensionOf(name);
  const tail = ext === 'bin' ? 'bin' : ext === 'cue' ? 'cue' : 'iso';
  return `DISC.${tail}`;
}

/** `d:\setup`, `SETUP.EXE`, `d/SETUP/SETUP.EXE` → the path inside the guest, `/`-separated. */
export function normalizeProgram(raw: string): string {
  let text = raw.trim().replace(/^["']+|["']+$/g, '');
  text = text.replace(/^[A-Za-z]:[\\/]?/, '');
  text = text.replace(/\\/g, '/').replace(/^\/+/, '');
  return text;
}

/** Backslash form for `[autoexec]` / batch lines. */
function dosPath(program: string): string {
  return normalizeProgram(program).replace(/\//g, '\\');
}

export interface TryItRequest {
  identifier: string;
  meta: ArchiveItemMetadata;
  /** The published file to install, by exact manifest name. */
  fileName: string;
  template: TryTemplate;
  /** Program to start, relative to the mount (`SETUP.EXE`, `BUSYTOWN/BUSYTOWN.EXE`). */
  program: string;
  /** Windows 3.1 CD only: run `D:\SETUP` on first boot (the installer knows its own game). */
  setupFirst?: boolean;
  /** Shelf title; defaults to the item's own. */
  title?: string;
  year?: number | null;
  /** The Windows 3.1 guest source, from `fetchWin31GuestSource()`. */
  win31Guest?: SourceFile;
}

/** The item's title without its trailing "(1997)". */
function splitTitleYear(raw: string): { title: string; year: number | null } {
  const match = /\s*\((\d{4})\)\s*$/.exec(raw);
  if (match === null) return { title: raw, year: null };
  return { title: raw.slice(0, match.index).trim(), year: Number(match[1]) };
}

/**
 * The recipe the form builds. Throws `TryItError` with a parent-facing sentence for every way
 * the request can be un-buildable; the UI shows that sentence and installs nothing.
 */
export function buildTryItRecipe(request: TryItRequest): Recipe {
  const file = request.meta.files.find((candidate) => candidate.name === request.fileName);
  if (file === undefined) throw new TryItError('That file is not on the item any more — reload and pick again.');
  const program = normalizeProgram(request.program);
  if (program === '') throw new TryItError('Type the program to start, for example SETUP.EXE.');
  const role: SourceFile['role'] = request.template === 'dos' ? 'game' : 'cd';
  const gameSource = sourceFromFile(request.identifier, file, role);
  if (gameSource === null) {
    throw new TryItError(`Archive.org publishes no checksum for ${file.name}, so this app will not install it.`);
  }

  const rawTitle =
    request.title ??
    (typeof request.meta.metadata.title === 'string' && request.meta.metadata.title.trim() !== ''
      ? request.meta.metadata.title.trim()
      : request.identifier);
  const { title, year } = splitTitleYear(rawTitle);
  const sources: SourceFile[] = [gameSource];
  const ext = extensionOf(file.name);

  let build: Record<string, unknown>;
  let platform: Recipe['platform'];
  let edition: string;

  if (request.template === 'dos') {
    if (ext !== 'zip' && ext !== 'exe' && ext !== 'com' && ext !== 'bat') {
      throw new TryItError(`A ${ext.toUpperCase() || 'loose'} file is not a DOS hard-disk game — choose the DOS CD-ROM template for it.`);
    }
    platform = 'DOS';
    build = { mounts: [{ drive: 'C', source: file.name }], start: program };
    edition = `${rawTitle} — DOS, tried automatically, not tested here (Archive.org ${request.identifier})`;
  } else if (request.template === 'dos-cd') {
    if (ext === 'cue') {
      throw new TryItError('A .cue sheet is only an index: pick the .bin beside it.');
    }
    if (ext !== 'iso' && ext !== 'img' && ext !== 'bin') {
      throw new TryItError(`${file.name} is not a CD image — choose the DOS game template for a .zip.`);
    }
    const alias = imageAlias(file.name);
    platform = 'DOS';
    build = {
      mounts: [
        ext === 'bin'
          ? { drive: 'D', source: file.name, isoFrom: 'd' }
          : { drive: 'D', source: file.name, as: alias, iso: `d/${alias}` },
      ],
      // The disc is D:, so the start line names it: `[autoexec]` then reads
      // `d:` · `cd <folder>` · <program> (startLines() in src/runtime/jsdos-builder.ts).
      start: `d:/${program}`,
    };
    edition = `${rawTitle} — DOS CD-ROM, tried automatically, not tested here (Archive.org ${request.identifier})`;
  } else if (request.template === 'win98-cd') {
    if (ext !== 'iso' && ext !== 'bin') throw new TryItError('The Windows 98 route reads an .iso or .bin disc image; this item\'s file is not one.');
    sources.unshift(WIN98_OS_SOURCE);
    platform = 'Win98';
    // `MAHB.EXE`, `DKCODE\MAHB.EXE` and `d:\dkcode\mahb.exe` all mean the disc; a C: path stays C:.
    const start = /^[A-Za-z]:/.test(request.program.trim())
      ? request.program.trim().replace(/\//g, '\\')
      : `D:\\${dosPath(program)}`;
    build = {
      win98: {
        os: WIN98_OS_FILE,
        osEntry: WIN98_OS_ENTRY,
        cd: file.name,
        // '' = the disc's own volume label, read from the ISO at build time.
        label: '',
        extraFiles: [{ path: LRPC_RUN_REG, text: runAtStartupReg(start) }],
        prepare: genericWin98Prepare(request.setupFirst !== false),
      },
    };
    edition = `${rawTitle} — Windows 98 from Archive.org, tried automatically, not tested here (Archive.org ${request.identifier})`;
  } else if (request.template === 'win95-cd') {
    if (ext !== 'iso' && ext !== 'bin') throw new TryItError('The Windows 95 route reads an .iso or .bin disc image; this item\'s file is not one.');
    sources.unshift(WIN95_OS_SOURCE);
    platform = 'Win95';
    // `MAHB.EXE`, `DKCODE\MAHB.EXE` and `d:\dkcode\mahb.exe` all mean the disc; a C: path stays C:.
    const start = /^[A-Za-z]:/.test(request.program.trim())
      ? request.program.trim().replace(/\//g, '\\')
      : `D:\\${dosPath(program)}`;
    build = {
      win95: {
        os: WIN95_OS_FILE,
        osEntry: WIN95_OS_ENTRY,
        cd: file.name,
        // '' = the disc's own volume label, read from the ISO at build time.
        label: '',
        extraFiles: [{ path: LRPC_RUN_REG, text: runAtStartupReg(start) }],
        prepare: genericWin95Prepare(request.setupFirst !== false),
      },
    };
    edition = `${rawTitle} — Windows 95 from Archive.org, tried automatically, not tested here (Archive.org ${request.identifier})`;
  } else {
    const guest = request.win31Guest;
    if (guest === undefined) throw new TryItError('The Windows 3.1 guest could not be loaded from Archive.org.');
    if (ext === 'cue') throw new TryItError('A .cue sheet is only an index: pick the .bin beside it.');
    const alias = ext === 'zip' ? null : imageAlias(file.name);
    sources.push(guest, DRIVER_FILE);
    platform = 'Win3.1';
    // First boot runs the disc's own installer, which is what a CD shipped one for. After that
    // the parent tells us the program; a bare name is read off the disc (the batch puts D: on
    // the PATH, and `WIN d:\X.EXE` is what the curated recipes' groups do).
    const chosen = request.setupFirst === false && program !== '' ? program : 'setup';
    const startPath = /^[A-Za-z]:/.test(chosen) ? dosPath(chosen) : `d:\\${dosPath(chosen)}`;
    build = {
      mounts: [
        { drive: 'C', source: guest.name },
        ext === 'zip'
          // The disc's own file stem is the closest thing to its volume label we have
          // (`HUMANBODY.zip` → `HUMANBODY`); a media check may still refuse it, which is
          // exactly the kind of thing "not tested here" covers.
          ? { drive: 'D', source: file.name, type: 'cdrom', label: isoLabel(file.name.replace(/\.[^.]+$/, '')) }
          : {
              drive: 'D',
              source: file.name,
              ...(alias !== null ? { as: alias } : {}),
              ...(ext === 'bin' ? { isoFrom: 'd' } : { iso: `d/${alias}` }),
            },
      ],
      // Uppercase `c/WINDOWS/` is load-bearing, not cosmetics (ADR 0020 §2).
      files: [{ source: DRIVER_FILE.name, path: 'c/WINDOWS/DBOXMPI.DRV' }],
      backend: 'dosboxX',
      memsize: 16,
      writes: [{ path: 'c/W31APP.BAT', text: W31APP_BAT }],
      patches: [
        {
          path: 'c/INIBACK/SYSTEM.INI',
          set: [
            { key: 'mouse.drv', value: DRIVER_FILE.name, section: 'boot' },
            { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
          ],
        },
      ],
      autoexec: ['imgmount r -t ram -size 16384', `c:\\w31app ${startPath}`],
      mouseEmulation: 'integration',
    };
    edition = `${rawTitle} — Windows 3.1 on our guest, tried automatically, not tested here (Archive.org ${request.identifier})`;
  }

  return {
    id: recipeIdForArchiveItem(request.identifier),
    title: title === '' ? request.identifier : title,
    edition,
    year: request.year ?? year,
    platform,
    runtime: 'jsdos',
    sources,
    build,
    coverFrom: request.identifier,
    compat: { level: 'C1', saves: 'unknown', summary: 'Not tested yet' },
  };
}

/** The launcher batch every curated Windows 3.1 recipe uses, in its plain form. */
export const W31APP_BAT =
  '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n';

/** A CD-ROM label from the title: ISO 9660 allows 11 d-characters (`MSBHUMAN`). */
export function isoLabel(title: string): string {
  const cleaned = title
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '')
    .slice(0, 11);
  return /^[A-Z0-9]/.test(cleaned) ? cleaned : 'RETRO DISC';
}
