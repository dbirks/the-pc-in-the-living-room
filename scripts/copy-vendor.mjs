/**
 * copy-vendor — put the js-dos player and the emulator wasm files under
 * `public/vendor/js-dos/` so the app is fully self-hosted (no CDN at play time,
 * docs/adr/0001-runtime-jsdos.md).
 *
 * Runs as `prebuild` / `predev`; `public/vendor/` is gitignored, the bytes
 * always come from the pinned `js-dos` dependency in node_modules.
 *
 * What is copied (and what is deliberately not) is the asset table in ADR 0001:
 *   js-dos.js, js-dos.css, emulators/{emulators,wdosbox,wlibzip,wdosbox-x}.js/.wasm
 * The `-dbg` and `-jspi` DOSBox-X variants, the OPFS file explorer, the WebRTC
 * netplay module, `*.map` and `*.symbols` files are not needed to play and
 * together weigh another ~26 MB.
 */
import { copyFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* global process, console */

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');

/** Files below node_modules/js-dos/dist → public/vendor/js-dos. */
const FILES = [
  'js-dos.js',
  'js-dos.css',
  'emulators/emulators.js',
  'emulators/wdosbox.js',
  'emulators/wdosbox.wasm',
  'emulators/wlibzip.js',
  'emulators/wlibzip.wasm',
  // DOSBox-X: needed for the Win3.1 / Win9x recipes (backend "dosboxX").
  'emulators/wdosbox-x.js',
  'emulators/wdosbox-x.wasm',
];

function findPackageRoot() {
  const direct = join(repo, 'node_modules', 'js-dos', 'dist');
  if (existsSync(direct)) return direct;
  // pnpm with a non-default layout: look for js-dos@<version> inside .pnpm.
  const store = join(repo, 'node_modules', '.pnpm');
  if (existsSync(store)) {
    for (const entry of readdirSync(store)) {
      if (!entry.startsWith('js-dos@')) continue;
      const candidate = join(store, entry, 'node_modules', 'js-dos', 'dist');
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

const source = findPackageRoot();
if (source === null) {
  console.error('copy-vendor: js-dos is not installed (pnpm install first)');
  process.exit(1);
}

const target = join(repo, 'public', 'vendor', 'js-dos');
let copied = 0;
let bytes = 0;
const missing = [];
for (const file of FILES) {
  const from = join(source, file);
  const to = join(target, file);
  if (!existsSync(from)) {
    missing.push(file);
    continue;
  }
  mkdirSync(dirname(to), { recursive: true });
  if (existsSync(to) && statSync(to).size === statSync(from).size) {
    copied += 1;
    bytes += statSync(from).size;
    continue; // already in place
  }
  copyFileSync(from, to);
  copied += 1;
  bytes += statSync(from).size;
}

if (missing.length > 0) {
  console.error(`copy-vendor: missing from js-dos/dist: ${missing.join(', ')}`);
  process.exit(1);
}
console.log(`copy-vendor: ${copied} file(s), ${(bytes / 1024 / 1024).toFixed(1)} MB → ${relative(repo, target)}/`);
