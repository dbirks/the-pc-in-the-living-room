/*
 * mk-ctree.mjs — build the guest C: drive this spike boots, out of bytes that are
 * already on disk: no download, and no second install click-through.
 *
 *   node spikes/solar-trace/mk-ctree.mjs
 *
 * The tree is the same *state* the app's install produced, assembled from:
 *
 *   ~/retro-media/_research/win31_nonshell.zip     the Windows 3.1 guest the recipe
 *                                                  mounts as C: (83 entries)
 *   spikes/win31/out/msb-solar-system-changes.zip  js-dos' filesystem-changes dump of
 *                                                  a real app install (research JSON,
 *                                                  win31-playtest row 2026-12-07): the
 *                                                  c/ entries ARE what Kids Setup
 *                                                  wrote — C:\MSKIDS\MSBSOLAR\*, the
 *                                                  runtime it copied into C:\WINDOWS\
 *                                                  SYSTEM, MICROSOF.GRP, CONTROL.INI
 *   SOLARSYS.zip (~/retro-media/msb-solar-system/) the disc, only for the VFW members
 *                                                  the recipe pre-places, so the tree
 *                                                  matches the shipped recipe file for
 *                                                  file
 *   public/vendor/doslib/dboxmpi.drv               ADR 0020's pointer driver
 *   spikes/solar-trace/*.com                       this spike's tracer and dumper
 *
 * plus the recipe's own `writes` (c/W31APP.BAT, with the tracer's dump hooked in by
 * the AUTOEXEC instead of inside the batch) and its section-aware INI patches, applied
 * here with the same rules src/runtime/jsdos-builder.ts uses: a key is only rewritten
 * inside the section it was declared for.
 *
 * Output: ~/.cache/rl-work/solar-trace/work/c-tree.zip, entries at the root (the
 * bundle's `c/` folder comes from mk-bundle's mount).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

const expand = (p) => p.replace(/^~/, homedir());
const HERE = import.meta.dirname;
const REPO = resolve(HERE, '../..');
const WORK = expand(process.env.OUTDIR ?? '~/.cache/rl-work/solar-trace/work');
const OUT = resolve(WORK, 'c-tree.zip');
const OS_ZIP = expand('~/retro-media/_research/win31_nonshell.zip');
const CHANGES = expand(process.env.CHANGES ?? resolve(REPO, 'spikes/win31/out/msb-solar-system-changes.zip'));
const DISC = expand('~/retro-media/msb-solar-system/SOLARSYS.zip');
const DRIVER = resolve(REPO, 'public/vendor/doslib/dboxmpi.drv');

const log = (...a) => console.log('[mk-ctree]', ...a);

/** The recipe's `build.files` VFW members (msb-solar-system, ADR 0021 mechanism). */
const VFW_MEMBERS = [
  'MSVIDEO.DLL', 'AVIFILE.DLL', 'MCIAVI.DRV', 'AVICAP.DLL', 'DISPDIB.DLL',
  'COMPOBJ.DLL', 'STORAGE.DLL', 'OLE2.DLL', 'OLE2DISP.DLL', 'OLE2NLS.DLL', 'TYPELIB.DLL',
  'MSACM.DLL', 'MSACM.DRV', 'ACMCMPRS.DLL', 'ICCVID.DRV', 'MSVIDC.DRV', 'MSRLE.DRV',
  'IR32.DLL', 'IR21_R.DLL', 'INDEOV.DRV', 'WING32.DLL',
];
/** …and the one member that lands in C:\WINDOWS instead of C:\WINDOWS\SYSTEM. */
const VFW_WINDOWS = ['INDEO.INI'];

