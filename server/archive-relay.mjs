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
 * Limits (docs/adr/0011-serving-hardening.md):
 *  - at most MAX_STREAMS concurrent upstream streams per process and
 *    MAX_STREAMS_PER_CLIENT per client address (503 + Retry-After beyond);
 *  - an upstream stream that stops moving for STREAM_IDLE_MS is aborted, so one stalled
 *    download cannot hold a slot (or memory) forever;
 *  - at most 5 redirects, and every hop must be https and on an explicit host allow-list
 *    (`isUpstreamHostAllowed`) — `web.archive.org` in particular is NOT allowed, because
 *    it is a proxy of the whole web;
 *  - the client's `Range` is forwarded only when it is exactly one `bytes=a-b` / `bytes=a-`
 *    spec; anything else is a 416 from us and never reaches Archive.org;
 *  - upstream response headers are copied from a whitelist and only when they are legal
 *    header values; content-type from a user-uploaded item is never trusted (see below).
 * Bodies are piped, never buffered.
 *
 * Responses are treated as untrusted-by-construction: everything under /api/archive/ and
 * /api/scummvm-demo/ is answered as `application/octet-stream` with a `attachment`
 * disposition, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`,
 * so one hostile item can never give it a script run on this origin. The one exception is
 * an image thumbnail, which is served as `image/*` (the only shape the child's UI needs).
 *
 * Plain Node, no dependencies. Used by server/serve.mjs and server/vite-relay-plugin.mjs
 * (dev + preview), so the app code path is identical in all three.
 */
/* global process, console, URL, AbortController, setTimeout, clearTimeout */

import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Archive.org item identifiers. `.` and `..` are rejected separately below — the regex
 * would otherwise happily accept them and the relay would fetch `/metadata/..`.
 */
const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SCUMMVM_DEMO_RE = /^[a-z0-9]+\/[a-z0-9]+\/[A-Za-z0-9._-]+\.zip$/;
const METADATA_TTL_MS = 10 * 60 * 1000;
const METADATA_CACHE_MAX = 64;
const MAX_REDIRECTS = 5;
const MAX_STREAMS = 4;
/** One tab driving two installs is normal; one script holding every slot is not (SEC-R-STREAMS). */
const MAX_STREAMS_PER_CLIENT = 2;
/** Abort an upstream body that has not delivered a byte for this long. */
const STREAM_IDLE_MS = 60_000;
/** Largest `bytes=a-b` span we forward; larger is a 416 (SEC-R-RANGE). */
const MAX_RANGE_SPAN = 512 * 1024 * 1024;
const USER_AGENT = 'retro-learning-relay/0.1 (local same-origin relay)';

/**
 * Upstream response headers we copy, and the shape each must have to be copied at all
 * (SEC-R-RANGE: "drop upstream headers we don't need"; SEC-R-HEAD: a hostile value must
 * never reach `res.setHeader`). `content-type` is deliberately absent: the relay decides
 * the type, not the item (SEC-R-CT).
 */
const PASSTHROUGH_HEADERS = [
  'content-length',
  'content-range',
  'etag',
  'last-modified',
  'accept-ranges',
];
const HEADER_VALUE_PATTERNS = {
  'content-length': /^\d{1,20}$/,
  'content-range': /^bytes \d+-\d+\/(\d+|\*)$/,
  'accept-ranges': /^bytes$/,
  // Weak validators are enough for opaque strings: what matters is that no CR/LF and no
  // control character ever reaches setHeader.
  etag: /^[\x20-\x7e\x80-\xff]{1,200}$/,
  'last-modified': /^[\x20-\x7e\x80-\xff]{1,200}$/,
};

/**
 * Hosts the relay may talk to. Exact names plus the patterns Archive.org's own
 * `/download/` redirects to; measured live 2026-12-07 from this box:
 *
 *   https://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip  -> https://dn721308.ca.archive.org/0/items/…
 *   https://archive.org/download/QMART/00_coverscreenshot.jpg -> https://ia801503.us.archive.org/3/items/…
 *
 * `web.archive.org` is NOT in the list (SEC-R-SUB): it proxies the whole web, so one
 * allowed hop to `/web/2id_/http://evil…` would hand back attacker bytes.
 */
const UPSTREAM_HOSTS = new Set(['archive.org', 'downloads.scummvm.org']);
const UPSTREAM_HOST_PATTERNS = [/^ia\d{6}\.us\.archive\.org$/, /^dn\d{6}\.ca\.archive\.org$/, /^dn\d{6}\.us\.archive\.org$/];

