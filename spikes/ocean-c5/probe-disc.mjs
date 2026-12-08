#!/usr/bin/env node
/**
 * ocean-c5 disc forensics, read-only over HTTP Range (no whole-file download):
 * list the disc, pull the binaries/INIs the CD-audio question lives in, and print
 * the strings a CD-audio switch could be driven by.
 *
 *   node spikes/ocean-c5/probe-disc.mjs list
 *   node spikes/ocean-c5/probe-disc.mjs pull <disc path> [--strings]
 *   node spikes/ocean-c5/probe-disc.mjs ini-keys
 */
import { makeReader, isoTree, isoRead, szddDecode, latin1, strings, neParse } from '../win31-vfw/lib.mjs';

const ISO = 'https://archive.org/download/TheMagicSchoolBusExploresTheOcean/The%20Magic%20School%20Bus%20Explores%20the%20Ocean.iso';
const mode = process.argv[2] ?? 'list';
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : d; };

const src = makeReader(ISO);
const tree = await isoTree(src, { maxDirs: Number(arg('maxDirs', 400)) });
const byPath = new Map(tree.map((e) => [e.path.toUpperCase(), e]));

if (mode === 'list') {
  console.log(`ISO ${((await src.size) / 1e6).toFixed(1)} MB, ${tree.length} records`);
  const root = tree.filter((e) => !e.path.slice(1).includes('/'));
  for (const e of root) console.log(`  ${e.dir ? 'd' : '-'} ${e.path} ${e.size}`);
  console.log('--- MSBOCEAN/ top level');
  for (const e of tree.filter((x) => /^\/MSBOCEAN\/[^/]+$/i.test(x.path))) console.log(`  ${e.dir ? 'd' : '-'} ${e.path} ${e.size}`);
  console.log('--- KIDSCAT/');
  for (const e of tree.filter((x) => /^\/KIDSCAT\//i.test(x.path)).slice(0, 60)) console.log(`  ${e.dir ? 'd' : '-'} ${e.path} ${e.size}`);
  console.log('--- any .INI/.INF/.HLP anywhere');
  for (const e of tree.filter((x) => /\.(INI|INF|HLP|TXT|LST|MST)$/i.test(x.name)).slice(0, 60)) console.log(`  ${e.path} ${e.size}`);
}

if (mode === 'pull' || mode === 'ini-keys') {
  const want = mode === 'pull' ? arg('file', process.argv[3]) : null;
  const targets = mode === 'ini-keys'
    ? ['/BAND.INI', '/MSBOCEAN/BAND.IN_', '/AUTORUN.INF', '/MSBOCEAN/MSBSEA.EX_', '/BANDDLL.DLL', '/MIDIDLL.DLL']
    : [want];
  for (const p of targets) {
    const rec = byPath.get(p.toUpperCase());
    if (!rec) { console.log(`!! ${p}: not on the disc`); continue; }
    let bytes = await isoRead(src, rec);
    let kind = '';
    if (latin1(bytes.subarray(0, 4)) === 'SZDD') { bytes = szddDecode(bytes); kind = ' (SZDD-decoded)'; }
    console.log(`\n;;;;;; ${p} ${rec.size} B on disc -> ${bytes.length} B${kind}`);
    if (bytes.length < 4096 || /\.INI|\.INF|\.TXT$/i.test(p)) {
      process.stdout.write(latin1(bytes));
      console.log('\n;;;;;; end');
    }
    if (/\.(EX_|EXE|DLL|DL_)$/i.test(p)) {
      try { console.log('NE module refs:', neParse(bytes).join(' ')); } catch (e) { console.log('NE parse:', String(e).slice(0, 80)); }
      const all = strings(bytes);
      const rx = new RegExp(arg('grep', 'cd|audio|mci|track|redbook|wave|sound|ini|vol|play|device'), 'i');
      const hits = [...new Set(all.filter((s) => rx.test(s) && s.length > 3))];
      console.log(`strings ${all.length}, matching ${hits.length}:`);
      for (const s of hits.slice(0, Number(arg('top', 160)))) console.log('   ', s);
    }
  }
}
