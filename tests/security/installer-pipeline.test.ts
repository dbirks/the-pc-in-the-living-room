/**
 * SEC-INSTALL: the acquisition/install pipeline (src/lib/installer.ts +
 * src/lib/acquire.ts + the archive-name handling of both builders). Everything
 * runs on the memory OPFS backend with a faked fetch, so "nothing was written
 * outside games/<id>/" is an assertion about the tree, not a wish.
 */
import { createHash } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import { cancelInstall, registerBuilder, resumeInstall, startInstall, unverifiedFilesOf } from '../../src/lib/installer';
import { downloadToOpfs } from '../../src/lib/acquire';
import { normalizeEntryPath } from '../../src/runtime/scummvm-builder';
import { parseJsdosBuild } from '../../src/runtime/jsdos-builder';
import { relayUrl } from '../../src/lib/archive';
import type { Recipe } from '../../src/catalog/types';

const PAYLOAD = new TextEncoder().encode('MZ-the-real-game-content-1234567890');
const TAMPERED = new TextEncoder().encode('MZ-the-ad-instead-of-the-game-98765');
const sha1 = (bytes: Uint8Array): string => createHash('sha1').update(bytes).digest('hex');

let fetched: string[] = [];

function response(status: number, bytes: Uint8Array, headers: Record<string, string> = {}): unknown {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status < 400,
    status,
    headers: { get: (name: string) => lower.get(name.toLowerCase()) ?? null },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    }),
  };
}

const fetchImpl = vi.fn(async (input: string | URL) => {
  const url = String(input);
  fetched.push(url);
  if (url.includes('__ia_thumb.jpg')) return response(200, new TextEncoder().encode('jpeg'));
  if (url.endsWith('/good.zip') || url.startsWith('https://evil.example')) return response(200, PAYLOAD);
  if (url.endsWith('/tampered.zip')) return response(200, TAMPERED);
  if (url.endsWith('/huge.zip')) return response(200, new Uint8Array(4096));
  throw new Error(`unexpected fetch: ${url}`);
}) as unknown as typeof fetch;

function recipe(overrides: Partial<Recipe> & { id: string }): Recipe {
  return {
    title: 'Test Game',
    edition: 'Test Game (test edition)',
    year: 1995,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [],
    build: { mounts: [{ drive: 'c', source: 'ignored' }] },
    compat: { level: 'C1', saves: 'unknown', summary: 'not tested' },
    ...overrides,
  };
}

