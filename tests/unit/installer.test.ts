/**
 * installer.ts tests: memory OPFS backend + fake-indexeddb + a hand-rolled fetch.
 *
 * Responses are plain objects (jsdom gives us no undici `Response`); a "stalled" body is a
 * ReadableStream whose second `pull()` never resolves, which is how we get a download that
 * is genuinely half-finished when we pause or cancel it. A network failure is a rejected
 * `TypeError`, like a real fetch(). A functional fake `navigator.locks` keeps the Web-Lock
 * guard on its real code path, and "another tab holds the lock" is one entry in a Set.
 */
import { createHash } from 'node:crypto';
import { ReadableStream } from 'node:stream/web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import {
  MSG_DAMAGED,
  MSG_LOCAL_AGAIN,
  MSG_RETRY,
  activeInstallIds,
  cancelInstall,
  pauseInstall,
  registerBuilder,
  resumeInstall,
  resumeInterruptedInstalls,
  startInstall,
} from '../../src/lib/installer';
import type { Recipe } from '../../src/catalog/types';
import type { GameStatus, InstallRecord } from '../../src/lib/types';

const PAYLOAD = new TextEncoder().encode('the magic school bus rides again and again and again.'.repeat(40));
const COVER = new TextEncoder().encode('jpeg-bytes-not-really');
const STALL_AFTER = 1000;

interface Served {
  bytes: Uint8Array;
  etag: string;
  /** On an un-ranged request send this many bytes and then keep the body open. */
  stallAfter?: number;
}
interface FetchCall {
  url: string;
  headers: Record<string, string> | undefined;
}

const HELD = new Set<string>();
const server = new Map<string, Served>();
const calls: FetchCall[] = [];
let buildSawState: string | null = null;

const zipUrl = (id: string) => `/api/archive/download/item-${id}/${id}.zip`;
const thumbUrl = (id: string) => `/api/archive/download/item-${id}/__ia_thumb.jpg`;
const sha1Hex = (data: Uint8Array) => createHash('sha1').update(data).digest('hex');
const headersOf = (map: Record<string, string>) => {
  const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null };
};

function streaming(chunks: Uint8Array[], stall: boolean): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index]);
        index += 1;
        return undefined;
      }
      if (stall) return new Promise<never>(() => undefined); // stays open until cancelled
      controller.close();
      return undefined;
    },
  });
}

function serve(path: string, bytes: Uint8Array, extra: { etag?: string; stallAfter?: number } = {}): void {
  server.set(path, { bytes, etag: extra.etag ?? '"v1"', ...(extra.stallAfter ? { stallAfter: extra.stallAfter } : {}) });
}

function response(status: number, headers: Record<string, string>, body: Uint8Array[] | null, stall = false) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: headersOf(headers),
    body: body === null ? null : streaming(body, stall),
  };
}

const fakeFetch = (async (input: string | URL, init?: { headers?: Record<string, string> }) => {
  const url = String(input);
  calls.push({ url, headers: init?.headers });
  const entry = server.get(url.replace(/^https?:\/\/[^/]+/, ''));
  if (!entry) throw new TypeError(`fetch failed: nothing served for ${url}`);
  const match = /^bytes=(\d+)-$/.exec(init?.headers?.range ?? '');
  const start = match ? Number(match[1]) : 0;
  if (start > 0) {
    return response(206, {
      'content-range': `bytes ${start}-${entry.bytes.byteLength - 1}/${entry.bytes.byteLength}`,
      etag: entry.etag,
    }, [entry.bytes.slice(start)]);
  }
  if (entry.stallAfter !== undefined) {
    return response(
      200,
      { 'content-length': String(entry.bytes.byteLength), etag: entry.etag },
      [entry.bytes.slice(0, entry.stallAfter)],
      true,
    );
  }
  return response(200, { 'content-length': String(entry.bytes.byteLength), etag: entry.etag }, [entry.bytes]);
}) as unknown as typeof fetch;

function recipeFor(id: string, overrides: Partial<Recipe> = {}): Recipe {
  return {
    id,
    title: `The ${id} Adventures`,
    edition: 'Test edition',
    year: 1996,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [
      { identifier: `item-${id}`, name: `${id}.zip`, size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), role: 'game' },
    ],
    build: { mounts: [{ drive: 'C', source: `${id}.zip` }] },
    coverFrom: `item-${id}`,
    compat: { level: 'C3', saves: 'native-fs', summary: 'Plays; exercised by the unit suite' },
    ...overrides,
  };
}

