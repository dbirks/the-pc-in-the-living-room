/**
 * SEC-SAVES: hostile archives through src/lib/saves.ts importSaves() — the one code
 * path that takes attacker-shaped bytes (a file a parent downloads from a USB stick or a
 * forum post and clicks "Import") and turns them into OPFS files + IndexedDB rows.
 *
 * The format is uncompressed, so there is no decompression amplification by
 * construction; the interesting failures are path/identity spoofing, unbounded reads and
 * integrity. Milestone 7 bounded all three (docs/security-review.md): the archive this
 * build writes is RLS2 — a SHA-256 per entry — and the checksum-less first format
 * (RLS1) still imports, with a warning that says so.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import {
  ARCHIVE_MAGIC,
  ARCHIVE_MAGIC_V1,
  KEEP_GENERATIONS,
  MAX_IMPORT_BYTES,
  MAX_ENTRIES_PER_GAME,
  MAX_IMPORT_ENTRIES,
  MAX_LABEL_LENGTH,
  __setNow,
  exportAllSaves,
  importSaves,
  listSaves,
} from '../../src/lib/saves';
import type { GameRecord } from '../../src/lib/types';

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
  sha256?: string;
  thumbSha256?: string;
}

/** A legacy archive (RLS1, no digests); `manifestLengthOverride` forges the header. */
function archive(entries: Entry[], payload: Uint8Array, manifestLengthOverride?: number): Blob {
  return envelope(ARCHIVE_MAGIC_V1, 1, entries, payload, manifestLengthOverride);
}

/** What this build writes: RLS2, each entry's SHA-256 computed from the payload. */
async function archive2(entries: Array<Omit<Entry, 'sha256' | 'thumbSha256'>>, payload: Uint8Array): Promise<Blob> {
  const withDigests: Entry[] = [];
  for (const entry of entries) {
    withDigests.push({
      ...entry,
      sha256: await sha256Hex(payload.subarray(entry.offset, entry.offset + entry.size)),
    });
  }
  return envelope(ARCHIVE_MAGIC, 2, withDigests, payload);
}

function envelope(
  magic: string,
  format: number,
  entries: Entry[],
  payload: Uint8Array,
  manifestLengthOverride?: number,
): Blob {
  const manifest = JSON.stringify({ format, exportedAt: CLOCK, entries });
  const manifestBytes = new TextEncoder().encode(manifest);
  const length = manifestLengthOverride ?? manifestBytes.length;
  const header = new Uint8Array(8 + manifestBytes.length);
  header.set(new TextEncoder().encode(magic), 0);
  new DataView(header.buffer).setUint32(4, length, false);
  header.set(manifestBytes, 8);
  return new Blob([header, payload as unknown as BlobPart]);
}

// --- SHA-256 straight from WebCrypto, so a hostile archive can be built with a
// *wrong* digest on purpose (the same primitive lib/saves.ts uses, not its code).
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buffer = bytes.slice().buffer as ArrayBuffer;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PAYLOAD = new TextEncoder().encode('saved-game-bytes');

async function topDirs(): Promise<string[]> {
  return (await opfs.listDir('')).filter((e) => e.kind === 'directory').map((e) => e.name);
}

/** importSaves() refuses entries for a game that is not installed — so install them. */
async function installGames(...ids: string[]): Promise<void> {
  const rows: GameRecord[] = ids.map((id) => ({
    id,
    recipeId: id,
    title: id,
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 10,
    installedAt: CLOCK,
    launch: {},
  }));
  for (const row of rows) await db.games.put(row);
}

beforeEach(async () => {
  clock = CLOCK;
  __setNow(() => clock);
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
  await clearAllTables();
});

