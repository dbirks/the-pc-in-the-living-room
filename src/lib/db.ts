/**
 * Dexie schema + the small set of queries the app needs from IndexedDB.
 * Table/index definitions follow docs/ARCHITECTURE.md ("Data") exactly.
 *
 * Note on the `approved` index: booleans are not valid IndexedDB keys, so rows
 * with `approved: false` simply don't appear in that index. Queries therefore
 * filter `approved` in JS instead of using the index (see
 * listApprovedReadyGames). The index is declared anyway because the schema
 * contract lists it — it is still usable for `approved === true` lookups.
 */
import Dexie from 'dexie';
import type { Table } from 'dexie';
import type {
  GameRecord,
  InstallRecord,
  LogRecord,
  SaveRecord,
  SettingRecord,
} from './types';

export const DB_NAME = 'retro-learning';
export const DB_VERSION = 1;

export class RetroDB extends Dexie {
  settings!: Table<SettingRecord, string>;
  games!: Table<GameRecord, string>;
  installs!: Table<InstallRecord, string>;
  saves!: Table<SaveRecord, number>;
  logs!: Table<LogRecord, number>;

  constructor(name: string = DB_NAME) {
    super(name);
    this.version(DB_VERSION).stores({
      settings: '&key',
      games: '&id, status, approved, lastPlayedAt',
      installs: '&gameId, state',
      saves: '++id, gameId, createdAt',
      logs: '++id, at, gameId',
    });
  }
}

export const db = new RetroDB();

/** Read one settings value (undefined when the key was never written). */
export async function getSetting<T>(key: string): Promise<T | undefined> {
  const row = await db.settings.get(key);
  return row === undefined ? undefined : (row.value as T);
}

/** Write one settings value (creates the row when missing). */
export async function setSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

/** True once the parent has chosen a password. */
export async function isSetUp(): Promise<boolean> {
  return (await getSetting<boolean>('setupDone')) === true;
}

/** Newest first; games never played sort after games that have been played. */
export function compareForShelf(a: GameRecord, b: GameRecord): number {
  const by = (g: GameRecord): number => (typeof g.lastPlayedAt === 'number' ? g.lastPlayedAt : -1);
  const diff = by(b) - by(a);
  if (diff !== 0) return diff;
  return a.title.localeCompare(b.title);
}

/** Games a child may see and play: installed, ready, and parent-approved. */
export async function listApprovedReadyGames(): Promise<GameRecord[]> {
  const rows = await db.games.where('status').equals('ready').toArray();
  return rows.filter((game) => game.approved === true).sort(compareForShelf);
}

/** Record that a game was launched, so the shelf can order by recency. */
export async function markPlayed(gameId: string, now: number = Date.now()): Promise<void> {
  await db.games.update(gameId, { lastPlayedAt: now });
}

/**
 * Drop everything (used by tests and a future "factory reset" in admin).
 * Files in OPFS are not touched.
 */
export async function clearAllTables(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
}
