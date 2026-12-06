/**
 * fetch-scummvm — reproducibly place the pinned ScummVM WebAssembly bundle under
 * `public/vendor/scummvm/` (gitignored) so the app is self-hosted, exactly like
 * scripts/copy-vendor.mjs does for js-dos (docs/adr/0001-runtime-jsdos.md).
 *
 * Source of truth for the URLs and the hashes is `spikes/scummvm/fetch.sh` plus
 * `spikes/scummvm/sha256sums.txt` (docs/adr/0004-scummvm.md); the artefacts are
 * the browser build of the upstream Emscripten port published by the port's
 * author at https://scummvm.kuendig.io/ (GPLv3, build string "ScummVM
 * 2026.4.1git"). ScummVM ships no official browser artefact, see ADR 0004.
 *
 * Trim: only what a SCUMM/HE game needs. Dropped against the spike's list:
 *   - the other engine plugins (only data/plugins/libscumm.so is kept; the
 *     generated plugins/index.json lists just that one, because ScummVM
 *     dlopen()s every plugin the index names),
 *   - data/games/** (game media never lives next to the runtime; the builder
 *     writes each game into OPFS),
 *   - logo.svg (canvas background picture) and scummvm.html (the pristine
 *     shell; our own page is public/scummvm-host.html).
 *
 * Offline reuse: if the spike's `vendor/scummvm/` already holds a file with the
 * pinned sha256, it is copied instead of downloaded (never download the same
 * big file twice). Everything is verified by sha256 before it is put in place,
 * so a truncated download can never poison public/vendor.
 *
 * Usage:  node scripts/fetch-scummvm.mjs [--force] [--check]
 *   --force  re-download even when the file is already in place
 *   --check  verify what is in public/vendor/scummvm and download nothing
 */
/* global process, console, fetch */

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const target = join(repo, 'public', 'vendor', 'scummvm');
/** Where spikes/scummvm/fetch.sh put the same files. */
const spikeVendor = join(repo, 'vendor', 'scummvm');
const sumsFile = join(repo, 'spikes', 'scummvm', 'sha256sums.txt');

const WEB_BASE = 'https://scummvm.kuendig.io';

/**
 * path    file below public/vendor/scummvm (and below vendor/scummvm)
 * url     upstream location
 * sha256  pinned digest (spikes/scummvm/sha256sums.txt where it lists the file)
 * size    expected byte size, from docs/adr/0004-scummvm.md
 */
const ARTIFACTS = [
  { path: 'scummvm.js', url: `${WEB_BASE}/scummvm.js`, sha256: '5cc502e64814953b78aeaab863e4a21cb8af490197054374f1633e6c2300881b', size: 9980165 },
  { path: 'scummvm.wasm', url: `${WEB_BASE}/scummvm.wasm`, sha256: 'a4ca318330ce5c5bbbc824885f5f833bd014af9ea77d13e80467fd7f7fa70372', size: 34097685 },
  // The SCUMM engine (this covers the Humongous Entertainment games).
  { path: 'data/plugins/libscumm.so', url: `${WEB_BASE}/data/plugins/libscumm.so`, sha256: 'b5350e8c601df4114b40270cfb7c61684e906185b5150ee58827951d4fe59bbf', size: 16040735 },
  { path: 'data/fonts-imgui.dat', url: `${WEB_BASE}/data/fonts-imgui.dat`, sha256: 'f38eca5a71b33c267cfd909ddda2a859e0e5d4a70976e2cbba03cf9fcb0509d2', size: 4000965 },
  { path: 'data/gui-icons.dat', url: `${WEB_BASE}/data/gui-icons.dat`, sha256: 'e772a8bb64ad3d7a807e859ad55c6b41269e66e32dfc78cdb4e583e183b5d828', size: 3315855 },
  { path: 'data/shaders.dat', url: `${WEB_BASE}/data/shaders.dat`, sha256: 'c263f7279b5d14632f721df7079e9a6ec5e098e03886290a04745bf7bd70190a', size: 641827 },
  { path: 'data/access.dat', url: `${WEB_BASE}/data/access.dat`, sha256: 'c108b691e81f8b9ac54feac3538ad7f26ab32b49777a34b47ee477aa464f0b30', size: 520352 },
  { path: 'data/encoding.dat', url: `${WEB_BASE}/data/encoding.dat`, sha256: '175689478e2acfe66a106e2df53c5707c49271183cfc7b5e65cd05c6b65c57f8', size: 179670 },
  { path: 'data/scummmodern.zip', url: `${WEB_BASE}/data/scummmodern.zip`, sha256: '19fa3d2077dde9d693b81727b1a74a72d81c8a0fdb07a25c7831b69e3a2a425c', size: 68366 },
];

const argv = process.argv.slice(2);
const FORCE = argv.includes('--force');
const CHECK = argv.includes('--check');

