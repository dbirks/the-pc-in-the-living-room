/*
 * dk-inifix/ini.test.ts — the DK ADPCM registration, checked where it is written rather
 * than where it is used.
 *
 * The blocker this round fixed was invisible from the game's side: `c:\W31APP.BAT` copies
 * `c:\iniback\*.*` over `C:\WINDOWS\` on every boot, so anything the vendor setup wrote to
 * SYSTEM.INI/CONTROL.INI was gone before BODY.EXE started, and the title quit on its own
 * 'The sound decompression software has not been installed properly' modal. The fix is five
 * lines shipped in `build.patches` (spikes/solar-zerokey's mechanism for msb-solar-system),
 * so the thing worth pinning is that the recipe carries them and that they really land in
 * the stock INI members — this file asserts both, against the same `applyIniPatches` the
 * bundle builder uses.
 *
 * Run: pnpm exec vitest run --config ~/.cache/rl-work/dk-inifix/vitest.config.ts
 * (outside `pnpm test`'s include, like the other spike tests; the second case skips where
 * ~/retro-media/_research/win31_nonshell.zip is absent.)
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { join } from 'node:path';
import { applyIniPatches } from '../../src/runtime/jsdos-builder';
import { getRecipe } from '../../src/catalog/recipes';

const recipe = getRecipe('dk-human-body')!;
const patches = (recipe.build['patches'] ?? []) as { path: string; set: { key: string; value: string; section?: string }[] }[];
const byPath = new Map(patches.map((p) => [p.path.toLowerCase(), p.set]));
const keysOf = (path: string) => (byPath.get(path) ?? []).map((kv) => `${kv.section ?? ''}/${kv.key}=${kv.value}`);

describe('dk-human-body ships the setup registration in the files the boot restores', () => {
  it('patches c/INIBACK/SYSTEM.INI with the two lines DKSETUP.MST writes', () => {
    expect(keysOf('c/iniback/system.ini')).toEqual(expect.arrayContaining([
      'drivers/WaveMapper=msacm.drv',
      'MSACM/Install=msadpcm.acm',
    ]));
  });

  it('patches c/INIBACK/CONTROL.INI with the three lines the same sub writes', () => {
    expect(keysOf('c/iniback/control.ini')).toEqual(expect.arrayContaining([
      'drivers.desc/msacm.drv=MS Audio Compression Manager',
      'Userinstallable.drivers/WaveMapper=msacm.drv',
      'related.desc/WaveMapper=',
    ]));
  });

  it('lays the two driver files from the disc when the guest tree has none', () => {
    const bat = (recipe.build['writes'] as { path: string; text: string }[])[0];
    expect(bat.path).toBe('c/W31APP.BAT');
    expect(bat.text).toContain('if not exist c:\\windows\\system\\msacm.drv copy d:\\dkcode\\msacm.drv c:\\windows\\system\\');
    expect(bat.text).toContain('if not exist c:\\windows\\system\\msadpcm.acm copy d:\\dkcode\\msadpcm.acm c:\\windows\\system\\');
    // …and the copy still runs BEFORE the registration can be read, i.e. the iniback
    // restore stays the first thing the batch does.
    expect(bat.text.indexOf('copy c:\\iniback')).toBeLessThan(bat.text.indexOf('msacm.drv copy'));
  });

  it('applies the lines into the stock members, in their own sections, CRLF', () => {
    // The recipe's own `os` source, read from the local mirror this round diffed against
    // (~/retro-media/_research/win31_nonshell.zip, sha1 28a5a7af… = the recipe's pinned
    // value). `fflate` is already a dependency; nothing of the donor is vendored (ADR 0024).
    const donor = join(process.env.HOME ?? '', 'retro-media/_research/win31_nonshell.zip');
    if (!existsSync(donor)) { console.log(`skip: no donor zip at ${donor}`); return; }
    const zip = unzipSync(new Uint8Array(readFileSync(donor)));
    const member = (name: string) => {
      const hit = Object.keys(zip).find((k) => k.toLowerCase() === name);
      expect(hit, `no ${name} in the donor zip`).toBeTruthy();
      return new TextDecoder('latin1').decode(zip[hit!]);
    };
    const system = applyIniPatches(member('iniback/system.ini'), byPath.get('c/iniback/system.ini')!);
    expect(system).toContain('WaveMapper=msacm.drv\r\n');
    expect(system).toContain('[MSACM]\r\nInstall=msadpcm.acm\r\n');
    // The lines join their sections rather than replacing the file, so everything the
    // stock tree had is still there.
    for (const keep of ['Wave=sb16snd.drv', 'midimapper=midimap.drv', '[svga256.drv]', 'resolution=1']) {
      expect(system).toContain(keep);
    }
    const control = applyIniPatches(member('iniback/control.ini'), byPath.get('c/iniback/control.ini')!);
    expect(control).toContain('msacm.drv=MS Audio Compression Manager\r\n');
    expect(control).toContain('[related.desc]');
    expect(control).toMatch(/\[related\.desc\][^\[]*WaveMapper=\r\n/s);
  });
});
