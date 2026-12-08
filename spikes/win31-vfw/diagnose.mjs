#!/usr/bin/env node
/**
 * win31-vfw diagnosis: list the module names every game binary asks for and say
 * whether the guest tree (`win31_nonshell.zip`) has them.
 *
 * Sources are read by HTTP Range only — the ISOs / zips are never downloaded whole
 * here (the full SOLARSYS.zip copy under ~/retro-media is this round's acquisition,
 * used to re-check the same numbers offline).
 *
 *   node spikes/win31-vfw/diagnose.mjs --target ocean
 *   node spikes/win31-vfw/diagnose.mjs --target solar
 *   node spikes/win31-vfw/diagnose.mjs --target donor --zip <path-or-url> [--member <name>]
 */
import { makeReader, zipIndex, zipMember, isoTree, szddDecode, neParse, latin1, strings } from './lib.mjs';

const OS_ZIP = '/home/david/retro-media/_research/win31_nonshell.zip';
const OCEAN_ISO = 'https://archive.org/download/TheMagicSchoolBusExploresTheOcean/The%20Magic%20School%20Bus%20Explores%20the%20Ocean.iso';
const SOLAR_ZIP = 'https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip';
// NOTE (measured this round, so it is recorded where the next reader looks): the
// Ocean disc's D:\VFW\ `.DL_`/`.EX_` files are NOT the Win 3.1 EXPAND/SZDD format —
// every one of them starts `4B 57 41 4A` = `KWAJ`, the Microsoft Setup API container
// its SETUP.LST drives via `_mstest setup.mst`. `lib.mjs:szddDecode` implements the
// real SZDD/EXPAND codec and refuses them loudly, which is the answer to the task's
// 'can the disc's cabinets be decoded at install time': not these.

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};
const target = arg('target', 'ocean');

const osReader = makeReader(OS_ZIP);
const osEntries = await zipIndex(osReader);
const osList = new Set(osEntries.map((e) => e.name.toUpperCase()));
const osSystem = [...osList].filter((n) => n.startsWith('WINDOWS/SYSTEM/'));

/** Present in the guest tree we boot (C:\WINDOWS + C:\WINDOWS\SYSTEM)? */
function present(module) {
  // The three loader aliases first: Windows opens KRNL386.EXE/GDI.EXE/USER.EXE under
  // the names KERNEL/GDI/USER, so a tree that has those files HAS them.
  const alias = { KERNEL: 'KRNL386.EXE', GDI: 'GDI.EXE', USER: 'USER.EXE' };
  if (alias[module]) return `C:\\WINDOWS\\SYSTEM\\${alias[module]} (loaded as ${module})`;
  const up = module.toUpperCase();
  const withExt = /\.[A-Z]{3}$/.test(up) ? up : `${up}.DLL`;
  if (osList.has(`WINDOWS/${withExt}`)) return 'C:\\WINDOWS';
  if (osSystem.some((n) => n.endsWith(`/${withExt}`))) return 'C:\\WINDOWS\\SYSTEM';
  const base = withExt.replace(/\.DLL$/, '');
  for (const ext of ['.DRV', '.EXE', '.COM', '.SYS']) {
    if (osSystem.some((n) => n.endsWith(`/${base}${ext}`)) || osList.has(`WINDOWS/${base}${ext}`)) {
      return `C:\\WINDOWS (as ${base}${ext})`;
    }
  }
  return null;
}

async function report(label, bytes, note = '') {
  let buf = bytes;
  let expanded = false;
  if (buf.length > 12 && latin1(buf.subarray(0, 4)) === 'SZDD') {
    buf = szddDecode(buf);
    expanded = true;
  }
  const ne = neParse(buf);
  if (ne.kind !== 'ne') {
    console.log(`${label}: not an NE module (${ne.kind}); ${buf.length} B${expanded ? ' (EXPANDed)' : ''}`);
    return;
  }
  const mods = [...new Set(ne.moduleRefs)];
  console.log(`\n${label}${expanded ? ' [EXPAND-decoded]' : ''} — ${mods.length} modules, ${buf.length} B ${note}`);
  for (const m of mods) {
    const where = present(m);
    console.log(`   ${m.padEnd(14)} ${where ? `present: ${where}` : 'MISSING'}`);
  }
  const wanted = ne.functionNames.filter((n) => /^(AVI|IC|ICDecompress|ICLocate|mmio|Driver|WIN|AVICap|ACM)/i.test(n));
  if (wanted.length) console.log(`   media-ish imports by name: ${[...new Set(wanted)].slice(0, 40).join(' ')}`);
}

