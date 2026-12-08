/**
 * Save generations: each save is one OPFS file plus a db row; we keep the
 * newest 3 per game so a broken "Keep going" state can always be rolled back
 * one step, without filling the disk.
 *
 * OPFS layout (docs/ARCHITECTURE.md): saves/<gameId>/<createdAt>.bin (+ .png thumb)
 *
 * Export archive format "RLS2" (uncompressed, self-describing, versioned):
 *
 *   offset  size  field
 *   0       4     magic  ASCII "RLS2"
 *   4       4     uint32 BE, N = manifest length in bytes
 *   8       N     manifest, UTF-8 JSON:
 *                 { format: 2, exportedAt: number, entries: [
 *                   { gameId, createdAt, kind, label?, size, offset,
 *                     sha256, thumbSize?, thumbOffset?, thumbSha256? } ] }
 *   8+N     ...   payload: concatenated save blobs, entry order, each blob
 *                 followed by its thumbnail when one was included
 *
 * `offset`/`thumbOffset` are byte offsets from the start of the payload
 * (8 + N). `sha256` is the lower-case hex SHA-256 of *that entry's bytes* — the
 * one thing RLS1 lacked (SEC-SAVE-NODIGEST): every download in this app is
 * digest-checked, so an imported save should be too, or a truncated or tampered
 * archive is restored into a running game in silence.
 *
 * The previous format, "RLS1" (`format: 1`, no digests), is still imported — a
 * backup a parent made last month must not become unreadable — but the import
 * says so in its warnings. Importing writes the files first and inserts rows
 * only after each file lands, so a crash mid-import leaves an orphan file
 * (harmless) rather than a row pointing at nothing. Import is idempotent: a
 * (gameId, createdAt) pair already in the database is skipped, not duplicated.
 *
 * Import bounds (SEC-SAVE-MEM/COUNT/ORPHAN): the blob is never materialised as
 * one ArrayBuffer — `blob.size` is checked against `MAX_IMPORT_BYTES` before
 * anything is read, the header, the manifest and every entry are read as their
 * own slice, the manifest is capped at `MAX_MANIFEST_BYTES`, the entry list at
 * `MAX_IMPORT_ENTRIES`, the rows per game at `MAX_ENTRIES_PER_GAME`, and an
 * entry for a game id that is not installed is skipped and reported (an orphan
 * row would otherwise be restored into a game the parent installs later).
 */
import { db } from './db';
import { logEvent } from './log';
import * as opfs from './opfs';
import type { SaveKind, SaveRecord } from './types';

/** Save generations kept per game. */
export const KEEP_GENERATIONS = 3;
/** Magic of the archive this build writes (format 2, per-entry SHA-256). */
export const ARCHIVE_MAGIC = 'RLS2';
/** Magic of the checksum-less first format, still readable. */
export const ARCHIVE_MAGIC_V1 = 'RLS1';
/** Largest archive we will import; checked against `blob.size` before any read. */
export const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
/** Largest manifest we will parse. */
export const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
/** Largest entry list we will walk. */
export const MAX_IMPORT_ENTRIES = 10_000;
/** Largest number of entries imported for one game (pruning then keeps KEEP_GENERATIONS). */
export const MAX_ENTRIES_PER_GAME = KEEP_GENERATIONS * 4;
/** Longest imported label we keep, and what we strip from it (SEC-SAVE-LABEL). */
export const MAX_LABEL_LENGTH = 120;
const ARCHIVE_HEADER_BYTES = 8;
const GAME_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

let nowOverride: (() => number) | null = null;

/** Test hook: deterministic createdAt (pass null to restore Date.now). */
export function __setNow(fn: (() => number) | null): void {
  nowOverride = fn;
}

function now(): number {
  return nowOverride === null ? Date.now() : nowOverride();
}

function savePath(gameId: string, createdAt: number): string {
  return `saves/${gameId}/${createdAt}.bin`;
}

function thumbPath(gameId: string, createdAt: number): string {
  return `saves/${gameId}/${createdAt}.png`;
}

interface ArchiveEntry {
  gameId: string;
  createdAt: number;
  kind: SaveKind;
  label?: string;
  size: number;
  offset: number;
  /** Format 2 only: hex SHA-256 of the entry's own bytes. */
  sha256?: string;
  thumbSize?: number;
  thumbOffset?: number;
  /** Format 2 only. */
  thumbSha256?: string;
}

interface ArchiveManifest {
  format: number;
  exportedAt: number;
  entries: ArchiveEntry[];
}

