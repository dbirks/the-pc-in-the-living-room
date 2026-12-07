/**
 * Production static server for the living-room box (and for verifying the build).
 *
 *   node server/serve.mjs --port 8080 --dir dist        # binds 127.0.0.1 by default
 *   node server/serve.mjs --port 8080 --host 0.0.0.0    # opt in to serving the LAN
 *   pnpm serve            # same thing
 *
 * Responsibilities:
 *  - serve ./dist with correct MIME types (incl. .wasm / .webmanifest),
 *  - SPA fallback to index.html for paths that are not files,
 *  - the cross-origin-isolation header pair (COOP same-origin + COEP require-corp)
 *    that SharedArrayBuffer needs for DOSBox-X / v86 wasm, plus CORP same-origin so
 *    our own same-origin assets stay loadable under COEP,
 *  - the rest of the security header set — CSP, nosniff, Referrer-Policy,
 *    Permissions-Policy — on every response, including the 404s and the relay's
 *    (docs/adr/0011-serving-hardening.md),
 *  - long, immutable caching for /assets/* (Vite fingerprints the file names) and
 *    no-cache for index.html / sw.js so an update is picked up on next load,
 *  - the narrow Archive.org / ScummVM relay under /api/ (docs/adr/0003-acquisition.md).
 *
 * Robustness (SEC-SRV-CRASH): one request must never take this process down. The
 * handler is wrapped end to end, a malformed percent-encoded URL is a 400, a socket
 * protocol error is closed quietly, and the startup line names the address we bound.
 *
 * Plain Node, no dependencies. Single-process, LAN-only: the parent runs this on the
 * living-room PC or Pi; see docs/adr/0006-relay-and-serving.md and 0011.
 */
/* global process, console */

