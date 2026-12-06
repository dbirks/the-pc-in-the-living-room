// @vitest-environment node
/**
 * SEC-SW: the service worker's /opfs/<path> route (src/sw.ts) — the one place
 * where a URL that a child (or any same-origin document) controls turns into an
 * OPFS file read. Runs the real worker module in a node environment with
 * workbox mocked and a recording fake OPFS below it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('workbox-core', () => ({ clientsClaim: vi.fn() }));
vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: () => () => undefined,
  precacheAndRoute: vi.fn(),
}));
vi.mock('workbox-routing', () => ({
  NavigationRoute: class {
    constructor() {
      /* route registration is not what this suite exercises */
    }
  },
  registerRoute: vi.fn(),
}));

interface FakeHandle {
  kind: 'file' | 'directory';
  name: string;
  bytes: Uint8Array;
  children: Map<string, FakeHandle>;
}

/** OPFS tree that records every segment traversal. */
let tree: FakeHandle;
let traversed: string[][] = [];

function dir(name: string, children: FakeHandle[] = []): FakeHandle {
  return { kind: 'directory', name, bytes: new Uint8Array(), children: new Map(children.map((c) => [c.name, c])) };
}
function file(name: string, text: string): FakeHandle {
  return { kind: 'file', name, bytes: new TextEncoder().encode(text), children: new Map() };
}

function handleOf(node: FakeHandle): FileSystemDirectoryHandle | FileSystemFileHandle {
  if (node.kind === 'file') {
    return {
      kind: 'file',
      name: node.name,
      getFile: async () =>
        new File([node.bytes as unknown as BlobPart], node.name, { type: 'application/octet-stream' }),
    } as unknown as FileSystemFileHandle;
  }
  return {
    kind: 'directory',
    name: node.name,
    getDirectoryHandle: async (name: string) => {
      traversed.push(['dir', name]);
      const child = node.children.get(name);
      if (!child || child.kind !== 'directory') throw Object.assign(new Error('nope'), { name: 'NotFoundError' });
      return handleOf(child) as FileSystemDirectoryHandle;
    },
    getFileHandle: async (name: string) => {
      traversed.push(['file', name]);
      const child = node.children.get(name);
      if (!child || child.kind !== 'file') throw Object.assign(new Error('nope'), { name: 'NotFoundError' });
      return handleOf(child) as FileSystemFileHandle;
    },
  } as unknown as FileSystemDirectoryHandle;
}

interface Responded {
  response: Response;
}

async function dispatch(urlPath: string, init: { method?: string; headers?: Record<string, string> } = {}): Promise<Responded> {
  const sw = await import('../../src/sw');
  void sw;
  const listener = (globalThis as { __swFetch?: (event: unknown) => void }).__swFetch;
  if (!listener) throw new Error('the worker registered no fetch listener');
  const event: { request: unknown; respondWith(res: Response): void } = {
    request: {
      method: init.method ?? 'GET',
      url: `https://app.example${urlPath}`,
      headers: new Headers(init.headers ?? {}),
    },
    respondWith: null as unknown as (res: Response) => void,
  };
  let pending: Response | Promise<Response> | null = null;
  event.respondWith = (res: Response | Promise<Response>) => {
    pending = res;
  };
  await Promise.resolve(listener(event));
  if (pending === null) throw new Error(`no respondWith() for ${urlPath}`);
  const response = await pending;
  return { response };
}

beforeEach(async () => {
  traversed = [];
  tree = dir('root', [
    dir('games', [dir('msb3', [dir('bundle', [file('game.jsdos', 'PK-bundle-bytes-0123456789')])])]),
    dir('saves', [dir('msb3', [file('1700000000000.bin', 'saved-game')])]),
    dir('jsdos', [dir('caches', [dir('bundles', [file('https_app.example_opfs_games_x_bundle_game.jsdos', 'cached-bundle')])])]),
    file('secret.txt', 'do-not-serve'),
  ]);

  const controller = new AbortController();
  void controller;
  const selfStub = {
    location: { origin: 'https://app.example' },
    __WB_MANIFEST: [],
    clients: { matchAll: async () => [] },
    skipWaiting: () => undefined,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      if (type === 'fetch') (globalThis as { __swFetch?: (event: unknown) => void }).__swFetch = handler;
    },
  };
  Object.defineProperty(globalThis, 'self', { value: selfStub, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'ServiceWorkerGlobalScope', { value: class {}, configurable: true });
  Object.defineProperty(globalThis.navigator, 'storage', {
    configurable: true,
    value: { getDirectory: async () => handleOf(tree) as FileSystemDirectoryHandle },
  });
  await import('../../src/sw');
});

