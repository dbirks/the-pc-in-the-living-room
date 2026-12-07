/*
 * mk-probe-conf.mjs — set `[sdl] mouse_emulation=` inside an already packed bundle.
 *
 *   node spikes/win31-int33/mk-probe-conf.mjs spikes/win31-int33/out/probe-abs.jsdos absolute
 *
 * The spike cannot use the builder's `mouseEmulation` key (that lives in
 * src/runtime/jsdos-builder.ts, and Node cannot import it — see the note in
 * ../win31-pointer/mk-spec.mjs), and spikes/win31/conf.mjs only mirrors the
 * `integration` preset. So the conf is edited in place, in the packed zip, with
 * the same line the builder would write.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [bundle, value] = process.argv.slice(2);
if (!bundle || !value) {
  console.error('usage: node mk-probe-conf.mjs <bundle.jsdos> <mouse_emulation value>');
  process.exit(2);
}
const py = `
import sys, zipfile, io
path, value = sys.argv[1], sys.argv[2]
zin = zipfile.ZipFile(path)
out = io.BytesIO()
zout = zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED)
name = '.jsdos/dosbox.conf'
for item in zin.infolist():
    data = zin.read(item.filename)
    if item.filename == name:
        s = data.decode()
        assert 'mouse_emulation=' not in s, 'conf already carries mouse_emulation'
        s = s.replace('autolock=', 'autolock=', 1)
        head, sep, rest = s.partition('[sdl]\\n')
        line = 'mouse_emulation=' + value + '\\n'
        s = head + sep + line + rest
        data = s.encode()
    zout.writestr(item, data)
zout.close()
open(path, 'wb').write(out.getvalue())
print('patched', path, '->', value)
`;
execFileSync('python3', ['-c', py, bundle, value]);
const conf = execFileSync('python3', ['-c', 'import sys,zipfile;print(zipfile.ZipFile(sys.argv[1]).read(".jsdos/dosbox.conf").decode()[:400])', bundle]);
console.log(String(conf).split('\n').slice(0, 6).join('\n'));