/** Strip control/format/surrogate characters and clamp — an imported label is not trusted text. */
function clampLabel(label: unknown): string | undefined {
  if (typeof label !== 'string') return undefined;
  const clean = label.replace(/[^\P{C}\s]/gu, '').replace(/\s+/g, ' ').trim();
  if (clean === '') return undefined;
  return clean.slice(0, MAX_LABEL_LENGTH);
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** One bounded read out of the archive; the whole blob is never materialised. */
async function readSlice(blob: Blob, start: number, length: number): Promise<ArrayBuffer> {
  return blob.slice(start, start + length).arrayBuffer();
}

/** now(), bumped past any existing generation so two saves never share a file. */
async function nextFreeCreatedAt(gameId: string): Promise<number> {
  let candidate = now();
  for (let tries = 0; tries < 1000; tries += 1) {
    if (!(await opfs.exists(savePath(gameId, candidate)))) return candidate;
    candidate += 1;
  }
  throw new Error(`Could not find a free save name for ${gameId}`);
}

export interface ImportResult {
  imported: number;
  skipped: number;
  /** Human-readable problems (unreadable entries, bad paths); never fatal. */
  warnings: string[];
}

/** Newest first. */
export async function listSaves(gameId: string): Promise<SaveRecord[]> {
  const rows = await db.saves.where('gameId').equals(gameId).toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt || (b.id ?? 0) - (a.id ?? 0));
}

/** The generation "Keep going" would restore. */
export async function latestSave(gameId: string): Promise<SaveRecord | null> {
  const saves = await listSaves(gameId);
  return saves.length > 0 ? saves[0] : null;
}

/** The bytes behind a save row (a File, so callers can check size/type). */
export async function readSave(save: SaveRecord): Promise<File> {
  return opfs.readFile(save.opfsPath);
}

/** Delete every generation of one game (rows + files). */
export async function deleteSaves(gameId: string): Promise<void> {
  await db.saves.where('gameId').equals(gameId).delete();
  try {
    await opfs.remove(`saves/${gameId}`, { recursive: true });
  } catch (err) {
    if ((err as Error).name !== 'NotFoundError') throw err;
  }
}

async function deleteGeneration(save: SaveRecord): Promise<void> {
  for (const path of [save.opfsPath, save.thumbPath]) {
    if (!path) continue;
    try {
      await opfs.remove(path);
    } catch (err) {
      if ((err as Error).name !== 'NotFoundError') await logEvent('warn', 'Could not delete save file', { detail: { path, error: String(err) } });
    }
  }
  if (save.id !== undefined) await db.saves.delete(save.id);
}

/** Drop everything except the newest KEEP_GENERATIONS rows of a game. */
export async function pruneSaves(gameId: string): Promise<number> {
  const saves = await listSaves(gameId);
  let deleted = 0;
  for (const save of saves.slice(KEEP_GENERATIONS)) {
    await deleteGeneration(save);
    deleted += 1;
  }
  return deleted;
}

/**
 * Write a new generation and return its row. `data` is the runtime's save
 * payload; `thumb` an optional PNG screenshot for the parent UI.
 */
export async function addSave(
  gameId: string,
  kind: SaveKind,
  data: Blob,
  thumb?: Blob,
): Promise<SaveRecord> {
  if (!GAME_ID_PATTERN.test(gameId)) throw new Error(`Unsafe gameId for a save path: ${JSON.stringify(gameId)}`);
  const createdAt = await nextFreeCreatedAt(gameId);
  const opfsPath = savePath(gameId, createdAt);
  await opfs.writeFile(opfsPath, data);
  let thumbFile: string | undefined;
  if (thumb) {
    thumbFile = thumbPath(gameId, createdAt);
    await opfs.writeFile(thumbFile, thumb);
  }
  const record: SaveRecord = { gameId, createdAt, kind, opfsPath };
  if (thumbFile) record.thumbPath = thumbFile;
  record.id = await db.saves.add(record);
  await pruneSaves(gameId);
  return record;
}