/** Print every string in a blob that looks like an INI driver/codec requirement. */
function grepDemand(label, bytes) {
  const text = latin1(bytes);
  const hits = strings(bytes, 4).filter((s) => /VIDC|AVIVideo|msvideo|avifile|mciavi|wing|iccvid|msvidc|ir32|mplayer|\.DRV|\.DLL|VfW|Video for Windows/i.test(s));
  console.log(`\n${label}: ${hits.length} demand-shaped strings`);
  for (const h of [...new Set(hits)].slice(0, 80)) console.log(`   ${h.slice(0, 160)}`);
}

if (target === 'ocean') {
  const iso = makeReader(OCEAN_ISO);
  const tree = await isoTree(iso, { blockSize: 2048 });
  console.log(`Ocean ISO: ${tree.filter((t) => !t.dir).length} files, ${tree.filter((t) => t.dir).length} directories`);
  for (const t of tree.filter((t) => t.dir).slice(0, 40)) console.log(`   dir ${t.path} (lba ${t.lba}, ${t.size} B)`);
  for (const t of tree.filter((t) => /VFW/i.test(t.path)).slice(0, 60)) {
    console.log(`   ${t.dir ? 'dir ' : 'file'} ${t.path} lba ${t.lba} size ${t.size}`);
  }
  const read = async (path) => {
    const rec = tree.find((t) => t.path.toUpperCase() === path.toUpperCase());
    if (!rec) throw new Error(`no ${path} in the ISO tree`);
    const blocks = Math.ceil(rec.size / 2048);
    // ISO 9660 files are stored in contiguous extents here; read the whole extent run.
    return iso.read(rec.lba * 2048, blocks * 2048);
  };
  for (const p of ['/SETUP.EXE', '/BANDDLL.DLL', '/MIDIDLL.DLL', '/MSBOCEAN/MSBSEA.EX_', '/MSBOCEAN/MSBOCEAN.EX_', '/MSBOCEAN/BAND.IN_']) {
    try {
      const b = await read(p);
      if (/\.IN_$/.test(p)) {
        console.log(`\n${p} ->\n${latin1(szddDecode(b))}`);
        continue;
      }
      await report(`ocean:${p}`, b);
    } catch (e) {
      console.log(`\n${p}: ${e.message}`);
    }
  }
  for (const p of ['/AUTORUN.INF', '/README.TXT']) {
    try {
      grepDemand(`ocean:${p}`, await read(p));
    } catch (e) {
      console.log(`${p}: ${e.message}`);
    }
  }
}

if (target === 'solar') {
  const zip = makeReader(SOLAR_ZIP);
  const entries = await zipIndex(zip);
  console.log(`SOLARSYS.zip: ${entries.length} entries, ${entries.reduce((n, e) => n + e.size, 0)} B uncompressed`);
  const interesting = entries.filter((e) => /\.(EXE|DLL|EX_|DL_|INI|INF|GRP|CMP|DRV)$/i.test(e.name));
  for (const e of interesting) console.log(`   ${e.name}  ${e.size} B (stored ${e.csize}, method ${e.comp})`);
  for (const name of ['SETUP.EXE', 'MSBSOLAR/MSBSOLAR.EX_', 'MSBSOLAR/MSBSOLAR.DLL', 'MSBSOLAR/MSPAM.DLL', 'MSBSOLAR/KIDSCAT.EXE', 'MSBSOLAR/BUSGAME1.EXE', 'MSBSOLAR/MSBSOLAR.INI', 'MSBSOLAR/SETUP/SETUP.INF']) {
    try {
      const b = await zipMember(zip, entries, name);
      if (/\.INI$|\.INF$|\.TXT$/.test(name)) {
        console.log(`\n### ${name} (${b.length} B)\n${latin1(b).slice(0, 4000)}`);
        continue;
      }
      await report(`solar:${name}`, b);
    } catch (e) {
      console.log(`\n${name}: ${e.message}`);
    }
  }
}

if (target === 'donor') {
  const url = arg('zip');
  const reader = makeReader(url);
  const entries = await zipIndex(reader);
  console.log(`${url}: ${entries.length} entries`);
  const member = arg('member');
  if (member) {
    await report(member, await zipMember(reader, entries, member));
  } else {
    for (const e of entries.filter((one) => /\.(EXE|DLL|DRV)$/i.test(one.name)).slice(0, 60)) {
      try {
        await report(e.name, await zipMember(reader, entries, e.name));
      } catch (e2) {
        console.log(`${e.name}: ${e2.message}`);
      }
    }
  }
}
