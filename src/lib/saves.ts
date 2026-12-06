/**
 * Save generations: each save is one OPFS file plus a db row; we keep the
 * newest 3 per game so a broken "Keep going" state can always be rolled back
 * one step, without filling the disk.
 *
 * OPFS layout (docs/ARCHITECTURE.md): saves/<gameId>/<createdAt>.bin (+ .png thumb)
 *
 * Export archive format "RLS1" (uncompressed, self-describing, versioned):
 *
 *   offset  size  field
 *   0       4     magic  ASCII "RLS1"
 *   4       4     uint32 BE, N = manifest length in bytes
 *   8       N     manifest, UTF-8 JSON:
 *                 { format: 1, exportedAt: number, entries: [
 *                   { gameId, createdAt, kind, label?, size, offset,
 *                     thumbSize?, thumbOffset? } ] }
 *   8+N     ...   payload: concatenated save blobs, entry order, each blob
 *                 followed by its thumbnail when one was included
 *
 * `offset`/`thumbOffset` are byte offsets from the start of the payload
 * (8 + N). Importing writes the files first and inserts rows only after each
 * file lands, so a crash mid-import leaves an orphan file (harmless) rather
 * than a row pointing at nothing. Import is idempotent: a (gameId, createdAt)
 * pair already in the database is skipped, not duplicated.
 */
import { db } from './db';
import { logEvent } from './log';
import * as opfs from './opfs';
import type { SaveKind, SaveRecord } from './types';

/** Save generations kept per game. */
export const KEEP_GENERATIONS = 3;
export const ARCHIVE_MAGIC = 'RLS1';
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
  thumbSize?: number;
  thumbOffset?: number;
}

interface ArchiveManifest {
  format: number;
  exportedAt: number;
  entries: ArchiveEntry[];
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

/** One blob holding every save generation currently in the database. */
export async function exportAllSaves(): Promise<Blob> {
  const rows = await db.saves.orderBy('createdAt').toArray();
  const entries: ArchiveEntry[] = [];
  const parts: BlobPart[] = [];
  let cursor = 0;

  for (const row of rows) {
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
    };
    if (row.label !== undefined) entry.label = row.label;
    parts.push(bytes);
    cursor += bytes.byteLength;

    if (row.thumbPath) {
      try {
        const thumb = await (await opfs.readFile(row.thumbPath)).arrayBuffer();
        entry.thumbOffset = cursor;
        entry.thumbSize = thumb.byteLength;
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

  const manifest: ArchiveManifest = { format: 1, exportedAt: Date.now(), entries };
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(ARCHIVE_HEADER_BYTES + manifestBytes.length);
  header.set(new TextEncoder().encode(ARCHIVE_MAGIC), 0);
  new DataView(header.buffer).setUint32(4, manifestBytes.length, false);
  header.set(manifestBytes, ARCHIVE_HEADER_BYTES);
  return new Blob([header, ...parts], { type: 'application/octet-stream' });
}

function sliceBlob(buffer: ArrayBuffer, offset: number, length: number, type: string): Blob {
  return new Blob([new Uint8Array(buffer, offset, length)], { type });
}

/** Restore an archive produced by exportAllSaves. */
export async function importSaves(blob: Blob): Promise<ImportResult> {
  const result: ImportResult = { imported: 0, skipped: 0, warnings: [] };
  const buffer = await blob.arrayBuffer();
  const view = new DataView(buffer);
  if (buffer.byteLength < ARCHIVE_HEADER_BYTES) throw new Error('Save archive is too small to be valid');
  const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, ARCHIVE_MAGIC.length));
  if (magic !== ARCHIVE_MAGIC) throw new Error(`Not a save archive (magic ${JSON.stringify(magic)})`);
  const manifestLength = view.getUint32(4, false);
  const payloadStart = ARCHIVE_HEADER_BYTES + manifestLength;
  if (payloadStart > buffer.byteLength) throw new Error('Save archive manifest is truncated');

  let manifest: ArchiveManifest;
  try {
    const json = new TextDecoder().decode(new Uint8Array(buffer, ARCHIVE_HEADER_BYTES, manifestLength));
    manifest = JSON.parse(json) as ArchiveManifest;
  } catch (err) {
    throw new Error('Save archive manifest is not JSON', { cause: err });
  }
  if (manifest.format !== 1 || !Array.isArray(manifest.entries)) {
    throw new Error(`Unsupported save archive format ${String(manifest.format)}`);
  }

  for (const entry of manifest.entries) {
    const problem = validateEntry(entry, buffer.byteLength - payloadStart);
    if (problem) {
      result.warnings.push(problem);
      continue;
    }
    if (!GAME_ID_PATTERN.test(entry.gameId)) {
      result.warnings.push(`Unsafe gameId in archive: ${JSON.stringify(entry.gameId)}`);
      continue;
    }
    const existing = await db.saves.where('gameId').equals(entry.gameId).toArray();
    if (existing.some((row) => row.createdAt === entry.createdAt)) {
      result.skipped += 1;
      continue;
    }
    const record: SaveRecord = {
      gameId: entry.gameId,
      createdAt: entry.createdAt,
      kind: entry.kind,
      opfsPath: savePath(entry.gameId, entry.createdAt),
    };
    if (entry.label !== undefined) record.label = entry.label;
    await opfs.writeFile(record.opfsPath, sliceBlob(buffer, payloadStart + entry.offset, entry.size, 'application/octet-stream'));
    if (entry.thumbOffset !== undefined && entry.thumbSize !== undefined) {
      record.thumbPath = thumbPath(entry.gameId, entry.createdAt);
      await opfs.writeFile(
        record.thumbPath,
        sliceBlob(buffer, payloadStart + entry.thumbOffset, entry.thumbSize, 'image/png'),
      );
    }
    record.id = await db.saves.add(record);
    result.imported += 1;
  }

  for (const gameId of new Set(manifest.entries.map((entry) => entry.gameId))) {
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
