/**
 * Turn an Archive.org item that Archive itself emulates (Emularity DOSBox hints)
 * into a jsdos Recipe, so "Search Archive" can install such items without a
 * curated recipe. The hints we read (verified 2026-12-07 against live items,
 * e.g. BLACKHOL_ZIP and msdos_Richard_Scarrys_Busytown_1993, plus the search
 * index for `dosbox_drive_d:[* TO *]`):
 *
 *   metadata.emulator        'dosbox' (any case)
 *   metadata.emulator_ext    extension of the game file, e.g. 'zip' / 'ZIP'
 *   metadata.emulator_start  autoexec line, e.g. 'd:\\runapp BLACKHOL.EXE'
 *   metadata.dosbox_drive_d  '<item>/<file>' Windows install, e.g.
 *                            'emularity_win31/win31_nonshell.zip'
 *
 * The `build` object mirrors that Emularity config (C: = game zip, D: = the
 * Windows files) for the jsdos builder; see docs/ARCHITECTURE.md "Install
 * pipeline". Anything without those hints returns null — the UI then offers
 * no Install button rather than guessing.
 *
 * What this file deliberately does *not* do is CD-ROM. A CD game's disc lives
 * inside the game zip (`Busytown/CD/BUSYTOWN.CUE` + a 440 MB `.BIN`), so the
 * item's file list — which names only the zip — cannot tell us, and `emulator_start`
 * points at Archive's own launcher, which for CD items is a DOSBox `[autoexec]`
 * fragment rather than a runnable batch (running it is the black canvas we
 * measured). The jsdos builder sees the extracted tree and the bytes of that
 * hint, so `resolveBuildSpec()` in src/runtime/jsdos-builder.ts adds the
 * `imgmount` and the real launcher at build time. A recipe straight from here is
 * therefore "one mount, Archive's start string" and is honest about it: the disc
 * handling is the builder's, and `compat` stays C1 "Not tested yet" until a
 * play test says otherwise (research/compatibility/&lt;gameId&gt;.json).
 */
import { getItemMetadata, type ArchiveFileEntry, type ArchiveItemMetadata } from '../lib/archive';
import type { Recipe, SourceFile } from './types';

/** The task calls the parameter type `ItemMetadata`; the shared name is this. */
export type ItemMetadata = ArchiveItemMetadata;

/** Stable recipe/game id for an Archive item (also used by coverFrom lookups). */
export function recipeIdForArchiveItem(identifier: string): string {
  return `ia-${identifier.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

/** First string in an IA metadata field that may be a string or a string array. */
function firstString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/** Lower-case extension of a file name ('' when it has none). */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** Files whose extension matches `ext` case-insensitively, largest first. */
function candidatesByExtension(files: ArchiveFileEntry[], ext: string): ArchiveFileEntry[] {
  return files.filter((file) => extensionOf(file.name) === ext).sort((a, b) => b.size - a.size);
}

/** "Title (1993)" → { title: 'Title', year: 1993 }; anything else keeps its title. */
function splitTitleYear(rawTitle: string): { title: string; year: number | null } {
  const match = /\s*\((\d{4})\)\s*$/.exec(rawTitle);
  if (!match) return { title: rawTitle, year: null };
  return { title: rawTitle.slice(0, match.index).trim(), year: Number(match[1]) };
}

function yearFromMetadata(value: unknown): number | null {
  const raw = firstString(value);
  if (!raw) return null;
  const year = Number(raw);
  return Number.isInteger(year) && year >= 1000 && year <= 2100 ? year : null;
}

/**
 * Build a jsdos Recipe from an item's metadata, or null when the item carries
 * no usable DOSBox emulation hints / the referenced file is not in the manifest.
 * When `dosbox_drive_d` points at *another* item, that item's manifest is
 * fetched for the OS file's size/sha1/md5 (its bytes are downloaded the same
 * relay way as the game file).
 */
export async function recipeFromArchiveItem(
  identifier: string,
  meta: ItemMetadata,
): Promise<Recipe | null> {
  const emulator = firstString(meta.metadata.emulator);
  if (!emulator || emulator.trim().toLowerCase() !== 'dosbox') return null;

  const rawExt = firstString(meta.metadata.emulator_ext);
  if (!rawExt) return null;
  const ext = rawExt.trim().toLowerCase().replace(/^\.+/, '');
  if (ext === '') return null;

  // Archive serves many generated files; "prefer the largest" skips stubs.
  const gameFile = candidatesByExtension(meta.files, ext)[0];
  if (!gameFile || gameFile.size <= 0) return null;
  // SEC-INST-HASH: no digest, no install. IA publishes `md5` for every file it
  // serves (verified 2026-12-07 against live `metadata/PUTTMOON-DOS`,
  // `metadata/BLACKHOL_ZIP` and `metadata/msdos_Richard_Scarrys_Busytown_1993`, where
  // the game zips carry both md5 and sha1), so a manifest entry without either is a
  // manifest we should not be downloading game bytes from.
  if (typeof gameFile.md5 !== 'string' || gameFile.md5 === '') {
    if (typeof gameFile.sha1 !== 'string' || gameFile.sha1 === '') return null;
  }

  const start = firstString(meta.metadata.emulator_start);

  const mounts: Array<{ drive: string; source: string }> = [{ drive: 'C', source: gameFile.name }];
  const sources: SourceFile[] = [
    {
      identifier,
      name: gameFile.name,
      size: gameFile.size,
      sha1: gameFile.sha1,
      md5: gameFile.md5,
      role: 'game',
    },
  ];

  // 'emularity_win31/win31.zip' → second mount D: from that item. A bare file
  // name (seen on a few items) refers to this item's own manifest.
  const driveD = firstString(meta.metadata['dosbox_drive_d'])?.trim();
  if (driveD) {
    const slash = driveD.indexOf('/');
    const toItem = slash === -1 ? identifier : driveD.slice(0, slash);
    const toFile = slash === -1 ? driveD : driveD.slice(slash + 1);
    const osFiles =
      toItem === identifier ? meta.files : (await getItemMetadata(toItem)).files;
    const osFile = osFiles.find((file) => file.name === toFile);
    if (!osFile) return null;
    if (typeof osFile.md5 !== 'string' || osFile.md5 === '') {
      if (typeof osFile.sha1 !== 'string' || osFile.sha1 === '') return null;
    }
    sources.push({
      identifier: toItem,
      name: osFile.name,
      size: osFile.size,
      sha1: osFile.sha1,
      md5: osFile.md5,
      role: 'os',
    });
    mounts.push({ drive: 'D', source: osFile.name });
  }

  const rawTitle = firstString(meta.metadata.title)?.trim() || identifier;
  const { title, year } = splitTitleYear(rawTitle);

  return {
    id: recipeIdForArchiveItem(identifier),
    title,
    edition: rawTitle,
    year: year ?? yearFromMetadata(meta.metadata.year),
    platform: mounts.length > 1 ? 'Win3.1' : 'DOS',
    runtime: 'jsdos',
    sources,
    build: { mounts, ...(start ? { start } : {}) },
    coverFrom: identifier,
    compat: { level: 'C1', saves: 'unknown', summary: 'Not tested yet' },
  };
}