describe('saves import: malformed and hostile archives', () => {
  it('rejects wrong magic, a truncated manifest and a non-JSON manifest', async () => {
    await expect(importSaves(new Blob(['nope']))).rejects.toThrow(/too small/);
    await expect(importSaves(new Blob([new TextEncoder().encode('XXXX'), new Uint8Array(40)]))).rejects.toThrow(
      /Not a save archive/,
    );
    const truncated = archive([], new Uint8Array(0), 10_000);
    await expect(importSaves(truncated)).rejects.toThrow(/manifest is truncated/);
    // manifest length 4, manifest bytes "{" — payload starts exactly at EOF.
    const badJson = new Uint8Array(12);
    badJson.set(new TextEncoder().encode(ARCHIVE_MAGIC_V1), 0);
    new DataView(badJson.buffer).setUint32(4, 4, false);
    badJson.set(new TextEncoder().encode('{"a"'), 8);
    await expect(importSaves(new Blob([badJson]))).rejects.toThrow(/not JSON/);
    expect(await db.saves.count()).toBe(0);
    expect(await topDirs()).toEqual([]);
  });

  it('drops entries that escape, spoof an id, lie about their offsets or carry a bad kind', async () => {
    await installGames('msb3');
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
    // one warning per bad entry, plus the RLS1 "no checksums" line
    expect(result.warnings.length).toBe(hostile.length);
    expect(result.warnings.join(' ')).toMatch(/older version|checksum/);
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
    expect(await opfs.exists('saves/msb3/10.png')).toBe(false);
  });

  it('SEC-SAVE-MEM (med, FIXED): the archive size is checked before a single byte is read', async () => {
    // There used to be no ceiling at all: importSaves started with blob.arrayBuffer(),
    // so a 2 GB "saves.rlsaves" was materialised in the tab before the magic bytes were
    // looked at — a dead tab from one drag-and-drop on the Pi.
    let materialised = 0;
    class WatchedBlob extends Blob {
      override async arrayBuffer(): Promise<ArrayBuffer> {
        materialised += 1;
        return super.arrayBuffer();
      }
    }
    const hostile = new WatchedBlob([new TextEncoder().encode('RLXX'), new Uint8Array(64) as unknown as BlobPart]);
    await expect(importSaves(hostile)).rejects.toThrow(/Not a save archive/);
    expect(materialised, 'importSaves must read slices, not the whole blob').toBe(0);

    // Over the ceiling: refused on `blob.size` alone, with nothing read and nothing written.
    class OversizedBlob extends Blob {
      override get size(): number {
        return MAX_IMPORT_BYTES + 1;
      }
      override async arrayBuffer(): Promise<ArrayBuffer> {
        throw new Error('must not be read');
      }
      override slice(): Blob {
        throw new Error('must not be sliced');
      }
    }
    await expect(importSaves(new OversizedBlob([]) as unknown as Blob)).rejects.toThrow(/too large/i);
    expect(await db.saves.count()).toBe(0);
  });

  it('SEC-SAVE-COUNT (low, FIXED): both the entry list and the rows per game are capped', async () => {
    // One click used to be allowed to create thousands of files and rows: pruneSaves
    // caps *per game*, so spreading zero-byte entries over 3 000 game ids capped nothing.
    const tooMany = Array.from({ length: MAX_IMPORT_ENTRIES + 1 }, (_unused, i) => ({
      gameId: `game-${i}`,
      createdAt: 1000 + i,
      kind: 'fs',
      size: 0,
      offset: 0,
    }));
    await expect(importSaves(archive(tooMany, new Uint8Array(0)))).rejects.toThrow(/too many entries/i);
    expect(await db.saves.count()).toBe(0); // refused before any write

    // Per game: KEEP_GENERATIONS × 4 entries max, the rest reported as one warning.
    await installGames('msb3');
    const forty = Array.from({ length: 40 }, (_unused, i) => ({
      gameId: 'msb3',
      createdAt: 5000 + i,
      kind: 'fs' as const,
      size: 4,
      offset: 0,
    }));
    const result = await importSaves(archive(forty, PAYLOAD));
    expect(result.imported).toBeLessThanOrEqual(MAX_ENTRIES_PER_GAME); // hard cap during the walk
    expect(result.warnings.join(' ')).toMatch(/more than \d+ saves/i); // and it is reported
    expect(await db.saves.count()).toBeLessThanOrEqual(KEEP_GENERATIONS); // pruning keeps the newest 3
  });

  it('SEC-SAVE-ORPHAN (low, FIXED): a save for a game that is not installed is skipped and reported', async () => {
    // Those rows used to land under a game id the parent never added, and a later
    // install of that id would happily restore them into a running game.
    const result = await importSaves(
      archive([{ gameId: 'never-installed', createdAt: 5, kind: 'fs', size: 4, offset: 0 }], PAYLOAD),
    );
    expect(result.imported).toBe(0);
    expect(result.warnings.join(' ')).toMatch(/not installed/i);
    expect(await db.games.get('never-installed')).toBeUndefined();
    expect(await listSaves('never-installed')).toEqual([]);
    expect(await opfs.exists('saves/never-installed/5.bin')).toBe(false);

    // …and the same entry does import once the game is there.
    await installGames('never-installed');
    expect((await importSaves(archive([{ gameId: 'never-installed', createdAt: 5, kind: 'fs', size: 4, offset: 0 }], PAYLOAD))).imported).toBe(1);
  });

  it('SEC-SAVE-NODIGEST (low, FIXED): this build writes RLS2 with a SHA-256 per entry and verifies it on import', async () => {
    // RLS1 carried no checksum at all, unlike every download in the app: a truncated or
    // tampered archive imported silently and was later restored into a running game.
    await installGames('msb3');
    clock += 1;
    await importSaves(await archive2([{ gameId: 'msb3', createdAt: 7, kind: 'fs', size: PAYLOAD.length, offset: 0 }], PAYLOAD));
    const [row] = await db.saves.toArray();
    expect(row).toBeTruthy();
    expect(await (await opfs.readFile(row.opfsPath)).text()).toBe('saved-game-bytes');

    // The exported archive really does name the format and carry digests.
    const exported = await exportAllSaves();
    expect(new TextDecoder().decode(new Uint8Array(await exported.slice(0, 4).arrayBuffer()))).toBe(ARCHIVE_MAGIC);
    const manifestLength = new DataView(await exported.slice(4, 8).arrayBuffer()).getUint32(0, false);
    const manifest = JSON.parse(
      new TextDecoder().decode(new Uint8Array(await exported.slice(8, 8 + manifestLength).arrayBuffer())),
    ) as { format: number; entries: Array<{ sha256?: string }> };
    expect(manifest.format).toBe(2);
    expect(manifest.entries[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);

    // A payload that does not match its digest is refused, loudly, and nothing is written.
    await db.saves.delete(row.id as number);
    await opfs.remove('saves/msb3/7.bin');
    const forged = await archive2([{ gameId: 'msb3', createdAt: 8, kind: 'fs', size: PAYLOAD.length, offset: 0 }], PAYLOAD);
    const tamperedBytes = new Uint8Array(await forged.arrayBuffer());
    tamperedBytes[tamperedBytes.length - 1] = tamperedBytes[tamperedBytes.length - 1] ^ 0xff; // flip a payload byte
    const tampered = await importSaves(new Blob([tamperedBytes]));
    expect(tampered.imported).toBe(0);
    expect(tampered.warnings.join(' ')).toMatch(/damaged|checksum/i);
    expect(await opfs.exists('saves/msb3/8.bin')).toBe(false);
    expect(await db.saves.count()).toBe(0);
  });

  it('SEC-SAVE-LABEL (low, FIXED): an imported label is clamped and stripped of control characters', async () => {
    // React escapes what it renders, but a stored label is also a candidate file name
    // and a candidate log line, so it is cleaned on the way in (and never used as a
    // file name: /admin/saves names exports retro-learning-saves-<date>.rlsaves).
    await installGames('msb3');
    const entries: Entry[] = [
      {
        gameId: 'msb3',
        createdAt: 9,
        kind: 'fs',
        size: 4,
        offset: 0,
        label: `</script><img src=x onerror=alert(1)>\u0007\u001b break \t${'y'.repeat(500)}`,
      },
    ];
    await importSaves(archive(entries, PAYLOAD));
    const [row] = await db.saves.toArray();
    const label = row.label ?? '';
    expect(label.length, label).toBeLessThanOrEqual(MAX_LABEL_LENGTH);
    // eslint-disable-next-line no-control-regex
    expect(label, label).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
    expect(label, label).not.toMatch(/\s{2,}/); // whitespace collapsed
  });
});
