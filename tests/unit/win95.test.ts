/**
 * The Windows 95 route's pure parts (docs/adr/0033): the key wire, the disc reader for raw
 * CD dumps, the desktop detector, the generic Try-it script and the recipe it builds.
 */
import { describe, expect, it } from 'vitest';
import { bytesSource, writeIso9660 } from '../../src/runtime/iso9660';
import { listIso } from '../../src/runtime/fat16';
import { discSource, keyCodes, looksLikeDesktop, readWin95Spec, readWin9xSpec, win95DosboxConf, win95Launch, win9xDosboxConf } from '../../src/runtime/win95';
import { buildTryItRecipe, genericWin95Prepare } from '../../src/catalog/tryIt';
import { getRecipe } from '../../src/catalog/recipes';
import { runAtStartupReg } from '../../src/catalog/win95Steps';

async function smallIso(): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const text = new TextEncoder().encode('hello from the disc\r\n');
  await writeIso9660(
    {
      volumeId: 'TESTDISC',
      files: [{
        path: 'GAME/README.TXT',
        size: text.length,
        open: async function* () {
          yield text;
        },
      }],
    },
    (chunk) => {
      parts.push(chunk.slice());
    },
  );
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The same sectors as a MODE1/2352 dump: 16 bytes of header, 2048 data, 288 of EDC/ECC. */
function asRaw2352(iso: Uint8Array): Uint8Array {
  const sectors = iso.length / 2048;
  const raw = new Uint8Array(sectors * 2352).fill(0xa5);
  for (let i = 0; i < sectors; i += 1) raw.set(iso.subarray(i * 2048, (i + 1) * 2048), i * 2352 + 16);
  return raw;
}

describe('win95 key wire', () => {
  it('uses js-dos KBD codes, with Shift held for capitals and shifted punctuation', () => {
    expect(keyCodes('ENTER')).toEqual([257]);
    expect(keyCodes('ALT+K')).toEqual([342, 75]);
    expect(keyCodes('CTRL+ESC')).toEqual([341, 256]);
    expect(keyCodes(':')).toEqual([340, 59]);
    expect(keyCodes('\\')).toEqual([92]);
    expect(keyCodes('d')).toEqual([68]);
    expect(keyCodes('D')).toEqual([340, 68]);
    expect(keyCodes(',')).toEqual([44]);
  });
});

describe('win95 disc reader', () => {
  it('reads a plain ISO and a MODE1/2352 dump to the same files', async () => {
    const iso = await smallIso();
    const plain = await discSource(bytesSource(iso));
    const raw = await discSource(bytesSource(asRaw2352(iso)));
    expect(raw.size).toBe(iso.length);
    expect(await raw.read(2048 * 16, 4000)).toEqual(iso.subarray(2048 * 16, 2048 * 16 + 4000));
    const a = await listIso(plain);
    const b = await listIso(raw);
    expect(b.volumeId).toBe('TESTDISC');
    expect(b.entries.map((e) => [e.path, e.size])).toEqual(a.entries.map((e) => [e.path, e.size]));
  });

  it('refuses bytes that are no disc at all', async () => {
    await expect(discSource(bytesSource(new Uint8Array(200_000)))).rejects.toThrow(/no ISO 9660 volume/);
  });
});

describe('win95 desktop detector', () => {
  const frame = (fill: (x: number, y: number) => [number, number, number], w = 640, h = 480): ImageData => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const [r, g, b] = fill(x, y);
        const i = (y * w + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
    return { data, width: w, height: h, colorSpace: 'srgb' } as ImageData;
  };
  it('knows the teal desktop with its grey taskbar, and nothing else', () => {
    expect(looksLikeDesktop(frame((_x, y) => (y > 452 ? [192, 192, 192] : [0, 128, 128])))).toBe(true);
    expect(looksLikeDesktop(frame(() => [0, 0, 0]))).toBe(false);
    expect(looksLikeDesktop(frame((_x, y) => (y > 452 ? [192, 192, 192] : [255, 255, 255])))).toBe(false);
    expect(looksLikeDesktop(frame(() => [0, 128, 128], 640, 400))).toBe(false);
  });
});

