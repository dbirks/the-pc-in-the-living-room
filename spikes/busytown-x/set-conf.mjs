/*
 * set-conf.mjs — write dosbox.conf keys into an already packed .jsdos bundle.
 *
 *   node spikes/busytown-x/set-conf.mjs <bundle.jsdos> [--set section.key=value]… [--dump]
 *
 * Why patch the packed bundle instead of the builder: src/runtime/jsdos-builder.ts
 * writes a fixed conf (its `dosboxConf()` knows only cycles, memsize, autolock,
 * mouse_emulation, sensitivity) and this task's rules say do not edit
 * src/runtime/**. So the knob is tried at the bundle level, the way
 * spikes/win31-int33/mk-probe-conf.mjs patches `mouse_emulation`; a key that
 * wins here can be added to the builder by its owner afterwards. A section the
 * shipped conf never writes ([keyboard], [machine]) is appended before
 * [autoexec]. A key that is already there (mouse_emulation, autolock, …) is
 * replaced in place.
 *
 * The zip is rewritten with python3's zipfile, stored or deflated — js-dos only
 * needs a readable zip, and this mirrors what the builder itself produces
 * (method 0 for stored files; config entries in src/runtime/jsdos-builder.ts).
 */
/* global process, console */
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const sets = argv.flatMap((a, i) => (a === '--set' ? [argv[i + 1]] : []));
const bundle = argv[0];
if (!bundle || sets.length === 0) {
  console.error('usage: node set-conf.mjs <bundle.jsdos> --set section.key=value [--set …] [--dump]');
  process.exit(2);
}
for (const s of sets) {
  if (!/^[a-z0-9_]+\.[a-z0-9_]+=[^=]+$/i.test(s)) {
    console.error(`bad --set ${s} (want section.key=value)`);
    process.exit(2);
  }
}
const py = `
import sys, zipfile, io, re
path = sys.argv[1]
sets = sys.argv[2:]
name = '.jsdos/dosbox.conf'
zin = zipfile.ZipFile(path)
conf = zin.read(name).decode()
lines = conf.split('\\n')
for spec in sets:
    sec, rest = spec.split('.', 1)
    key, value = rest.split('=', 1)
    key = key.lower()
    # locate the section
    try:
        head = next(i for i, l in enumerate(lines) if l.strip().lower() == '[' + sec.lower() + ']')
    except StopIteration:
        head = next(i for i, l in enumerate(lines) if l.strip().lower() == '[autoexec]')
        lines[head:head] = ['', '[' + sec + ']', '%s=%s' % (key, value)]
        continue
    end = next((i for i in range(head + 1, len(lines)) if re.match(r'^\\s*\\[', lines[i])), len(lines))
    at = next((i for i in range(head + 1, end) if re.match(r'^\\s*' + re.escape(key) + r'\\s*=', lines[i])), None)
    if at is None:
        lines[head + 1:head + 1] = ['%s=%s' % (key, value)]
    else:
        lines[at] = '%s=%s' % (key, value)
conf = '\\n'.join(lines)
out = io.BytesIO()
zout = zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED)
for item in zin.infolist():
    data = zin.read(item.filename)
    if item.filename == name:
        data = conf.encode()
    zout.writestr(item, data)
zout.close()
open(path, 'wb').write(out.getvalue())
print(conf)
`;
const dumped = execFileSync('python3', ['-c', py, bundle, ...sets], { maxBuffer: 40 * 1024 * 1024 });
const conf = String(dumped);
if (argv.includes('--dump')) console.log(conf);
else {
  for (const s of sets) {
    const key = s.split('.', 1)[0];
    const val = s.slice(s.indexOf('=') + 1);
    console.log(`patched ${bundle} -> ${s}${conf.includes(`${key}=${val}`) ? '' : '  (WRITTEN; re-read to confirm)'}`);
  }
}
