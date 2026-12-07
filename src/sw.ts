/**
 * Custom service worker (vite-plugin-pwa `injectManifest`).
 *
 * Three jobs:
 *
 *  1. **Precache the app shell and the small emulator files** — `self.__WB_MANIFEST`
 *     is the manifest vite-plugin-pwa generates from `injectManifest.globPatterns`
 *     (which includes `public/vendor/**`), minus the big ScummVM engine files that
 *     `globIgnores` drops (docs/adr/0013-pwa-offline.md). Nothing may be fetched
 *     from a CDN at play time (docs/adr/0001-runtime-jsdos.md).
 *  1b. **Warm-cache the big ScummVM engine files** (`ENGINE_WARM` below): fetched
 *     once into the `rl-engine-v1` Cache during the `install` event, so a machine
 *     that was online once starts ScummVM games offline. `docs/adr/0008` known
 *     gap 3 (`libscumm.so`/`.dat` not cached) is fixed here.
 *  2. **Serve OPFS under `/opfs/<path>`** — js-dos needs a *stable URL* for a
 *     bundle because it keys its filesystem-change saves and its bundle cache
 *     on that URL. The bytes live in OPFS, so the worker reads the file and
 *     answers with it; single `Range` requests are supported (206) because zip
 *     readers ask for them. `Content-Type: application/zip` for `.jsdos`.
 *  3. **Navigation fallback to the precached `index.html`** so `/admin/library`
 *     and `/play/<id>` work offline. `/api/*` (the Archive relay), `/opfs/*`,
 *     `/vendor/*` and `/scummvm-host.html` are excluded.
 *
 * Update policy (docs/adr/0013): a new worker never interrupts a game. On
 * `install` we skipWaiting only when no window is on a `/play/…` route; the
 * waiting worker then activates by itself once the playing tab is gone (and
 * an explicit `SKIP_WAITING` message always works).
 *
 * While streaming an `/opfs/` response the worker posts byte progress to the
 * client (`{ type: 'opfs-progress' }`); src/runtime/jsdos.ts turns that into
 * the loading bar. js-dos fetches the bundle with `cache: 'no-store'` (see
 * `src/host/bundle-storage.ts` in the shipped source map) — that still runs
 * through this handler.
 *
 * APIs: https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
 *       https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/getDirectory
 *       https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Range
 *       https://vite-pwa-org.netlify.app/guide/inject-service-worker.html
 */
/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision?: string | null }>;
};

interface OpfsProgress {
  type: 'opfs-progress';
  url: string;
  loaded: number;
  total: number;
}

const OPFS_PREFIX = '/opfs/';
/** Only files below these OPFS directories are ever served (src/runtime paths). */
const SERVED_ROOTS = ['games', 'saves'];
const PROGRESS_STEP = 1024 * 1024;

/** Runtime cache for the big ScummVM engine files dropped by globIgnores. */
const ENGINE_CACHE = 'rl-engine-v1';
/** Holds one small marker per window client: the app route it last reported. */
const WINDOW_STATE_CACHE = 'rl-window-state';
const ENGINE_PREFIX = '/vendor/scummvm/';
/**
 * Everything the ScummVM host page (`public/scummvm-host.html` + `.js`) fetches
 * to boot the engine, from `public/vendor/scummvm/` (scripts/fetch-scummvm.mjs
 * is what puts it there): glue js, wasm, the engine plugin, the four data files
 * and the theme. The tiny `index.json` manifests and `scummmodern.zip` are
 * precached normally; these are the 68 MB we do not want in the install set.
 */
const ENGINE_WARM = [
  '/vendor/scummvm/scummvm.js',
  '/vendor/scummvm/scummvm.wasm',
  '/vendor/scummvm/data/plugins/libscumm.so',
  '/vendor/scummvm/data/access.dat',
  '/vendor/scummvm/data/encoding.dat',
  '/vendor/scummvm/data/fonts-imgui.dat',
  '/vendor/scummvm/data/gui-icons.dat',
  '/vendor/scummvm/data/shaders.dat',
];

/** Workbox precache (app shell + vendor/* minus the engine + icons + manifest). */
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

/** Offline navigation fallback, except for the relay, our files and the host iframe. */
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [/^\/api\//, /^\/opfs\//, /^\/icons\//, /^\/vendor\//, /^\/scummvm-host\.html$/, /\.zip$/, /\.jsdos$/],
  }),
);

