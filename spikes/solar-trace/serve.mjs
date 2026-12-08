/*
 * serve.mjs — this spike's static server: the player page, the vendored js-dos, and
 * the bundles this spike builds in ~/.cache/rl-work/solar-trace/out.
 *
 *   node spikes/solar-trace/serve.mjs --port 8761
 *
 * Bundles are built by mk-bundle.mjs (the win31 spike's, driven by this spike's spec
 * files) and never live in the repository.
 */
/* global process, console, URL */
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const here = path.dirname(new URL(import.meta.url).pathname);
const repo = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const PORT = Number(flag('port', process.env.PORT ?? 8761));
const BUNDLES = flag('bundles', '~/.cache/rl-work/solar-trace/out').replace(/^~/, os.homedir());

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
  const allowed = file && (file.startsWith(repo + path.sep) || file.startsWith(BUNDLES + path.sep));
  if (!allowed || !existsSync(file) || !statSync(file).isFile()) {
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

server.listen(PORT, '127.0.0.1', () => {
  console.log(`solar-trace spike serving http://127.0.0.1:${PORT} (bundles from ${BUNDLES})`);
});
