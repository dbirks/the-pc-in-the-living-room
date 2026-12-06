import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DB_NAME,
  RetroDB,
  clearAllTables,
  db,
  getSetting,
  isSetUp,
  listApprovedReadyGames,
  markPlayed,
  setSetting,
} from '../../src/lib/db';
import { LOG_RETENTION, logEvent, readLogs } from '../../src/lib/log';
import * as opfs from '../../src/lib/opfs';
import type { GameRecord, LogRecord } from '../../src/lib/types';

function makeGame(overrides: Partial<GameRecord> & { id: string }): GameRecord {
  return {
    recipeId: `recipe-${overrides.id}`,
    title: overrides.id.toUpperCase(),
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 1024,
    installedAt: 1_000,
    launch: {},
    ...overrides,
  };
}

function indexKeyPaths(tableName: string): string[] {
  const spec = db.tables.find((table) => table.name === tableName)?.schema;
  if (!spec) throw new Error(`table ${tableName} is not in the schema`);
  return [String(spec.primKey.keyPath), ...spec.indexes.map((index) => String(index.keyPath))];
}

describe('RetroDB schema', () => {
  it('is named retro-learning at version 1', () => {
    expect(db.name).toBe(DB_NAME);
    expect(DB_NAME).toBe('retro-learning');
    expect(db.verno).toBe(1);
    expect(new RetroDB('other-db-name').name).toBe('other-db-name');
  });

  it('has the five tables with the documented indexes', () => {
    expect(db.tables.map((table) => table.name).sort()).toEqual(
      ['games', 'installs', 'logs', 'saves', 'settings'],
    );
    expect(indexKeyPaths('settings')).toEqual(['key']);
    expect(indexKeyPaths('games')).toEqual(['id', 'status', 'approved', 'lastPlayedAt']);
    expect(indexKeyPaths('installs')).toEqual(['gameId', 'state']);
    expect(indexKeyPaths('saves')).toEqual(['id', 'gameId', 'createdAt']);
    expect(indexKeyPaths('logs')).toEqual(['id', 'at', 'gameId']);
  });
});

describe('settings', () => {
  it('round-trips values of any type and reports missing keys as undefined', async () => {
    expect(await getSetting('nope')).toBeUndefined();
    await setSetting('setupDone', true);
    expect(await getSetting<boolean>('setupDone')).toBe(true);
    expect(await isSetUp()).toBe(true);
    await setSetting('auth', { saltB64: 'AA==', hashB64: 'BB==', iterations: 310_000 });
    expect(await getSetting<{ iterations: number }>('auth')).toEqual({
      saltB64: 'AA==',
      hashB64: 'BB==',
      iterations: 310_000,
    });
    await setSetting('setupDone', false); // put() overwrites, no duplicate row
    expect(await db.settings.where('key').equals('setupDone').count()).toBe(1);
    expect(await isSetUp()).toBe(false);
  });
});

describe('listApprovedReadyGames', () => {
  beforeEach(clearAllTables);

  it('shows only ready and approved games, newest played first', async () => {
    await db.games.bulkAdd([
      makeGame({ id: 'a', title: 'Alpha', lastPlayedAt: 100 }),
      makeGame({ id: 'b', title: 'Bravo', lastPlayedAt: 300 }),
      makeGame({ id: 'c', title: 'Charlie', lastPlayedAt: 200 }),
      makeGame({ id: 'hidden', title: 'Hidden', approved: false, lastPlayedAt: 900 }),
      makeGame({ id: 'pending', title: 'Pending', status: 'installing', lastPlayedAt: 900 }),
      makeGame({ id: 'broken', title: 'Broken', status: 'broken', lastPlayedAt: 900 }),
      makeGame({ id: 'fresh', title: 'Fresh' }), // never played
    ]);
    expect((await listApprovedReadyGames()).map((game) => game.id)).toEqual([
      'b',
      'c',
      'a',
      'fresh',
    ]);
  });

  it('breaks recency ties on title', async () => {
    await db.games.bulkAdd([
      makeGame({ id: 'z', title: 'Zork I', lastPlayedAt: 500 }),
      makeGame({ id: 'd', title: 'Digger', lastPlayedAt: 500 }),
      makeGame({ id: 'm', title: 'Math Blaster', lastPlayedAt: 500 }),
    ]);
    expect((await listApprovedReadyGames()).map((game) => game.title)).toEqual([
      'Digger',
      'Math Blaster',
      'Zork I',
    ]);
  });

  it('moves a game to the front after markPlayed', async () => {
    await db.games.bulkAdd([
      makeGame({ id: 'a', title: 'Alpha', lastPlayedAt: 100 }),
      makeGame({ id: 'b', title: 'Bravo', lastPlayedAt: 300 }),
    ]);
    await markPlayed('a', 400);
    expect((await listApprovedReadyGames()).map((game) => game.id)).toEqual(['a', 'b']);
    expect((await db.games.get('a'))?.lastPlayedAt).toBe(400);
    await markPlayed('b'); // defaults to Date.now()
    expect((await db.games.get('b'))?.lastPlayedAt).toBeGreaterThan(1_000_000_000_000);
  });
});

