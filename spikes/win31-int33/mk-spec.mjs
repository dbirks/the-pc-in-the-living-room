/*
 * mk-spec.mjs — the spike's Windows 3.1 tree with a *different mouse driver*.
 *
 *   node spikes/win31-int33/mk-spec.mjs spikes/win31-int33/out/spec-vb.json \
 *        --drv ~/retro-media/_drivers/vbados/VBMOUSE.DRV --mouse vbmouse.drv
 *
 * Same layout the Win 3.1 recipes use (Windows on C:, pristine INIs in C:\INIBACK
 * restored at every boot by W31APP.BAT, paging file on the RAM drive), with two
 * changes, both of them things the builder could do:
 *
 *   1. the .DRV binary goes into `iniback/`, so the recipe's own
 *      `copy c:\iniback\*.* c:\windows\` line puts it in C:\WINDOWS at every boot
 *      — no new builder capability needed for the file to arrive;
 *   2. `mouse.drv=` in the `[boot]` section of `iniback/SYSTEM.INI` is set to it.
 *      (That is where Windows 3.1 names its mouse driver, not `[drivers]`.)
 *
 * `--mouse mouse.drv` (with or without a .DRV in the tree) is the control: the
 * stock PS/2 driver, which is what ADR 0018 had to work around.
 *
 * Node cannot import `src/runtime/jsdos-builder.ts`, so the zip surgery is done
 * here with python3/zipfile; the builder-side equivalent is in the ADR.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const expand = (p) => (p.startsWith('~') ? p.replace('~', homedir()) : p);

const outPath = resolve(argv[0] ?? 'spikes/win31-int33/out/spec-vb.json');
const OS_ZIP = expand(flag('os', '~/retro-media/_research/win31_nonshell.zip'));
const DRV = flag('drv', '') === '' ? null : expand(flag('drv'));
const MOUSE = flag('mouse', DRV === null ? 'mouse.drv' : 'vbmouse.drv');
const OUT_DIR = dirname(outPath);
const TREE = resolve(OUT_DIR, `win31_${MOUSE.replace(/\.[^.]+$/, '')}.zip`);
// --zipname <name>: the name the .DRV gets inside iniback/ (defaults to the
// --mouse value). --integration adds the DOSBox-X pointer-integration pair
// (`mouse_emulation=integration` + `integration device=true`) to dosbox.conf,
// which is what DBOXMPI.DRV talks to.
const ZIPDRV = flag('zipname', MOUSE);

mkdirSync(OUT_DIR, { recursive: true });

/** Copy the OS zip, adding/overwriting entries: one text patch, one binary add. */
const py = `
import sys, zipfile, shutil
src, dst, mode = sys.argv[1], sys.argv[2], sys.argv[3]
text_file = sys.argv[4] or None
bin_file = sys.argv[5] or None
bin_name = sys.argv[6] or None
ini = 'iniback/SYSTEM.INI'
zin = zipfile.ZipFile(src)
zout = zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED)
for item in zin.infolist():
    data = zin.read(item.filename)
    if item.filename.lower() == bin_name.lower() and bin_file:
        data = open(bin_file, 'rb').read()
    elif item.filename.lower() == ini.lower() and mode != 'stock':
        s = data.decode('latin1')
        head = '[boot]'
        i = s.lower().index(head.lower())
        j = s.lower().find('\\n[', i + len(head))
        body = s[i:j if j >= 0 else len(s)]
        import re
        new, n = re.subn(r'(?mi)^[ \\t]*mouse\\.drv[ \\t]*=.*$', 'mouse.drv=' + mode, body)
        assert n == 1, 'mouse.drv line not found'
        s = s[:i] + new + (s[j:] if j >= 0 else '')
        assert 'mouse.drv=' + mode in s
        data = s.encode('latin1')
    zout.writestr(item, data)
if bin_file and mode != 'stock' and not any(i.filename.lower() == bin_name.lower() for i in zin.infolist()):
    zout.writestr(bin_name, open(bin_file, 'rb').read())
zout.close()
print('wrote', dst)
`;

if (DRV !== null) copyFileSync(DRV, TREE);
else copyFileSync(OS_ZIP, TREE);
execFileSync('python3', ['-c', py, OS_ZIP, TREE, MOUSE, '', DRV ?? '', `iniback/${ZIPDRV.toUpperCase()}`]);

const spec = {
  mounts: [{ drive: 'C', zip: TREE }],
  memsize: 16,
  writes: [
    {
      path: 'c/W31APP.BAT',
      text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
    },
  ],
  patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [{ key: 'PagingFile', value: 'R:\\WIN386.SWP', section: 'boot' }] }],
  autoexec: ['imgmount r -t ram -size 16384', 'c:\\w31app'],
};
if (flag('integration', '') !== '') {
  spec.mouseIntegration = true;   // [sdl] mouse_emulation=integration + [cpu] integration device=true
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(spec)}\n`);
const systemIni = execFileSync('python3', [
  '-c',
  'import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("iniback/SYSTEM.INI"))',
  TREE,
]).toString('latin1');
const mouseLine = /^[ \t]*mouse\.drv[ \t]*=.*$/im.exec(systemIni)?.[0] ?? '(none)';
if (mouseLine.trim().toLowerCase() !== `mouse.drv=${MOUSE.toLowerCase()}`) {
  throw new Error(`SYSTEM.INI says '${mouseLine.trim()}', not mouse.drv=${MOUSE} — the spec would boot the wrong driver`);
}
if (DRV !== null && !systemIniHasDrv(TREE, `iniback/${ZIPDRV}`)) throw new Error(`${ZIPDRV} is not in the tree`);
function systemIniHasDrv(zip, name) {
  const list = execFileSync('python3', ['-c', 'import sys,zipfile;print("|".join(zipfile.ZipFile(sys.argv[1]).namelist()))', zip]).toString();
  return list.toLowerCase().includes(name.toLowerCase());
}
console.log(`${outPath}: tree ${TREE} (${readFileSync(TREE).length} B), ${mouseLine.trim()}`);