self.addEventListener('message', (event) => {
  const data = event.data as { type?: string; url?: string } | string | undefined;
  const type = typeof data === 'string' ? data : data?.type;
  if (type === 'SKIP_WAITING') void self.skipWaiting();
  // Route reports let a *future* worker (which sees only the URL a page last
  // did a document load on, never its SPA pushState URL) know that a window
  // sits on /play right now. src/App posts {type:'ROUTE', url: location.href}
  // to the active worker on every route change. The page's own `url` wins:
  // event.source.url is exactly the stale-URL field we are working around
  // (measured: a page at /play/x reporting `url:/play/x` arrives with
  // `source.url:/`). The source is used only for the client id and as a
  // fallback for messages that carry no url.
  if (type === 'ROUTE') {
    const source = event.source as { id?: string; url?: string } | null;
    const reported = typeof data === 'string' ? undefined : data?.url;
    if (source?.id)
      event.waitUntil(
        caches
          .open(WINDOW_STATE_CACHE)
          .then((cache) => cache.put(`/__route/${source.id}`, new Response(String(reported ?? source.url ?? ''))))
          .catch(() => undefined),
      );
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      // Drop route markers of windows that are gone (keeps the cache one row
      // per live tab, not one per tab since the last rebuild).
      try {
        const cache = await caches.open(WINDOW_STATE_CACHE);
        const live = new Set((await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).map((c) => `/__route/${c.id}`));
        for (const key of await cache.keys()) {
          if (!live.has(new URL(key.url).pathname)) await cache.delete(key.url);
        }
      } catch {
        /* housekeeping only */
      }
    })(),
  );
});

/**
 * Warm the engine cache, then take over — unless a child is mid-game. With a
 * `/play` client open we stay *waiting*: browsers activate a waiting worker on
 * their own once every tab the old worker controlled has gone, so the update
 * lands at the next session instead of under the game.
 */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      await warmEngineCache();
      if (!(await hasPlayingClient())) await self.skipWaiting();
    })(),
  );
});
clientsClaim();

/**
 * Is any window currently on /play/<something>? Two sources, both needed:
 *
 *  - `clients.matchAll` — reliable, but Chromium reports the URL the document
 *    last *navigated to*; an SPA pushState from `/` to `/play/x` is invisible
 *    here (measured: `client.url` stayed `http://localhost:4173/`). This arm
 *    catches deep links, reloads on /play, and standalone launches.
 *  - the route markers the app reports (`{type:'ROUTE'}` messages, stored per
 *    client in WINDOW_STATE_CACHE) — checked only for client ids that are
 *    still present in matchAll, so a closed tab never blocks an update.
 */