/** Is this hostname one we are willing to fetch from? (exported for tests.) */
export function isUpstreamHostAllowed(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host === 'web.archive.org' || host.endsWith('.web.archive.org')) return false;
  if (UPSTREAM_HOSTS.has(host)) return true;
  return UPSTREAM_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

/** Content types we will pass through from an item — everything else becomes octet-stream. */
const PASSTHROUGH_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

/** Request headers we forward upstream. Nothing else, ever. */
const FORWARD_REQUEST_HEADERS = ['range', 'if-range'];

class RelayError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RelayError';
    this.status = status;
  }
}

function decodeURIComponentSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null; // malformed percent-encoding
  }
}

/**
 * Validate the client's `Range` before it goes anywhere (SEC-R-RANGE).
 * @returns {{ header: string | null, error: string | null }}
 */
function checkRange(header, maxSpan) {
  if (header === undefined || header === null || header === '') return { header: null, error: null };
  if (typeof header !== 'string' || header.length > 256) return { header: null, error: 'unsupported range' };
  if (header.includes(',')) return { header: null, error: 'only a single range is supported' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match) return { header: null, error: 'unsupported range' };
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return { header: null, error: 'unsupported range' };
  if (rawStart === '') return { header: null, error: 'suffix ranges are not supported' };
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start)) return { header: null, error: 'unsupported range' };
  if (rawEnd === '') return { header: `bytes=${start}-`, error: null };
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return { header: null, error: 'unsupported range' };
  if (end - start + 1 > maxSpan) return { header: null, error: 'range too large' };
  return { header: `bytes=${start}-${end}`, error: null };
}

/**
 * @param {{fetchImpl?: typeof fetch, log?: (msg: string) => void, maxStreams?: number,
 *          maxStreamsPerClient?: number, streamIdleMs?: number, maxRangeSpan?: number,
 *          clientKey?: (req: any) => string,
 *          metadataTtlMs?: number}} [options]
 * @returns {(req: import('node:http').IncomingMessage,
 *            res: import('node:http').ServerResponse,
 *            next: () => void) => void} connect-style middleware
 */