async function installRow(gameId: string) {
  return db.installs.get(gameId);
}
async function gameRow(gameId: string) {
  return db.games.get(gameId);
}
async function fileNames(dir: string): Promise<string[]> {
  try {
    return (await opfs.listDir(dir)).map((entry) => entry.name);
  } catch (err) {
    if ((err as Error).name === 'NotFoundError') return [];
    throw err;
  }
}
async function textOf(path: string): Promise<string> {
  return (await opfs.readFile(path)).text();
}
async function until(cond: () => boolean | Promise<boolean>, label: string, ms = 4000): Promise<void> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function seedRows(
  gameId: string,
  patch: { status?: GameStatus; install: Partial<InstallRecord> },
): Promise<void> {
  await db.games.put({
    id: gameId,
    recipeId: gameId,
    title: `The ${gameId} Adventures`,
    runtime: 'jsdos',
    status: patch.status ?? 'installing',
    approved: false,
    sizeBytes: 0,
    installedAt: 1,
    launch: {},
  });
  await db.installs.put({ gameId, state: 'downloading', files: [], updatedAt: 1, ...patch.install });
}

beforeEach(async () => {
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
  await clearAllTables();
  server.clear();
  calls.length = 0;
  HELD.clear();
  buildSawState = null;
  vi.stubGlobal('fetch', fakeFetch);
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: {
      async request(name: string, opts: { ifAvailable?: boolean }, callback: (lock: unknown) => Promise<unknown>) {
        if (HELD.has(name)) {
          // The Web Locks spec: with ifAvailable the callback still runs, with a null lock.
          if (opts?.ifAvailable) return await callback(null);
          throw new Error(`fake locks: waiting for ${name} is not faked`);
        }
        HELD.add(name);
        try {
          return await callback({ name });
        } finally {
          HELD.delete(name);
        }
      },
    },
  });
  registerBuilder({
    kind: 'jsdos',
    async build(gameId: string, recipe: Recipe) {
      buildSawState = (await installRow(gameId))?.state ?? null;
      await opfs.writeFile(`games/${gameId}/bundle/game.jsdos`, new Blob([`bundle of ${recipe.id}`]));
      return { launch: { bundle: `games/${gameId}/bundle/game.jsdos`, autoexec: 'PLAY.EXE' }, sizeBytes: 1234 };
    },
  });
});

afterEach(async () => {
  for (const id of activeInstallIds()) await cancelInstall(id);
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'locks');
  Reflect.deleteProperty(navigator, 'storage');
});