/** The recipe's SYSTEM.INI patch list (msb-solar-system, ADR 0020/0021). */
const SYSTEM_KEYS = [
  { key: 'mouse.drv', value: 'dboxmpi.drv', section: 'boot' },
  // un-sectioned, exactly as the recipe declares it (builder: first match anywhere)
  { key: 'PagingFile', value: 'R:\\WIN386.SWP' },
  { key: 'VIDC.CVID', value: 'iccvid.drv', section: 'drivers' },
  { key: 'VIDC.MSVC', value: 'msvidc.drv', section: 'drivers' },
  { key: 'VIDC.MRLE', value: 'msrle.drv', section: 'drivers' },
  { key: 'VIDC.IV32', value: 'ir32.dll', section: 'drivers' },
  { key: 'AVIVideo', value: 'mciavi.drv', section: 'mci' },
  { key: 'VIDC.IV31', value: 'indeov.drv', section: 'drivers' },
  { key: 'VIDC.RT21', value: 'indeov.drv', section: 'drivers' },
  { key: 'VIDC.YVU9', value: 'indeov.drv', section: 'drivers' },
];
const WIN_KEYS = [{ key: 'avi', value: 'AVIVideo', section: 'mci extensions' }];

/**
 * src/runtime/jsdos-builder.ts `applyIniPatches`, section-aware: inside `section` only,
 * append the key when the section has none. (The un-sectioned form would rewrite
 * [boot.description]'s mouse.drv *description* line — ADR 0019.)
 */
