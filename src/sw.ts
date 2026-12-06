/**
 * Custom service worker (vite-plugin-pwa `injectManifest`).
 *
 * Three jobs:
 *
 *  1. **Precache the app shell and the emulator** — `self.__WB_MANIFEST` is the
 *     manifest vite-plugin-pwa generates from `injectManifest.globPatterns`,
 *     which includes `public/vendor/**` (js-dos + the wasm). Nothing may be
 *     fetched from a CDN at play time (docs/adr/0001-runtime-jsdos.md).
 *  2. **Serve OPFS under `/opfs/<path>`** — js-dos needs a *stable URL* for a
 *     bundle because it keys its filesystem-change saves and its bundle cache
 *     on that URL. The bytes live in OPFS, so the worker reads the file and
 *     answers with it; single `Range` requests are supported (206) because zip
 *     readers ask for them. `Content-Type: application/zip` for `.jsdos`.
 *  3. **Navigation fallback to the precached `index.html`** so `/admin/library`
 *     and `/play/<id>` work offline. `/api/*` (the Archive relay) and
 *     `/opfs/*` are excluded.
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

/** Workbox precache (app shell + vendor/* + icons + manifest). */
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

/** Offline navigation fallback, except for the relay and our own OPFS files. */
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [/^\/api\//, /^\/opfs\//, /^\/icons\//, /\.zip$/, /\.jsdos$/],
  }),
);

self.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | string | undefined;
  const type = typeof data === 'string' ? data : data?.type;
  if (type === 'SKIP_WAITING') void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
self.addEventListener('install', () => {
  void self.skipWaiting();
});
clientsClaim();

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(OPFS_PREFIX)) return;
  event.respondWith(serveOpfs(url, request));
});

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
    if (decoded === '..' || decoded === '' || decoded.includes('\0') || decoded.includes('\\')) return null;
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
