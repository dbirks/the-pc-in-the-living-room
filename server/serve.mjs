/**
 * Production static server for the living-room box (and for verifying the build).
 *
 *   node server/serve.mjs --port 8080 --dir dist
 *   pnpm serve            # same thing
 *
 * Responsibilities:
 *  - serve ./dist with correct MIME types (incl. .wasm / .webmanifest),
 *  - SPA fallback to index.html for paths that are not files,
 *  - the cross-origin-isolation header pair (COOP same-origin + COEP require-corp)
 *    that SharedArrayBuffer needs for DOSBox-X / v86 wasm, plus CORP same-origin so
 *    our own same-origin assets stay loadable under COEP,
 *  - long, immutable caching for /assets/* (Vite fingerprints the file names) and
 *    no-cache for index.html / sw.js so an update is picked up on next load,
 *  - the narrow Archive.org / ScummVM relay under /api/ (docs/adr/0003-acquisition.md).
 *
 * Plain Node, no dependencies. Single-process, LAN-only: the parent runs this on the
 * living-room PC or Pi; see docs/adr/0006-relay-and-serving.md.
 */
/* global process, console */

import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { parseFlags } from './archive-relay.mjs';
import { createRelayHandler } from './archive-relay.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.jsdos': 'application/octet-stream',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.md': 'text/markdown; charset=utf-8',
};

/** Isolation + CORP headers on every response, so the dev/preview/prod behave the same. */
export function securityHeaders() {
  return {
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'same-origin',
  };
}

function cacheHeadersFor(pathname) {
  if (pathname.startsWith('/assets/')) return 'public, max-age=31536000, immutable';
  if (/\/(sw\.js|registerSW\.js|manifest\.webmanifest|index\.html)$/.test(pathname)) {
    return 'no-cache';
  }
  return 'no-cache';
}

function parseArgs(argv) {
  const flags = parseFlags(argv);
  const port = Number(flags.port ?? 8080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`invalid --port ${flags.port}`);
  }
  const host = typeof flags.host === 'string' ? flags.host : '0.0.0.0';
  const dir = resolve(process.cwd(), typeof flags.dir === 'string' ? flags.dir : 'dist');
  return { port, host, dir };
}

/** Map a URL path to a file inside root, or null when it escapes the root. */
export function safeJoin(root, pathname) {
  const decoded = decodeURIComponent(pathname);
  const rel = normalize(decoded).replace(/^([/\\])+/, '');
  const target = resolve(root, rel);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

export function createServeHandler({ dir, relay }) {
  return (req, res) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0];

    // /api/ is the relay's namespace; nothing here is ever read from disk.
    if (pathname.startsWith('/api/')) return relay(req, res, () => send404(res));

    const target = safeJoin(dir, pathname === '/' ? '/index.html' : pathname);
    if (target === null) return send404(res);

    let stat;
    let file = target;
    try {
      stat = statSync(target);
      if (stat.isDirectory()) {
        file = join(target, 'index.html');
        stat = statSync(file);
      }
    } catch {
      // SPA fallback: anything without a file extension is a client-side route.
      if (/\.[a-z0-9]+$/i.test(pathname)) return send404(res);
      file = join(dir, 'index.html');
      try {
        stat = statSync(file);
      } catch {
        return send404(res);
      }
    }

    const ext = extname(file).toLowerCase();
    res.statusCode = 200;
    for (const [name, value] of Object.entries(securityHeaders())) res.setHeader(name, value);
    res.setHeader('content-type', MIME[ext] ?? 'application/octet-stream');
    res.setHeader('cache-control', cacheHeadersFor(pathname));
    res.setHeader('content-length', String(stat.size));
    res.setHeader('last-modified', stat.mtime.toUTCString());
    res.setHeader('accept-ranges', 'bytes');

    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
    return undefined;
  };
}

function send404(res) {
  res.statusCode = 404;
  for (const [name, value] of Object.entries(securityHeaders())) res.setHeader(name, value);
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.end('not found');
}

export function start({ port, host, dir } = parseArgs(process.argv.slice(2))) {
  const relay = createRelayHandler({ log: (msg) => console.error(msg) });
  const server = createServer(createServeHandler({ dir, relay }));
  server.listen(port, host, () => {
    console.log(`serving ${dir} on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
  return server;
}

const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${resolve(process.argv[1])}`.replace(/\\/g, '/');
if (invokedDirectly) start();
