/**
 * Narrow same-origin relay for Archive.org item files and official ScummVM demos.
 *
 * Why: Archive.org (and downloads.scummvm.org) never send `Access-Control-Allow-Origin`
 * on file downloads, so a browser cannot read game bytes cross-origin. Every measured
 * fact behind this design is in docs/adr/0003-acquisition.md. We therefore expose two
 * whitelisted, same-origin URL *shapes* — never a URL parameter — and stream the bytes
 * through this process.
 *
 * Routes (GET|HEAD only):
 *   /api/archive/download/<identifier>/<path...>
 *   /api/scummvm-demo/<engine>/<game>/<file>.zip
 * Everything else under /api/ → 404 JSON. Anything not under /api/ → next().
 *
 * Limits: max MAX_STREAMS concurrent upstream streams per process (503 beyond); upstream
 * redirects are followed manually and only while every hop stays on an *.archive.org host.
 * Bodies are piped, never buffered.
 *
 * Plain Node, no dependencies. Used by server/serve.mjs and server/vite-relay-plugin.mjs
 * (dev + preview), so the app code path is identical in all three.
 */
/* global process, console, URL, AbortController */

import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SCUMMVM_DEMO_RE = /^[a-z0-9]+\/[a-z0-9]+\/[A-Za-z0-9._-]+\.zip$/;
const METADATA_TTL_MS = 10 * 60 * 1000;
const METADATA_CACHE_MAX = 64;
const MAX_REDIRECTS = 5;
const MAX_STREAMS = 4;
const USER_AGENT = 'retro-learning-relay/0.1 (local same-origin relay)';

/** Upstream response headers we copy verbatim. */
const PASSTHROUGH_HEADERS = [
  'content-length',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
  'accept-ranges',
];

/** Request headers we forward upstream. Nothing else, ever. */
const FORWARD_REQUEST_HEADERS = ['range', 'if-range'];

class RelayError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RelayError';
    this.status = status;
  }
}

function isArchiveHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'archive.org' || host.endsWith('.archive.org');
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null; // malformed percent-encoding
  }
}

/**
 * @param {{fetchImpl?: typeof fetch, log?: (msg: string) => void, maxStreams?: number,
 *          metadataTtlMs?: number}} [options]
 * @returns {(req: import('node:http').IncomingMessage,
 *            res: import('node:http').ServerResponse,
 *            next: () => void) => void} connect-style middleware
 */
