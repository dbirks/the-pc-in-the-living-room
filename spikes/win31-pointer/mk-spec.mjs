/*
 * mk-spec.mjs — the spec json for the pointer spike's Windows 3.1 bundle.
 *
 *   node spikes/win31-pointer/mk-spec.mjs spikes/win31-pointer/out/spec-rel.json --ini patched
 *   node spikes/win31-pointer/mk-spec.mjs spikes/win31-pointer/out/spec-stock.json --ini stock
 *
 * Same layout the Win 3.1 recipes use (Windows on C:, the stock INI files in
 * C:\INIBACK restored at every boot by W31APP.BAT, paging file on a RAM drive),
 * and with `--ini patched` the three Windows mouse-acceleration keys are baked
 * into `c/INIBACK/WIN.INI` the way `jsdos-builder.ts` now bakes them for a
 * `pointerForward: 'relative'` bundle (docs/adr/0018-win31-relative-pointer.md).
 *
 * The spike writes the file instead of using the builder's `patches` key because
 * Node cannot import `src/runtime/jsdos-builder.ts` (it imports `./iso9660` with
 * no extension, which type-stripping will not resolve); the *same* three keys and
 * the same "add it into [windows] when the file has none" behaviour are covered
 * by `tests/unit/jsdos-pointer.test.ts`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const outPath = resolve(argv[0] ?? 'spikes/win31-pointer/out/spec-rel.json');
const mode = flag('ini', 'patched');
const OS_ZIP = `${homedir()}/retro-media/_research/win31_nonshell.zip`;
const KEYS = ['MouseSpeed=0', 'MouseThreshold1=0', 'MouseThreshold2=0'];

const py = `import sys,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))`;
const winIni = execFileSync('python3', ['-c', py, OS_ZIP, 'iniback/WIN.INI']).toString('latin1');

let text = winIni;
if (mode === 'patched') {
  if (/^[ \t]*MouseSpeed[ \t]*=/mi.test(text)) throw new Error('this OS image already carries MouseSpeed; the spike proves nothing');
  const header = /^[ \t]*\[windows\][ \t]*\r?$/im.exec(text);
  if (header === null) throw new Error('no [windows] section in WIN.INI');
  const body = header.index + header[0].length;
  // End of the section = the next header, or the end of the file.
  const next = /^[ \t]*\[/m.exec(text.slice(body));
  let at = body + (next === null ? text.slice(body).length : next.index);
  // Back up over the blank lines that close the section, and keep the file's own
  // line ending: this is what addIniKey() in the builder does.
  while (at > body && /^([ \t]*\r?\n)+$/.test(text.slice(text.lastIndexOf('\n', at - 2) + 1, at))) {
    at = text.lastIndexOf('\n', at - 2) + 1;
  }
  const eol = text.slice(at - 2, at) === '\r\n' ? '\r\n' : '\n';
  text = `${text.slice(0, at)}${KEYS.map((k) => `${k}${eol}`).join('')}${text.slice(at)}`;
  if (!text.includes('MouseSpeed=0')) throw new Error('the injection failed');
}

const spec = {
  mounts: [{ drive: 'C', zip: OS_ZIP }],
  memsize: 16,
  writes: [
    {
      path: 'c/W31APP.BAT',
      text: '@echo off\r\npath=c:\\;c:\\windows\\;d:\\\r\ncopy c:\\iniback\\*.* c:\\windows\\ >nul\r\nc:\r\ncd \\\r\nc:\\windows\\win %1 %2 %3 %4\r\n',
    },
    ...(mode === 'patched' ? [{ path: 'c/INIBACK/WIN.INI', text }] : []),
  ],
  patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }] }],
  autoexec: ['imgmount r -t ram -size 16384', 'c:\\w31app'],
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(spec)}\n`);
console.log(`${outPath}: WIN.INI ${mode} (${text.length} B), ${spec.writes.length} write(s)`);
