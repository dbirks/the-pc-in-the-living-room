/**
 * Archive.org discovery, read directly from the browser.
 *
 * Why this works while downloads do not: `advancedsearch.php` and `/metadata/` answer with
 * `Access-Control-Allow-Origin: *`, `/download/` never does. Measured in
 * docs/adr/0003-acquisition.md (2026-12-06), which is also why file bytes always go through
 * `relayUrl()` — the narrow same-origin relay — instead of a cross-origin fetch.
 *
 * Endpoints used:
 *   https://archive.org/advancedsearch.php?q=...&fl[]=...&output=json
 *   https://archive.org/metadata/<identifier>
 * Docs: https://archive.org/developers/overview/metadata.html,
 *       https://archive.org/developers/search-api.html (read 2026-12-06).
 *
 * Search hits can include items that were withdrawn afterwards; the metadata API then answers
 * 200 with `{}` (no `files`), which we report as `empty: true` rather than "no such item".
 *
 * `parseArchiveLink()` is for the paste-a-link path in Add games
 * (design/handoff/README.md screen 02): a parent copies the address out of Archive's own
 * window, so details/download/embed URLs all have to land on the same item.
 */

const API_ROOT = 'https://archive.org';

export interface ArchiveSearchParams {
  rows?: number;
  page?: number;
  /** Max 100; the API clamps silently, we ask for sane numbers. */
  sortField?: 'downloads' | 'title' | 'created';
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface ArchiveSearchHit {
  identifier: string;
  title: string;
  year?: string;
  mediatype: string;
  downloads: number;
  /** Who made it, as Archive spells it (`creator`); often several names in one string. */
  creator?: string;
  /** `publisher` — present on most software items, missing on repacks. */
  publisher?: string;
  /** Total item size in bytes (`item_size`); 0 when the index did not send it. */
  itemSize: number;
  /** Archive's own emulation hint, e.g. `dosbox`. A hint, nothing more — see `hitBadge()`. */
  emulator?: string;
  /**
   * IA's `access-restricted-item` flag, straight off the search index, so a row's badge can
   * agree with the detail panel instead of contradicting it (parent report 2026-12-10: Puzzle
   * Bobble DOS badge said "Installs automatically", the panel said it is access-restricted).
   * `undefined` means the index did not send the field at all — the badge must then promise
   * nothing. Measured 2026-12-11 with `fl[]=access-restricted-item`: the field is accepted, and
   * sent as the string `"true"` on restricted items (`msdos_Puzzle_Bobble_1994`, `PUTTMOON-DOS`)
   * and omitted on free ones (`msdos_Richard_Scarrys_Busytown_1993`).
   * IA sets it as a policy marker on items in an access-restricted collection; it is not a statement
   * about the file URLs — a Range GET of `Puzzle_Bobble_1994.zip` without any login answered 302 →
   * 206 with real ZIP bytes (measured 2026-12-11, see docs/adr/0003 for the download rules).
   * Docs: https://archive.org/developers/metadata-schema/ (`access-restricted-item`: "Identifies
   * item that is access-restricted", values `true`, added automatically to items in an
   * access-restricted collection, edit access "IA admin").
   */
  accessRestricted?: boolean;
}

export interface ArchiveFileEntry {
  name: string;
  /** Bytes; the API sends a string and omits it for a few generated files. */
  size: number;
  md5?: string;
  sha1?: string;
  format?: string;
  /** e.g. 'original' — IA's own provenance marker. */
  source?: string;
}

export interface ArchiveItemMetadata {
  identifier: string;
  files: ArchiveFileEntry[];
  metadata: {
    title?: string;
    year?: string;
    date?: string;
    description?: string;
    creator?: string;
    emulator?: string;
    mediatype?: string;
    emulator_ext?: string;
    emulator_start?: string;
    [key: string]: unknown;
  };
  /** True when the item exists but publishes no files (withdrawn / metadata-only). */
  empty: boolean;
  /** IA's own access flag; we refuse to install from restricted items. */
  accessRestricted: boolean;
}

/** An Archive.org identifier: what `/details/`, `/metadata/` and `/download/` take. */
const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/;

/** Same rule `getItemMetadata()` and `relayUrl()` check with. */
export function isArchiveIdentifier(value: string): boolean {
  return IDENTIFIER_RE.test(value);
}

/**
 * A link a parent pasted into the search box, or null when the text is not one.
 *
 * Accepted (case-insensitive host, scheme and `www.` optional):
 *   archive.org/details/<id>          and anything after it
 *   archive.org/download/<id>/<file>  the file path of an item
 *   archive.org/embed/<id>            the embed frame
 *   web.archive.org/web/<stamp>/archive.org/details/<id>  a wayback copy
 * The identifier must still pass `isArchiveIdentifier`, so a pasted path like
 * `archive.org/details/..%2F..` is refused here exactly as it is at the relay.
 */
export function parseArchiveLink(input: string): string | null {
  const text = input.trim();
  if (text === '') return null;
  const match = text.match(
    /^(?:(?:https?|ftp):\/\/)?(?:web\.archive\.org\/web\/(?:[0-9imks]*|latest)\/(?:https?:\/\/|ftp:\/\/)?)?(?:www\.)?archive\.org\/(details|download|embed)\/([^/?#]+)(?:[/?#].*)?$/i,
  );
  if (match === null) return null;
  const identifier = match[2] ?? '';
  // `%XX` would decode to something the relay then rejects; better to say "not a link".
  if (identifier.includes('%')) return null;
  return isArchiveIdentifier(identifier) ? identifier : null;
}

function numOr(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function firstOfString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/**
 * What the parent's search box sends. Plain words ("busytown", "putt putt moon")
 * become a title search over software only — Archive.org otherwise ranks
 * soundtracks, VHS ads and fan art above the game. Anything that already uses
 * search syntax (a field, quotes, brackets, AND/OR/NOT) is passed through as typed.
 * `broad` is the fallback when the title search finds nothing.
 */
export function parentSearchQuery(input: string, broad = false): string {
  const q = input.trim();
  if (q === '' || /[:"()]|\b(AND|OR|NOT)\b/.test(q)) return q;
  return broad ? `(${q}) AND mediatype:(software)` : `title:(${q}) AND mediatype:(software)`;
}

/**
 * Full-text search over the whole archive. `query` is raw Archive search syntax, so
 * callers can narrow it (`title:"putt putt" AND mediatype:software`).
 */
export async function searchArchive(
  query: string,
  params: ArchiveSearchParams = {},
): Promise<ArchiveSearchHit[]> {
  const rows = Math.min(Math.max(Math.trunc(params.rows ?? 30), 1), 500);
  const page = Math.max(Math.trunc(params.page ?? 1), 1);
  const sortField = params.sortField ?? 'downloads';
  const url = new URL(`${API_ROOT}/advancedsearch.php`);
  url.searchParams.set('q', query.trim() === '' ? '*' : query.trim());
  // The extra fields are what screen 02 of the redesign shows (year · creator · platform,
  // a size chip, and the badge rule that reads Archive's `emulator` hint).
  // `access-restricted-item` is what keeps the row badge honest (see ArchiveSearchHit);
  // `collection` would tell us the same via `stream_only`, but Archive fills that field with
  // every `fav-*` list too, which costs ~6 KB per hit — the flag is the cheap answer.
  for (const field of [
    'identifier',
    'title',
    'year',
    'mediatype',
    'downloads',
    'creator',
    'publisher',
    'item_size',
    'emulator',
    'access-restricted-item',
  ]) {
    url.searchParams.append('fl[]', field);
  }
  url.searchParams.set('page', String(page));
  url.searchParams.set('rows', String(rows));
  // A bare field sorts ascending on Archive.org — "downloads" alone put the least
  // downloaded prototypes first. Popular and newest first; titles A→Z.
  url.searchParams.append('sort[]', sortField === 'title' ? 'titleSorter asc' : `${sortField} desc`);
  url.searchParams.set('output', 'json');

  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(url.toString(), { signal: params.signal });
  if (!response.ok) throw new Error(`archive search failed: HTTP ${response.status}`);
  const body = (await response.json()) as {
    response?: { docs?: Array<Record<string, unknown>> };
  };
  return (body.response?.docs ?? []).flatMap((doc) => {
    const identifier = firstOfString(doc.identifier);
    if (!identifier) return [];
    const hit: ArchiveSearchHit = {
      identifier,
      title: firstOfString(doc.title) ?? identifier,
      year: firstOfString(doc.year),
      mediatype: firstOfString(doc.mediatype) ?? 'unknown',
      downloads: numOr(doc.downloads, 0),
      creator: firstOfString(doc.creator),
      publisher: firstOfString(doc.publisher),
      itemSize: numOr(doc.item_size, 0),
      emulator: firstOfString(doc.emulator),
      // Present-and-true is a refusal; absent is "unknown", not "free" — same tri-state the
      // badge needs. The index sends "true"/"false" strings; the metadata API sends booleans.
      accessRestricted:
        doc['access-restricted-item'] === undefined
          ? undefined
          : doc['access-restricted-item'] === true || String(doc['access-restricted-item']) === 'true',
    };
    return [hit];
  });
}

/** Item manifest: file names + sizes + md5/sha1, plus the emulator hints we reuse as install hints. */
export async function getItemMetadata(
  identifier: string,
  params: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<ArchiveItemMetadata> {
  if (!isArchiveIdentifier(identifier)) throw new Error(`invalid identifier: ${identifier}`);
  const fetchImpl = params.fetchImpl ?? fetch;
  const response = await fetchImpl(`${API_ROOT}/metadata/${encodeURIComponent(identifier)}`, {
    signal: params.signal,
  });
  if (response.status === 404) throw new Error(`unknown identifier: ${identifier}`);
  if (!response.ok) throw new Error(`metadata request failed: HTTP ${response.status}`);
  const body = (await response.json()) as {
    files?: Array<Record<string, unknown>>;
    metadata?: Record<string, unknown>;
  };
  const files = (body.files ?? []).flatMap((file) => {
    const name = firstOfString(file.name);
    if (!name) return [];
    const entry: ArchiveFileEntry = {
      name,
      size: numOr(file.size, 0),
      md5: firstOfString(file.md5),
      sha1: firstOfString(file.sha1),
      format: firstOfString(file.format),
      source: firstOfString(file.source),
    };
    return [entry];
  });
  const rawMeta = body.metadata ?? {};
  const meta = { ...rawMeta } as ArchiveItemMetadata['metadata'];
  for (const key of ['title', 'year', 'date', 'description', 'creator', 'emulator', 'emulator_start']) {
    const value = firstOfString(rawMeta[key]);
    if (value !== undefined) meta[key] = value;
  }
  return {
    identifier,
    files,
    metadata: meta,
    empty: files.length === 0,
    accessRestricted:
      rawMeta['access-restricted-item'] === true || String(rawMeta['access-restricted-item']) === 'true',
  };
}

/** Pick one file from a manifest by exact name (case-sensitive, as IA stores it). */
export function findFile(files: ArchiveFileEntry[], name: string): ArchiveFileEntry | undefined {
  return files.find((file) => file.name === name);
}

/**
 * Same-origin relay URL for one manifest file. `fileName` may be nested
 * (`subdir/file.zip`); every segment is escaped, so nothing can climb out of the item.
 */
export function relayUrl(identifier: string, fileName: string): string {
  if (!isArchiveIdentifier(identifier)) throw new Error(`invalid identifier: ${identifier}`);
  const segments = fileName.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.length === 0 || segments.some((s) => s === '..')) {
    throw new Error(`invalid file name: ${fileName}`);
  }
  return `/api/archive/download/${identifier}/${segments.map((s) => encodeURIComponent(s)).join('/')}`;
}

/**
 * Item tile picture. `__ia_thumb.jpg` is generated by IA and *does* appear in the item's
 * `files` list (verified 2026-12-06 on PUTTMOON-DOS, SOLARSYS_WIN, msdos_Richard_Scarrys_Busytown_1993),
 * which is exactly what the relay's manifest check requires.
 */
export function thumbnailRelayUrl(identifier: string): string {
  return relayUrl(identifier, '__ia_thumb.jpg');
}
