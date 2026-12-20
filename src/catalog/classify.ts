/**
 * Honest classification of one Archive.org item: what would it take to run *here*, and how do
 * we know? Written because "this one can't be installed automatically yet" was the only answer
 * a parent got for a CD item with no curated recipe, with no reason attached
 * (docs/adr/0031-try-any-item.md).
 *
 * The rule is that every class must name its evidence. We read, in order of trust:
 *   1. IA's own access flags (`access-restricted-item`) and an empty file list;
 *   2. a curated recipe that ships this exact item (that is what "Tested here" means);
 *   3. Archive's emulation hints — `emulator`, `emulator_ext`, `emulator_start`, and above all
 *      `dosbox_drive_d: emularity_win31/win31*.zip`, which is how IA itself marks a Windows 3.1
 *      guest (measured 2026-12-10 on HUMANBODY_WIN, JSKID_WIN, chips_challenge_windows_3.x …);
 *   4. the item's own words: `platform`, `subject`, `description`, `title` (IA's `platform`
 *      field is free text and sometimes wrong, so it is reported, never the only proof);
 *   5. the file list's shape (.zip vs .iso/.img/.bin+cue vs .ape/.7z);
 *   6. what a *peek* into the disc found (`src/catalog/peek.ts`): the executable format is the
 *      one cheap physical test that separates a DOS title, a 16-bit Windows 3.1 title and a
 *      32-bit Windows 95 title. `MZ`+`NE` is Win 3.x; `MZ`+`PE` (image base 0x14c) with
 *      MajorSubsystemVersion ≥ 4 is Win95/NT and will not run on our Win 3.1 guest.
 *
 * The year is deliberately NOT a classifier: 1997 titles ship as DOS, Windows 3.1 and Windows
 * 95 alike (DKMMMAHB is 1997 and PE32; the curated Human Body is 1994 and NE).
 */
import type { ArchiveFileEntry, ArchiveItemMetadata, ArchiveSearchHit } from '../lib/archive';
import type { Recipe } from './types';
import type { ItemPeek, PeekExe } from './peek';

/** Which "try it" runtime template a file can be installed with. */
export type TryTemplate = 'dos' | 'dos-cd' | 'win31-cd' | 'win95-cd' | 'win98-cd';

export const TEMPLATE_LABEL: Record<TryTemplate, string> = {
  dos: 'DOS game (hard-disk folder)',
  'dos-cd': 'DOS CD-ROM',
  'win31-cd': 'Windows 3.1 CD',
  'win95-cd': 'Windows 95 CD',
  'win98-cd': 'Windows 98 CD',
};

export type ItemKind =
  | 'curated'
  | 'try-dos'
  | 'try-win31-cd'
  /** Windows 9x try-it routes, once their runtime is available. */
  | 'try-win95'
  | 'try-win98'
  | 'needs-win95'
  | 'mac'
  | 'restricted'
  | 'no-files'
  | 'unknown';