describe('startInstall', () => {
  it('runs the whole pipeline: rows, source file, cover, bundle, ready', async () => {
    serve(zipUrl('msb3'), PAYLOAD);
    serve(thumbUrl('msb3'), COVER);

    expect(await startInstall(recipeFor('msb3'))).toBe('msb3');
    await until(async () => (await installRow('msb3'))?.state === 'done', 'install done');

    const install = await installRow('msb3');
    expect(install).toMatchObject({ gameId: 'msb3', state: 'done' });
    expect(install?.error).toBeUndefined();
    expect(install?.files).toEqual([
      {
        name: 'msb3.zip',
        url: zipUrl('msb3'),
        size: PAYLOAD.byteLength,
        sha1: sha1Hex(PAYLOAD),
        bytesDone: PAYLOAD.byteLength,
        done: true,
      },
    ]);
    // The recipe travels on the row, so a reload can resume without the in-memory object.
    expect(install?.recipe?.id).toBe('msb3');

    expect(await gameRow('msb3')).toMatchObject({
      id: 'msb3',
      recipeId: 'msb3',
      title: 'The msb3 Adventures',
      runtime: 'jsdos',
      status: 'ready',
      approved: true, // on the shelf by default (design/handoff note 9)
      coverPath: 'games/msb3/cover.jpg',
      sizeBytes: 1234 + PAYLOAD.byteLength,
      launch: { bundle: 'games/msb3/bundle/game.jsdos', autoexec: 'PLAY.EXE' },
    });
    expect(typeof (await gameRow('msb3'))?.installedAt).toBe('number');

    expect(await textOf('games/msb3/src/msb3.zip')).toBe(new TextDecoder().decode(PAYLOAD));
    expect(await textOf('games/msb3/cover.jpg')).toBe('jpeg-bytes-not-really');
    expect(await fileNames('games/msb3')).toEqual(['bundle', 'cover.jpg', 'src']);
    expect(buildSawState).toBe('building');

    const logs = await db.logs.toArray();
    expect(logs.some((row) => row.level === 'info' && row.message === 'Installed The msb3 Adventures')).toBe(true);
  });

  it('marks the game ready in the same transaction that marks its job done', async () => {
    // Separate writes left a window where the game was ready (the done card up) and the
    // job still said `building`; a parent leaving on that card made the next page resume
    // the job and take the game off the shelf (measured under load in e2e/pwa.spec.ts).
    const seen: string[][] = [];
    const hook = (mods: object, _key: unknown, _obj: unknown, trans: { storeNames: string[] }): void => {
      if ((mods as { status?: string }).status === 'ready') seen.push([...trans.storeNames].sort());
    };
    db.games.hook('updating', hook);
    try {
      serve(zipUrl('msb3'), PAYLOAD);
      serve(thumbUrl('msb3'), COVER);
      await startInstall(recipeFor('msb3'));
      await until(async () => (await installRow('msb3'))?.state === 'done', 'install done');
    } finally {
      db.games.hook('updating').unsubscribe(hook);
    }
    expect(seen).toEqual([['games', 'installs']]);
  });

  it('is a no-op for a game that is already ready', async () => {
    await seedRows('done1', {
      status: 'ready',
      install: { state: 'done', files: [], recipe: recipeFor('done1') },
    });
    const before = await gameRow('done1');
    expect(await startInstall(recipeFor('done1'))).toBe('done1');
    expect(await gameRow('done1')).toEqual(before);
    expect(calls).toEqual([]);
    expect(activeInstallIds()).toEqual([]);
  });

  it('does not start a second runner while one is already downloading', async () => {
    serve(zipUrl('slow'), PAYLOAD, { stallAfter: 120 });
    const recipe = recipeFor('slow');
    await startInstall(recipe);
    await startInstall(recipe);
    await until(() => calls.length === 1, 'download started');
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(activeInstallIds()).toEqual(['slow']);
    expect(calls.filter((call) => call.url === zipUrl('slow'))).toHaveLength(1);
    expect(await installRow('slow')).toMatchObject({ state: 'downloading' });
  });

  it('does nothing when another tab holds the install lock', async () => {
    serve(zipUrl('other'), PAYLOAD);
    HELD.add('install:other');
    await startInstall(recipeFor('other'));
    await until(() => activeInstallIds().length === 0, 'the refused runner to stand down');
    expect(calls).toEqual([]);
    expect(await installRow('other')).toMatchObject({ state: 'downloading' });
  });

  it('reports a damaged file as an error, marks the game broken, deletes the partial', async () => {
    serve(zipUrl('bad'), PAYLOAD);
    await startInstall(
      recipeFor('bad', {
        sources: [{ identifier: 'item-bad', name: 'bad.zip', size: PAYLOAD.byteLength, sha1: '0'.repeat(40), role: 'game' }],
      }),
    );
    await until(async () => (await installRow('bad'))?.state === 'error', 'install error');

    expect(await installRow('bad')).toMatchObject({ state: 'error', error: MSG_DAMAGED });
    expect(await gameRow('bad')).toMatchObject({ status: 'broken' });
    expect(await fileNames('games/bad/src')).toEqual([]); // partial removed, re-download next time
    const logged = (await db.logs.toArray()).find((row) => row.level === 'error');
    expect(logged?.message).toContain('Install failed');
    expect(String((logged?.detail as { stack?: string } | undefined)?.stack)).toContain('bad.zip');
  });

  it('re-fetches a file that went missing after it was marked done', async () => {
    // The row claims the download is finished; OPFS says otherwise (deleted behind our back).
    await seedRows('vanished', {
      install: {
        state: 'downloading',
        files: [
          { name: 'vanished.zip', url: zipUrl('vanished'), size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), bytesDone: PAYLOAD.byteLength, done: true },
        ],
        recipe: recipeFor('vanished'),
      },
    });
    await resumeInstall('vanished');
    await until(async () => (await installRow('vanished'))?.state === 'error', 'verify error');
    expect(await installRow('vanished')).toMatchObject({ state: 'error', error: MSG_DAMAGED });
    expect((await installRow('vanished'))?.files[0]).toMatchObject({ done: false, bytesDone: 0 });

    serve(zipUrl('vanished'), PAYLOAD);
    serve(thumbUrl('vanished'), COVER);
    await resumeInstall('vanished');
    await until(async () => (await installRow('vanished'))?.state === 'done', 'install done');
    expect(await textOf('games/vanished/src/vanished.zip')).toBe(new TextDecoder().decode(PAYLOAD));
    expect(await gameRow('vanished')).toMatchObject({ status: 'ready' });
  });

  it('words a network failure as an interruption, not a stack trace', async () => {
    await startInstall(recipeFor('net')); // nothing served: fetch rejects with a TypeError
    await until(async () => (await installRow('net'))?.state === 'error', 'install error');
    expect(await installRow('net')).toMatchObject({ state: 'error', error: MSG_RETRY });
    expect(await gameRow('net')).toMatchObject({ status: 'broken' });
  });

  it('refuses to start when the media will not fit on this computer', async () => {
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { estimate: async () => ({ quota: 3_000_000_000, usage: 2_999_000_000 }) },
    });
    serve(zipUrl('big'), PAYLOAD);
    await startInstall(
      recipeFor('big', {
        sources: [
          { identifier: 'item-big', name: 'big.zip', size: 3_000_000_000, sha1: sha1Hex(PAYLOAD), role: 'game' },
        ],
      }),
    );
    await until(async () => (await installRow('big'))?.state === 'error', 'quota error');
    expect((await installRow('big'))?.error).toMatch(
      /^Not enough space on this computer for The big Adventures \(needs \d+(\.\d)? GB\)$/,
    );
    expect(await gameRow('big')).toMatchObject({ status: 'broken' });
    expect(calls).toEqual([]); // checked before touching the network
  });

  it('keeps the install when only the cover picture fails', async () => {
    serve(zipUrl('nocover'), PAYLOAD); // __ia_thumb.jpg deliberately not served
    await startInstall(recipeFor('nocover'));
    await until(async () => (await installRow('nocover'))?.state === 'done', 'install done');
    const game = await gameRow('nocover');
    expect(game).toMatchObject({ status: 'ready' });
    expect(game?.coverPath).toBeUndefined();
    const logs = await db.logs.toArray();
    expect(logs.some((row) => row.level === 'warn' && row.message.includes('cover picture'))).toBe(true);
  });

  it('says which runtime is missing when no builder is registered', async () => {
    serve(zipUrl('v86'), PAYLOAD);
    serve(thumbUrl('v86'), COVER);
    await startInstall(recipeFor('v86', { runtime: 'v86' }));
    await until(async () => (await installRow('v86'))?.state === 'error', 'install error');
    expect(await installRow('v86')).toMatchObject({ state: 'error', error: 'No runtime for v86 yet' });
    expect(await fileNames('games/v86/src')).toEqual(['v86.zip']); // the download is kept
  });
});