describe('win95 launch and recipe', () => {
  it('mounts C: by drive number, the disc as the second hard disk, and boots C:', () => {
    const conf = win95DosboxConf();
    expect(conf).toContain('imgmount 2 c.img -t hdd -fs none -size 512,63,16,255');
    expect(conf).toContain('imgmount 3 d.img -t hdd -fs none');
    expect(conf.trim().endsWith('boot -l c')).toBe(true);
    expect(conf).toMatch(/\[sblaster\][^[]*irq=7/);
    const launch = win95Launch('g1');
    expect(launch).toMatchObject({ backend: 'dosboxX', pointerForward: 'relative', pointerScale: 2, pointerStepMs: 30, pointerChunkMickeys: 120, noSaves: true });
    expect((launch.disks as { files: { path: string }[] }).files.map((f) => f.path)).toEqual(['games/g1/c.img', 'games/g1/d.img']);
  });

  it('carries DK My Amazing Human Body as C4 with its CD-check patch and its prepare script', () => {
    const recipe = getRecipe('dk-my-amazing-human-body')!;
    expect(recipe.platform).toBe('Win95');
    expect(recipe.compat.level).toBe('C4');
    const spec = readWin95Spec(recipe)!;
    expect(spec.patches?.[0]).toMatchObject({ path: 'DKCODE/MAHB.EXE', offset: 0x7e92c });
    expect(spec.prepare[0]).toEqual({ op: 'desktop' });
    expect(spec.prepare.at(-1)).toEqual({ op: 'shutdown' });
    expect(spec.extraFiles?.[0]?.text).toContain('"LivingRoomPC"="D:\\\\DKCODE\\\\MAHB.EXE"');
  });

  it('writes a REGEDIT4 Run value with doubled backslashes', () => {
    expect(runAtStartupReg('D:\\GAME\\GO.EXE')).toBe(
      'REGEDIT4\n\n[HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Run]\n"LivingRoomPC"="D:\\\\GAME\\\\GO.EXE"\n',
    );
  });

  it('builds a C1 Try-it recipe that runs setup and then starts the named program from D:', () => {
    const recipe = buildTryItRecipe({
      identifier: 'PuzzleBobble2Win9X',
      meta: {
        files: [{ name: 'puzzle-bobble-2x-win.bin', size: 417155424, md5: 'abc' }],
        metadata: { title: 'Puzzle Bobble 2 (Windows/USA)' },
      } as never,
      fileName: 'puzzle-bobble-2x-win.bin',
      template: 'win95-cd',
      program: 'PB2\\PB2.EXE',
      setupFirst: true,
    });
    expect(recipe.platform).toBe('Win95');
    expect(recipe.compat.level).toBe('C1');
    expect(recipe.sources.map((s) => s.role)).toEqual(['os', 'cd']);
    const spec = readWin95Spec(recipe)!;
    expect(spec.label).toBe('');
    expect(spec.extraFiles?.[0]?.text).toContain('"D:\\\\PB2\\\\PB2.EXE"');
    expect(spec.prepare.some((s) => s.op === 'run' && s.text === 'd:\\setup.exe')).toBe(true);
    expect(genericWin95Prepare(false).some((s) => s.op === 'run' && s.text === 'd:\\setup.exe')).toBe(false);
  });
});

describe('Windows 98 (docs/adr/0040)', () => {
  it('mounts the compacted drive with 255 heads, 128 MB and a plain SB16', () => {
    const conf = win9xDosboxConf({ system: 'win98', cylinders: 54 });
    expect(conf).toContain('imgmount 2 c.img -t hdd -fs none -size 512,63,255,54');
    expect(conf).toContain('memsize=128');
    expect(conf).toContain('sbtype=sb16\n');
    expect(conf).toContain('irq=7');
  });
  it('keeps the Windows 95 conf as it was', () => {
    expect(win95DosboxConf()).toBe(win9xDosboxConf({ system: 'win95' }));
    expect(win95DosboxConf()).toContain('-size 512,63,16,255');
    expect(win95DosboxConf()).toContain('sbtype=sb16vibra');
  });
  it('refuses a Windows 98 drive without its geometry', () => {
    expect(() => win9xDosboxConf({ system: 'win98' })).toThrow(/cylinder/);
  });
  it('reads build.win98 as a Windows 98 spec', () => {
    const spec = { os: 'WinBox 98 SE.zip', osEntry: 'WinBox 98 SE/windows98.img', cd: 'x.iso', label: '', prepare: [] };
    const recipe = { build: { win98: spec } } as unknown as Parameters<typeof readWin9xSpec>[0];
    expect(readWin9xSpec(recipe)).toEqual({ system: 'win98', spec });
    expect(win95Launch('g', { system: 'win98', cylinders: 70 }).dosboxConf).toContain('512,63,255,70');
  });
});