/** One blob holding every save generation currently in the database (format RLS2). */
export async function exportAllSaves(): Promise<Blob> {
  const rows = await db.saves.orderBy('createdAt').toArray();
  const entries: ArchiveEntry[] = [];
  const parts: BlobPart[] = [];
  let cursor = 0;

  for (const row of rows) {
    if (row.kind === 'native') continue; // a marker: the progress is in js-dos' own storage
    let bytes: ArrayBuffer;
    try {
      bytes = await (await opfs.readFile(row.opfsPath)).arrayBuffer();
    } catch (err) {
      await logEvent('warn', 'Save file missing during export', {
        gameId: row.gameId,
        detail: { opfsPath: row.opfsPath, error: String(err) },
      });
      continue;
    }
    const entry: ArchiveEntry = {
      gameId: row.gameId,
      createdAt: row.createdAt,
      kind: row.kind,
      size: bytes.byteLength,
      offset: cursor,
      sha256: await sha256Hex(bytes),
    };
    if (row.label !== undefined) entry.label = row.label;
    parts.push(bytes);
    cursor += bytes.byteLength;

    if (row.thumbPath) {
      try {
        const thumb = await (await opfs.readFile(row.thumbPath)).arrayBuffer();
        entry.thumbOffset = cursor;
        entry.thumbSize = thumb.byteLength;
        entry.thumbSha256 = await sha256Hex(thumb);
        parts.push(thumb);
        cursor += thumb.byteLength;
      } catch (err) {
        await logEvent('warn', 'Save thumbnail missing during export', {
          gameId: row.gameId,
          detail: { opfsPath: row.thumbPath, error: String(err) },
        });
      }
    }
    entries.push(entry);
  }

  const manifest: ArchiveManifest = { format: 2, exportedAt: Date.now(), entries };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(ARCHIVE_HEADER_BYTES + manifestBytes.length);
  header.set(new TextEncoder().encode(ARCHIVE_MAGIC), 0);
  new DataView(header.buffer).setUint32(4, manifestBytes.length, false);
  header.set(manifestBytes, ARCHIVE_HEADER_BYTES);
  return new Blob([header, ...parts], { type: 'application/octet-stream' });
}

/**
 * Restore an archive produced by exportAllSaves (RLS2), or by an older build (RLS1).
 * Nothing is read before `blob.size` and the header have been checked.
 */