export function createRelayHandler(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const log = options.log ?? (() => {});
  const maxStreams = options.maxStreams ?? MAX_STREAMS;
  const maxStreamsPerClient = options.maxStreamsPerClient ?? MAX_STREAMS_PER_CLIENT;
  const streamIdleMs = options.streamIdleMs ?? STREAM_IDLE_MS;
  const maxRangeSpan = options.maxRangeSpan ?? MAX_RANGE_SPAN;
  const ttlMs = options.metadataTtlMs ?? METADATA_TTL_MS;
  const clientKeyOf =
    options.clientKey ?? ((req) => req?.socket?.remoteAddress ?? String(req?.headers?.['x-forwarded-for'] ?? 'unknown'));

  if (typeof fetchImpl !== 'function') {
    throw new Error('createRelayHandler needs a fetch implementation');
  }

  /** @type {Map<string, {at: number, status: number, json: any}>} */
  const metadataCache = new Map();
  let activeStreams = 0;
  /** @type {Map<string, number>} */
  const perClient = new Map();

  function sendJson(res, status, error, extraHeaders = {}) {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', 'sandbox');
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
      const upstream = await fetchImpl(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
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
   * GET the upstream file, following redirects by hand and only within the allow-list.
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
      if (target.protocol !== 'https:') {
        // SEC-R-HTTP: an http:// Location would deliver the game bytes in plaintext.
        throw new RelayError(502, 'redirect off https');
      }
      if (!isUpstreamHostAllowed(target.hostname)) {
        throw new RelayError(502, `redirect off the archive.org allow-list: ${target.hostname}`);
      }
      if (hop >= MAX_REDIRECTS) throw new RelayError(502, 'too many redirects');
      url = target.href;
    }
  }

  /** Copy one whitelisted upstream header; a hostile or odd value is simply dropped. */
  function copyUpstreamHeader(res, upstream, name) {
    const value = upstream.headers.get(name);
    if (value === null) return;
    const pattern = HEADER_VALUE_PATTERNS[name];
    if (pattern ? !pattern.test(value) : !/^[\x20-\x7e\x80-\xff]{1,200}$/.test(value)) {
      log(`relay: dropped illegal upstream ${name} header`);
      return;
    }
    try {
      res.setHeader(name, value);
    } catch (err) {
      log(`relay: refused to copy upstream ${name}: ${err?.message ?? err}`);
    }
  }

  /**
   * The content type *we* answer with (SEC-R-CT). A user-uploaded item that declares
   * `text/html` must never be served as HTML from our origin.
   */
  function answerContentType(upstream, { allowImage }) {
    if (!allowImage) return 'application/octet-stream';
    const declared = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    return PASSTHROUGH_CONTENT_TYPES.has(declared) ? declared : 'application/octet-stream';
  }

  /** Stream one upstream response to the client (piped, capped concurrency). */
  async function pipeUpstream(req, res, upstreamUrl, { attachment, allowImage = false } = {}) {
    const clientKey = clientKeyOf(req);
    const held = perClient.get(clientKey) ?? 0;
    // A cover picture is a few KB: it counts against the whole relay's cap, but not against
    // the per-client cap that keeps a client's game downloads from crowding each other.
    const perClientCounted = !allowImage;
    if (activeStreams >= maxStreams || (perClientCounted && held >= maxStreamsPerClient)) {
      sendJson(res, 503, 'relay busy', { 'retry-after': '5' });
      return;
    }
    activeStreams += 1;
    if (perClientCounted) perClient.set(clientKey, held + 1);
    const controller = new AbortController();
    let released = false;
    let idleTimer = null;
    const release = () => {
      if (released) return;
      released = true;
      activeStreams -= 1;
      if (perClientCounted) {
        const left = (perClient.get(clientKey) ?? 1) - 1;
        if (left > 0) perClient.set(clientKey, left);
        else perClient.delete(clientKey);
      }
      if (idleTimer !== null) clearTimeout(idleTimer);
      controller.abort();
    };
    /** A body that stops moving is treated as dead, not as a permanent reservation. */
    const idleFired = () => {
      idleTimer = null;
      log(`relay: upstream idle for ${streamIdleMs} ms, giving the slot back: ${upstreamUrl}`);
      controller.abort();
      if (!res.headersSent) sendJson(res, 504, 'upstream idle');
      else res.destroy();
    };
    const armIdle = () => {
      if (idleTimer !== null) clearTimeout(idleTimer);
      idleTimer = setTimeout(idleFired, streamIdleMs);
      idleTimer?.unref?.();
    };
    // Client went away (tab closed, abort): kill the upstream too.
    res.once('close', release);
    try {
      const headers = {};
      const forwarded = checkRange(req.headers['range'], maxRangeSpan);
      if (forwarded.error !== null) throw new RelayError(416, forwarded.error);
      if (forwarded.header) headers.range = forwarded.header;
      for (const name of FORWARD_REQUEST_HEADERS) {
        if (name === 'range') continue; // validated above
        const value = req.headers[name];
        if (typeof value === 'string' && value !== '' && /^[\x20-\x7e]{1,200}$/.test(value)) headers[name] = value;
      }
      armIdle();
      const upstream = await openUpstream(upstreamUrl, headers, controller.signal);
      if (upstream.status >= 400) {
        // Someone else's error page never appears under our URL space (SEC-R-RANGE);
        // the status is kept (a 404 upstream is a 404 here, 416 stays 416).
        await drain(upstream);
        const status = upstream.status === 416 ? 416 : upstream.status >= 500 ? 502 : upstream.status;
        sendJson(res, status, 'upstream refused the request');
        return;
      }
      res.statusCode = upstream.status;
      for (const name of PASSTHROUGH_HEADERS) copyUpstreamHeader(res, upstream, name);
      const contentType = answerContentType(upstream, { allowImage });
      res.setHeader('content-type', contentType);
      if (attachment && contentType === 'application/octet-stream') {
        // Downloads are downloads; inline images (the item tile picture) are not.
        const last = String(req.url ?? '').split('?')[0].split('/').pop() ?? '';
        const name = (decodeURIComponentSafe(last) ?? 'download').replace(/["\r\n]/g, '').slice(0, 120) || 'download';
        res.setHeader('content-disposition', `attachment; filename="${name}"`);
      }
      // A cover picture may sit in the browser's cache for a week; downloads never are.
      res.setHeader('cache-control', contentType.startsWith('image/') ? 'public, max-age=604800' : 'no-store');
      res.setHeader('cross-origin-resource-policy', 'same-origin');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('content-security-policy', 'sandbox');

      if (req.method === 'HEAD' || upstream.body == null) {
        await drain(upstream);
        res.end();
        return;
      }

      // Every chunk re-arms the idle timer; a stream that never produces one dies on it.
      const keepAlive = new Transform({
        transform(chunk, _encoding, callback) {
          armIdle();
          callback(null, chunk);
        },
      });
      const body = Readable.fromWeb(/** @type {any} */ (upstream.body));
      try {
        await pipeline(body, keepAlive, res);
      } catch (err) {
        log(`relay: body error for ${upstreamUrl}: ${err?.message ?? err}`);
        if (!res.writableEnded) res.destroy();
      }
    } catch (err) {
      // The client hung up first (a page that moved on while a cover loaded): `release`
      // aborted the upstream on purpose. That is not an upstream failure, so say so.
      if (released && !(err instanceof RelayError)) {
        log(`relay: client went away before ${upstreamUrl} answered; upstream cancelled`);
        return;
      }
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
        // SEC-R-ID: `.`/`..` match the identifier regex but are not identifiers.
        if (!IDENTIFIER_RE.test(identifier) || /^\.+$/.test(identifier)) {
          return sendJson(res, 404, 'invalid identifier');
        }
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
        // Only IA's own tile picture (and other genuine images) may be served as an image.
        const isImage = /\.(jpe?g|png|gif|webp)$/i.test(fileName);
        return await pipeUpstream(req, res, `https://archive.org/download/${encodeURIComponent(identifier)}/${encoded}`, {
          attachment: true,
          allowImage: isImage,
        });
      }

      if (pathname.startsWith(scummPrefix)) {
        const decoded = pathname.slice(scummPrefix.length);
        if (!SCUMMVM_DEMO_RE.test(decoded) || decoded.includes('..')) {
          return sendJson(res, 404, 'invalid demo path');
        }
        return await pipeUpstream(req, res, `https://downloads.scummvm.org/frs/demos/${decoded}`, { attachment: true });
      }

      return sendJson(res, 404, 'not found');
    } catch (err) {
      const status = err instanceof RelayError ? err.status : 500;
      log(`relay: unexpected error: ${err?.message ?? err}`);
      if (!res.headersSent) sendJson(res, status, status === 416 ? String(err.message) : 'relay error');
      else res.destroy(err instanceof Error ? err : undefined);
    }
  }

  return (req, res, next) => {
    // Connect-style: the middleware itself stays synchronous, and no throw from one
    // request is allowed to reach the HTTP server's listener (SEC-SRV-CRASH).
    void handle(req, res, next).catch((err) => {
      log(`relay: handler escaped: ${err?.message ?? err}`);
      if (!res.headersSent) {
        try {
          sendJson(res, 500, 'relay error');
        } catch {
          res.destroy();
        }
      } else res.destroy();
    });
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

/**
 * The address a server should bind (SEC-SRV-BIND): loopback unless the operator opts in.
 * `--host 0.0.0.0` on the command line, or `RL_HOST=0.0.0.0` in the environment.
 */
export function resolveBindHost(flags, env = process.env) {
  const fromFlag = typeof flags?.host === 'string' && flags.host !== '' ? flags.host : undefined;
  const fromEnv = typeof env?.RL_HOST === 'string' && env.RL_HOST !== '' ? env.RL_HOST : undefined;
  return fromFlag ?? fromEnv ?? '127.0.0.1';
}

/** True when the address is reachable by anything but this machine. */
export function isPublicBind(host) {
  return !(host === '127.0.0.1' || host === 'localhost' || host === '::1');
}

/** Standalone: `node server/archive-relay.mjs --port 8081` (development helper). */
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const { createServer } = await import('node:http');
  const flags = parseFlags(process.argv.slice(2));
  const port = Number(flags.port ?? 8081);
  const host = resolveBindHost(flags);
  const handler = createRelayHandler({ log: (msg) => console.error(msg) });
  createServer((req, res) => {
    try {
      handler(req, res, () => {
        res.statusCode = 404;
        res.end('not found');
      });
    } catch (err) {
      console.error(`relay: request failed: ${err?.message ?? err}`);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('relay error');
      } else res.destroy();
    }
  })
    .on('clientError', (_err, socket) => socket.destroy())
    .listen(port, host, () => {
      console.log(`archive relay on http://${host === '0.0.0.0' ? 'localhost' : host}:${port} (bound to ${host})`);
      if (isPublicBind(host)) {
        console.warn('archive relay: bound to a non-loopback address — the relay is unauthenticated, every device on this network may use it');
      }
    });
}