/** Parent-facing wording. `label` is the badge; `promise` is the honest sentence under it. */
export const KIND_TEXT: Record<ItemKind, { label: string; promise: string }> = {
  curated: {
    label: 'Tested here',
    promise: 'Played on this app, with the picture and the saves checked.',
  },
  'try-dos': {
    label: 'DOS — try it',
    promise: "Not tested here — it might not work. We think it is a DOS game; pick the file and the program to start.",
  },
  'try-win31-cd': {
    label: 'Windows 3.1 CD — try it',
    promise: "Not tested here — it might not work. We think it is a Windows 3.1 CD; it installs onto our tested Windows 3.1 guest.",
  },
  'try-win95': {
    label: 'Windows 95 — try it',
    promise:
      "Not tested here — it might not work. It installs onto Windows 95 from Archive.org: the app runs the disc's installer for you, pressing Enter through it, and Windows then starts the program you name. Nothing is kept between sessions (docs/adr/0033).",
  },
  'try-win98': {
    label: 'Windows 98 — try it',
    promise:
      "Not tested here — it might not work. It installs onto Windows 98 from Archive.org: the app runs the disc's installer for you, pressing Enter through it, and Windows then starts the program you name. Nothing is kept between sessions (docs/adr/0040).",
  },
  'needs-win95': {
    label: 'Needs Windows 95 or later — not supported yet',
    promise: 'This app runs DOS and Windows 3.1. A Windows 95 game needs a whole Windows 9x machine, which we do not ship yet (docs/adr/0009, 0012, 0016).',
  },
  mac: {
    label: 'Mac only',
    promise: 'The files on this item are Macintosh, and this app has no Mac emulator.',
  },
  restricted: {
    label: 'Access-restricted on Archive.org',
    promise: "Archive.org won't serve this item's files to anyone signed out, so nothing can be installed from it.",
  },
  'no-files': {
    label: 'No game files found',
    promise: 'The item publishes no game files we could install — covers, metadata or a withdrawn item.',
  },
  unknown: {
    label: 'Could not tell what it needs',
    promise: "We couldn't work out what this item needs, so we won't promise an install. The reasons are above.",
  },
};

export interface ItemClass {
  kind: ItemKind;
  label: string;
  promise: string;
  /** Every reason we have, parent-facing, in the order we found them. */
  evidence: string[];
  /** Templates the Try-it form may offer. Empty unless the kind is a try-it. */
  templates: TryTemplate[];
  /** File name the form should preselect, when one is sensible. */
  defaultFile: string | null;
  /** Program/path the form should preselect (Archive's own hint when it has one). */
  defaultProgram: string | null;
}

export interface ClassifyInput {
  identifier: string;
  meta: ArchiveItemMetadata;
  /** A curated recipe that ships this item, when one exists. */
  curated?: Recipe | null;
  /** The search row, whose strings the detail header already shows. */
  hit?: ArchiveSearchHit | null;
  /** Result of peeking into the biggest disc/archive, or null when that was not possible. */
  peek?: ItemPeek | null;
}

// ---------------------------------------------------------------------------
// file list: what is a game file, what is IA's own generated junk
// ---------------------------------------------------------------------------

/** IA-generated or documentation files: never a game, never a download promise. */
const NOT_A_GAME_FILE = /(^|\/)(__ia_thumb\.jpg|\.DS_Store|Thumbs\.db)$|_archive\.torrent$|_files\.xml$|_meta\.(sqlite|xml)$|_reviews\.xml$|_thumb(_[a-z0-9]+)?\.jpg$|_cover(_[a-z0-9]+)?\.(jpg|png)$|(^|\/)(screenshot|screen|scan|cover|back|inlay|label)[-_.a-z0-9]*\.(jpg|jpeg|png|gif|webp)$/i;

/** Formats we have no runtime for and say so rather than silently dropping. */
const UNSUPPORTED_ARCHIVE = /\.(7z|rar|lzh|lha|arc|ace|gz|tar|ape|wav|m3u|chd)$/i;

const MAC_ONLY_FILE = /\.(sea|hqx|dmg|binhex|sit|sku)$/i;

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

export function isGeneratedFile(name: string): boolean {
  return NOT_A_GAME_FILE.test(name);
}

/** Templates one published file can be installed with, or none. */
export function templatesForFile(name: string, size: number): TryTemplate[] {
  if (size < 512) return [];
  const ext = extensionOf(name);
  if (ext === 'zip') return ['dos', 'win31-cd'];
  if (ext === 'iso' || ext === 'bin') return ['dos-cd', 'win31-cd', 'win95-cd', 'win98-cd'];
  if (ext === 'img' || ext === 'cue') return ['dos-cd', 'win31-cd'];
  if (ext === 'exe' || ext === 'com' || ext === 'bat') return ['dos'];
  return [];
}

export interface GameFileCandidate {
  file: ArchiveFileEntry;
  templates: TryTemplate[];
}

/**
 * Every file on the item that could hold a game, biggest first. Cover art, IA's
 * generated metadata and audio rips are left out — see NOT_A_GAME_FILE.
 */