export async function importSaves(blob: Blob): Promise<ImportResult> {
  const result: ImportResult = { imported: 0, skipped: 0, warnings: [] };
  if (typeof blob?.size !== 'number') throw new Error('Not a save archive (no readable file)');
  if (blob.size > MAX_IMPORT_BYTES) {
    throw new Error(`Save archive is too large (${Math.floor(MAX_IMPORT_BYTES / (1024 * 1024))} MB limit)`);
  }
  if (blob.size < ARCHIVE_HEADER_BYTES) throw new Error('Save archive is too small to be valid');

  const header = new Uint8Array(await readSlice(blob, 0, ARCHIVE_HEADER_BYTES));
  const magic = new TextDecoder().decode(header.subarray(0, ARCHIVE_MAGIC.length));
  if (magic !== ARCHIVE_MAGIC && magic !== ARCHIVE_MAGIC_V1) {
    throw new Error(`Not a save archive (magic ${JSON.stringify(magic)})`);
  }
  const format = magic === ARCHIVE_MAGIC ? 2 : 1;
  const manifestLength = new DataView(header.buffer).getUint32(4, false);
  if (manifestLength > MAX_MANIFEST_BYTES) throw new Error('Save archive manifest is too large');
  if (ARCHIVE_HEADER_BYTES + manifestLength > blob.size) throw new Error('Save archive manifest is truncated');

  let manifest: ArchiveManifest;
  try {
    const json = new TextDecoder().decode(new Uint8Array(await readSlice(blob, ARCHIVE_HEADER_BYTES, manifestLength)));
    manifest = JSON.parse(json) as ArchiveManifest;
  } catch (err) {
    throw new Error('Save archive manifest is not JSON', { cause: err });
  }
  if (manifest.format !== format || !Array.isArray(manifest.entries)) {
    throw new Error(`Unsupported save archive format ${String(manifest.format)}`);
  }
  if (manifest.entries.length > MAX_IMPORT_ENTRIES) {
    throw new Error(`Save archive has too many entries (${MAX_IMPORT_ENTRIES} limit)`);
  }
  if (format === 1) {
    result.warnings.push('This backup was written by an older version and carries no per-save checksums.');
  }

  const payloadStart = ARCHIVE_HEADER_BYTES + manifestLength;
  const payloadBytes = blob.size - payloadStart;
  const seenPerGame = new Map<string, number>();
  const touchedGames = new Set<string>();

  for (const entry of manifest.entries) {
    const problem = validateEntry(entry, payloadBytes);
    if (problem) {
      result.warnings.push(problem);
      continue;
    }
    if (!GAME_ID_PATTERN.test(entry.gameId)) {
      result.warnings.push(`Unsafe gameId in archive: ${JSON.stringify(entry.gameId)}`);
      continue;
    }
    // SEC-SAVE-ORPHAN: a save for a game that is not installed is not ours to keep.
    if (!(await db.games.get(entry.gameId))) {
      result.warnings.push(`Skipped a save for "${entry.gameId}" — that game is not installed.`);
      continue;
    }
    const perGame = (seenPerGame.get(entry.gameId) ?? 0) + 1;
    if (perGame > MAX_ENTRIES_PER_GAME) {
      if (perGame === MAX_ENTRIES_PER_GAME + 1) {
        result.warnings.push(`More than ${MAX_ENTRIES_PER_GAME} saves for "${entry.gameId}" in the archive; the rest were skipped.`);
      }
      continue;
    }
    seenPerGame.set(entry.gameId, perGame);

    const existing = await db.saves.where('gameId').equals(entry.gameId).toArray();
    if (existing.some((row) => row.createdAt === entry.createdAt)) {
      result.skipped += 1;
      continue;
    }

    const bytes = await readSlice(blob, payloadStart + entry.offset, entry.size);
    if (format === 2) {
      const expected = typeof entry.sha256 === 'string' ? entry.sha256.toLowerCase() : '';
      const actual = await sha256Hex(bytes);
      if (expected === '' || expected !== actual) {
        result.warnings.push(
          `Save "${entry.gameId}" @ ${entry.createdAt} is damaged or was tampered with (checksum ${expected === '' ? 'missing' : 'mismatch'}); not restored.`,
        );
        continue;
      }
    }
    const record: SaveRecord = {
      gameId: entry.gameId,
      createdAt: entry.createdAt,
      kind: entry.kind,
      opfsPath: savePath(entry.gameId, entry.createdAt),
    };
    const label = clampLabel(entry.label);
    if (label !== undefined) record.label = label;
    await opfs.writeFile(record.opfsPath, new Blob([bytes], { type: 'application/octet-stream' }));
    if (entry.thumbOffset !== undefined && entry.thumbSize !== undefined) {
      const thumb = await readSlice(blob, payloadStart + entry.thumbOffset, entry.thumbSize);
      if (format === 2 && typeof entry.thumbSha256 === 'string' && entry.thumbSha256.toLowerCase() !== (await sha256Hex(thumb))) {
        await logEvent('warn', 'Save thumbnail failed its checksum on import', { gameId: entry.gameId });
      } else {
        record.thumbPath = thumbPath(entry.gameId, entry.createdAt);
        await opfs.writeFile(record.thumbPath, new Blob([thumb], { type: 'image/png' }));
      }
    }
    record.id = await db.saves.add(record);
    touchedGames.add(entry.gameId);
    result.imported += 1;
  }

  for (const gameId of touchedGames) {
    await pruneSaves(gameId);
  }
  return result;
}

function validateEntry(entry: ArchiveEntry, payloadBytes: number): string | null {
  if (typeof entry !== 'object' || entry === null) return 'Archive entry is not an object';
  if (typeof entry.gameId !== 'string' || entry.gameId.length === 0) return 'Archive entry has no gameId';
  if (typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt) || entry.createdAt < 0) {
    return `Archive entry ${entry.gameId} has a bad createdAt`;
  }
  if (entry.kind !== 'fs' && entry.kind !== 'snapshot') return `Archive entry ${entry.gameId} has unknown kind`;
  if (!Number.isInteger(entry.size) || !Number.isInteger(entry.offset) || entry.size < 0 || entry.offset < 0) {
    return `Archive entry ${entry.gameId} has a bad offset/size`;
  }
  if (entry.offset + entry.size > payloadBytes) return `Archive entry ${entry.gameId} points past the payload`;
  if (entry.thumbOffset !== undefined && entry.thumbSize !== undefined) {
    if (!Number.isInteger(entry.thumbOffset) || !Number.isInteger(entry.thumbSize) || entry.thumbSize < 0 || entry.thumbOffset < 0) {
      return `Archive entry ${entry.gameId} has a bad thumbnail offset/size`;
    }
    if (entry.thumbOffset + entry.thumbSize > payloadBytes) return `Archive entry ${entry.gameId} thumbnail points past the payload`;
  }
  return null;
}

/** Total bytes used by saves (for /admin/storage). */
export async function saveUsage(): Promise<number> {
  try {
    return await opfs.dirSize('saves');
  } catch (err) {
    if ((err as Error).name === 'NotFoundError') return 0;
    throw err;
  }
}