export function createRelayHandler(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const log = options.log ?? (() => {});
  const maxStreams = options.maxStreams ?? MAX_STREAMS;
  const ttlMs = options.metadataTtlMs ?? METADATA_TTL_MS;

  if (typeof fetchImpl !== 'function') {
    throw new Error('createRelayHandler needs a fetch implementation');
  }

  /** @type {Map<string, {at: number, status: number, json: any}>} */
  const metadataCache = new Map();
  let activeStreams = 0;

  function sendJson(res, status, error, extraHeaders = {}) {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value);
    res.end(JSON.stringify({ error }));
  }

  async function drain(res) {
    try {
      await res.body?.cancel();
    } catch {
      /* already consumed */
    }
  }

  /** Metadata with a 10-minute in-memory cache; never throws. */
  async function getMetadata(identifier) {
    const now = Date.now();
    const hit = metadataCache.get(identifier);
    if (hit && now - hit.at < ttlMs) return hit;
    let entry;
    try {
      const upstream = await fetchImpl(`https://archive.org/metadata/${identifier}`, {
        headers: { 'user-agent': USER_AGENT },
        redirect: 'manual',
      });
      let json = null;
      if (upstream.status === 200) {
        json = await upstream.json().catch(() => null);
      }
      await drain(upstream);
      entry = { at: now, status: upstream.status, json };
    } catch (err) {
      log(`relay: metadata request failed for ${identifier}: ${err?.message ?? err}`);
      entry = { at: 0, status: 0, json: null }; // do not cache failures
    }
    metadataCache.set(identifier, entry);
    if (metadataCache.size > METADATA_CACHE_MAX) {
      for (const [key, value] of metadataCache) {
        if (value.at === 0 || Date.now() - value.at > ttlMs) metadataCache.delete(key);
      }
    }
    return entry;
  }

  /**
   * GET the upstream file, following redirects by hand and only within archive.org.
   * @returns {Promise<Response>}
   */
  async function openUpstream(startUrl, headers, signal) {
    let url = startUrl;
    for (let hop = 0; ; hop += 1) {
      const upstream = await fetchImpl(url, { redirect: 'manual', headers, signal });
      if (upstream.status < 300 || upstream.status >= 400) return upstream;
      const location = upstream.headers.get('location');
      await drain(upstream);
      if (!location) throw new RelayError(502, 'redirect without Location');
      let target;
      try {
        target = new URL(location, url);
      } catch {
        throw new RelayError(502, 'unparseable redirect Location');
      }
      if (!isArchiveHost(target.hostname)) {
        throw new RelayError(502, `redirect off the archive.org allow-list: ${target.hostname}`);
      }
      if (hop >= MAX_REDIRECTS) throw new RelayError(502, 'too many redirects');
      url = target.href;
    }
  }

  /** Stream one upstream response to the client (piped, capped concurrency). */
  async function pipeUpstream(req, res, upstreamUrl) {
    if (activeStreams >= maxStreams) {
      sendJson(res, 503, 'relay busy', { 'retry-after': '5' });
      return;
    }
    activeStreams += 1;
    const controller = new AbortController();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeStreams -= 1;
      controller.abort();
    };
    // Client went away (tab closed, abort): kill the upstream too.
    res.once('close', release);
    try {
      const headers = {};
      for (const name of FORWARD_REQUEST_HEADERS) {
        const value = req.headers[name];
        if (typeof value === 'string' && value !== '') headers[name] = value;
      }
      const upstream = await openUpstream(upstreamUrl, headers, controller.signal);
      res.statusCode = upstream.status;
      for (const name of PASSTHROUGH_HEADERS) {
        const value = upstream.headers.get(name);
        if (value !== null) res.setHeader(name, value);
      }
      res.setHeader('cache-control', 'no-store');
      res.setHeader('cross-origin-resource-policy', 'same-origin');

      if (req.method === 'HEAD' || upstream.body == null) {
        await drain(upstream);
        res.end();
        return;
      }

      const body = Readable.fromWeb(/** @type {any} */ (upstream.body));
      try {
        await pipeline(body, res);
      } catch (err) {
        log(`relay: body error for ${upstreamUrl}: ${err?.message ?? err}`);
        if (!res.writableEnded) res.destroy();
      }
    } catch (err) {
      const status = err instanceof RelayError ? err.status : 502;
      const message = err instanceof RelayError ? String(err.message) : `upstream fetch failed: ${err?.message ?? err}`;
      log(`relay: ${upstreamUrl} → ${status}: ${message}`);
      if (!res.headersSent) sendJson(res, status, message);
      else res.destroy(err instanceof Error ? err : undefined);
    } finally {
      release();
    }
  }

  async function handle(req, res, next) {
    const raw = req.url ?? '/';
    const beforeQuery = raw.split('?')[0];
    // Routing uses the *raw* path, so a percent-encoded `%2Fapi/` can never look like
    // our namespace to one layer and not to another.
    if (!beforeQuery.startsWith('/api/')) return next?.();
    const pathname = decodeURIComponentSafe(beforeQuery);
    if (pathname === null) return sendJson(res, 400, 'malformed url');
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 404, 'not found');

    const archivePrefix = '/api/archive/download/';
    const scummPrefix = '/api/scummvm-demo/';

    try {
      if (pathname.startsWith(archivePrefix)) {
        const rest = pathname.slice(archivePrefix.length);
        const slash = rest.indexOf('/');
        if (slash <= 0) return sendJson(res, 404, 'not found');
        const identifier = rest.slice(0, slash);
        const rawSegments = rest.slice(slash + 1).split('/');
        if (!IDENTIFIER_RE.test(identifier)) return sendJson(res, 404, 'invalid identifier');
        const segments = rawSegments.map((s) => decodeURIComponentSafe(s));
        if (
          segments.some(
            (s) =>
              s === null ||
              s === '' ||
              s === '.' ||
              s === '..' ||
              s.includes('\0') ||
              s.includes('\\') ||
              s.includes('/'),
          )
        ) {
          return sendJson(res, 404, 'invalid path');
        }
        const fileName = segments.join('/');
        const meta = await getMetadata(identifier);
        if (meta.status === 404) return sendJson(res, 404, 'unknown identifier');
        if (meta.status !== 200 || !meta.json) return sendJson(res, 502, 'metadata unavailable');
        const files = Array.isArray(meta.json.files) ? meta.json.files : [];
        if (!files.some((f) => f && typeof f.name === 'string' && f.name === fileName)) {
          return sendJson(res, 404, 'file not in item manifest');
        }
        const encoded = segments.map((s) => encodeURIComponent(s)).join('/');
        return await pipeUpstream(req, res, `https://archive.org/download/${identifier}/${encoded}`);
      }

      if (pathname.startsWith(scummPrefix)) {
        const decoded = pathname.slice(scummPrefix.length);
        if (!SCUMMVM_DEMO_RE.test(decoded) || decoded.includes('..')) {
          return sendJson(res, 404, 'invalid demo path');
        }
        return await pipeUpstream(req, res, `https://downloads.scummvm.org/frs/demos/${decoded}`);
      }

      return sendJson(res, 404, 'not found');
    } catch (err) {
      log(`relay: unexpected error: ${err?.message ?? err}`);
      if (!res.headersSent) sendJson(res, 500, 'relay error');
      else res.destroy(err instanceof Error ? err : undefined);
    }
  }

  return (req, res, next) => {
    // Connect-style: the middleware itself stays synchronous.
    void handle(req, res, next ?? (() => {}));
  };
}

/** Parse `--port`/`--host` from argv (shared by the standalone relay and serve.mjs). */
export function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    out[key] = value;
  }
  return out;
}

/** Standalone: `node server/archive-relay.mjs --port 8081` (development helper). */
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { createServer } = await import('node:http');
  const flags = parseFlags(process.argv.slice(2));
  const port = Number(flags.port ?? 8081);
  const handler = createRelayHandler({ log: (msg) => console.error(msg) });
  createServer((req, res) => handler(req, res, () => {
    res.statusCode = 404;
    res.end('not found');
  })).listen(port, () => {
    console.log(`archive relay on http://localhost:${port}`);
  });
}