export function gameFileCandidates(files: ArchiveFileEntry[]): GameFileCandidate[] {
  return files
    .filter((file) => !isGeneratedFile(file.name))
    // A cue sheet with its .bin beside it is the same disc, so it is not its own candidate.
    .filter((file) => !(extensionOf(file.name) === 'cue' && cueHasSiblingBin(files, file)))
    .flatMap((file) => {
      const templates = templatesForFile(file.name, file.size);
      return templates.length === 0 ? [] : [{ file, templates }];
    })
    .sort((a, b) => b.file.size - a.file.size);
}

/** `disc.cue` + `disc.bin` is one disc: the bin carries the bytes. */
function cueHasSiblingBin(files: ArchiveFileEntry[], cue: ArchiveFileEntry): boolean {
  const stem = cue.name.replace(/\.cue$/i, '');
  return files.some((file) => file.name.toLowerCase() === `${stem.toLowerCase()}.bin` && file.size > cue.size);
}

// ---------------------------------------------------------------------------
// text signals in the item's own metadata
// ---------------------------------------------------------------------------

function firstString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    const found = value.find((item) => typeof item === 'string');
    return typeof found === 'string' ? found : undefined;
  }
  return undefined;
}

/** All strings of a possibly-array IA field, joined for pattern matching. */
function allStrings(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').join(' · ');
  return '';
}

const WIN95_WORDS = /windows\s*(95|98|9x|me|2000|nt)|win\s*(95|98|9x|me)|win9x|win32\s*api|directx/i;
const WIN98_WORDS = /\bwin(?:dows)?\s*98\b/i;
const WIN31_WORDS = /windows\s*3\.[0-9x]|win(dows)?\s*3\.?1|win31|win-?3\.x|software\s*library\s*win3/i;
const MAC_WORDS = /macintosh|mac\s*os|mac\s*(classic|se|plus)|\bmac\s*version\b|apple\s ii/i;
const DOS_WORDS = /\bdos\b|ms-?dos|ibm\s*pc|\bdosbox\b/i;

/**
 * Names on a disc that only exist because the title wants Windows 95 or later. DirectX shipped
 * for Windows 95 and never for Windows 3.1; `_INST32I.EX_` is the Windows 95/98 installer engine.
 * Measured 2026-12-10 by reading `DKMMMAHB.iso`'s root directory through relay Range requests:
 * `DKCODE/DIRECTX/DXSETUP.EXE`, `DKSETUP/_INST32I.EX_`, and `DKCODE/MAHB.EXE` as a PE32 image
 * with MajorSubsystemVersion 4.0.
 */
const WIN95_MEMBERS = /(^|\/)directx([._/]|$)|_inst32i\.ex_|vbeuid\.dll|ddraw\.vxd|\bw95\b/i;

/**
 * The switch-point for the Windows 9x runtime. On since ADR 0033 shipped one (js-dos DOSBox-X,
 * a prepared Windows 95 drive, the disc as a second hard disk): `needs-win95` items now
 * classify as `try-win95`, whose template is `win95-cd` (`buildTryItRecipe`).
 */
export const WIN95_RUNTIME_AVAILABLE = true;

function metaText(meta: ArchiveItemMetadata, key: string): string {
  return allStrings(meta.metadata[key]);
}

/** `platform: ["Windows 3.1"]` — reported with its field name so the parent can weigh it. */
function platformField(meta: ArchiveItemMetadata): string | null {
  const raw = firstString(meta.metadata.platform) ?? (Array.isArray(meta.metadata.platform) ? allStrings(meta.metadata.platform) : undefined);
  const text = raw === undefined ? '' : raw.trim();
  return text === '' ? null : text;
}

function hintEmulator(meta: ArchiveItemMetadata): string | null {
  const raw = firstString(meta.metadata.emulator)?.trim().toLowerCase();
  return raw === undefined || raw === '' ? null : raw;
}