describe('pauseInstall / resumeInstall', () => {
  it('pauses mid-download, keeps the .part, resumes with a Range request', async () => {
    serve(zipUrl('half'), PAYLOAD, { stallAfter: STALL_AFTER });
    await startInstall(recipeFor('half')); // cover not served: best-effort
    await until(() => calls.length === 1, 'download started');

    await pauseInstall('half');
    expect(await installRow('half')).toMatchObject({ state: 'paused' });
    expect(await installRow('half')).toHaveProperty('files', [
      { name: 'half.zip', url: zipUrl('half'), size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), bytesDone: STALL_AFTER, done: false },
    ]);
    expect(await fileNames('games/half/src')).toEqual(['half.zip.part', 'half.zip.part.json']);

    await resumeInstall('half');
    await until(async () => (await installRow('half'))?.state === 'done', 'install done');
    const ranged = calls.find((call) => call.headers?.range);
    expect(ranged?.url).toBe(zipUrl('half'));
    expect(ranged?.headers?.range).toBe(`bytes=${STALL_AFTER}-`);
    expect(ranged?.headers?.['if-range']).toBe('"v1"');
    expect(await textOf('games/half/src/half.zip')).toBe(new TextDecoder().decode(PAYLOAD));
    expect(await fileNames('games/half/src')).toEqual(['half.zip']);
    expect(await gameRow('half')).toMatchObject({ status: 'ready' });
  });

  it('marks a running row paused when this tab has no runner for it', async () => {
    await seedRows('ghost', {
      install: {
        state: 'downloading',
        files: [{ name: 'a.zip', url: zipUrl('ghost'), size: 10, bytesDone: 3, done: false }],
        recipe: recipeFor('ghost'),
      },
    });
    await pauseInstall('ghost');
    expect(await installRow('ghost')).toMatchObject({ state: 'paused' });
    // The admin screen calls these with `void …`: nothing here may reject.
    await resumeInstall('ghost');
    await expect(pauseInstall('never-existed')).resolves.toBeUndefined();
    await expect(resumeInstall('never-existed')).resolves.toBeUndefined();
    await expect(cancelInstall('never-existed')).resolves.toBeUndefined();
  });

  it('imports a file the parent picked, and asks again after a reload', async () => {
    const file = new File([PAYLOAD], 'local.bin', { type: 'application/octet-stream' });
    const local = recipeFor('picked', {
      sources: [{ name: 'local.bin', size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), role: 'game' }],
      coverFrom: undefined,
    });
    await startInstall(local, { localFiles: new Map([['local.bin', file]]) });
    await until(async () => (await installRow('picked'))?.state === 'done', 'local install done');
    expect(await textOf('games/picked/src/local.bin')).toBe(new TextDecoder().decode(PAYLOAD));
    expect(calls.filter((call) => call.url.endsWith('local.bin'))).toEqual([]); // never fetched

    // The same job after a reload: the File object died with the previous page.
    await cancelInstall('picked');
    await seedRows('picked2', {
      install: {
        state: 'paused',
        files: [{ name: 'local.bin', url: 'local:local.bin', size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), bytesDone: 0, done: false }],
        recipe: { ...local, id: 'picked2' },
      },
    });
    await resumeInstall('picked2');
    await until(async () => (await installRow('picked2'))?.state === 'error', 'local file error');
    expect(await installRow('picked2')).toMatchObject({ state: 'error', error: MSG_LOCAL_AGAIN });
    expect(await gameRow('picked2')).toMatchObject({ status: 'broken' });
  });
});