describe('logEvent', () => {
  beforeEach(clearAllTables);

  it('stores level, message, gameId and detail, newest first', async () => {
    await logEvent('info', 'installed', { gameId: 'a', detail: { bytes: 12 } });
    await logEvent('error', 'runtime died', { gameId: 'a' });
    const rows = await readLogs();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ level: 'error', message: 'runtime died', gameId: 'a' });
    expect(rows[1].detail).toEqual({ bytes: 12 });
    expect(typeof rows[0].at).toBe('number');
    expect(await readLogs({ level: 'info' })).toHaveLength(1);
    expect(await readLogs({ gameId: 'nope' })).toHaveLength(0);
    expect(await readLogs({ limit: 1 })).toHaveLength(1);
  });

  it('keeps the newest 500 rows', async () => {
    const filler: LogRecord[] = Array.from({ length: LOG_RETENTION + 5 }, (_unused, i) => ({
      at: 1_000 + i,
      level: 'info',
      message: `filler ${i}`,
    }));
    await db.logs.bulkAdd(filler);
    expect(await db.logs.count()).toBe(LOG_RETENTION + 5);
    await logEvent('warn', 'the newest one');
    const rows = await readLogs();
    expect(rows).toHaveLength(LOG_RETENTION);
    expect(rows[0]?.message).toBe('the newest one');
    expect(rows.at(-1)?.message).toBe('filler 6'); // 506 - 500 = the 6 oldest rows were trimmed
  });

  it('never throws, even when the database is broken', async () => {
    const spy = vi.spyOn(db.logs, 'add').mockRejectedValue(new Error('quota gone'));
    await expect(logEvent('error', 'boom', { detail: { huge: 'x' } })).resolves.toBeUndefined();
    expect(await db.logs.count()).toBe(0);
    spy.mockRestore();
  });
});

describe('opfs memory backend (jsdom fallback)', () => {
  beforeEach(() => {
    opfs.__setOpfsBackend('memory');
    opfs.__resetMemoryOpfs();
  });

  it('auto-selects memory when OPFS is unavailable and can be forced', () => {
    expect(opfs.__getOpfsBackend()).toBe('memory');
    opfs.__setOpfsBackend(null);
    expect(opfs.__getOpfsBackend()).toBe('memory'); // jsdom has no navigator.storage.getDirectory
    opfs.__setOpfsBackend('memory');
  });

  it('writes, reads, lists and removes files and directories', async () => {
    await opfs.writeFile('games/a/src/DISK1.001', new Blob(['first']));
    await opfs.writeFile('games/a/src/DISK2.001', new ArrayBuffer(3));
    expect(await opfs.exists('games/a/src/DISK1.001')).toBe(true);
    expect(await opfs.exists('games/a/src/missing.001')).toBe(false);
    expect(await opfs.exists('games/a/src')).toBe(true);
    const file = await opfs.readFile('/games/a/src/DISK1.001'); // leading slash tolerated
    expect(await file.text()).toBe('first');
    expect(file.name).toBe('DISK1.001');
    expect(await opfs.listDir('games/a/src')).toEqual([
      { name: 'DISK1.001', kind: 'file', size: 5 },
      { name: 'DISK2.001', kind: 'file', size: 3 },
    ]);
    expect(await opfs.dirSize('games/a')).toBe(8);
    await opfs.remove('games/a/src/DISK1.001');
    expect(await opfs.listDir('games/a/src')).toHaveLength(1);
    await expect(opfs.remove('games/a')).rejects.toThrow(/not empty/i);
    await expect(opfs.readFile('games/a/src')).rejects.toThrow(/not a file/i);
    await expect(opfs.getDir('games/a/src/DISK2.001', false)).rejects.toThrow(/not found/i);
    await expect(opfs.getDir('games/a/src/DISK2.001', true)).rejects.toThrow(/not a directory/i);
    await opfs.remove('games/a', { recursive: true });
    expect(await opfs.exists('games/a')).toBe(false);
    await expect(opfs.readFile('games/a/nope')).rejects.toThrow(/not found/i);
  });

  it('streams a ReadableStream into a file', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('chunk-a'));
        controller.enqueue(new TextEncoder().encode(':chunk-b'));
        controller.close();
      },
    });
    await opfs.writeFile('bundles/stream.txt', stream);
    expect(await (await opfs.readFile('bundles/stream.txt')).text()).toBe('chunk-a:chunk-b');
  });

  it('serves object URLs and estimates usage', async () => {
    await opfs.writeFile('games/a/cover.jpg', new Blob(['pic'], { type: 'image/jpeg' }));
    expect(await opfs.fileUrl('games/a/cover.jpg')).toMatch(/^blob:/);
    const estimate = await opfs.estimate();
    expect(estimate.usage).toBe(3);
    expect(estimate.quota).toBeGreaterThan(0);
    expect(await opfs.requestPersist()).toBe(false); // memory backend cannot persist
  });

  it('rejects traversal and unsafe segments', async () => {
    for (const bad of ['../etc/passwd', 'games/../../x', 'C:/windows/x', 'games/a\\b']) {
      await expect(opfs.writeFile(bad, new Blob(['x']))).rejects.toThrow(/not allowed|Invalid path/i);
    }
    // nothing was created on the way to those failures
    expect(await opfs.exists('games')).toBe(false);
  });

  it('exposes directories with the same operations via getDir', async () => {
    const dir = await opfs.getDir('games/a');
    expect(dir.path).toBe('games/a');
    await dir.writeFile('bundle/game.jsdos', new Blob(['jsdos']));
    const nested = await dir.getDir('bundle/deep');
    expect(nested.path).toBe('games/a/bundle/deep');
    await nested.writeFile('x.bin', new Blob(['deep']));
    expect(await dir.dirSize('')).toBe(9);
    expect((await dir.listDir('bundle'))[0]).toEqual({ name: 'deep', kind: 'directory' });
  });
});
