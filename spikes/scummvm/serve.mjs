// Tiny static server for the ScummVM WebAssembly spike.
//
// Serves spikes/scummvm/index.html at "/" and maps everything the build asks
// for onto vendor/scummvm/ (see fetch.sh).  The build has DATA_PATH="data"
// baked in, so the page *must* be served from the URL root for
// "/data/.../index.json" lookups to resolve.
//
//   node spikes/scummvm/serve.mjs [--port 9417] [--coop-coep]
//
// --coop-coep adds Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy
// headers; used to check whether the build needs a cross-origin-isolated
// context (it does not: it is a single-threaded Asyncify build).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SPIKE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SPIKE_DIR, '..', '..');
const BUNDLE = path.join(REPO_ROOT, 'vendor', 'scummvm');

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const PORT = Number(arg('port', process.env.PORT || 9417));
const COOP_COEP = argv.includes('--coop-coep');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.so': 'application/wasm',
  '.pexe': 'application/wasm',
  '.json': 'application/json',
  '.ini': 'text/plain; charset=utf-8',
  '.dat': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.sf2': 'application/octet-stream',
};

function resolveFile(urlPath) {
  // Normalise: the plugin loader asks for '//data/plugins/x.so' (double slash).
  const p = decodeURIComponent(urlPath.split('?')[0]).replace(/\/+/g, '/');
  if (p === '/' || p === '/index.html') return path.join(SPIKE_DIR, 'index.html');
  if (p === '/scummvm.ini') return path.join(SPIKE_DIR, 'scummvm.ini');
  if (p.startsWith('/data/')) return path.join(BUNDLE, path.normalize(p).replace(/^([/\\.])+/, ''));
  if (/^\/(scummvm|logo)\.(js|wasm|svg|html)$/.test(p)) return path.join(BUNDLE, path.basename(p));
  return null; // favicon etc. -> 404 on purpose
}

const server = createServer(async (req, res) => {
  const headers = {
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  };
  if (COOP_COEP) {
    headers['Cross-Origin-Opener-Policy'] = 'same-origin';
    headers['Cross-Origin-Embedder-Policy'] = 'require-corp';
  }
  const file = resolveFile(req.url);
  if (!file || !existsSync(file)) {
    res.writeHead(404, headers);
    res.end('not found');
    console.log(`LOG 404 ${req.url}`);
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
    console.log(`LOG 200 ${req.url} ${body.length}`);
  } catch (err) {
    res.writeHead(500, headers);
    res.end(String(err));
    console.log(`LOG 500 ${req.url} ${err}`);
  }
});

server.listen(PORT, '127.0.0.1', () => console.log(`LOG listening http://127.0.0.1:${PORT}/ (bundle=${BUNDLE})`));