describe('cancelInstall', () => {
  it('aborts, deletes the OPFS tree and both rows', async () => {
    serve(zipUrl('gone'), PAYLOAD, { stallAfter: 120 });
    serve(thumbUrl('gone'), COVER);
    await startInstall(recipeFor('gone'));
    await until(() => calls.length === 1, 'download started');

    await cancelInstall('gone');
    expect(await installRow('gone')).toBeUndefined();
    expect(await gameRow('gone')).toBeUndefined();
    expect(await opfs.exists('games/gone')).toBe(false);
    expect(await fileNames('games')).toEqual([]);
    expect(activeInstallIds()).toEqual([]);
  });

  it('cleans up files of an install that never ran in this tab', async () => {
    await opfs.writeFile('games/stale/src/leftover.bin', new Blob([PAYLOAD]));
    await cancelInstall('stale');
    expect(await opfs.exists('games/stale')).toBe(false);
  });
});

describe('resumeInterruptedInstalls', () => {
  it('picks up a downloading row (and its .part) left by a previous session', async () => {
    serve(zipUrl('crash'), PAYLOAD);
    const head = PAYLOAD.slice(0, 700);
    await opfs.writeFile('games/crash/src/crash.zip.part', new Blob([head]));
    await opfs.writeFile(
      'games/crash/src/crash.zip.part.json',
      new Blob([JSON.stringify({ url: zipUrl('crash'), etag: '"v1"', bytes: head.byteLength, updatedAt: 1 })]),
    );
    await seedRows('crash', {
      install: {
        state: 'downloading',
        files: [
          { name: 'crash.zip', url: zipUrl('crash'), size: PAYLOAD.byteLength, sha1: sha1Hex(PAYLOAD), bytesDone: head.byteLength, done: false },
        ],
        recipe: recipeFor('crash'),
      },
    });
    await seedRows('resting', { install: { state: 'paused', files: [], recipe: recipeFor('resting') } });
    await seedRows('finished', { status: 'ready', install: { state: 'done', files: [], recipe: recipeFor('finished') } });

    await resumeInterruptedInstalls();
    await until(async () => (await installRow('crash'))?.state === 'done', 'crash install resumed');

    const zipCalls = calls.filter((call) => call.url === zipUrl('crash'));
    expect(zipCalls.map((call) => call.headers?.range)).toEqual(['bytes=700-']);
    expect(await gameRow('crash')).toMatchObject({ status: 'ready' });
    expect(await installRow('resting')).toMatchObject({ state: 'paused' });
    expect(await installRow('finished')).toMatchObject({ state: 'done' });
  });

  it('errors a row that has no stored recipe instead of throwing', async () => {
    await seedRows('norecipe', { install: { state: 'building', files: [] } });
    await resumeInterruptedInstalls();
    await until(async () => (await installRow('norecipe'))?.state === 'error', 'error state');
    expect((await installRow('norecipe'))?.error).toMatch(/another session/);
    expect(await gameRow('norecipe')).toMatchObject({ status: 'broken' });
  });
});