function driveDHint(meta: ArchiveItemMetadata): string | null {
  const raw = firstString(meta.metadata.dosbox_drive_d)?.trim();
  return raw === undefined || raw === '' ? null : raw;
}

function startHint(meta: ArchiveItemMetadata): string | null {
  const raw = firstString(meta.metadata.emulator_start)?.trim();
  return raw === undefined || raw === '' ? null : raw;
}

// ---------------------------------------------------------------------------
// the executable-format evidence a peek produced
// ---------------------------------------------------------------------------

/** A PE32 image asking for subsystem 4.x is Windows 95/NT — our Win 3.1 guest cannot run it. */
export function exeNeedsWin95(exe: PeekExe): boolean {
  return exe.kind === 'win32' && (exe.subsystemVersion === undefined || exe.subsystemVersion >= 4);
}

export function exeIsWin31(exe: PeekExe): boolean {
  return exe.kind === 'win16';
}

export function exeIsDos(exe: PeekExe): boolean {
  return exe.kind === 'dos';
}

/** The setup-ish name a parent should start with, out of the names we found. */
const SETUPISH = /(^|[\\/])(setup|install|start|launch|play|main|default|autoplay|autorun)(\.[a-z0-9]+)?$/i;

/**
 * Archive's `emulator_start` is written for *their* Emularity machine: `d:\\runapp SETUP.exe`
 * means "run the win31 files on D: through Archive's own RUNAPP batch". This app carries no
 * RUNAPP, so only the program survives — and the template puts it on the right drive at build
 * time. `Busytown/IAFIX.BAT` (already a relative path) passes through untouched.
 */