async function hasPlayingClient(): Promise<boolean> {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (clients.some((client) => isPlayPath(client.url ?? self.location.href))) return true;
    const cache = await caches.open(WINDOW_STATE_CACHE);
    for (const client of clients) {
      const marker = await cache.match(`/__route/${client.id}`);
      if (marker !== undefined && isPlayPath(await marker.text())) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isPlayPath(url: string): boolean {
  try {
    return /^\/play\//.test(new URL(url).pathname);
  } catch {
    return /^\/play\//.test(url);
  }
}

/** Fetch every ENGINE_WARM URL once; failures are logged, never fatal. */
async function warmEngineCache(): Promise<void> {
  let cache: Cache;
  try {
    cache = await caches.open(ENGINE_CACHE);
  } catch {
    return; // no storage at all: nothing to warm, offline will fail loudly elsewhere
  }
  await Promise.all(
    ENGINE_WARM.map(async (path) => {
      const url = new URL(path, self.location.origin).toString();
      try {
        if ((await cache.match(url, { ignoreVary: true })) !== undefined) return;
        const response = await fetch(url, { cache: 'no-store' });
        if (response.ok) await cache.put(url, response);
      } catch {
        // offline at install time, or the media was never fetched: the
        // play-time route falls back to network and the game shows its
        // “needs a grown-up” screen. The app shell still installs.
        console.warn('[sw] engine warm-up failed for', path);
      }
    }),
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' && request.method !== 'HEAD') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(OPFS_PREFIX)) {
    event.respondWith(serveOpfs(url, request));
    return;
  }
  if (url.pathname.startsWith(ENGINE_PREFIX)) {
    event.respondWith(serveEngine(request, (p) => event.waitUntil(p)));
  }
});

/**
 * Cache-first for the engine files: warm cache → network (+store) → failure.
 * A `Range` request (the engine does not send any for these; defensive) skips
 * the cache so nobody is served a 200 where a 206 is expected.
 */
async function serveEngine(request: Request, background: (p: Promise<unknown>) => void): Promise<Response> {
  if (request.headers.has('range')) return await fetch(request);
  try {
    const cached = await (await caches.open(ENGINE_CACHE)).match(request.url, { ignoreVary: true });
    if (cached !== undefined) return cached;
  } catch {
    // a broken cache must never stop the game: fall through to the network
  }
  const response = await fetch(request.url, { cache: 'no-store', credentials: 'same-origin' });
  if (response.ok) {
    // Store a copy in the background. Awaiting the put before answering made a failed
    // write (seen in the 7-year-old walk: 34 MB scummvm.wasm, ERR_FAILED, child stuck on
    // "Getting your game ready") fail the whole request.
    const copy = response.clone();
    background(
      caches
        .open(ENGINE_CACHE)
        .then((cache) => cache.put(request.url, copy))
        .catch((error: unknown) => console.warn('[sw] engine cache write failed for', request.url, error)),
    );
  }
  return response;
}

/** `/opfs/games/x/bundle/game.jsdos` → the bytes from OPFS. */
async function serveOpfs(url: URL, request: Request): Promise<Response> {
  const path = decodePath(url.pathname.slice(OPFS_PREFIX.length));
  if (path === null) return jsonError(400, 'bad path');
  const file = await readOpfsFile(path.join('/'));
  if (file === null) return jsonError(404, 'not found');

  const type = contentTypeFor(path[path.length - 1] ?? '');
  const range = parseRange(request.headers.get('range'), file.size);
  const base = {
    'accept-ranges': 'bytes' as const,
    'cache-control': 'no-store' as const,
    'content-type': type,
  };

  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${file.size}` } });
  }

  if (range) {
    const body = request.method === 'HEAD' ? null : file.slice(range.start, range.end + 1);
    return new Response(body, {
      status: 206,
      headers: {
        ...base,
        'content-length': String(range.end - range.start + 1),
        'content-range': `bytes ${range.start}-${range.end}/${file.size}`,
      },
    });
  }

  const total = file.size;
  const progressUrl = url.pathname + url.search;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = file.stream().getReader();
      let sent = 0;
      let reported = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value !== undefined) {
            controller.enqueue(value as Uint8Array);
            sent += value.byteLength;
            if (sent - reported >= PROGRESS_STEP) {
              reported = sent;
              await notify({ type: 'opfs-progress', url: progressUrl, loaded: sent, total });
            }
          }
        }
      } finally {
        reader.releaseLock();
        controller.close();
      }
      await notify({ type: 'opfs-progress', url: progressUrl, loaded: total, total });
    },
  });

  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: { ...base, 'content-length': String(total) },
  });
}

/** Split + sanitise a URL path into OPFS segments; null when it tries to escape. */
function decodePath(raw: string): string[] | null {
  const segments: string[] = [];
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (decoded === '..' || decoded === '' || decoded.includes('\0') || decoded.includes('\\') || decoded.includes('/')) return null;
    if (/^[A-Za-z]:$/.test(decoded)) return null;
    segments.push(decoded);
  }
  if (segments.length === 0 || !SERVED_ROOTS.includes(segments[0]!)) return null;
  return segments;
}

async function readOpfsFile(path: string): Promise<File | null> {
  if (typeof navigator === 'undefined' || !navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
    return null;
  }
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await navigator.storage.getDirectory();
  } catch {
    return null;
  }
  const segments = path.split('/').filter((segment) => segment !== '');
  try {
    for (let i = 0; i < segments.length - 1; i += 1) {
      dir = await dir.getDirectoryHandle(segments[i]!, { create: false });
    }
    const handle = await dir.getFileHandle(segments[segments.length - 1]!, { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

function contentTypeFor(name: string): string {
  if (name.endsWith('.jsdos') || name.endsWith('.zip')) return 'application/zip';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

/** Single byte range only (that is all a zip reader asks for). */
function parseRange(header: string | null, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return null;
  const rawStart = match[1] ?? '';
  const rawEnd = match[2] ?? '';
  if (rawStart === '' && rawEnd === '') return null;
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number.parseInt(rawStart, 10);
    end = rawEnd === '' ? size - 1 : Number.parseInt(rawEnd, 10);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return 'unsatisfiable';
  }
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** Tell every window about streamed bytes; the runtime filters by URL. */
async function notify(message: OpfsProgress): Promise<void> {
  try {
    const clients = await self.clients.matchAll({ type: 'window' });
    for (const client of clients) client.postMessage(message);
  } catch {
    /* progress is a nicety, never fatal */
  }
}
