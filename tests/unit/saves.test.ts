import { beforeEach, beforeAll, describe, expect, it } from 'vitest';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import {
  ARCHIVE_MAGIC,
  ARCHIVE_MAGIC_V1,
  KEEP_GENERATIONS,
  __setNow,
  addSave,
  deleteSaves,
  exportAllSaves,
  importSaves,
  latestSave,
  listSaves,
  pruneSaves,
  readSave,
  saveUsage,
} from '../../src/lib/saves';

let clock = 1_700_000_000_000;

function blob(text: string): Blob {
  return new Blob([text], { type: 'application/octet-stream' });
}

async function fileNames(path: string): Promise<string[]> {
  return (await opfs.listDir(path)).map((entry) => entry.name);
}

beforeAll(() => {
  opfs.__setOpfsBackend('memory');
});

beforeEach(async () => {
  __setNow(() => clock);
  opfs.__resetMemoryOpfs();
  await clearAllTables();
});

describe('addSave', () => {
  it('writes saves/<gameId>/<createdAt>.bin plus a row', async () => {
    const save = await addSave('msb3', 'fs', blob('cdrom-state'), blob('png-bytes'));
    expect(save).toMatchObject({
      gameId: 'msb3',
      createdAt: clock,
      kind: 'fs',
      opfsPath: `saves/msb3/${clock}.bin`,
      thumbPath: `saves/msb3/${clock}.png`,
    });
    expect(save.id).toBeTypeOf('number');
    expect(await db.saves.count()).toBe(1);
    expect(await (await readSave(save)).text()).toBe('cdrom-state');
    expect(await (await opfs.readFile(save.thumbPath as string)).text()).toBe('png-bytes');
    expect(await fileNames('saves/msb3')).toEqual([`${clock}.bin`, `${clock}.png`]);
    expect(await saveUsage()).toBe('cdrom-state'.length + 'png-bytes'.length);
    expect(await latestSave('msb3')).toMatchObject({ createdAt: clock });
    expect(await latestSave('other')).toBeNull();
  });

  it('refuses unsafe game ids', async () => {
    for (const bad of ['../evil', 'a/b', '', 'C:dump']) {
      await expect(addSave(bad, 'fs', blob('x'))).rejects.toThrow(/Unsafe gameId/);
    }
    expect(await db.saves.count()).toBe(0);
  });

  it('never reuses a file name even inside one millisecond', async () => {
    const a = await addSave('msb3', 'fs', blob('one'));
    const b = await addSave('msb3', 'fs', blob('two'));
    expect(a.opfsPath).not.toBe(b.opfsPath);
    expect(await (await readSave(a)).text()).toBe('one');
    expect(await (await readSave(b)).text()).toBe('two');
  });
});

describe('pruning', () => {
  it(`keeps the newest ${KEEP_GENERATIONS} generations and deletes the rest`, async () => {
    const created: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      clock += 1_000;
      created.push(clock);
      const save = await addSave('msb3', 'snapshot', blob(`state ${i}`), blob('thumb'));
      expect(save.createdAt).toBe(clock);
    }
    const remaining = await listSaves('msb3');
    expect(remaining).toHaveLength(KEEP_GENERATIONS);
    expect(remaining.map((save) => save.createdAt)).toEqual([created[4], created[3], created[2]]);
    expect(await fileNames('saves/msb3')).toEqual([
      `${created[2]}.bin`,
      `${created[2]}.png`,
      `${created[3]}.bin`,
      `${created[3]}.png`,
      `${created[4]}.bin`,
      `${created[4]}.png`,
    ]);
    expect(await opfs.exists(`saves/msb3/${created[0]}.bin`)).toBe(false);
    expect(await opfs.exists(`saves/msb3/${created[1]}.png`)).toBe(false);
    expect(await latestSave('msb3')).toMatchObject({ createdAt: created[4] });
    expect(await pruneSaves('msb3')).toBe(0); // idempotent
  });

  it('prunes per game, not globally', async () => {
    for (const gameId of ['msb3', 'math-blaster']) {
      for (let i = 0; i < 4; i += 1) {
        clock += 10;
        await addSave(gameId, 'fs', blob(`${gameId}-${i}`));
      }
    }
    expect(await listSaves('msb3')).toHaveLength(3);
    expect(await listSaves('math-blaster')).toHaveLength(3);
    expect(await db.saves.count()).toBe(6);
  });
});

describe('deleteSaves', () => {
  it('removes rows and files for one game', async () => {
    clock += 5;
    await addSave('msb3', 'fs', blob('a'));
    clock += 5;
    await addSave('math-blaster', 'fs', blob('b'));
    await deleteSaves('msb3');
    expect(await db.saves.count()).toBe(1);
    expect(await opfs.exists('saves/msb3')).toBe(false);
    expect(await opfs.exists('saves/math-blaster')).toBe(true);
    await expect(deleteSaves('msb3')).resolves.toBeUndefined(); // deleting twice is fine
  });
});

/** importSaves() skips saves for a game that is not installed (SEC-SAVE-ORPHAN). */
async function installGame(id: string): Promise<void> {
  await db.games.put({
    id,
    recipeId: id,
    title: id,
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 10,
    installedAt: 1,
    launch: {},
  });
}

