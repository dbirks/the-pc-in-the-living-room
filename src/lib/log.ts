/**
 * Diagnostics log: everything surprising (download retries, runtime crashes,
 * save failures) lands in db.logs and is shown at /admin/diagnostics.
 * logEvent never throws — a broken logger must not break gameplay.
 */
import { db } from './db';
import type { LogLevel, LogRecord } from './types';

/** Rows kept; older entries are trimmed after each write. */
export const LOG_RETENTION = 500;

export interface LogEventOptions {
  gameId?: string;
  /** Structured extras; must survive structured clone. */
  detail?: unknown;
}

async function append(level: LogLevel, message: string, opts: LogEventOptions): Promise<void> {
  const record: LogRecord = {
    at: Date.now(),
    level,
    message: typeof message === 'string' && message.length > 0 ? message : '(empty message)',
  };
  if (opts.gameId !== undefined) record.gameId = opts.gameId;
  if (opts.detail !== undefined) record.detail = opts.detail;
  await db.logs.add(record);
}

/** Delete all but the newest LOG_RETENTION rows (insertion order). */
export async function trimLogs(): Promise<void> {
  const count = await db.logs.count();
  const excess = count - LOG_RETENTION;
  if (excess <= 0) return;
  const doomed = await db.logs.orderBy(':id').limit(excess).primaryKeys();
  await db.logs.bulkDelete(doomed as number[]);
}

/** Write a diagnostics event. Swallows every error, including quota failures. */
export async function logEvent(
  level: LogLevel,
  message: string,
  opts: LogEventOptions = {},
): Promise<void> {
  try {
    await append(level, message, opts);
    await trimLogs();
  } catch {
    try {
      // `detail` may hold something un-cloneable (a DOM handle, a proxy): retry
      // with a plain-text version of it.
      await append(level, message, {
        gameId: opts.gameId,
        detail: opts.detail === undefined ? undefined : { unserializable: String(opts.detail) },
      });
    } catch {
      /* the log is best-effort; dropping it is acceptable, throwing is not */
    }
  }
}

/** Newest first, optionally filtered. Used by /admin/diagnostics. */
export async function readLogs(opts: { level?: LogLevel; gameId?: string; limit?: number } = {}): Promise<LogRecord[]> {
  let rows = await db.logs.orderBy(':id').reverse().toArray();
  if (opts.level) rows = rows.filter((row) => row.level === opts.level);
  if (opts.gameId) rows = rows.filter((row) => row.gameId === opts.gameId);
  return opts.limit === undefined ? rows : rows.slice(0, opts.limit);
}

/** Wipe the diagnostics log. */
export async function clearLogs(): Promise<void> {
  await db.logs.clear();
}