export function programFromStartHint(hint: string): string {
  let text = hint.trim().replace(/^["']+|["']+$/g, '');
  text = text.replace(/^[A-Za-z]:[\\/]?/, '');
  text = text.replace(/^(runapp|startexe|start)\s+/i, '');
  return text.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function programCandidates(input: {
  meta: ArchiveItemMetadata;
  fileName: string | null;
  peek: ItemPeek | null;
  template: TryTemplate;
}): string[] {
  const out: string[] = [];
  const hint = startHint(input.meta);
  if (hint !== null) {
    const mapped = programFromStartHint(hint);
    if (mapped !== '') out.push(mapped);
  }
  const names = input.peek?.members ?? [];
  const programs = names.filter((name) => /\.(exe|com|bat)$/i.test(name));
  const score = (name: string): number =>
    (SETUPISH.test(name) ? 0 : 1) * 10 + name.split('/').length + (name.startsWith('/') ? 0 : 0);
  for (const name of [...programs].sort((a, b) => score(a) - score(b) || a.localeCompare(b)).slice(0, 40)) {
    if (!out.includes(name)) out.push(name);
  }
  // Item files published loose (a bare SETUP.EXE on the item) are runnable paths too.
  if (input.meta) {
    for (const file of input.meta.files) {
      if (input.fileName !== null && file.name !== input.fileName && /\.(exe|com|bat)$/i.test(file.name) === false) continue;
      if (/\.(exe|com|bat)$/i.test(file.name) && !isGeneratedFile(file.name) && !out.includes(file.name)) out.push(file.name);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// the classifier
// ---------------------------------------------------------------------------

const TRY_TEMPLATES: Record<'try-dos' | 'try-win31-cd' | 'try-win95' | 'try-win98', TryTemplate[]> = {
  'try-dos': ['dos', 'dos-cd', 'win31-cd'],
  'try-win31-cd': ['win31-cd', 'dos-cd', 'dos'],
  'try-win95': ['win95-cd', 'win98-cd'],
  'try-win98': ['win98-cd', 'win95-cd'],
};

/**
 * Classify one item. Pure: no fetch, no DOM — the caller supplies the metadata and the peek,
 * which is what makes the whole thing unit-testable against saved real metadata.
 */
export function classifyItem(input: ClassifyInput): ItemClass {
  const { meta } = input;
  const evidence: string[] = [];
  const emulator = hintEmulator(meta);
  const driveD = driveDHint(meta);
  const platform = platformField(meta);
  const words = `${metaText(meta, 'title')} ${metaText(meta, 'platform')} ${metaText(meta, 'subject')} ${metaText(meta, 'description')} ${metaText(meta, 'collection')}`;
  const hitWords = input.hit ? `${input.hit.title} ${input.hit.creator ?? ''} ${input.hit.publisher ?? ''}` : '';
  const candidates = gameFileCandidates(meta.files);

  const finish = (kind: ItemKind, extra: string[] = []): ItemClass => {
    const text = KIND_TEXT[kind];
    const tryIt = kind === 'try-dos' || kind === 'try-win31-cd' || kind === 'try-win95' || kind === 'try-win98';
    const templates = tryIt ? TRY_TEMPLATES[kind].filter((t) => candidates.some((c) => c.templates.includes(t))) : [];
    const wanted = templates[0] ?? 'dos';
    const candidate = pickDefaultFile(candidates, wanted);
    return {
      kind,
      label: text.label,
      promise: text.promise,
      evidence: [...evidence, ...extra],
      templates,
      defaultFile: tryIt ? (candidate?.file.name ?? null) : null,
      defaultProgram: tryIt ? defaultProgramFor({ meta, peek: input.peek ?? null, fileName: candidate?.file.name ?? null, template: wanted }) : null,
    };
  };

  const win9xKind = (): ItemKind => {
    if (WIN98_WORDS.test(words)) {
      evidence.push('The item mentions Windows 98, so it opens on the Windows 98 template.');
      return 'try-win98';
    }
    return WIN95_RUNTIME_AVAILABLE ? 'try-win95' : 'needs-win95';
  };

  // 1. IA's own access flags.
  if (meta.accessRestricted) {
    evidence.push("Archive.org marks this item access-restricted, so its files can't be downloaded here.");
    return finish('restricted');
  }
  if (meta.empty || meta.files.length === 0) {
    evidence.push('The item publishes no files at all — it is withdrawn or metadata-only.');
    return finish('no-files');
  }

  // 2. A curated recipe that ships this item is the only "Tested here".
  if (input.curated) {
    evidence.push(`A recipe in this app ships this exact item and has been played (${input.curated.compat.level}).`);
    return finish('curated');
  }

  if (platform !== null) evidence.push(`Archive.org records platform: ${platform}.`);

  // 3. Mac. Its own files are unmistakable; the words are only believed with no PC files.
  const macFile = meta.files.some((file) => MAC_ONLY_FILE.test(file.name));
  if (macFile) {
    evidence.push('The item publishes Macintosh archive files.');
    return finish('mac');
  }
  // 4. No usable game files at all — said before the Mac guess, because an item with nothing
  // installable on it is first of all that.
  if (candidates.length === 0) {
    if (MAC_WORDS.test(words)) evidence.push('The item describes itself as Macintosh, so it would be a Mac install even if PC files appeared.');
    evidence.push(
      meta.files.length === 0
        ? 'There are no files on the item.'
        : `The item publishes ${meta.files.length} file(s), none of them a game archive or disc image we understand (${unsupportedNote(meta.files)}).`,
    );
    return finish('no-files');
  }

  // A hybrid disc says both ("for Windows 95 and Macintosh", After Dark Games 1998): the
  // Windows words win, as they do on the search badge, and the disc itself decides below.
  if (MAC_WORDS.test(words) && WIN95_WORDS.test(words)) {
    evidence.push('The item describes itself as both Windows 95 and Macintosh — a hybrid disc, so its PC side is read.');
  } else if (MAC_WORDS.test(words)) {
    evidence.push('The item describes itself as Macintosh and publishes no PC-only evidence.');
    return finish('mac');
  }

  // 5. The physical test: what format are the executables on the disc / in the archive?
  const exes = input.peek?.exes ?? [];
  const win95 = exes.filter(exeNeedsWin95);
  const win31 = exes.filter(exeIsWin31);
  const dos = exes.filter(exeIsDos);
  const hintIsWin31 =
    driveD !== null
      ? /win31|win-?3\.1|win3\.1/i.test(driveD)
      : emulator !== null && /win31|win3\|windows/i.test(emulator);

  // A 32-bit executable is the strongest signal there is: our guest is Real-mode DOS plus
  // Windows 3.1, and neither runs a PE image. A disc may carry BOTH — DKMMMAHB's root SETUP.EXE
  // is a 14 KB 16-bit launcher whose job is to start the 2.3 MB 32-bit installer — so the
  // biggest program wins, not the first one. Same rule the Windows 95 members use.
  const biggestWin31 = win31.reduce((max, exe) => Math.max(max, exe.size), 0);
  const biggestWin95 = win95.reduce((max, exe) => Math.max(max, exe.size), 0);
  const win95Dominates = win95.length > 0 && biggestWin95 >= biggestWin31;
  if (win95Dominates) {
    const best = [...win95].sort((a, b) => b.size - a.size)[0]!;
    evidence.push(
      `${best.path} in ${input.peek?.file ?? 'the item'} is a 32-bit Windows program${
        best.subsystemVersion === undefined ? '' : ` built for subsystem version ${best.subsystemVersion}.0`
      } — Windows 95 or later.`,
    );
    if (dos.length > 0) evidence.push(`${dos.length} DOS program(s) are on it too, but they are the setup stubs.`);
    return finish(win9xKind());
  }

  // No PE read, but the disc still says so: a DirectX folder is Windows 95's, not Windows 3.1's.
  const win95Member = (input.peek?.members ?? []).find((name) => WIN95_MEMBERS.test(name));
  if (win95Member !== undefined && !win95Dominates && biggestWin31 === 0) {
    evidence.push(`${win95Member} is on the disc, and that is Windows 95 or later machinery, not Windows 3.1's.`);
    return finish(win9xKind());
  }

  if (hintIsWin31) {
    evidence.push(
      driveD !== null
        ? `Archive.org itself boots this item in a Windows 3.1 guest (dosbox_drive_d: ${driveD}).`
        : `Archive.org's emulator hint is ${emulator}, a Windows 3.1 guest.`,
    );
    if (win31.length > 0) evidence.push(`${win31[0]!.path} is a 16-bit Windows program, which is what Windows 3.1 runs.`);
    return finish('try-win31-cd', hitWords === '' ? [] : []);
  }

  if (win31.length > 0 && !win95Dominates) {
    evidence.push(`${win31[0]!.path} on the disc is a 16-bit Windows program (MZ/NE): Windows 3.1 territory.`);
    return finish('try-win31-cd');
  }

  if (emulator === 'dosbox') {
    evidence.push(`Archive.org runs this item in DOSBox (emulator: dosbox${firstString(meta.metadata.emulator_ext) ? `, game file type ${firstString(meta.metadata.emulator_ext)}` : ''}).`);
    if (win95.length > 0) evidence.push(`Careful: ${win95[0]!.path} is 32-bit Windows, so the DOSBox hint may only cover its installer.`);
    return finish(win31.length > 0 ? 'try-win31-cd' : 'try-dos');
  }

  if (WIN95_WORDS.test(words)) {
    evidence.push('The item describes itself as a Windows 95/98/ME/NT program.');
    return finish(win9xKind());
  }
  if (WIN31_WORDS.test(words)) {
    evidence.push('The item describes itself as a Windows 3.x program.');
    return finish('try-win31-cd');
  }
  if (DOS_WORDS.test(words)) {
    evidence.push('The item describes itself as DOS software.');
    return finish('try-dos');
  }

  if (emulator !== null) {
    evidence.push(`Archive.org's emulator hint is ${emulator}, which this app does not drive.`);
    return finish('unknown');
  }
  if (dos.length > 0) {
    evidence.push(`The programs on it (${dos.slice(0, 3).map((exe) => exe.path).join(', ')}) are plain DOS executables.`);
    return finish('try-dos');
  }

  // 6. Nothing said anything. What the file itself is decides the last step, and we say so.
  const peek = input.peek ?? null;
  evidence.push(
    peek === null || peek.ok === false
      ? "Archive.org gave no hint, the item's own words gave nothing, and the file itself has not been read."
      : peek.kind === 'zip'
        ? `The zip lists ${peek.members.length} file(s); ${peek.exes.length > 0 ? `and ${peek.exes[0]!.path} is a ${peek.exes[0]!.kind} program` : 'none of them tells us which Windows it wants'}.`
        : `The disc reads as ISO 9660${peek.volumeId ? ` volume ${peek.volumeId}` : ''} with ${peek.members.length} entries and ${peek.exes.length} executable(s) we could identify.`,
  );
  evidence.push(
    `The biggest game file is ${candidates[0]!.file.name} (${Math.round(candidates[0]!.file.size / 1024 / 1024)} MB).`,
  );
  // A bare disc image with nothing readable on it is a guess we are not willing to make: the
  // file list said nothing, and a whole CD of unknown layout is not worth a 500 MB download.
  const hardDiskFiles = candidates.filter((candidate) => candidate.templates.includes('dos'));
  if (hardDiskFiles.length === 0) return finish('unknown');
  evidence.push(
    'A zip or a loose program can be tried as a DOS game without any promise; the form also offers the Windows 3.1 CD route, and the file list may say more once it is read.',
  );
  return finish('try-dos');
}

function unsupportedNote(files: ArchiveFileEntry[]): string {
  const odd = files.filter((file) => !isGeneratedFile(file.name) && UNSUPPORTED_ARCHIVE.test(file.name));
  if (odd.length === 0) return 'only pictures, text or metadata';
  return `formats we cannot unpack: ${odd.slice(0, 3).map((file) => file.name).join(', ')}`;
}

/** Biggest candidate that fits the wanted template, else the biggest of any. */
export function pickDefaultFile(
  candidates: GameFileCandidate[],
  template: TryTemplate,
): GameFileCandidate | null {
  return candidates.find((candidate) => candidate.templates.includes(template)) ?? candidates[0] ?? null;
}

function defaultProgramFor(input: {
  meta: ArchiveItemMetadata;
  peek: ItemPeek | null;
  fileName: string | null;
  template: TryTemplate;
}): string | null {
  const candidates = programCandidates(input);
  return candidates.length === 0 ? null : candidates[0]!;
}

/**
 * The search-row badge: what can be said from the index fields alone, before the item's
 * manifest and disc are read? Deliberately duller than the detail panel, which knows more.
 */
export function classifyHit(hit: ArchiveSearchHit): { label: string; tone: 'green' | 'blue' | 'sand'; kind: ItemKind } {
  const curated = false; // the caller checks its own recipe list first
  if (curated) return { label: KIND_TEXT.curated.label, tone: 'green', kind: 'curated' };
  const emulator = (hit.emulator ?? '').trim().toLowerCase();
  if (emulator === 'dosbox') return { label: 'DOS — try it', tone: 'blue', kind: 'try-dos' };
  const words = `${hit.title} ${hit.creator ?? ''} ${hit.publisher ?? ''}`;
  if (WIN98_WORDS.test(words)) {
    return { label: 'Windows 98 — try it', tone: 'sand', kind: 'try-win98' };
  }
  if (WIN95_WORDS.test(words)) {
    return WIN95_RUNTIME_AVAILABLE
      ? { label: 'Windows 95 — try it', tone: 'sand', kind: 'try-win95' }
      : { label: 'Needs Windows 95 or later', tone: 'sand', kind: 'needs-win95' };
  }
  if (WIN31_WORDS.test(words)) return { label: 'Windows 3.1 — try it', tone: 'blue', kind: 'try-win31-cd' };
  if (MAC_WORDS.test(words)) return { label: 'Mac only', tone: 'sand', kind: 'mac' };
  return { label: 'Open to see why', tone: 'sand', kind: 'unknown' };
}
