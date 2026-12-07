/*
 * serve.mjs — the static server this spike drives the player through.
 *
 *   /player.html              → spikes/busytown-setup/player.html
 *   /public/vendor/js-dos/**  → the vendored js-dos the app ships
 *   /bundles/<name>.jsdos     → ~/.cache/rl-work/busytown-int33log/out/<name>.jsdos
 *
 * Bundles never live in the repository (commercial media), so they are served
 * from the scratch dir instead of from the repo root.
 *
 *   node spikes/busytown-setup/serve.mjs --port 9421
 */
/* global process, console, URL */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', process.env.PORT ?? 9421));
const BUNDLES = (flag('bundles', '~/.cache/rl-work/busytown-int33log/out')).replace(/^~/, os.homedir());

const TYPE = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.jsdos': 'application/zip', '.json': 'application/json',
  '.map': 'text/plain', '.png': 'image/png', '.txt': 'text/plain',
};

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  let file = null;
  if (p === '/player.html') file = path.join(here, 'player.html');
  else if (p.startsWith('/public/')) file = path.join(repo, p);
  else if (p.startsWith('/bundles/')) file = path.join(BUNDLES, p.slice('/bundles/'.length));
  if (!file || !file.startsWith(repo + path.sep) && !file.startsWith(BUNDLES + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('nope');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPE[path.extname(file)] ?? 'application/octet-stream',
    'content-length': statSync(file).size,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => console.log(`busytown-int33log spike serving on http://127.0.0.1:${PORT} (bundles from ${BUNDLES})`));
