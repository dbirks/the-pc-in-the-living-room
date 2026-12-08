import { readFileSync } from 'node:fs';
import { makeReader, zipIndex, neImports } from './lib.mjs';

const os = makeReader('/home/david/retro-media/_research/win31_nonshell.zip');
const ent = await zipIndex(os);
const tree = new Set(ent.map((e) => e.name.toUpperCase()));
const alias = { KERNEL: 'KRNL386.EXE', GDI: 'GDI.EXE', USER: 'USER.EXE' };
function present(mod) {
  const m = mod.toUpperCase();
  if (alias[m]) return 'alias ' + alias[m];
  const withExt = /\.[A-Z]{3}$/i.test(m) ? m : m + '.DLL';
  const up = withExt.toUpperCase();
  for (const p of ['WINDOWS/', 'WINDOWS/SYSTEM/']) if (tree.has(p + up)) return p;
  for (const x of ['.DRV', '.EXE', '.COM', '.SYS', '.DLL']) {
    const alt = up.replace(/\.[A-Z]{3}$/, x);
    if (tree.has('WINDOWS/SYSTEM/' + alt) || tree.has('WINDOWS/' + alt)) return 'as ' + x;
  }
  return null;
}
const files = process.argv.slice(2);
const missAll = new Set();
for (const f of files) {
  let buf;
  try { buf = readFileSync(f); } catch { continue; }
  let mods = [];
  try { mods = neImports(buf); } catch (e) { console.log(`${f}: ${e.message}`); continue; }
  const miss = mods.filter((m) => !present(m));
  miss.map((m) => m.toUpperCase()).forEach((m) => missAll.add(m));
  console.log(`${f}\n  mods: ${mods.join(' ') || '(none)'}\n  MISSING: ${miss.join(' ') || '(none)'}`);
}
console.log('\n== missing summary ==\n' + [...missAll].sort().join('\n'));
