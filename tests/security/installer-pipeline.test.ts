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
import { cancelInstall, registerBuilder, startInstall } from '../../src/lib/installer';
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

  // it.fails = the finding: goes green when a recipe source without a digest is
  // refused instead of trusted. See docs/security-review.md §SEC-INST-HASH.
  it.fails('SEC-INST-HASH (med): a source with no sha1 is installed on trust — byte count is the only check', async () => {
    // recipeFromArchiveItem copies whatever IA publishes and `sha1` is optional
    // there; the local-import path has no digest at all. downloadToOpfs then
    // verifies nothing but the size, and installer.verifyFiles() re-checks only
    // the size too — so any same-length substitution is committed and marked
    // ready. Fix: require sha1 in startInstall()/acquire when the source came
    // from a relay, and re-hash in verifyFiles().
    const gameId = 'unhashed';
    await startInstall(
      recipe({ id: gameId, sources: [{ name: 'tampered.zip', size: TAMPERED.length, role: 'game' }] }),
      { localFiles: new Map([['tampered.zip', new File([TAMPERED], 'tampered.zip')]]) },
    );
    await settle(gameId);
    expect((await db.installs.get(gameId))?.state).toBe('error');
  });

  it('SEC-INST-URL (low, characterisation): recipe.sources[].relayPath is fetched verbatim', async () => {
    // Curated data only ever says '/api/…' today, but nothing in
    // installer.ts/acquire.ts requires same-origin: relayPath is passed to
    // fetch() as-is. A recipe with 'https://evil.example/x.zip' — or a future
    // "load this recipe file" feature, which is exactly what ADR 0003's manual
    // path invites — sends the browser (and its cookies) anywhere, with no
    // digest to fall back on. Fix: urlFor() must assert the URL starts with
    // '/api/' or the app's own origin.
    vi.stubGlobal('fetch', fetchImpl);
    await startInstall(
      recipe({
        id: 'foreign',
        sources: [{ name: 'x.zip', size: PAYLOAD.length, relayPath: 'https://evil.example/x.zip', role: 'game' }],
      }),
    );
    await settle('foreign');
    expect(fetched).toContain('https://evil.example/x.zip');
    expect((await db.installs.get('foreign'))?.state).toBe('done'); // accepted, unverified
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
