/* global Response, Headers, URL, TransformStream, fetch */
/**
 * Cloudflare Worker for the public deployment (docs/adr/0026-cloudflare-worker.md).
 *
 * Two jobs, the same two server/serve.mjs does on the living-room box:
 *  1. Serve the built app (dist/, bound as ASSETS) with the security header set the
 *     emulators need — COOP/COEP for SharedArrayBuffer, plus CSP, nosniff, Referrer-
 *     and Permissions-Policy — and the same cache rules.
 *  2. The narrow Archive.org / ScummVM relay under /api/, ported from
 *     server/archive-relay.mjs to the Workers fetch API. Same rules: two URL shapes only,
 *     https upstreams on an explicit host allow-list (never web.archive.org), redirects
 *     followed by hand inside that list, a file must be in its item's manifest, a single
 *     validated byte range at most, upstream headers copied from a whitelist, and every
 *     body answered as an octet-stream attachment under `CSP: sandbox` (images excepted).
 *
 * Not ported: the per-process stream caps and idle timer — the Workers runtime bounds
 * those itself.
 */

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' blob: data: https://archive.org https://*.archive.org",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self' blob: data: https://archive.org",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const SECURITY_HEADERS = {
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-embedder-policy': 'require-corp',
  'cross-origin-resource-policy': 'same-origin',
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), browsing-topics=()',
};

const USER_AGENT = 'retro-learning-relay/0.1';
const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/;
const SCUMMVM_DEMO_RE = /^[a-z0-9]+\/[a-z0-9]+\/[A-Za-z0-9._-]+\.zip$/;
const MAX_REDIRECTS = 5;
const MAX_RANGE_SPAN = 512 * 1024 * 1024;
const METADATA_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_HOSTS = new Set(['archive.org', 'downloads.scummvm.org']);
const UPSTREAM_HOST_PATTERNS = [/^ia\d{6}\.us\.archive\.org$/, /^dn\d{6}\.ca\.archive\.org$/, /^dn\d{6}\.us\.archive\.org$/];
const PASSTHROUGH_HEADERS = {
  'content-length': /^\d{1,20}$/,
  'content-range': /^bytes \d+-\d+\/(\d+|\*)$/,
  'accept-ranges': /^bytes$/,
  etag: /^[\x20-\x7e\x80-\xff]{1,200}$/,
  'last-modified': /^[\x20-\x7e\x80-\xff]{1,200}$/,
};
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

/** @type {Map<string, {at: number, status: number, json: any}>} */
const metadataCache = new Map();

class RelayError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function isUpstreamHostAllowed(hostname) {
  const host = String(hostname).toLowerCase();
  if (host === 'web.archive.org' || host.endsWith('.web.archive.org')) return false;
  if (UPSTREAM_HOSTS.has(host)) return true;
  return UPSTREAM_HOST_PATTERNS.some((re) => re.test(host));
}

export function checkRange(header) {
  if (header === null || header === '') return { header: null, error: null };
  if (header.length > 256 || header.includes(',')) return { header: null, error: 'unsupported range' };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match) return { header: null, error: 'unsupported range' };
  const [, rawStart, rawEnd] = match;
  if (rawStart === '') return { header: null, error: 'unsupported range' };
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start)) return { header: null, error: 'unsupported range' };
  if (rawEnd === '') return { header: `bytes=${start}-`, error: null };
  const end = Number(rawEnd);
  if (!Number.isSafeInteger(end) || end < start) return { header: null, error: 'unsupported range' };
  if (end - start + 1 > MAX_RANGE_SPAN) return { header: null, error: 'range too large' };
  return { header: `bytes=${start}-${end}`, error: null };
}

function decodeSafe(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function json(status, error, extra = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'content-security-policy': 'sandbox',
      ...extra,
    },
  });
}

