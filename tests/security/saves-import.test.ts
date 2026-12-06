/**
 * SEC-SAVES: hostile RLS1 archives through src/lib/saves.ts importSaves() —
 * the one code path that takes attacker-shaped bytes (a file the parent
 * downloads from a USB stick or a forum post and clicks "Import") and turns
 * them into OPFS files + IndexedDB rows.
 *
 * The format is uncompressed (docs/security-review.md §SEC-SAVES-BOMB: no
 * decompression amplification by construction), so the interesting failures are
 * path/identity spoofing, unbounded reads, and integrity.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import { ARCHIVE_MAGIC, __setNow, importSaves, listSaves } from '../../src/lib/saves';

const CLOCK = 1_700_000_000_000;
let clock = CLOCK;

interface Entry {
  gameId: string;
  createdAt: number;
  kind: string;
  size: number;
  offset: number;
  thumbSize?: number;
  thumbOffset?: number;
  label?: string;
}

function archive(entries: Entry[], payload: Uint8Array, manifestLengthOverride?: number): Blob {
  const manifest = JSON.stringify({ format: 1, exportedAt: CLOCK, entries });
  const manifestBytes = new TextEncoder().encode(manifest);
  const length = manifestLengthOverride ?? manifestBytes.length;
  const header = new Uint8Array(8 + manifestBytes.length);
  header.set(new TextEncoder().encode(ARCHIVE_MAGIC), 0);
  new DataView(header.buffer).setUint32(4, length, false);
  header.set(manifestBytes, 8);
  return new Blob([header, payload as unknown as BlobPart]);
}

const PAYLOAD = new TextEncoder().encode('saved-game-bytes');

async function topDirs(): Promise<string[]> {
  return (await opfs.listDir('')).filter((e) => e.kind === 'directory').map((e) => e.name);
}

beforeEach(async () => {
  clock = CLOCK;
  __setNow(() => clock);
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
  await clearAllTables();
});

describe('saves import: malformed and hostile archives', () => {
  it('rejects wrong magic, a truncated manifest and a non-numeric manifest length', async () => {
    await expect(importSaves(new Blob(['nope']))).rejects.toThrow(/too small/);
    await expect(importSaves(new Blob([new TextEncoder().encode('XXXX'), new Uint8Array(40)]))).rejects.toThrow(/Not a save archive/);
    const truncated = archive([], new Uint8Array(0), 10_000);
    await expect(importSaves(truncated)).rejects.toThrow(/manifest is truncated/);
    // manifest length 4, manifest bytes "{" — payload starts exactly at EOF.
    const badJson = new Uint8Array(12);
    badJson.set(new TextEncoder().encode(ARCHIVE_MAGIC), 0);
    new DataView(badJson.buffer).setUint32(4, 4, false);
    badJson.set(new TextEncoder().encode('{"a"'), 8);
    await expect(importSaves(new Blob([badJson]))).rejects.toThrow(/not JSON/);
    expect(await db.saves.count()).toBe(0);
    expect(await topDirs()).toEqual([]);
  });

  it('drops entries that escape, spoof an id, lie about their offsets or carry a bad kind', async () => {
    const hostile: Entry[] = [
      { gameId: '../../../../etc/passwd', createdAt: 1, kind: 'fs', size: 4, offset: 0 },
      { gameId: 'a/b', createdAt: 2, kind: 'fs', size: 4, offset: 0 },
      { gameId: '', createdAt: 3, kind: 'fs', size: 4, offset: 0 },
      { gameId: 'C:windows', createdAt: 4, kind: 'fs', size: 4, offset: 0 },
      { gameId: '..a..', createdAt: 5, kind: 'fs', size: 4, offset: 0 }, // leading dots: rejected by the id pattern
      { gameId: 'msb3', createdAt: 6, kind: 'not-a-kind', size: 4, offset: 0 },
      { gameId: 'msb3', createdAt: 7, kind: 'fs', size: 1_000_000, offset: 0 }, // past the payload
      { gameId: 'msb3', createdAt: 8, kind: 'fs', size: 4, offset: 1_000_000 }, // past the payload
      { gameId: 'msb3', createdAt: 9, kind: 'fs', size: -1, offset: 0 },
      { gameId: 'msb3', createdAt: 10, kind: 'fs', size: 4, offset: 0, thumbSize: 99, thumbOffset: 99 },
      { gameId: 'msb3', createdAt: 11, kind: 'fs', size: 4, offset: 0 }, // the one good entry
    ];
    const result = await importSaves(archive(hostile, PAYLOAD));

    expect(result.imported).toBe(1); // only the one good entry
    expect(result.warnings.length).toBe(hostile.length - 1);
    const rows = await db.saves.toArray();
    expect(rows.map((r) => r.gameId)).toEqual(['msb3']);
    for (const row of rows) {
      expect(row.opfsPath.startsWith('saves/')).toBe(true);
      expect(row.opfsPath.includes('..')).toBe(false);
    }
    // Nothing landed outside saves/, and no directory was created above it.
    expect(await opfs.exists('etc')).toBe(false);
    expect(await opfs.exists('etc/passwd')).toBe(false);
    expect(await opfs.exists('passwd')).toBe(false);
    expect(await topDirs()).toEqual(['saves']);
    // A thumb whose offset/size lie past the payload must not be written either.
    expect(await opfs.exists(`saves/msb3/10.png`)).toBe(false);
  });

  // it.fails = the finding. Goes green when importSaves bounds the archive size
  // (reject blob.size > MAX_IMPORT_BYTES) instead of buffering it whole.
  it.fails('SEC-SAVE-MEM (med): the whole archive is read into memory before anything is validated', async () => {
    // There is no size ceiling anywhere in importSaves: it calls
    // blob.arrayBuffer() first, so a 2 GB "saves.rlsaves" is materialised in the
    // tab before the magic bytes are even looked at. On the Pi/low-RAM box that
    // is a tab-killer from one drag-and-drop. Fix: reject
    // `blob.size > MAX_IMPORT_BYTES` (e.g. 256 MB) before reading, and read
    // slices per entry instead of one ArrayBuffer for everything.
    let materialised = 0;
    class WatchedBlob extends Blob {
      override async arrayBuffer(): Promise<ArrayBuffer> {
        materialised += 1;
        return super.arrayBuffer();
      }
    }
    const hostile = new WatchedBlob([new TextEncoder().encode('RLXX'), new Uint8Array(64) as unknown as BlobPart]);
    await expect(importSaves(hostile)).rejects.toThrow(/Not a save archive/);
    expect(materialised, 'importSaves must not buffer the blob before validating it').toBe(0);
  });

  it('SEC-SAVE-COUNT (low): the entry count is unbounded', async () => {
    // 3 000 entries of 0 bytes → 3 000 files + 3 000 IndexedDB rows from one
    // click (pruneSaves caps *per game*, so spread them over many game ids and
    // nothing caps at all). A ceiling on entries/rows per import is cheap.
    const entries: Entry[] = Array.from({ length: 3000 }, (_, i) => ({
      gameId: `game-${i}`,
      createdAt: 1000 + i,
      kind: 'fs',
      size: 0,
      offset: 0,
    }));
    const result = await importSaves(archive(entries, new Uint8Array(0)));
    expect(result.imported).toBe(3000);
    expect(await db.saves.count()).toBe(3000);
  });

  it('SEC-SAVE-ORPHAN (low): saves for games that are not installed are imported anyway', async () => {
    // The rows show up under /admin/saves for a game id the parent never added,
    // and the runtime happily restores those bytes if a game with that id is
    // installed later. Cross-check against db.games before writing.
    const result = await importSaves(archive([{ gameId: 'never-installed', createdAt: 5, kind: 'fs', size: 4, offset: 0 }], PAYLOAD));
    expect(result.imported).toBe(1);
    expect(await db.games.get('never-installed')).toBeUndefined();
    expect((await listSaves('never-installed')).length).toBe(1);
  });

  it('SEC-SAVE-NODIGEST (low): the format carries no per-entry checksum, unlike every download', async () => {
    // acquire.ts refuses to commit a file whose sha1 does not match; RLS1 has no
    // digest at all, so a corrupted or tampered archive is imported silently and
    // later restored into a running game. Propose format 2 with a sha1 per entry
    // (and show the hash in /admin/saves so the parent can compare).
    const one: Entry[] = [{ gameId: 'msb3', createdAt: 7, kind: 'fs', size: PAYLOAD.length, offset: 0 }];
    const result = await importSaves(archive(one, PAYLOAD));
    expect(result.imported).toBe(1);
    expect(JSON.stringify(result)).not.toMatch(/sha1|digest/);
    const [row] = await db.saves.toArray();
    expect(row).not.toHaveProperty('sha1');
  });

  it('SEC-SAVE-LABEL (low): a hostile label is stored verbatim (React escapes it, the export file name does not)', async () => {
    const entries: Entry[] = [
      { gameId: 'msb3', createdAt: 9, kind: 'fs', size: 4, offset: 0, label: '</script><img src=x onerror=alert(1)>' },
    ];
    await importSaves(archive(entries, PAYLOAD));
    const [row] = await db.saves.toArray();
    // Stored as-is; every render path we audited (admin/Saves.tsx) interpolates
    // it as a React text child, so it renders as text. Recorded so that anyone
    // later building an innerHTML/export-file-name path knows the field is dirty.
    expect(row.label).toContain('<img');
  });
});
