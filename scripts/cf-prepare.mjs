/**
 * Prepare dist/ for Cloudflare Workers static assets (docs/adr/0026-cloudflare-worker.md).
 *
 * Workers serve at most 25 MiB per asset; the ScummVM engine (vendor/scummvm/scummvm.wasm)
 * is ~32.5 MiB. So: copy dist/ to .cf-dist/, cut every file over SPLIT_AT into
 * `<file>.partN` pieces, and write `__split.json` ({ "/path": { size, parts } }). The Worker
 * (worker/index.mjs) streams the parts back together under the original URL.
 *
 *   pnpm build && node scripts/cf-prepare.mjs && pnpm exec wrangler deploy
 */
/* global console */
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = 'dist';
const OUT = '.cf-dist';
const SPLIT_AT = 20 * 1024 * 1024;

rmSync(OUT, { recursive: true, force: true });
cpSync(SRC, OUT, { recursive: true });

/** @type {Record<string, {size: number, parts: number}>} */
const manifest = {};
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) walk(path);
    else if (info.size > SPLIT_AT) {
      const bytes = readFileSync(path);
      const parts = Math.ceil(bytes.length / SPLIT_AT);
      for (let i = 0; i < parts; i += 1) {
        writeFileSync(`${path}.part${i}`, bytes.subarray(i * SPLIT_AT, (i + 1) * SPLIT_AT));
      }
      rmSync(path);
      const url = '/' + relative(OUT, path).split(sep).join('/');
      manifest[url] = { size: bytes.length, parts };
      console.log(`split ${url}: ${bytes.length} B into ${parts} parts`);
    }
  }
};
walk(OUT);
writeFileSync(join(OUT, '__split.json'), JSON.stringify(manifest));
console.log(`prepared ${OUT}/ (${Object.keys(manifest).length} split file(s))`);
