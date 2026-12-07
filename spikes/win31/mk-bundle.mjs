/*
 * mk-bundle.mjs — build a `.jsdos` bundle for the Win 3.1 spike from *local*
 * archives, using the same layout and the same `.jsdos/dosbox.conf` the app's
 * builder produces (see conf.mjs): every source archive is transplanted under
 * `/<drive>/`, folders included.
 *
 *   node spikes/win31/mk-bundle.mjs <out.jsdos> <spec.json>
 *
 * spec.json:
 *   { "mounts": [{ "drive": "D", "zip": "~/retro-media/_research/win31_nonshell.zip" }],
 *     "autoexec": ["copy d:\\iniback\\*.* d:\\windows\\"], "start": "d:\\windows\\win",
 *     "memsize": 16 }
 *
 * A mount with `isoFrom` (and the `zip`/`file` it comes from) is written into a
 * clean ISO 9660 image first, by the app's own `src/runtime/iso9660.ts` — the
 * spike boots the same bytes the builder would emit, not a look-alike.
 *
 * Unlike the app's builder this recompresses (level 6) instead of copying the
 * deflated streams; the bundle bytes differ, the guest filesystem does not.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { dosboxConf } from './conf.mjs';

const [outPath, specPath] = process.argv.slice(2);
if (!outPath || !specPath) {
  console.error('usage: node mk-bundle.mjs <out.jsdos> <spec.json>');
  process.exit(2);
}
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const entries = {};
const seenFolder = new Set();
const expand = (p) => (p.startsWith('~') ? p.replace('~', homedir()) : p);

/** Folder records strictly *before* the file they parent (libzip does not mkdir -p). */
function addFolders(drive, rel) {
  let path = drive;
  for (const part of rel.split('/').slice(0, -1)) {
    path = `${path}/${part}`;
    if (!seenFolder.has(`${path}/`)) {
      seenFolder.add(`${path}/`);
      entries[`${path}/`] = new Uint8Array(0);
    }
  }
}

function addFile(name, bytes) {
  const drive = name.split('/')[0];
  entries[`${drive}/`] ??= new Uint8Array(0); // the drive folder itself comes first
  addFolders(drive, name.slice(drive.length + 1));
  entries[name] = bytes;
}

const iso9660 = await import('../../src/runtime/iso9660.ts');
for (const mount of spec.mounts) {
  const drive = mount.drive.toLowerCase();
  const file = expand(mount.zip ?? mount.file);
  if (mount.isoFrom !== undefined) {
    const entriesOfZip = file.toLowerCase().endsWith('.zip')
      ? Object.entries(unzipSync(new Uint8Array(readFileSync(file)))).filter(([, bytes]) => bytes.length > 0)
      : [[mount.as ?? file.slice(file.lastIndexOf('/') + 1), new Uint8Array(readFileSync(file))]];
    const input = {
      volumeId: mount.label ?? 'SPIKEDISC',
      files: entriesOfZip.map(([name, bytes]) => ({
        path: name.replace(/\\/g, '/'),
        size: bytes.length,
        open: async function* () { yield bytes; },
      })),
    };
    const chunks = [];
    const measured = await iso9660.writeIso9660(input, (chunk) => chunks.push(chunk.slice()));
    const image = new Uint8Array(measured.bytes);
    let at = 0;
    for (const chunk of chunks) {
      image.set(chunk, at);
      at += chunk.length;
    }
    addFile(`${mount.isoFrom}/DISC.IMG`, image);
    console.log(`built ${mount.isoFrom}/DISC.IMG from ${file}: ${image.length} bytes, ${measured.mangled.length} name(s) mangled`);
    continue;
  }
  const data = readFileSync(file);
  if (file.toLowerCase().endsWith('.zip')) {
    for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(data)))) {
      if (bytes.length === 0 && name.endsWith('/')) continue;
      const full = `${drive}/${name}`;
      const patch = (spec.patches ?? []).filter((p) => p.path.toLowerCase() === full.toLowerCase());
      if (patch.length > 0 && bytes.length <= 64 * 1024) {
        let text = new TextDecoder('latin1').decode(bytes);
        for (const kv of patch.flatMap((p) => p.set)) {
          const pattern = new RegExp(`^[ \\t]*${kv.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*=.*$`, 'mi');
          text = text.replace(pattern, (line) => `${kv.key}=${kv.value}${line.endsWith('\r') ? '\r' : ''}`);
        }
        addFile(full, new TextEncoder().encode(text));
        continue;
      }
      addFile(full, bytes);
    }
  } else {
    addFile(`${drive}/${mount.as ?? nameOf(file)}`, new Uint8Array(data));
  }
  entries[`${drive}/`] ??= new Uint8Array(0);
  console.log(`packed ${file} → ${drive}/ (${Object.keys(entries).length} entries so far)`);
}
for (const write of spec.writes ?? []) {
  const lower = write.path.toLowerCase();
  for (const name of Object.keys(entries)) if (name.toLowerCase() === `${lower}/`) delete entries[name];
  delete entries[lower];
  addFile(write.path, new TextEncoder().encode(write.text));
  console.log(`wrote ${write.path}`);
}
function nameOf(p) {
  return p.slice(p.lastIndexOf('/') + 1);
}
entries['.jsdos/'] = new Uint8Array(0);
entries['.jsdos/dosbox.conf'] = new TextEncoder().encode(dosboxConf(spec));
entries['.jsdos/jsdos.json'] = new TextEncoder().encode(JSON.stringify({ version: '8' }, null, 2));

const zipped = zipSync(entries, { level: 6 });
mkdirSync(dirname(resolve(outPath)), { recursive: true });
writeFileSync(outPath, zipped);
console.log(`${outPath}: ${zipped.length} bytes, ${Object.keys(entries).length} entries`);
console.log('--- [autoexec] ---');
console.log(dosboxConf(spec).split('[autoexec]')[1]);