async function settle(gameId: string): Promise<void> {
  for (let i = 0; i < 60; i += 1) {
    const row = await db.installs.get(gameId);
    if (row && (row.state === 'done' || row.state === 'error' || row.state === 'paused')) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function topDirs(): Promise<string[]> {
  if (!(await opfs.exists('games'))) return [];
  return (await opfs.listDir('')).filter((e) => e.kind === 'directory').map((e) => e.name);
}

async function allFiles(): Promise<string[]> {
  const out: string[] = [];
  const walk = async (path: string): Promise<void> => {
    let entries;
    try {
      entries = await opfs.listDir(path);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.kind === 'file') out.push(`${path}/${entry.name}`);
      else await walk(`${path}/${entry.name}`);
    }
  };
  await walk('');
  return out;
}

beforeEach(async () => {
  fetched = [];
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
  await clearAllTables();
  registerBuilder({
    kind: 'jsdos',
    async build() {
      return { launch: { bundlePath: 'games/test/bundle/game.jsdos' }, sizeBytes: 10 };
    },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('installer: hostile source names (zip slip into OPFS)', () => {
  // Rejected outright — the path would leave games/<id>/src/.
  const ESCAPES = ['../escape.bin', 'a/../../escape.bin', '..\\escape.bin', 'C:/escape.bin'];
  // Accepted and harmless — opfs.ts drops the empty leading segment, so the
  // "absolute" name lands inside the game's own src/ directory.
  const CONTAINED = ['/etc/passwd'];

  for (const bad of ESCAPES) {
    it(`refuses the source name ${JSON.stringify(bad)} and writes nothing at all`, async () => {
      const gameId = `slip-${bad.replace(/[^a-z0-9]/gi, '_')}`;
      await startInstall(
        recipe({ id: gameId, sources: [{ name: bad, size: PAYLOAD.length, sha1: sha1(PAYLOAD), role: 'game' }] }),
        { localFiles: new Map([[bad, new File([PAYLOAD], bad)]]) },
      );
      await settle(gameId);
      const row = await db.installs.get(gameId);
      expect(row?.state, bad).toBe('error');
      expect(String(row?.error), bad).toMatch(/traversal|Invalid path|Drive-relative/i);
      expect((await db.games.get(gameId))?.status, bad).toBe('broken');
      expect(await allFiles(), bad).toEqual([]);
    });
  }

  for (const name of CONTAINED) {
    it(`keeps the source name ${JSON.stringify(name)} inside games/<id>/src/`, async () => {
      const gameId = 'contained';
      await startInstall(
        recipe({ id: gameId, sources: [{ name, size: PAYLOAD.length, sha1: sha1(PAYLOAD), role: 'game' }] }),
        { localFiles: new Map([[name, new File([PAYLOAD], name)]]) },
      );
      await settle(gameId);
      expect((await db.installs.get(gameId))?.state).toBe('done');
      expect(await opfs.exists(`games/${gameId}/src/etc/passwd`)).toBe(true);
      expect(await opfs.exists('etc/passwd')).toBe(false);
      expect(await topDirs()).toEqual(['games']);
    });
  }

  it('the builders reject the same shapes a hostile zip can carry', async () => {
    for (const bad of ['../x', '/x', 'C:/x', 'a/../b', 'a\\..\\b', '\0x', 'a\0b']) {
      expect(normalizeEntryPath(bad), bad).toBeNull(); // scummvm-builder
    }
    expect(normalizeEntryPath('putt-he/PUTT.HE')).toBe('putt-he/PUTT.HE');
    expect(() => parseJsdosBuild({ mounts: [{ drive: '../..', source: 'a.zip' }] })).toThrow(/one letter/);
    expect(() => parseJsdosBuild({ mounts: [{ drive: 'c', source: 'a.zip', path: '../../etc' }] })).toThrow(
      /not a safe bundle path/,
    );
  });

  it('relayUrl() cannot be steered out of an item either', () => {
    expect(relayUrl('PUTTMOON-DOS', 'sub dir/NESTED.zip')).toBe(
      '/api/archive/download/PUTTMOON-DOS/sub%20dir/NESTED.zip',
    );
    for (const bad of ['../x.zip', 'a/../../b.zip', 'a/../..']) {
      expect(() => relayUrl('PUTTMOON-DOS', bad), bad).toThrow(/invalid file name/);
    }
    // A leading slash is not an escape, it is dropped: the name becomes relative.
    expect(relayUrl('PUTTMOON-DOS', '/x.zip')).toBe('/api/archive/download/PUTTMOON-DOS/x.zip');
    expect(() => relayUrl('../evil', 'x.zip')).toThrow(/invalid identifier/);
  });
});

describe('installer: verification and quota', () => {
  it('a sha1 listed in the recipe is enforced, and the .part plus sidecar are destroyed on mismatch', async () => {
    await expect(
      downloadToOpfs({
        url: '/api/archive/download/item/tampered.zip',
        opfsPath: 'games/hashed/src/tampered.zip',
        sha1: sha1(PAYLOAD),
        expectedSize: TAMPERED.length,
        fetchImpl,
      }),
    ).rejects.toThrow(/sha1 mismatch/);
    expect(await opfs.exists('games/hashed/src/tampered.zip')).toBe(false);
    expect(await opfs.exists('games/hashed/src/tampered.zip.part')).toBe(false);
    expect(await opfs.exists('games/hashed/src/tampered.zip.part.json')).toBe(false);
  });

  it('SEC-INST-HASH (med, FIXED): a source with no published checksum is installed, hashed and flagged', async () => {
    // recipeFromArchiveItem used to copy whatever IA published and `sha1` was optional
    // there; the local-import path had no digest at all; verifyFiles() re-checked only
    // the size. So a same-length substitution was committed and marked ready.
    // The fix: acquire's digest is always recorded on the install row, verifyFiles()
    // re-hashes, and a source nothing was published about is logged as unverified.
    const gameId = 'unhashed';
    await startInstall(
      recipe({ id: gameId, sources: [{ name: 'tampered.zip', size: TAMPERED.length, role: 'game' }] }),
      { localFiles: new Map([['tampered.zip', new File([TAMPERED], 'tampered.zip')]]) },
    );
    await settle(gameId);
    const row = await db.installs.get(gameId);
    expect(row?.state).toBe('done'); // the parent's own file still installs…
    expect(row?.files[0]?.sha1).toBe(sha1(TAMPERED)); // …with what its bytes hashed to on the row
    const logs = await db.logs.toArray();
    expect(
      logs.some((log) => log.level === 'warn' && /without a published checksum/.test(log.message)),
      'the install log must say the source was unverified',
    ).toBe(true);
    expect(unverifiedFilesOf(row).map((file) => file.name)).toEqual(['tampered.zip']);
  });

  it('SEC-INST-HASH (med, FIXED): bytes that changed after the download are caught by the re-hash', async () => {
    // Same length, different bytes — exactly what the old size-only check let through.
    const gameId = 'swapped';
    await startInstall(
      recipe({ id: gameId, sources: [{ name: 'good.zip', size: PAYLOAD.length, sha1: sha1(PAYLOAD), role: 'game' }] }),
      { localFiles: new Map([['good.zip', new File([PAYLOAD], 'good.zip')]]) },
    );
    await settle(gameId);
    expect((await db.installs.get(gameId))?.state).toBe('done');
    expect(await opfs.exists('games/swapped/src/good.zip')).toBe(true);

    // Something rewrote the committed file (a mutated mirror that only shows up now, a
    // damaged OPFS block, whatever): resumeInstall re-walks the pipeline and re-hashes.
    await opfs.writeFile('games/swapped/src/good.zip', new Blob([TAMPERED]));
    await db.installs.update(gameId, { state: 'paused' });
    await resumeInstall(gameId);
    await settle(gameId);
    const row = await db.installs.get(gameId);
    expect(row?.state).toBe('error');
    // The parent reads the stock sentence; the detail goes to the log.
    expect(String(row?.error)).toMatch(/damaged/i);
    const logs = await db.logs.toArray();
    const detailOf = (log: (typeof logs)[number]): string => JSON.stringify(log.detail ?? '');
    expect(logs.some((log) => /checksum mismatch after download/.test(detailOf(log)))).toBe(true);
    expect(await opfs.exists('games/swapped/src/good.zip')).toBe(false); // so the next try re-fetches
  });

  it('SEC-INST-HASH (med, FIXED): a downloaded source without any digest is refused up front', async () => {
    // ADR 0003 invites "recipe files"; one that downloads bytes and names no checksum
    // is refused before a row exists or a request goes out. (IA publishes md5 for every
    // file — measured live — so `recipeFromArchiveItem` never produces one of these.)
    await expect(
      startInstall(recipe({ id: 'nodash', sources: [{ identifier: 'ITEM', name: 'x.zip', size: TAMPERED.length, role: 'game' }] })),
    ).rejects.toThrow(/no sha1 or md5/);
    expect(fetched).toEqual([]);
    expect(await db.installs.get('nodash')).toBeUndefined();
  });

  it('SEC-INST-URL (low, FIXED): relayPath must be a same-origin path under our own prefixes', async () => {
    // Curated data only ever said '/api/…' before, but nothing required it: relayPath
    // went to fetch() as-is, and a recipe (data, per ADR 0003) could send the browser
    // and its cookies anywhere, with no digest to fall back on.
    vi.stubGlobal('fetch', fetchImpl);
    const foreign = [
      'https://evil.example/x.zip',
      'http://192.168.1.1/x.zip',
      '//evil.example/x.zip',
      'file:///etc/passwd',
      'javascript:alert(1)',
      '/api/../../etc/passwd',
      '/etc/passwd',
    ];
    for (const bad of foreign) {
      await expect(
        startInstall(
          recipe({
            id: `foreign-${fetched.length}-${bad.length}`,
            sources: [{ name: 'good.zip', size: PAYLOAD.length, relayPath: bad, role: 'game', sha1: sha1(PAYLOAD) }],
          }),
        ),
      ).rejects.toThrow(/not this machine|same-origin/i);
    }
    expect(fetched).toEqual([]); // nothing left the app, not one request

    // A path on our own relay still installs, and so does our bundled fixture tree.
    await startInstall(
      recipe({
        id: 'own',
        sources: [
          { name: 'good.zip', size: PAYLOAD.length, relayPath: '/api/archive/download/ITEM/good.zip', role: 'game', sha1: sha1(PAYLOAD) },
        ],
      }),
    );
    await settle('own');
    expect((await db.installs.get('own'))?.state).toBe('done');
    expect(fetched).toContain('/api/archive/download/ITEM/good.zip');
  });

  it('refuses to start an install the browser says will not fit, in parent words', async () => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { estimate: async () => ({ quota: 10 * 1024, usage: 9 * 1024 }), persist: async () => false },
    });
    const gameId = 'huge';
    await startInstall(
      recipe({
        id: gameId,
        sources: [{ name: 'huge.zip', size: 4096, sha1: sha1(new Uint8Array(4096)), role: 'game' }],
      }),
      { localFiles: new Map([['huge.zip', new File([new Uint8Array(4096)], 'huge.zip')]]) },
    );
    await settle(gameId);
    const row = await db.installs.get(gameId);
    expect(row?.state).toBe('error');
    expect(row?.error).toMatch(/Not enough space on this computer/);
    expect((await db.games.get(gameId))?.status).toBe('broken');
    expect(fetched.length).toBe(0); // nothing was requested first
  });

  it('cancelInstall() cannot be pointed at the OPFS root', async () => {
    await expect(cancelInstall('..')).rejects.toThrow(/traversal/i);
    await expect(cancelInstall('../../..')).rejects.toThrow(/traversal/i);
    expect(await opfs.exists('games')).toBe(false);
  });
});