async function getMetadata(identifier) {
  const now = Date.now();
  const hit = metadataCache.get(identifier);
  if (hit && now - hit.at < METADATA_TTL_MS) return hit;
  let entry;
  try {
    const upstream = await fetch(`https://archive.org/metadata/${encodeURIComponent(identifier)}`, {
      headers: { 'user-agent': USER_AGENT },
      redirect: 'manual',
    });
    const body = upstream.status === 200 ? await upstream.json().catch(() => null) : (await upstream.body?.cancel(), null);
    entry = { at: now, status: upstream.status, json: body };
  } catch {
    return { at: 0, status: 0, json: null }; // failures are not cached
  }
  metadataCache.set(identifier, entry);
  if (metadataCache.size > 64) {
    for (const [key, value] of metadataCache) if (now - value.at > METADATA_TTL_MS) metadataCache.delete(key);
  }
  return entry;
}

async function openUpstream(startUrl, headers) {
  let url = startUrl;
  for (let hop = 0; ; hop += 1) {
    const upstream = await fetch(url, { redirect: 'manual', headers });
    if (upstream.status < 300 || upstream.status >= 400) return upstream;
    const location = upstream.headers.get('location');
    await upstream.body?.cancel();
    if (!location) throw new RelayError(502, 'redirect without Location');
    let target;
    try {
      target = new URL(location, url);
    } catch {
      throw new RelayError(502, 'unparseable redirect Location');
    }
    if (target.protocol !== 'https:') throw new RelayError(502, 'redirect off https');
    if (!isUpstreamHostAllowed(target.hostname)) throw new RelayError(502, 'redirect off the allow-list');
    if (hop >= MAX_REDIRECTS) throw new RelayError(502, 'too many redirects');
    url = target.href;
  }
}