describe('export / import', () => {
  it('keeps a native marker as the newest generation but leaves it out of the export', async () => {
    await installGame('msb3');
    clock += 1_000;
    await addSave('msb3', 'fs', blob('msb3 save one'));
    clock += 1_000;
    // js-dos' own copy holds the progress (too large to duplicate): an empty marker with a thumbnail.
    await addSave('msb3', 'native', new Blob([]), blob('thumb-native'));
    expect((await latestSave('msb3'))?.kind).toBe('native');

    const archive = await exportAllSaves();
    await deleteSaves('msb3');
    const result = await importSaves(archive);
    expect(result.imported).toBe(1);
    expect((await listSaves('msb3')).map((save) => save.kind)).toEqual(['fs']);
  });

  it('round-trips every generation into one blob', async () => {
    await installGame('msb3');
    await installGame('math-blaster');
    clock += 1_000;
    await addSave('msb3', 'fs', blob('msb3 save one'), blob('thumb-one'));
    clock += 1_000;
    await addSave('msb3', 'snapshot', blob('msb3 snapshot two'));
    clock += 1_000;
    await addSave('math-blaster', 'fs', blob('math blaster save'), blob('thumb-math'));

    const archive = await exportAllSaves();
    expect(archive.type).toBe('application/octet-stream');
    expect(new TextDecoder().decode(new Uint8Array(await archive.slice(0, 4).arrayBuffer()))).toBe(
      ARCHIVE_MAGIC,
    );

    await deleteSaves('msb3');
    await deleteSaves('math-blaster');
    expect(await db.saves.count()).toBe(0);

    const result = await importSaves(archive);
    expect(result).toEqual({ imported: 3, skipped: 0, warnings: [] }); // RLS2 carries its own checksums
    expect(await db.saves.count()).toBe(3);

    const msb3 = await listSaves('msb3');
    expect(msb3.map((save) => save.kind)).toEqual(['snapshot', 'fs']);
    expect(await (await readSave(msb3[1])).text()).toBe('msb3 save one');
    expect(await (await opfs.readFile(msb3[1].thumbPath as string)).text()).toBe('thumb-one');
    expect(await (await readSave(await latestSave('math-blaster') as never)).text()).toBe('math blaster save');
    expect(await fileNames('saves/msb3')).toEqual([
      `${clock - 2000}.bin`,
      `${clock - 2000}.png`,
      `${clock - 1000}.bin`,
    ]);

    // re-importing the same archive is a no-op
    const again = await importSaves(archive);
    expect(again).toEqual({ imported: 0, skipped: 3, warnings: [] });
    expect(await db.saves.count()).toBe(3);
  });

  it('refuses non-archive blobs', async () => {
    await expect(importSaves(blob('hello'))).rejects.toThrow(/too small|magic/i);
    await expect(importSaves(new Blob(['NOPE', new Uint8Array(40)]))).rejects.toThrow(/Not a save archive/);
  });

  it('skips entries that point outside the payload or name an unsafe game', async () => {
    await installGame('ok');
    await installGame('far');
    await installGame('weird');
    // A first-format archive: no per-entry checksums, which importSaves must report.
    const manifest = {
      format: 1,
      exportedAt: Date.now(),
      entries: [
        { gameId: 'ok', createdAt: 42, kind: 'fs', size: 3, offset: 0 },
        { gameId: '../evil', createdAt: 43, kind: 'fs', size: 3, offset: 0 },
        { gameId: 'far', createdAt: 44, kind: 'fs', size: 900, offset: 500 },
        { gameId: 'weird', createdAt: 45, kind: 'tape', size: 3, offset: 0 },
      ],
    };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const header = new Uint8Array(8 + manifestBytes.length);
    header.set(new TextEncoder().encode(ARCHIVE_MAGIC_V1), 0);
    new DataView(header.buffer).setUint32(4, manifestBytes.length, false);
    header.set(manifestBytes, 8);
    const archive = new Blob([header, new Uint8Array([1, 2, 3])]);

    const result = await importSaves(archive);
    expect(result.imported).toBe(1);
    expect(result.warnings).toHaveLength(4); // three bad entries + the missing-checksum notice
    expect(await listSaves('ok')).toHaveLength(1);
    expect(await opfs.exists(`saves/ok/42.bin`)).toBe(true);
    expect(await opfs.exists('saves/evil')).toBe(false);
    expect(await opfs.exists(`saves/ok/42.bin`)).toBe(true);
    expect(await (await readSave((await listSaves('ok'))[0])).text()).toBe('\u0001\u0002\u0003');
  });

  it('prunes to the kept generations after import', async () => {
    await installGame('msb3');
    const rows = Array.from({ length: 5 }, (_unused, i) => ({
      gameId: 'msb3',
      createdAt: 100 + i,
      kind: 'fs' as const,
      size: 2,
      offset: 2 * i,
    }));
    const manifest = { format: 1, exportedAt: Date.now(), entries: rows };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const header = new Uint8Array(8 + manifestBytes.length);
    header.set(new TextEncoder().encode(ARCHIVE_MAGIC_V1), 0);
    new DataView(header.buffer).setUint32(4, manifestBytes.length, false);
    header.set(manifestBytes, 8);
    const archive = new Blob([header, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])]);

    expect((await importSaves(archive)).imported).toBe(5);
    const kept = await listSaves('msb3');
    expect(kept).toHaveLength(KEEP_GENERATIONS);
    expect(kept.map((save) => save.createdAt)).toEqual([104, 103, 102]);
    expect(await fileNames('saves/msb3')).toEqual(['102.bin', '103.bin', '104.bin']);
  });
});