function patchIni(text, keys) {
  const lines = text.split(/\r?\n/);
  const out = lines.slice();
  for (const { key, value, section } of keys) {
    let inWant = false;
    let hit = false;
    for (let i = 0; i < out.length; i += 1) {
      const line = out[i];
      const m = /^\s*\[(.*)\]\s*$/.exec(line);
      if (m) {
        inWant = section === undefined || m[1].trim().toLowerCase() === section.toLowerCase();
        continue;
      }
      if (!inWant) continue;
      const k = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`, 'i');
      if (k.test(line)) {
        out[i] = `${key}=${value}`;
        hit = true;
        break;
      }
    }
    if (!hit) {
      // append to the section, creating it when the file has no such header
      const want = new RegExp(`^\\s*\\[${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\s*$`, 'i');
      const at = out.findIndex((l) => want.test(l));
      if (at >= 0) out.splice(at + 1, 0, `${key}=${value}`);
      else out.push(`[${section}]`, `${key}=${value}`);
    }
  }
  return out.join('\r\n');
}

const entries = {};
const put = (name, bytes) => {
  entries[name] = bytes;
};
const text = (s) => new TextEncoder().encode(s);
const latin1 = (b) => new TextDecoder('latin1').decode(b);

/* 1. the guest OS tree, exactly as the recipe mounts it */
const os = unzipSync(new Uint8Array(readFileSync(expand(OS_ZIP))));
let n = 0;
for (const [name, bytes] of Object.entries(os)) {
  if (bytes.length === 0) continue;
  put(name, bytes);
  n += 1;
}
log(`os: ${n} entries from ${OS_ZIP}`);

/* 2. the VFW members the recipe pre-places, from the disc zip itself */
const disc = existsSync(expand(DISC)) ? unzipSync(new Uint8Array(readFileSync(expand(DISC)))) : null;
if (disc) {
  for (const f of VFW_MEMBERS) {
    const b = disc[`MSBSOLAR/SYSTEM/${f}`];
    if (!b) throw new Error(`disc member MSBSOLAR/SYSTEM/${f} missing`);
    put(`WINDOWS/SYSTEM/${f}`, b);
  }
  for (const f of VFW_WINDOWS) put(`WINDOWS/${f}`, disc[`MSBSOLAR/SYSTEM/${f}`]);
  // The recipe now also stages the disc's own MSBSOLAR.INI at C:\INIFIX for the
  // [Media] fix (see README §6/§8); mirror that here so the spike boots the same tree.
  put('INIFIX/MSBSOLAR.INI', disc['MSBSOLAR/SYSTEM/MSBSOLAR.INI']);
  log(`vfw: ${VFW_MEMBERS.length + VFW_WINDOWS.length} members from ${DISC} + INIFIX/MSBSOLAR.INI`);
} else {
  log(`WARNING no disc at ${DISC}: pre-placed members not written`);
}

/* 3. the installed state a real app install left behind */
const changes = unzipSync(new Uint8Array(readFileSync(CHANGES)));
let m = 0;
for (const [name, bytes] of Object.entries(changes)) {
  if (bytes.length === 0) continue;
  if (!/^c\//i.test(name)) continue;
  put(name.slice(2), bytes);
  m += 1;
}
log(`installed overlay: ${m} entries from ${CHANGES}`);

/* 4. the pointer driver, the recipe's `files` entry */
put('WINDOWS/DBOXMPI.DRV', new Uint8Array(readFileSync(DRIVER)));

/* 5. the recipe's INI patches, on the iniback copies the boot batch re-copies */
put('iniback/SYSTEM.INI', text(patchIni(latin1(entries['iniback/SYSTEM.INI']), SYSTEM_KEYS)));
put('iniback/WIN.INI', text(patchIni(latin1(entries['iniback/WIN.INI']), WIN_KEYS)));

/* 5b. PROGMAN.INI: run the game as Program Manager's *shell* (`[settings] Shell=`).
 * Not the recipe's shape — this is the trace-run variant, and it exists because the
 * spike has no reliable way to reach Program Manager's File → Exit: with `win <app>`
 * the game's exit leaves PM alive (measured: after Enter dismissed the media-check
 * dialog the picture became PM at 99.52 % and Alt+F / x moved 0 % of it), so the
 * batch never returns to DOS and never reaches TCDUMP. With Shell=MSBSOLAR.EXE the
 * game IS the shell, so its exit takes PM and Windows down with it and the AUTOEXEC
 * continues. The failing call sequence is the guest's own either way. */
if (process.env.PROGMAN_SHELL === '1') {
  const ini = latin1(entries['WINDOWS/PROGMAN.INI']);
  const lines = ini.split(/\r?\n/);
  const at = lines.findIndex((l) => /^\s*\[settings\]\s*$/i.test(l));
  const line = 'Shell=c:\\mskids\\msbsolar\\msbsolar.exe';
  if (at < 0) throw new Error('WINDOWS/PROGMAN.INI has no [settings] section');
  lines.splice(at + 1, 0, line);
  put('WINDOWS/PROGMAN.INI', text(lines.join('\r\n')));
  log('progmani: [settings] Shell= added for the trace run');
}

/* 6. this spike's own files */
put('T21TRC.COM', new Uint8Array(readFileSync(resolve(HERE, 't21trc.com'))));
put('TCDUMP.COM', new Uint8Array(readFileSync(resolve(HERE, 'tcdump.com'))));
put('TCTEST.COM', new Uint8Array(readFileSync(resolve(HERE, 'tctest.com'))));
put('W31APP.BAT', text('@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n'));

/* Windows 3.1 wants its own directory; keep the folder records the zip needs */
const folders = new Set();
for (const name of Object.keys(entries)) {
  let p = name.split('/').slice(0, -1).join('/');
  while (p !== '') {
    folders.add(`${p}/`);
    p = p.split('/').slice(0, -1).join('/');
  }
}
const ordered = {};
for (const f of [...folders].sort()) ordered[f] = new Uint8Array(0);
for (const [name, bytes] of Object.entries(entries)) ordered[name] = bytes;

mkdirSync(WORK, { recursive: true });
const zipped = zipSync(ordered, { level: 6 });
writeFileSync(OUT, zipped);
log(`${OUT}: ${zipped.length} bytes, ${Object.keys(ordered).length} entries`);
const check = (p) => log(`  ${p} ${entries[p] ? entries[p].length : 'MISSING'}`);
for (const p of ['MSKIDS/MSBSOLAR/MSBSOLAR.EXE', 'MSKIDS/MSBSOLAR/MSBSOLAR.INI', 'INIFIX/MSBSOLAR.INI',
  'WINDOWS/SYSTEM/MSPAM.DLL', 'WINDOWS/DBOXMPI.DRV', 'WINDOWS/SYSTEM/MSVIDEO.DLL',
  'T21TRC.COM', 'TCDUMP.COM', 'W31APP.BAT']) check(p);
log('iniback/SYSTEM.INI patches:');
for (const l of latin1(entries['iniback/SYSTEM.INI']).split(/\r?\n/)) {
  if (/mouse\.drv|PagingFile|VIDC\.|AVIVideo/i.test(l)) log(`  ${l}`);
}