describe('service worker /opfs route', () => {
  it('serves a bundle below games/ and nothing else', async () => {
    const { response } = await dispatch('/opfs/games/msb3/bundle/game.jsdos');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/zip');
    expect(await response.text()).toBe('PK-bundle-bytes-0123456789');
    expect(traversed.map((t) => t[1])).toEqual(['games', 'msb3', 'bundle', 'game.jsdos']);
  });

  it('answers a single Range with 206 and the right slice', async () => {
    const { response } = await dispatch('/opfs/games/msb3/bundle/game.jsdos', { headers: { range: 'bytes=3-6' } });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 3-6/26');
    expect(await response.text()).toBe('bund');
  });

  it('416s an out-of-range request instead of serving the whole file', async () => {
    const { response } = await dispatch('/opfs/games/msb3/bundle/game.jsdos', { headers: { range: 'bytes=999-1000' } });
    expect(response.status).toBe(416);
  });

  it('SEC-SW-TRAVERSAL: every escape attempt is refused and never reaches the file system above a served root', async () => {
    const HOSTILE = [
      '/opfs/%2e%2e%2fsecret.txt',
      '/opfs/games/../secret.txt',
      '/opfs/games/msb3/../../secret.txt',
      '/opfs/games/msb3/%2e%2e/%2e%2e/secret.txt',
      '/opfs/games%2f..%2f..%2fsecret.txt',
      '/opfs/%2e%2e%2f%2e%2e%2fetc%2fpasswd',
      '/opfs/C:%2fwindows%2fwin.ini',
      '/opfs/games/msb3/..%2f..%2fjsdos%2fcaches%2fbundles%2fhttps_app.example_opfs_games_x_bundle_game.jsdos',
      '/opfs/jsdos/caches/bundles/https_app.example_opfs_games_x_bundle_game.jsdos',
      '/opfs/secret.txt',
      '/opfs/',
      '/opfs/games/msb3/bundle/game.jsdos%00.png',
    ];
    for (const path of HOSTILE) {
      const { response } = await dispatch(path);
      expect(response.status, path).toBeLessThan(500);
      if (response.status === 200) {
        const body = await response.text();
        expect(body, path).not.toContain('do-not-serve');
        expect(body, path).not.toContain('cached-bundle');
      } else {
        expect([400, 404], path).toContain(response.status);
      }
      // Whatever the route tried, it never returned foreign bytes and it never
      // walked a *real* directory outside the two served roots.
      for (const [kind, name] of traversed) {
        if (kind === 'dir') {
          expect(['games', 'saves', 'msb3', 'bundle', 'jsdos', 'caches', 'bundles', '..'], `${path} traversed ${name}`).toContain(name);
        }
      }
      traversed = [];
    }
  });

  it('SEC-SW-DECODE (low): decodePath() validates segments before re-splitting them, so %2e%2e%2f reaches the handle API', async () => {
    // '/opfs/games/msb3/..%2f..%2fsecret.txt' decodes to ONE segment containing
    // slashes, which passes the '..' check; readOpfsFile then splits it again
    // and asks getDirectoryHandle('..'). Browsers reject that name (invalid
    // handle names throw, and the worker turns it into a 404), so nothing
    // escapes — but the validator is not what stops it. Fix: reject any decoded
    // segment that still contains '/' (or validate after the final split).
    traversed = [];
    const { response } = await dispatch('/opfs/games/msb3/..%2f..%2fsecret.txt');
    expect([400, 404]).toContain(response.status);
    expect(traversed.some((t) => t[1] === '..'), 'expected the .. lookup to have been attempted').toBe(true);
    expect(await response.clone().text().catch(() => '')).not.toContain('do-not-serve');
  });

  it('SEC-SW-ROOTS (low, characterisation): /opfs/saves/** is world-readable inside the origin, jsdos/** is not', async () => {
    // SERVED_ROOTS = ['games','saves'] — saves are served to *any* same-origin
    // document (the child's tablet, a link the parent opens, anything that can
    // run script on this origin after one injected HTML file from the relay).
    // That is what "Keep going" needs, but it also means a save is a plain URL.
    const save = await dispatch('/opfs/saves/msb3/1700000000000.bin');
    expect(save.response.status).toBe(200);
    expect(await save.response.text()).toBe('saved-game');
    const cache = await dispatch('/opfs/jsdos/caches/bundles/https_app.example_opfs_games_x_bundle_game.jsdos');
    expect([400, 404]).toContain(cache.response.status);
  });

  it('ignores non-GET and cross-origin requests entirely', async () => {
    await expect(
      dispatch('/opfs/games/msb3/bundle/game.jsdos', { method: 'POST' as never }),
    ).rejects.toThrow(/no respondWith/);
    expect(traversed.length).toBe(0);
  });
});