async function pipeUpstream(request, upstreamUrl, { allowImage = false, fileName = 'download' } = {}) {
  const range = checkRange(request.headers.get('range'));
  if (range.error !== null) return json(416, range.error);
  const headers = { 'user-agent': USER_AGENT };
  if (range.header) headers.range = range.header;
  const ifRange = request.headers.get('if-range');
  if (ifRange && /^[\x20-\x7e]{1,200}$/.test(ifRange)) headers['if-range'] = ifRange;

  const upstream = await openUpstream(upstreamUrl, headers);
  if (upstream.status >= 400) {
    await upstream.body?.cancel();
    const status = upstream.status === 416 ? 416 : upstream.status >= 500 ? 502 : upstream.status;
    return json(status, 'upstream refused the request');
  }
  const out = new Headers();
  for (const [name, pattern] of Object.entries(PASSTHROUGH_HEADERS)) {
    const value = upstream.headers.get(name);
    if (value !== null && pattern.test(value)) out.set(name, value);
  }
  const declared = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const contentType = allowImage && IMAGE_TYPES.has(declared) ? declared : 'application/octet-stream';
  out.set('content-type', contentType);
  if (contentType === 'application/octet-stream') {
    const safe = fileName.replace(/["\r\n]/g, '').slice(0, 120) || 'download';
    out.set('content-disposition', `attachment; filename="${safe}"`);
  }
  // A cover picture may sit in the browser's cache for a week; downloads never are.
  out.set('cache-control', contentType.startsWith('image/') ? 'public, max-age=604800, no-transform' : 'no-store');
  out.set('cross-origin-resource-policy', 'same-origin');
  out.set('x-content-type-options', 'nosniff');
  out.set('content-security-policy', 'sandbox');
  if (request.method === 'HEAD') {
    await upstream.body?.cancel();
    return new Response(null, { status: upstream.status, headers: out });
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export async function relay(request) {
  const url = new URL(request.url);
  const raw = url.pathname; // routing on the raw path, as the Node relay does
  const pathname = decodeSafe(raw);
  if (pathname === null) return json(400, 'malformed url');
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(404, 'not found');

  const archivePrefix = '/api/archive/download/';
  const scummPrefix = '/api/scummvm-demo/';
  try {
    if (raw.startsWith(archivePrefix)) {
      const rest = raw.slice(archivePrefix.length);
      const slash = rest.indexOf('/');
      if (slash <= 0) return json(404, 'not found');
      const identifier = decodeSafe(rest.slice(0, slash));
      if (identifier === null || !IDENTIFIER_RE.test(identifier) || /^\.+$/.test(identifier)) {
        return json(404, 'invalid identifier');
      }
      const segments = rest.slice(slash + 1).split('/').map(decodeSafe);
      if (segments.some((s) => s === null || s === '' || s === '.' || s === '..' || /[\0\\/]/.test(s))) {
        return json(404, 'invalid path');
      }
      const fileName = segments.join('/');
      const meta = await getMetadata(identifier);
      if (meta.status === 404) return json(404, 'unknown identifier');
      if (meta.status !== 200 || !meta.json) return json(502, 'metadata unavailable');
      const files = Array.isArray(meta.json.files) ? meta.json.files : [];
      if (!files.some((f) => f && typeof f.name === 'string' && f.name === fileName)) {
        return json(404, 'file not in item manifest');
      }
      const encoded = segments.map((s) => encodeURIComponent(s)).join('/');
      return await pipeUpstream(request, `https://archive.org/download/${encodeURIComponent(identifier)}/${encoded}`, {
        allowImage: /\.(jpe?g|png|gif|webp)$/i.test(fileName),
        fileName: segments[segments.length - 1],
      });
    }
    if (raw.startsWith(scummPrefix)) {
      const rest = pathname.slice(scummPrefix.length);
      if (!SCUMMVM_DEMO_RE.test(rest) || rest.includes('..')) return json(404, 'invalid demo path');
      return await pipeUpstream(request, `https://downloads.scummvm.org/frs/demos/${rest}`, {
        fileName: rest.split('/').pop(),
      });
    }
    return json(404, 'not found');
  } catch (err) {
    const status = err instanceof RelayError ? err.status : 502;
    return json(status, err instanceof RelayError ? err.message : 'upstream fetch failed');
  }
}

/** @type {Promise<Record<string, {size: number, parts: number}>> | null} */
let splitManifest = null;

/**
 * Files over the 25 MiB asset limit are deployed as `<file>.partN` (scripts/cf-prepare.mjs);
 * stream them back together under the original URL. Range requests are not needed for
 * these (the engine wasm is fetched whole) and get the whole file.
 */
async function joinedAsset(request, env, pathname) {
  splitManifest ??= env.ASSETS.fetch(new URL('/__split.json', request.url))
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  const entry = (await splitManifest)[pathname];
  if (!entry) return null;
  const { readable, writable } = new TransformStream();
  const pump = async () => {
    for (let i = 0; i < entry.parts; i += 1) {
      const part = await env.ASSETS.fetch(new URL(`${pathname}.part${i}`, request.url));
      if (!part.ok || !part.body) throw new Error(`missing part ${i} of ${pathname}`);
      await part.body.pipeTo(writable, { preventClose: true });
    }
    await writable.close();
  };
  pump().catch((err) => writable.abort(err));
  const type = pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  return new Response(request.method === 'HEAD' ? null : readable, {
    status: 200,
    headers: { 'content-type': type, 'content-length': String(entry.size) },
  });
}

function cacheControlFor(pathname) {
  // no-transform: Cloudflare must not rewrite our pages (e.g. inject the Web Analytics beacon,
  // which the CSP would block anyway — setup promises nothing is sent to us).
  return pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable, no-transform' : 'no-cache, no-transform';
}

export default {
  /** @param {Request} request @param {{ASSETS: {fetch: typeof fetch}}} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    // The games need a secure context (cross-origin isolation, OPFS), so plain http only redirects.
    if (url.protocol === 'http:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith('/api/')) {
      const response = await relay(request);
      // Relay answers keep their own sandbox CSP; they still get the isolation pair.
      const headers = new Headers(response.headers);
      headers.set('cross-origin-opener-policy', 'same-origin');
      headers.set('cross-origin-embedder-policy', 'require-corp');
      headers.set('referrer-policy', 'no-referrer');
      return new Response(response.body, { status: response.status, headers });
    }
    if (url.pathname === '/__split.json' || /\.part\d+$/.test(url.pathname)) {
      return new Response('not found', { status: 404, headers: SECURITY_HEADERS });
    }
    const asset = (await joinedAsset(request, env, url.pathname)) ?? (await env.ASSETS.fetch(request));
    const headers = new Headers(asset.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
    if (asset.status === 200 || asset.status === 304) headers.set('cache-control', cacheControlFor(url.pathname));
    return new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });
  },
};