import { createServer } from 'node:http';
import { createReadStream, realpathSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { createRelayHandler, isPublicBind, parseFlags, resolveBindHost } from './archive-relay.mjs';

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

/**
 * The CSP the app actually runs under — measured against the built app in Chromium with
 * the js-dos Counter fixture and the ScummVM demo host iframe, not guessed
 * (docs/adr/0011-serving-hardening.md). Every directive and why it is what it is:
 *
 * default-src 'self'                nothing inherits an external origin
 * script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:
 *                                   `wasm-unsafe-eval` for the wasm compile (DOSBox-X,
 *                                   ScummVM, wlibzip). `'unsafe-eval'` is *measured*, not
 *                                   laziness: js-dos 8.5.4's own loader runs
 *                                   `eval.call(window, glueSource)` on its Emscripten
 *                                   glue (`public/vendor/js-dos/emulators/emulators.js`,
 *                                   `loadWasmModule`), and the game does not boot without
 *                                   it — verified in Chromium 1255, the failure is an
 *                                   EvalError inside `Emulators.bundleConfig`. What
 *                                   `unsafe-eval` does *not* buy an attacker is the entry
 *                                   point: no `'unsafe-inline'`, no remote source,
 *                                   `object-src 'none'`, and the relay itself answers
 *                                   `Content-Security-Policy: sandbox` + `nosniff` +
 *                                   octet-stream (SEC-R-CT), so hostile item content
 *                                   still never becomes a script on this origin.
 * worker-src 'self' blob:           js-dos builds its worker from a blob: URL; our sw.js
 * style-src 'self' 'unsafe-inline' blob:
 *                                   js-dos injects a blob: stylesheet, React writes style
 *                                   attributes, scummvm-host.html has a <style> block
 * img-src 'self' blob: data: https://archive.org https://*.archive.org
 *                                   covers are OPFS blobs; the Archive search UI shows
 *                                   item thumbnails straight from the item
 * media-src 'self' blob:   font-src 'self'
 * connect-src 'self' blob: data: https://archive.org
 *                                   /opfs/, the relay, and IA's metadata/search API — game
 *                                   bytes always stay same-origin
 * frame-src 'self'                  /scummvm-host.html
 * frame-ancestors 'self'            nobody frames the app but the app itself
 * manifest-src 'self'  object-src 'none'  base-uri 'none'  form-action 'none'
 *
 * Deliberately absent: `upgrade-insecure-requests` — the box is http:// on a LAN and that
 * directive would break every /api/ call.
 */
export const CSP = [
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

/**
 * `public/scummvm-host.html` carries one inline event handler
 * (`<canvas oncontextmenu="return false">`), which `script-src` without `'unsafe-inline'`
 * blocks — measured, one violation per right-click-guarded page load. Rather than let
 * inline handlers into the whole app, the host iframe (a document of its own, with its own
 * headers, and no secrets: it only ever runs the vendored emulator) gets
 * `script-src-attr 'unsafe-inline'`. The cleaner fix — moving that attribute into
 * `scummvm-host.js` — is filed as a follow-up in docs/security-review.md.
 */
export const CSP_HOST_PAGE = `${CSP}; script-src-attr 'unsafe-inline'`;

/** The policy for one response path. */
export function cspFor(pathname) {
  return pathname === '/scummvm-host.html' ? CSP_HOST_PAGE : CSP;
}

/** Isolation, CSP and the rest of the safety headers, on every response we send. */
export function securityHeaders(pathname = '/') {
  return {
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': cspFor(pathname),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    // Every feature here is one Chrome knows (it logs a warning for names it does not:
    // the old `interest-cohort` is `browsing-topics` now). None of them is something a
    // game shelf in a living room has any business asking for.
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), browsing-topics=()',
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
  // SEC-SRV-BIND: loopback unless the operator says otherwise, twice-removed:
  // `--host 0.0.0.0` on the command line or RL_HOST=0.0.0.0 in the environment.
  const host = resolveBindHost(flags);
  const dir = resolve(process.cwd(), typeof flags.dir === 'string' ? flags.dir : 'dist');
  return { port, host, dir };
}

/** Map a URL path to a file inside root, or null when it escapes the root. */
export function safeJoin(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null; // malformed percent-encoding: SEC-SRV-CRASH, this must never throw
  }
  return joinInsideRoot(root, decoded);
}

/**
 * Percent-decode a request path, or null when it is not decodable at all — which the
 * handler answers 400, not 404 (SEC-SRV-CRASH): `/assets/%ff%fe.js` is a broken request,
 * not an unknown file, and saying so is what the caller needs to know.
 */
export function decodeRequestPath(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/** Decode succeeded; confine the decoded path lexically to the docroot. */
function joinInsideRoot(root, decoded) {
  const rel = normalize(decoded).replace(/^([/\\])+/, '');
  const target = resolve(root, rel);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

/**
 * realpath-confine a candidate file to the docroot (SEC-SRV-SYMLINK). A symlink left
 * below --dir by a vendor checkout, a `cp -a` or a build step is otherwise followed
 * straight out of it. `null` = outside the tree (or unreadable), which the caller
 * treats as "no such file".
 */
function confinedRealpath(rootReal, target) {
  let real;
  try {
    real = realpathSync(target);
  } catch (err) {
    const code = err?.code;
    // Anything that exists but cannot be resolved (EACCES, ELOOP) is a miss, never a
    // reason to serve something we did not resolve.
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES' || code === 'ELOOP') return null;
    throw err;
  }
  if (real === rootReal || real.startsWith(rootReal + sep)) return real;
  return null;
}

export function createServeHandler({ dir, relay }) {
  // Resolve the docroot once: every containment check is against this realpath
  // (SEC-SRV-SYMLINK). A docroot that does not exist yet still answers 404s, as before.
  let rootReal;
  try {
    rootReal = realpathSync(dir);
  } catch {
    rootReal = resolve(dir);
  }
  return (req, res) => {
    try {
      const rawUrl = req.url ?? '/';
      const pathname = rawUrl.split('?')[0];

      // /api/ is the relay's namespace; nothing here is ever read from disk.
      if (pathname.startsWith('/api/')) return relay(req, res, () => send404(res));

      if (decodeRequestPath(pathname) === null) return sendStatus(res, 400, 'bad request');
      const target = safeJoin(rootReal, pathname === '/' ? '/index.html' : pathname);
      if (target === null) return send404(res);

      let stat;
      let file = confinedRealpath(rootReal, target);
      if (file !== null && statSync(file).isDirectory()) {
        file = confinedRealpath(rootReal, join(target, 'index.html'));
      }
      try {
        if (file === null) throw Object.assign(new Error('outside the docroot'), { code: 'ENOENT' });
        stat = statSync(file);
      } catch {
        // SPA fallback: anything without a file extension is a client-side route.
        if (/\.[a-z0-9]+$/i.test(pathname)) return send404(res);
        file = confinedRealpath(rootReal, join(dir, 'index.html'));
        if (file === null) return send404(res);
        try {
          stat = statSync(file);
        } catch {
          return send404(res);
        }
      }

      const ext = extname(file).toLowerCase();
      res.statusCode = 200;
      for (const [name, value] of Object.entries(securityHeaders(pathname))) res.setHeader(name, value);
      res.setHeader('content-type', MIME[ext] ?? 'application/octet-stream');
      res.setHeader('cache-control', cacheHeadersFor(pathname));
      res.setHeader('content-length', String(stat.size));
      res.setHeader('last-modified', stat.mtime.toUTCString());
      // SEC-SRV-RANGE stays as the review recorded it: ranges are advertised (the
      // service worker's /opfs/ route honours them) and a /fixtures/ or /vendor/ file
      // is always fetched whole by this app. Not in this pass's fix list.
      res.setHeader('accept-ranges', 'bytes');

      if (req.method === 'HEAD') return void res.end();
      createReadStream(file).on('error', () => res.destroy()).pipe(res);
      return undefined;
    } catch (err) {
      // Belt and braces (SEC-SRV-CRASH): any throw is a 500 on this request, not a
      // dead process — a child tapping one bad link must not take the box down.
      console.error(`serve: ${req.method} ${req.url} → 500: ${err?.stack ?? err}`);
      sendStatus(res, 500, 'internal server error');
      return undefined;
    }
  };
}

/** One `bytes=a-b` or `bytes=a-`; 'malformed' for anything else (no multi-range here). */
function applySecurityHeaders(res) {
  for (const [name, value] of Object.entries(securityHeaders())) res.setHeader(name, value);
}

function sendStatus(res, status, text) {
  try {
    res.statusCode = status;
    applySecurityHeaders(res);
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.end(text);
  } catch {
    res.destroy(); // headers already sent: the only safe answer left is to hang up
  }
}

function send404(res) {
  sendStatus(res, 404, 'not found');
}

export function start({ port, host, dir } = parseArgs(process.argv.slice(2))) {
  const relay = createRelayHandler({ log: (msg) => console.error(msg) });
  const handler = createServeHandler({ dir, relay });
  const server = createServer((req, res) => {
    try {
      handler(req, res);
    } catch (err) {
      console.error(`serve: listener threw: ${err?.stack ?? err}`);
      sendStatus(res, 500, 'internal server error');
    }
  });
  // A request we could not even parse is the client's problem, not ours (SEC-SRV-CRASH).
  server.on('clientError', (err, socket) => {
    if (err?.code === 'ECONNRESET' || !socket.writable) return void socket.destroy();
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`serving ${dir} on http://${shown}:${port} (bound to ${host})`);
    if (isPublicBind(host)) {
      console.warn(
        'SECURITY: /api/ is an unauthenticated Archive.org proxy and this build has no login — ' +
          `binding to ${host} lets every device on this network drive it.`,
      );
    }
  });
  return server;
}

const invokedDirectly =
  process.argv[1] && import.meta.url === `file://${resolve(process.argv[1])}`.replace(/\\/g, '/');
if (invokedDirectly) start();
