/*
 * mk-probe-spec.mjs — the spec for the DOS-side probe bundle (PROBE.COM on E:,
 * the same Windows tree on C: but Windows never started).
 *
 *   node spikes/win31-int33/mk-probe-spec.mjs spikes/win31-int33/out/spec-probe.json
 *   node spikes/win31/mk-bundle.mjs spikes/win31-int33/out/probe.jsdos spikes/win31-int33/out/spec-probe.json
 *
 * DOS only, so it boots in seconds: the emulator's INT 33h numbers arrive on
 * stdout, which is the witness. `--win` also starts Windows afterwards, for the
 * case where the probe must run inside a DOS box (never needed so far).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const outPath = resolve(argv[0] ?? 'spikes/win31-int33/out/spec-probe.json');
// --drv <zip>: a second source archive, mounted *flat* on F: the way the builder's `mounts[].path`
// does (`f/downloads/vbados` is where the Archive.org mirror nests the files inside its zip), and
// copied into C:\WINDOWS from autoexec. That is the whole driver-arrival route expressed with keys a
// recipe can already write, which is what makes it portable to a real recipe; `mk-spec.mjs --drv
// <file>` takes the other way (drop the .DRV into the OS image's iniback/ and let W31APP.BAT install
// it) and is the one used for the measurements in ADR 0019.
const DRV = flag('drv', '') === '' ? null : flag('drv').replace(/^~/, homedir());
const spec = {
  mounts: [
    { drive: 'C', zip: flag('os', '~/retro-media/_research/win31_nonshell.zip') },
    { drive: 'E', file: 'spikes/win31-int33/out/PROBE.COM' },
    ...(DRV === null ? [] : [{ drive: 'F', zip: DRV, path: 'f/downloads/vbados' }]),
  ],
  memsize: 16,
  autoexec: [
    ...(DRV === null ? [] : ['copy f:\\vbmouse.drv c:\\windows\\']),
    ...(flag('win', '') === '' ? ['e:\\probe'] : ['e:\\probe & c:\\w31app']),
  ],
};
if (flag('integration', '') !== '') {
  // conf.mjs (the spike's mirror of the builder's dosbox.conf) knows one mouse
  // switch: `mouseIntegration`, the js-dos Win 3.11 preset pair
  // `mouse_emulation=integration` + `integration device=true`.
  spec.mouseIntegration = true;
}
if (flag('mouseEmulation', '') !== '') {
  // Any other [sdl] mouse_emulation= value is applied by rewriting the packed
  // bundle's .jsdos/dosbox.conf (mk-probe-conf.mjs): conf.mjs belongs to another
  // spike and this round must not touch it.
  spec.mouseEmulation = flag('mouseEmulation', '');
}
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(spec)}\n`);
console.log(`${outPath.replace(`${process.cwd()}/`, '')}: PROBE.COM on E:${DRV ? ', driver zip on F:' : ''}`);
