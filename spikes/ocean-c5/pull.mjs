#!/usr/bin/env node
/**
 * ocean-c5 disc forensics #2 — read the files the CD-audio question lives in, over
 * HTTP Range only (nothing is downloaded whole): README.TXT, the disc's BAND.INI,
 * MSBSEA.HLP (the game's own help: it may document a sound/CD option) and the
 * MSBSEA.EXE / SETUP.EXE string tables (INI keys they read).
 *
 *   node spikes/ocean-c5/pull.mjs text /README.TXT
 *   node spikes/ocean-c5/pull.mjs strings /MSBOCEAN/MSBSEA.EX_ --grep 'cd|audio|mci'
 *   node spikes/ocean-c5/pull.mjs strings /SETUP.EXE --grep 'ini|cd|audio'
 */
import { makeReader, isoTree, isoRead, szddDecode, latin1, strings } from '../win31-vfw/lib.mjs';

const ISO = process.env.OCEAN_ISO ?? 'https://archive.org/download/TheMagicSchoolBusExploresTheOcean/The%20Magic%20School%20Bus%20Explores%20the%20Ocean.iso';
const mode = process.argv[2];
const want = process.argv[3];
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };

const src = makeReader(ISO);
const tree = await isoTree(src, { maxDirs: Number(arg('maxDirs', 400)) });
const rec = tree.find((e) => e.path.toUpperCase() === (want ?? '').toUpperCase());
if (!rec) {
  console.log(`no ${want}; ${tree.length} records. Root:`);
  for (const e of tree.filter((x) => !x.path.slice(1).includes('/'))) console.log(`  ${e.dir ? 'd' : '-'} ${e.path} ${e.size}`);
  process.exit(1);
}
let bytes = await isoRead(src, rec);
if (latin1(bytes.subarray(0, 4)) === 'SZDD') bytes = szddDecode(bytes);
console.error(`;;; ${rec.path} disc ${rec.size} B -> ${bytes.length} B`);
if (mode === 'text') {
  process.stdout.write(latin1(bytes).replace(/\r{2,}/g, '\r\n'));
} else {
  const rx = new RegExp(arg('grep', '.'), 'i');
  const all = strings(bytes);
  const hits = [...new Set(all.filter((s) => rx.test(s)))].sort();
  for (const s of hits) console.log(s);
  console.error(`;;; ${all.length} strings, ${hits.length} matching /${arg('grep', '.')}/i`);
}
