/**
 * solar-zerokey — the WIN.INI lines this title's own Kids Setup writes have to live
 * in c/INIBACK/WIN.INI, because c:\W31APP.BAT's second line
 * (`copy c:\iniback\*.* c:\windows\ >nul`) restores that file over
 * c:\windows\WIN.INI at EVERY boot (spikes/solar-wavedrv/README.md §3b measured the
 * guest's post-Setup WIN.INI at 4,309 B against the tree's 4,018 — every one of those
 * bytes was gone before the next launch). Run through the app's own patcher over the
 * real donor member, so what ships is what is checked.
 */
import { existsSync, readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { applyIniPatches } from '../../src/runtime/jsdos-builder';
import { recipes } from '../../src/catalog/recipes';

type Patch = { path: string; set: { key: string; value: string; section?: string }[] };

/** Every line Kids Setup added to the guest's WIN.INI, as solar-wavedrv §3b recorded it. */
const SETUP_LINES: [string, string][] = [
  ['mci extensions', 'mmm=MMMovie'],
  ['Microsoft Kids Catalog', 'CatalogNum=2'],
  ['Microsoft Kids Catalog', 'Path=D:\\kidscat\\'],
  ['Microsoft Kids Catalog', 'ParentCD=Magic School Bus: Lost in the Solar System'],
  ['drawdib', 'SVGA256.DRV 640x480x8(5)=15,0,0,0'],
  ['WinG', 'SVGA256.DRV640x480x8(0,12)v4.0.0.58-5D88-1.0.0.37=HCHGECHGECHGECHGDDHFHGHGDDHGHDHGZZZZZZZZZZZZZZZZFDFFDDFFDDFFDDFF1F'],
];

const recipe = recipes.find((r) => r.id === 'msb-solar-system');
const patches = (recipe?.build as unknown as { patches?: Patch[] }).patches ?? [];
const winIni = patches.find((p) => p.path === 'c/INIBACK/WIN.INI');

describe(`msb-solar-system: Setup's WIN.INI writes survive the boot restore`, () => {
  const donorPath = `${process.env.HOME}/retro-media/_research/win31_nonshell.zip`;
  const donor = existsSync(donorPath) ? readFileSync(donorPath) : null;
  const base = donor
    ? new TextDecoder('latin1').decode(unzipSync(new Uint8Array(donor), { filter: (f) => f.name === 'iniback/WIN.INI' })['iniback/WIN.INI'])
    : '';

  it('patches the file the boot batch restores', () => {
    expect(winIni?.set.map((k) => `${k.section}/${k.key}`)).toEqual(
      expect.arrayContaining(SETUP_LINES.map(([s, l]) => `${s}/${l.split('=')[0]}`)),
    );
  });

  it('emits every Setup line, in its own section, CRLF, without dropping the file it had', () => {
    // The donor tree is machine-local media (~/retro-media), never in the repo.
    expect(donor !== null || base.length > 0).toBe(true);
    const out = applyIniPatches(base, winIni?.set ?? []);
    for (const [section, line] of SETUP_LINES) {
      const body = iniBody(out, section);
      expect(body, `${section} → ${line}`).toContain(`${line}\r\n`);
    }
    // Nothing the tree already had is lost: every original line survives in order.
    const before = base.split('\r\n');
    const after = out.split('\r\n');
    let i = 0;
    for (const line of after) if (i < before.length && line === before[i]) i += 1;
    expect(i, 'the patched file interleaves, it does not replace').toBe(before.length);
  });
});

function iniBody(text: string, section: string): string {
  const at = text.indexOf(`[${section}]`);
  if (at < 0) return '';
  const next = text.indexOf('\r\n[', at);
  return text.slice(at, next < 0 ? text.length : next);
}
