/*
 * conf.mjs — mirrors src/runtime/jsdos-builder.ts (dosboxConf / autoexecLines /
 * startLines) so that the bundle this spike builds and boots has *byte-identical*
 * `.jsdos/dosbox.conf` to what the app's builder will emit for the same recipe
 * `build` object. Verified by `spikes/win31/check-conf.mjs`, which unzips the real
 * bundle out of OPFS (served at /opfs/games/<id>/bundle/game.jsdos) and diffs it.
 *
 * Only the DOSBox-X path we need for the Win 3.1 recipes is here; if the builder
 * changes, check-conf.mjs fails loudly.
 */

/** `Busytown/IAFIX.BAT` → `['c:', 'cd Busytown', 'IAFIX.BAT']` (builder `startLines`). */
export function startLines(start) {
  const tokens = start.split(/[/\\]/).filter((t) => t !== '');
  if (tokens.length === 0) return [];
  const drive = /^[A-Za-z]:$/.test(tokens[0]) ? `${tokens.shift().charAt(0).toLowerCase()}:` : 'c:';
  const program = tokens.length > 0 ? tokens.pop() : '';
  const folder = tokens.join('/');
  const out = [drive];
  if (folder !== '') out.push(`cd ${folder}`);
  if (program !== '') out.push(program);
  return out;
}

/** The bundle file name of an image the builder generated (builder `ISO_IMAGE`). */
export const ISO_IMAGE = 'DISC.IMG';

/** builder `quoteMountArg`: quote when a plain split would break the path. */
export function quoteMountArg(value) {
  if (/[^A-Za-z0-9._:/\\+-]/.test(value)) {
    if (value.includes('"')) throw new Error(`cannot quote mount path ${value}`);
    return `"${value}"`;
  }
  return value;
}

/** builder `autoexecLines`: mounts, then extra lines, then the start lines. */
export function autoexecLines(spec) {
  const lines = ['echo off'];
  for (const mount of spec.mounts) {
    const drive = mount.drive.toLowerCase();
    const type = mount.type === 'cdrom' ? ' -t cdrom' : mount.type === 'floppy' ? ' -t floppy' : '';
    const label = mount.label !== undefined
      ? ` -label ${mount.label.includes(' ') ? `"${mount.label}"` : mount.label}`
      : '';
    if (mount.isoFrom !== undefined) {
      lines.push(`imgmount ${drive} ${quoteMountArg(`${mount.isoFrom}/${ISO_IMAGE}`)} -t iso`);
      continue;
    }
    if (mount.iso !== undefined) {
      lines.push(`imgmount ${drive} ${quoteMountArg(mount.iso)}${mount.type === 'floppy' ? '' : ' -t cdrom'}${label}`);
      continue;
    }
    lines.push(`mount ${drive} ${quoteMountArg(mount.path ?? drive)}${type}${label}`);
  }
  if (spec.autoexec?.length) lines.push(...spec.autoexec);
  if (spec.start) lines.push(...startLines(spec.start));
  return lines;
}

/**
 * builder `dosboxConf`, byte for byte. The two DOSBox-X mouse lines the js-dos
 * "Win 3.11" preset carries are kept behind `spec.mouseIntegration` because
 * applying them to the builder was measured to *break* Windows pointer input
 * (research/win31-playtest.md §4a): `server_mouse_moved` hands
 * `Mouse_CursorMoved(0,0,0,0,false)` in integration mode, i.e. zero mickeys to
 * a PS/2-driver guest. `check-conf.mjs` diffs this against the conf inside the
 * bundle the real builder wrote, so any drift fails loudly.
 */
export function dosboxConf(spec) {
  const memsize = spec.memsize ?? 16;
  const cycles = spec.cycles ?? 'auto';
  const autolock = spec.autolock === true ? 'true' : 'false';
  // HEAD's builder emits neither line; `mouseIntegration` is an experiment switch only
  // (measured: for a Windows guest it makes mouse input strictly worse — see the log §4a).
  const win31 = spec.mouseIntegration === true;
  const mouse = win31 ? 'mouse_emulation=integration\n' : '';
  const device = win31 ? 'integration device=true\n' : '';
  return `[sdl]
autolock=${autolock}
${mouse}fullscreen=false
fulldouble=false
fullresolution=original
windowresolution=original
output=surface
sensitivity=100
waitonerror=true
priority=higher,normal
mapperfile=mapper-jsdos.map
usescancodes=true
vsync=false

[dosbox]
machine=svga_s3
memsize=${memsize}

[cpu]
core=auto
cputype=auto
${device}cycles=${cycles}
cycleup=10
cycledown=20

[mixer]
nosound=false
rate=44100
blocksize=1024
prebuffer=20

[render]
frameskip=0
aspect=false
scaler=none

[sblaster]
sbtype=sb16
sbbase=220
irq=7
dma=1
hdma=5
sbmixer=true
oplmode=auto
oplemu=default
oplrate=44100

[gus]
gus=false

[joystick]
joysticktype=auto
timed=true
autofire=false
swap34=false
buttonwrap=false

[serial]
serial1=dummy
serial2=dummy
serial3=disabled
serial4=disabled

[dos]
xms=true
ems=true
umb=true
keyboardlayout=auto

[ipx]
ipx=true

[autoexec]
${autoexecLines(spec).join('\n')}
`;
}
