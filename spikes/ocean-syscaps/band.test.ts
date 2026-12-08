/*
 * ocean-syscaps/band.test.ts — pin the two things this round measured about msb-ocean's
 * CD-audio promise, so nobody re-tries them by accident.
 *
 * Both cheap levers against `CD Audio Error 26` were run through the app on 2026-12-08
 * (spikes/ocean-syscaps/README.md) and neither produced a save:
 *
 *   1. band.ini `syscaps=0 minimize=0`, shipped as a `writes` template that
 *      c\W31GO.BAT `copy /y`-over the installed file (the mechanism works — the guest
 *      read the new bytes back out of the changes ZIP, and `minimize=0` really did
 *      leave the game on its own art instead of iconised on the desktop). The dialog
 *      still fired, the licence's own SAVE still moved 0.07 % of the picture and still
 *      wrote no `bd#####.PAG`, so `syscaps` is not the switch. Shipping it also meant
 *      shipping a `pid=` line, and SETUP.EXE writes a *different* product id into every
 *      install (36506-442-0025052 in one, -0433747 in the next), so a template cannot
 *      be byte-faithful to a real install. Reverted.
 *   2. blanking the guest's `[mci] CDAudio` line, so no CD-audio device exists. This
 *      does not make the game fall back — it makes the DISC refuse: the first boot
 *      answers 'Error — CD Audio MCI driver not installed or there is no CD present in
 *      your CD-ROM drive', the Continue button does nothing, and the js-dos changes ZIP
 *      comes back with ZERO entries, i.e. Setup copied not one byte and there is no
 *      install to launch. The line must therefore stay ON, with the file it names
 *      packed below (docs/screenshots/msb-ocean/540-oc-setup1.png).
 *
 * Run: pnpm exec vitest run --config spikes/ocean-syscaps/vitest.config.ts
 */
import { describe, expect, it } from 'vitest';
import { parseJsdosBuild } from '../../src/runtime/jsdos-builder';
import { getRecipe } from '../../src/catalog/recipes';

const recipe = getRecipe('msb-ocean')!;
const spec = parseJsdosBuild(recipe.build as unknown as Record<string, unknown>);
const patches = (recipe.build['patches'] ?? []) as { path: string; set: { key: string; value: string; section?: string }[] }[];
const systemIni = patches.find((p) => p.path.toLowerCase() === 'c/iniback/system.ini')!;
const write = (path: string) => spec.writes?.find((w) => w.path.toLowerCase() === path);

describe('msb-ocean keeps the CD-audio promise the disc installs behind', () => {
  it('[mci] CDAudio names the driver the install packs (blanking it closes the disc gate)', () => {
    const cd = systemIni.set.find((kv) => kv.key === 'CDAudio');
    expect(cd, 'the [mci] CDAudio line is patched, not dropped').toBeDefined();
    expect(cd!.section).toBe('mci');
    expect(cd!.value, 'a non-empty value: an empty one makes D:\\SETUP refuse to install').toBe('mcicda.drv');
    const packed = (recipe.build['files'] ?? []) as { path: string }[];
    expect(packed.some((f) => f.path.toLowerCase() === 'c/windows/system/mcicda.drv'), 'and the driver it names is in the bundle').toBe(true);
  });

  it('no band.ini override ships (measured: syscaps=0 does not lift Error 26 and does not unlock SAVE)', () => {
    expect(write('c/band.tpl'), 'the syscaps=0/minimize=0 template is not in the recipe').toBeUndefined();
    const go = write('c/w31go.bat')!.text;
    expect(go.toLowerCase(), 'the boot batch copies nothing over band.ini').not.toContain('band.tpl');
    expect(go.toLowerCase()).not.toContain('band.ini');
  });

  it('the installed branch still launches msbsea directly, and Setup owns band.ini', () => {
    const go = write('c/w31go.bat')!;
    expect(go.text).toContain(':system\r\nc:\\w31app c:\\mskids\\msbocean\\system\\msbsea.exe\r\n');
    expect(go.text).toContain('c:\\w31app d:\\setup');
    expect(spec.writes?.map((w) => w.path)).toEqual(['c/W31APP.BAT', 'c/W31GO.BAT']);
  });
});