/** sha256 of a file, streamed, so a 34 MB wasm never sits in RAM. */
function sha256Of(path) {
  return new Promise((resolvePromise, rejectPromise) => {
    const hash = createHash('sha256');
    const stream = createReadStream(path);
    stream.on('error', rejectPromise);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/** Digests the spike pinned in spikes/scummvm/sha256sums.txt (path relative to vendor/). */
function spikeSums() {
  const map = new Map();
  if (!existsSync(sumsFile)) return map;
  for (const line of readFileSync(sumsFile, 'utf8').split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line.trim());
    if (match) map.set(match[2], match[1]);
  }
  return map;
}

async function verify(artifact) {
  const dest = join(target, artifact.path);
  if (!existsSync(dest)) return 'missing';
  if (statSync(dest).size !== artifact.size) return 'size';
  if (await sha256Of(dest) !== artifact.sha256) return 'sha256';
  return 'ok';
}

function download(url, dest) {
  mkdirSync(dirname(dest), { recursive: true });
  return fetch(url).then(async (response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    const part = `${dest}.part`;
    await new Promise((resolveBody, rejectBody) => {
      const out = createWriteStream(part);
      const body = response.body;
      if (!body) {
        rejectBody(new Error(`no body from ${url}`));
        return;
      }
      body.on('error', rejectBody);
      out.on('error', rejectBody);
      out.on('finish', resolveBody);
      body.pipe(out);
    });
    renameSync(part, dest);
  });
}

/**
 * The manifests the port's HTTP filesystem (backends/fs/emscripten/http-fs.cpp)
 * needs: one index.json per directory, `{"file.ext": bytes, "dirname": {}}`.
 * Same output as upstream's dists/emscripten/build-make_http_index.py, written
 * here so the whole bundle needs nothing but Node.
 */
function writeIndexes(root) {
  const entries = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.name !== 'index.json')
    .sort((a, b) => a.name.localeCompare(b.name));
  const tree = {};
  for (const entry of entries) {
    const child = join(root, entry.name);
    if (entry.isDirectory()) {
      writeIndexes(child);
      tree[entry.name] = {};
    } else {
      tree[entry.name] = statSync(child).size;
    }
  }
  writeFileSync(join(root, 'index.json'), JSON.stringify(tree));
  return tree;
}

function pluginsIndex() {
  const plugins = {};
  for (const artifact of ARTIFACTS) {
    if (artifact.path.startsWith('data/plugins/')) {
      plugins[artifact.path.slice('data/plugins/'.length)] = artifact.size;
    }
  }
  return plugins;
}

const known = spikeSums();
let copied = 0;
let downloaded = 0;
let cached = 0;

for (const artifact of ARTIFACTS) {
  const expected = known.get(`scummvm/${artifact.path}`) ?? artifact.sha256;
  if (expected !== artifact.sha256) {
    console.error(`fetch-scummvm: pinned sha256 for ${artifact.path} disagrees with spikes/scummvm/sha256sums.txt`);
    process.exit(1);
  }
  const state = await verify(artifact);
  if (state === 'ok' && !FORCE && !CHECK) {
    cached += 1;
    continue;
  }
  const dest = join(target, artifact.path);
  const spikeCopy = join(spikeVendor, artifact.path);
  if ((FORCE || state !== 'ok') && !CHECK && existsSync(spikeCopy) && (await sha256Of(spikeCopy)) === artifact.sha256) {
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(spikeCopy, dest);
    copied += 1;
    console.log(`fetch-scummvm: copied ${artifact.path} from the spike's vendor/`);
    continue;
  }
  if (CHECK) {
    console.error(`fetch-scummvm: --check: ${artifact.path} is ${state}`);
    process.exit(1);
  }
  if (state !== 'ok' && state !== 'missing') {
    console.error(`fetch-scummvm: ${artifact.path} is corrupt (${state}), fetching again`);
  }
  console.log(`fetch-scummvm: downloading ${artifact.url}`);
  await download(artifact.url, dest);
  const have = await sha256Of(dest);
  if (have !== artifact.sha256) {
    console.error(`fetch-scummvm: sha256 mismatch for ${artifact.path}\n  want ${artifact.sha256}\n  got  ${have}`);
    process.exit(1);
  }
  downloaded += 1;
}

if (!CHECK) {
  // data/index.json + data/plugins/index.json: ScummVM reads the data root and
  // dlopen()s every plugin the plugin index names, so that index is ours.
  const dataDir = join(target, 'data');
  mkdirSync(join(dataDir, 'plugins'), { recursive: true });
  mkdirSync(join(dataDir, 'games'), { recursive: true });
  writeIndexes(dataDir);
  // Then the two indexes we own: the plugin list (only what we ship is loaded)
  // and an empty games directory (the game data lives in OPFS; our host page
  // answers /data/games/index.json with a pointer into /opfs/).
  writeFileSync(join(dataDir, 'plugins', 'index.json'), JSON.stringify(pluginsIndex()));
  writeFileSync(join(dataDir, 'games', 'index.json'), JSON.stringify({}));
}

const bytes = ARTIFACTS.reduce((sum, artifact) => sum + (existsSync(join(target, artifact.path)) ? statSync(join(target, artifact.path)).size : 0), 0);
console.log(
  `fetch-scummvm: ${cached} cached, ${copied} copied from vendor/, ${downloaded} downloaded; ` +
    `${(bytes / 1024 / 1024).toFixed(1)} MB → ${relative(repo, target)}/`,
);
