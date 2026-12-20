/**
 * The arithmetic of `pointerForward: 'relative'` (docs/adr/0018-win31-relative-pointer.md),
 * tested without an emulator because the whole risk of the mode is the mapping:
 * a Windows 3.1 guest consumes *mickeys*, we know where the tap was in *pixels*,
 * and the only way to keep the two together is to anchor the cursor and walk it.
 *
 * `planRelativePointer` is pure: guest size, the measured ratio, where we believe
 * the cursor is, where the tap is — out come the moves to send and the new belief.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { unzipSync } from 'fflate';
import type { Recipe } from '../../src/catalog/types';
import { __resetMemoryOpfs, __setOpfsBackend, readFile, writeFile } from '../../src/lib/opfs';
import {
  applyIniPatches,
  jsdosBuilder,
  parseJsdosBuild,
  WIN31_MOUSE_KEYS,
  dosboxConf,
} from '../../src/runtime/jsdos-builder';
import { attachPointerInput, planRelativePointer, POINTER_DEFAULTS } from '../../src/runtime/jsdos';
import type { PointerBelief } from '../../src/runtime/jsdos';

const unsynced: PointerBelief = { x: 0, y: 0, synced: false };
const at = (x: number, y: number): PointerBelief => ({ x, y, synced: true });
const PLAN = { width: 640, height: 480, scale: 1 };

/** The mickeys a plan sends, batch by batch. */
function mickeys(batches: { x: number; y: number }[][]): { x: number; y: number }[][] {
  return batches.map((batch) => [...batch]);
}

describe('planRelativePointer: the anchor', () => {
  it('homes the cursor before a tap when the position is not believed', () => {
    const step = planRelativePointer({ x: 100, y: 80 }, unsynced, PLAN);
    expect(step.batches.length).toBe(2); // anchor, then the walk
    const anchor = step.batches[0]!;
    // Every piece points up-left; the driver clamps, so the cursor ends at (0,0).
    for (const move of anchor) {
      expect(move.x).toBeLessThan(0);
      expect(move.y).toBeLessThan(0);
    }
  });

  it('overshoots the whole picture, so no rounding can leave the cursor unclamped', () => {
    const step = planRelativePointer({ x: 0, y: 0 }, unsynced, PLAN);
    const anchorX = step.batches[0]!.reduce((sum, move) => sum + move.x, 0);
    // The guest moves one pixel per mickey at scale 1, so this is guest pixels:
    // more than the picture is tall, three times over.
    expect(-anchorX).toBeGreaterThanOrEqual(640 * 3);
    expect(-anchorX).toBeGreaterThanOrEqual(480 * 3);
  });

  it('scales the anchor with the measured ratio (2 px/mickey needs half as many)', () => {
    const slow = planRelativePointer({ x: 0, y: 0 }, unsynced, { ...PLAN, scale: 2 });
    const fast = planRelativePointer({ x: 0, y: 0 }, unsynced, { ...PLAN, scale: 1 });
    const total = (plan: typeof slow): number =>
      Math.abs(plan.batches[0]!.reduce((sum, move) => sum + move.x, 0));
    expect(total(slow)).toBeLessThan(total(fast));
  });

  it('never sends a mickey delta the PS/2 packet cannot carry', () => {
    const step = planRelativePointer({ x: 639, y: 479 }, unsynced, PLAN);
    for (const batch of step.batches) {
      for (const move of batch) {
        expect(Math.abs(move.x)).toBeLessThanOrEqual(127);
        expect(Math.abs(move.y)).toBeLessThanOrEqual(127);
      }
    }
  });
});

describe('planRelativePointer: the walk', () => {
  it('sends nothing when the cursor is already believed to be there', () => {
    const step = planRelativePointer({ x: 200, y: 300 }, at(200, 300), PLAN);
    expect(step.batches).toEqual([]);
    expect(step.belief).toEqual(at(200, 300));
  });

  it('moves by the difference from the believed position, in one batch', () => {
    const step = planRelativePointer({ x: 210, y: 290 }, at(200, 300), PLAN);
    expect(mickeys(step.batches)).toEqual([[{ x: 10, y: -10 }]]);
    expect(step.belief).toEqual(at(210, 290));
  });

  it('sums to the wanted guest-pixel delta for any ratio', () => {
    for (const scale of [1, 0.5, 1.31, 2]) {
      const step = planRelativePointer({ x: 517, y: 133 }, at(0, 0), { ...PLAN, scale });
      const mx = step.batches.flat().reduce((sum, move) => sum + move.x, 0);
      const my = step.batches.flat().reduce((sum, move) => sum + move.y, 0);
      expect(Math.abs(mx * scale - 517)).toBeLessThanOrEqual(Math.max(1, scale));
      expect(Math.abs(my * scale - 133)).toBeLessThanOrEqual(Math.max(1, scale));
    }
  });

  it('keeps a separate vertical ratio, because a PS/2 callback doubles y', () => {
    const step = planRelativePointer({ x: 100, y: 100 }, at(0, 0), { ...PLAN, scale: 1, scaleY: 0.5 });
    const moves = step.batches.flat();
    expect(moves.reduce((s, m) => s + m.x, 0)).toBe(100);
    expect(moves.reduce((s, m) => s + m.y, 0)).toBe(200);
  });

  it('clamps a tap outside the picture to its edge', () => {
    const step = planRelativePointer({ x: 5000, y: -500 }, at(0, 0), PLAN);
    expect(step.belief.x).toBe(640);
    expect(step.belief.y).toBe(0);
  });

  it('walks a long way in pieces that add up, and reports the exact belief', () => {
    const step = planRelativePointer({ x: 600, y: 0 }, at(0, 0), { ...PLAN, chunkMickeys: 120 });
    const moves = step.batches.flat();
    expect(moves.length).toBe(5); // 600 / 120
    expect(moves.reduce((sum, move) => sum + move.x, 0)).toBe(600);
    expect(step.belief.x).toBe(600);
  });

  it('is the pair the forwarder chains: anchor → (0,0) → tap is the tap', () => {
    const step = planRelativePointer({ x: 320, y: 240 }, unsynced, PLAN);
    // Two batches: the anchor leaves the cursor at (0,0), the walk is the tap.
    expect(step.batches.length).toBe(2);
    expect(step.batches[1]!.reduce((s, m) => s + m.x, 0)).toBe(320);
    expect(step.batches[1]!.reduce((s, m) => s + m.y, 0)).toBe(240);
    expect(step.belief).toEqual(at(320, 240));
  });

  it('reports an unsynced belief as needing the anchor again', () => {
    const step = planRelativePointer({ x: 10, y: 10 }, { x: 5, y: 5, synced: false }, PLAN);
    expect(step.belief.synced).toBe(true);
    expect(step.batches.length).toBe(2);
  });
});

describe('the WIN.INI mouse keys of ADR 0018', () => {
  it('adds the three keys to [windows] when the file has none of them', () => {
    const stock = '[windows]\r\nspooler=yes\r\nCursorBlinkRate=530\r\n\r\n[Desktop]\r\nPattern=(None)\r\n';
    const patched = applyIniPatches(stock, WIN31_MOUSE_KEYS);
    expect(patched).toContain('MouseSpeed=0');
    expect(patched).toContain('MouseThreshold1=0');
    expect(patched).toContain('MouseThreshold2=0');
    // Still inside [windows]: before the next section header, and CRLF kept.
    expect(patched.indexOf('MouseSpeed=0')).toBeLessThan(patched.indexOf('[Desktop]'));
    expect(patched).toContain('CursorBlinkRate=530\r\n');
    expect(patched).toContain('Pattern=(None)');
  });

  it('rewrites the keys in place when the file already carries them', () => {
    const text = '[windows]\r\nMouseSpeed=2\r\nMouseThreshold1=4\r\nMouseThreshold2=8\r\n';
    const patched = applyIniPatches(text, WIN31_MOUSE_KEYS);
    expect(patched).toContain('MouseSpeed=0');
    expect(patched).toContain('MouseThreshold1=0');
    expect(patched).toContain('MouseThreshold2=0');
    expect(patched.match(/MouseSpeed/g)?.length).toBe(1);
  });

  it('creates the section when the file has none', () => {
    const patched = applyIniPatches('[Desktop]\nGridGranularity=0\n', WIN31_MOUSE_KEYS);
    expect(patched).toContain('[windows]');
    expect(patched.indexOf('MouseSpeed=0')).toBeGreaterThan(patched.indexOf('[windows]'));
  });

  it('leaves a key with no section alone, which is what ADR 0014 relies on', () => {
    expect(applyIniPatches('[boot]\nshell=progman.exe\n', [{ key: 'PagingFile', value: 'r:\\x' }]))
      .toBe('[boot]\nshell=progman.exe\n');
  });
});

describe('the measured numbers behind the defaults (ADR 0018)', () => {
  it('a tap at (320,240) on a 640x480 guest is 160,120 mickeys at the measured ratio', () => {
    const step = planRelativePointer({ x: 320, y: 240 }, at(0, 0), { ...PLAN, scale: POINTER_DEFAULTS.scale });
    expect(step.batches.flat().reduce((s, m) => s + m.x, 0)).toBe(160);
    expect(step.batches.flat().reduce((s, m) => s + m.y, 0)).toBe(120);
  });

  it('the anchor clears the whole picture at that ratio, with the plan\'s margin', () => {
    const step = planRelativePointer({ x: 0, y: 0 }, unsynced, { ...PLAN, scale: POINTER_DEFAULTS.scale });
    const anchorX = -step.batches[0]!.reduce((s, m) => s + m.x, 0);
    // 640 guest px at 2 px/mickey is 320 mickeys; the factor of three is the margin
    // that makes the clamp certain, and the measurement says the cursor really does
    // sit at (0,0) after it (spikes/win31-pointer/measure.mjs, `anchor`).
    expect(anchorX).toBeGreaterThanOrEqual(320 * 3);
  });

  it('splits 1000 mickeys, because one packet of that size measured 0.46 px/mickey', () => {
    const step = planRelativePointer({ x: 2000, y: 0 }, at(0, 0), { ...PLAN, scale: POINTER_DEFAULTS.scale });
    const moves = step.batches.flat();
    expect(moves.length).toBeGreaterThan(1);
    for (const move of moves) expect(Math.abs(move.x)).toBeLessThanOrEqual(127);
    expect(moves.reduce((s, m) => s + m.x, 0)).toBe(320); // clamped to the picture's edge
  });

  it('leaves a pause between the anchor and the walk, which is what the flush is for', () => {
    // Measured: the same walk with no pause landed 246 px from the aim.
    expect(POINTER_DEFAULTS.flushMs).toBeGreaterThanOrEqual(100);
    expect(POINTER_DEFAULTS.chunkMickeys).toBeLessThanOrEqual(127);
  });
});

describe('the launch keys of ADR 0018', () => {
  const base = { mounts: [{ drive: 'C', source: 'x.zip' }] };

  it('accepts the relative mode and carries its numbers', () => {
    const spec = parseJsdosBuild({
      ...base,
      backend: 'dosboxX',
      pointerForward: 'relative',
      pointerScale: 1.05,
      pointerScaleY: 2,
      pointerFlushMs: 140,
    });
    expect(spec.pointerForward).toBe('relative');
    expect(spec.pointerScale).toBe(1.05);
    expect(spec.pointerScaleY).toBe(2);
    expect(spec.pointerFlushMs).toBe(140);
  });

  it('carries the first-tap replay key (ADR 0023), capped at a minute, and refuses junk', () => {
    expect(parseJsdosBuild({ ...base, pointerForward: 'relative', pointerFirstTapRetryMs: 16_000 }).pointerFirstTapRetryMs)
      .toBe(16_000);
    expect(parseJsdosBuild({ ...base, pointerForward: 'relative', pointerFirstTapRetryMs: 600_000 }).pointerFirstTapRetryMs)
      .toBe(60_000);
    expect(parseJsdosBuild({ ...base }).pointerFirstTapRetryMs).toBeUndefined();
    expect(() => parseJsdosBuild({ ...base, pointerFirstTapRetryMs: 0 })).toThrow(/pointerFirstTapRetryMs/);
  });

  it('still refuses an unknown forwarding mode', () => {
    expect(() => parseJsdosBuild({ ...base, pointerForward: 'telepathy' }))
      .toThrow(/unknown jsdos pointerForward/);
  });

  it('carries the chunk key, and never above what a PS/2 packet carries', () => {
    const spec = parseJsdosBuild({ ...base, pointerForward: 'relative', pointerChunkMickeys: 500 });
    expect(spec.pointerChunkMickeys).toBe(127);
  });

  it('refuses a ratio or a flush that is not a positive number', () => {
    expect(() => parseJsdosBuild({ ...base, pointerScale: 0 })).toThrow(/pointerScale/);
    expect(() => parseJsdosBuild({ ...base, pointerScaleY: -1 })).toThrow(/pointerScaleY/);
    expect(() => parseJsdosBuild({ ...base, pointerFlushMs: 'soon' })).toThrow(/pointerFlushMs/);
  });

  it('does not turn on pointer lock or autolock for the relative mode', () => {
    const spec = parseJsdosBuild({ ...base, backend: 'dosboxX', pointerForward: 'relative' });
    expect(dosboxConf(spec)).toContain('autolock=false');
  });

  it('leaves the captured mode exactly as ADR 0014 left it', () => {
    const spec = parseJsdosBuild({ ...base, pointerForward: 'captured' });
    expect(dosboxConf(spec)).toContain('autolock=true');
  });
});

describe('the WIN.INI bake inside a real bundle (ADR 0018)', () => {
  beforeAll(() => {
    __setOpfsBackend('memory');
  });

  // fflate's `zipSync` will not take a Uint8Array from this environment's realm, so
  // the fixture archive is written by hand like `jsdos-builder.test.ts` does it — the
  // builder reads a stored (method 0) entry happily, and that is all a fixture needs.
  const CRC_TABLE = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  function crc32(bytes: Uint8Array): number {
    let c = -1;
    for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ -1) >>> 0;
  }

  /** A stored zip with exactly these entries, in order: hand-written, like the reader. */
  function plainZip(files: readonly (readonly [name: string, text: string])[]): Uint8Array {
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const [name, text] of files) {
      const nameBytes = new TextEncoder().encode(name);
      const body = new TextEncoder().encode(text);
      const crc = crc32(body);
      const local = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, body.length, true);
      lv.setUint32(22, body.length, true);
      lv.setUint16(26, nameBytes.length, true);
      local.set(nameBytes, 30);
      parts.push(local, body);
      const mid = new Uint8Array(46 + nameBytes.length);
      const mv = new DataView(mid.buffer);
      mv.setUint32(0, 0x02014b50, true);
      mv.setUint16(4, 20, true);
      mv.setUint16(6, 20, true);
      mv.setUint32(16, crc, true);
      mv.setUint32(20, body.length, true);
      mv.setUint32(24, body.length, true);
      mv.setUint16(28, nameBytes.length, true);
      mv.setUint32(42, offset, true);
      mid.set(nameBytes, 46);
      central.push(mid);
      offset += local.length + body.length;
    }
    const centralBytes = new Uint8Array(central.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of central) {
      centralBytes.set(c, at);
      at += c.length;
    }
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, central.length, true);
    ev.setUint16(10, central.length, true);
    ev.setUint32(12, centralBytes.length, true);
    ev.setUint32(16, offset, true);
    return new Uint8Array([...parts, centralBytes, eocd].reduce<Uint8Array>((acc, p) => {
      const joined = new Uint8Array(acc.length + p.length);
      joined.set(acc);
      joined.set(p, acc.length);
      return joined;
    }, new Uint8Array(0)));
  }

  /** The stock Windows 3.1 image: the INI files live in `iniback/`, restored at boot. */
  function osZip(winIni: string): Uint8Array {
    return plainZip([
      ['iniback/WIN.INI', winIni],
      ['iniback/SYSTEM.INI', '[boot]\r\nshell=progman.exe\r\n[386Enh]\r\nPagingFile=D:\\WIN386.SWP\r\n'],
      ['windows/progman.exe', 'not really an exe'],
      ['runapp.bat', '@echo off\r\n'],
    ]);
  }

  function recipe(build: Record<string, unknown>, size: number): Recipe {
    return {
      id: 'win31-unit',
      title: 'Win 3.1 unit',
      edition: 'unit',
      year: 1993,
      platform: 'Win3.1',
      runtime: 'jsdos',
      sources: [{ name: 'win31.zip', size, role: 'os' }],
      build,
      compat: { level: 'C1', saves: 'unknown', summary: 'unit' },
    };
  }

  async function entriesOf(gameId: string): Promise<Record<string, Uint8Array>> {
    const file = await readFile(`games/${gameId}/bundle/game.jsdos`);
    return unzipSync(new Uint8Array(await file.arrayBuffer()));
  }

  function textOf(entries: Record<string, Uint8Array>, suffix: string): string {
    const key = Object.keys(entries).find((name) => name.toLowerCase().endsWith(suffix));
    if (key === undefined) throw new Error(`no ${suffix} in the bundle (${Object.keys(entries).join(', ')})`);
    return new TextDecoder().decode(entries[key]!);
  }

  async function stageAndBuild(build: Record<string, unknown>): Promise<Record<string, Uint8Array>> {
    __resetMemoryOpfs();
    const zip = osZip(STOCK);
    await writeFile('games/win31-unit/src/win31.zip', new Blob([zip as unknown as ArrayBuffer], { type: 'application/zip' }));
    // The paging-file patch is what the real Win 3.1 recipes carry; it also keeps the
    // builder's "one mount, no layout at all → go look for a CD inside" probe away.
    const spec: Record<string, unknown> = {
      mounts: [{ drive: 'C', source: 'win31.zip' }],
      backend: 'dosboxX',
      patches: [{ path: 'c/INIBACK/SYSTEM.INI', set: [{ key: 'PagingFile', value: 'R:\\WIN386.SWP' }] }],
      ...build,
    };
    if (Array.isArray(spec.patches) && spec.patches.length === 0) delete spec.patches;
    await jsdosBuilder.build('win31-unit', recipe(spec, zip.length));
    return entriesOf('win31-unit');
  }

  const STOCK = '[windows]\r\nspooler=yes\r\nCoolSwitch=1\r\n\r\n[Desktop]\r\nPattern=(None)\r\n';

  it('writes the mouse keys into the WIN.INI of a relative-forwarding bundle', async () => {
    const entries = await stageAndBuild({ pointerForward: 'relative' });
    const text = textOf(entries, 'iniback/win.ini');
    expect(text).toContain('MouseSpeed=0');
    expect(text).toContain('MouseThreshold1=0');
    expect(text).toContain('MouseThreshold2=0');
    // Inside [windows], not dumped after [Desktop], and the file's own lines untouched.
    expect(text.indexOf('MouseSpeed=0')).toBeLessThan(text.indexOf('[Desktop]'));
    expect(text).toContain('spooler=yes');
    expect(text).toContain('CoolSwitch=1');
  });

  it('still applies the recipe\'s own patch of another INI in the same bundle', async () => {
    const entries = await stageAndBuild({
      pointerForward: 'relative',
    });
    expect(textOf(entries, 'iniback/system.ini')).toContain('PagingFile=R:\\WIN386.SWP');
    expect(textOf(entries, 'iniback/win.ini')).toContain('MouseSpeed=0');
  });

  it('leaves WIN.INI alone for a bundle that does not point with mickeys', async () => {
    expect(textOf(await stageAndBuild({ patches: [] }), 'iniback/win.ini')).toBe(STOCK);
  });

  it('opts out with win31MouseNoAccel: false', async () => {
    const entries = await stageAndBuild({ pointerForward: 'relative', win31MouseNoAccel: false });
    expect(textOf(entries, 'iniback/win.ini')).toBe(STOCK);
  });

  it('carries the launch keys a relative bundle needs', async () => {
    __resetMemoryOpfs();
    const zip = osZip(STOCK);
    await writeFile('games/win31-unit/src/win31.zip', new Blob([zip as unknown as ArrayBuffer], { type: 'application/zip' }));
    const built = await jsdosBuilder.build(
      'win31-unit',
      recipe({ mounts: [{ drive: 'C', source: 'win31.zip' }], backend: 'dosboxX', pointerForward: 'relative', pointerScale: 1.95 }, zip.length),
    );
    expect(built.launch['pointerForward']).toBe('relative');
    expect(built.launch['pointerScale']).toBe(1.95);
    expect(built.launch['mouseCapture']).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// the forwarder itself: what one tap actually sends
// ---------------------------------------------------------------------------

/**
 * A host element that records its listeners instead of getting a real canvas: the
 * forwarder ignores untrusted events and jsdom cannot forge `isTrusted`, so the
 * test calls the handler the forwarder registered. The canvas' box is the picture,
 * which is the one thing `pointOf` reads.
 */
function fakeHost(box: { left: number; top: number; width: number; height: number }) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const on = (type: string, fn: (event: unknown) => void): void => {
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  };
  const host = {
    canvas: { getBoundingClientRect: () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top }) },
    addEventListener: (type: string, fn: (event: unknown) => void) => on(type, fn),
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    querySelector: () => host.canvas,
    fire(type: string, event: Record<string, unknown>): void {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return host;
}

/** A pointer event as the forwarder sees it: trusted, with the two fields it reads. */
function tap(clientX: number, clientY: number, pointerId = 1): Record<string, unknown> {
  return { isTrusted: true, clientX, clientY, pointerId, stopPropagation: () => undefined };
}

function fakeCi(width = 640, height = 480) {
  const sent: { kind: string; x?: number; y?: number; button?: number; pressed?: boolean }[] = [];
  return {
    sent,
    width: () => width,
    height: () => height,
    pause: () => undefined,
    resume: () => undefined,
    exit: async () => undefined,
    screenshot: async () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 } as unknown as ImageData),
    events: () => ({}),
    sendMouseMotion: (x: number, y: number) => sent.push({ kind: 'absolute', x, y }),
    sendMouseRelativeMotion: (x: number, y: number) => sent.push({ kind: 'relative', x, y }),
    sendMouseButton: (button: number, pressed: boolean) => sent.push({ kind: 'button', button, pressed }),
  };
}

/** Let the queued walks run: every `setTimeout` the forwarder awaits, in order. */
async function settle(ms = 1200): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

describe('attachPointerInput in relative mode', () => {
  beforeAll(() => {
    // jsdom has no `pointerLockElement` at all; the forwarder bails out unless it is
    // exactly `null`, which is what an unlocked browser reports. Say that explicitly.
    Object.defineProperty(document, 'pointerLockElement', { value: null, configurable: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('anchors, walks, then presses — in that order', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    host.fire('pointerdown', tap(320, 240));
    await settle();

    // Everything the guest was handed, in the order the forwarder queued it.
    const moves = ci.sent.filter((s) => s.kind === 'relative');
    const buttons = ci.sent.filter((s) => s.kind === 'button');
    // 1. the button is last: the guest has had a poll to move the cursor in.
    expect(ci.sent.indexOf(buttons[0]!)).toBeGreaterThan(ci.sent.indexOf(moves[moves.length - 1]!));
    expect(buttons).toEqual([{ kind: 'button', button: 0, pressed: true }]);
    // 2. the anchor leads, and every piece of it points up-left.
    let anchorEnd = 0;
    while (anchorEnd < moves.length && (moves[anchorEnd]!.x ?? 0) < 0) anchorEnd += 1;
    expect(anchorEnd).toBeGreaterThan(0);
    expect(moves.slice(0, anchorEnd).every((m) => (m.x ?? 0) < 0 && (m.y ?? 0) < 0)).toBe(true);
    // 3. the walk after it is the tap: (320,240) guest px at 2 px/mickey.
    const walk = moves.slice(anchorEnd).reduce((acc, m) => ({ x: acc.x + (m.x ?? 0), y: acc.y + (m.y ?? 0) }), { x: 0, y: 0 });
    expect(walk).toEqual({ x: 160, y: 120 });
    // 4. no piece is bigger than a PS/2 packet.
    for (const move of moves) {
      expect(Math.abs(move.x ?? 0)).toBeLessThanOrEqual(POINTER_DEFAULTS.chunkMickeys);
      expect(Math.abs(move.y ?? 0)).toBeLessThanOrEqual(POINTER_DEFAULTS.chunkMickeys);
    }
  });

  it('paces the anchor as well as the walk when stepMs is set (Windows 95 drops back-to-back bursts)', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative', stepMs: 30 });
    host.fire('pointerdown', tap(600, 240));
    // One step in: only the first anchor packet may have gone out.
    await vi.advanceTimersByTimeAsync(1);
    expect(ci.sent.filter((s) => s.kind === 'relative')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30);
    expect(ci.sent.filter((s) => s.kind === 'relative')).toHaveLength(2);
    await settle(5000);
    const moves = ci.sent.filter((s) => s.kind === 'relative');
    let anchorEnd = 0;
    while (anchorEnd < moves.length && (moves[anchorEnd]!.x ?? 0) < 0) anchorEnd += 1;
    expect(anchorEnd).toBeGreaterThan(2);
    const walk = moves.slice(anchorEnd).reduce((acc, m) => ({ x: acc.x + (m.x ?? 0), y: acc.y + (m.y ?? 0) }), { x: 0, y: 0 });
    expect(walk).toEqual({ x: 300, y: 120 });
    expect(ci.sent.filter((s) => s.kind === 'button')).toEqual([{ kind: 'button', button: 0, pressed: true }]);
  });

  it('sends a move from the believed position, without a fresh anchor', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    host.fire('pointerdown', tap(100, 100));
    await settle();
    ci.sent.length = 0;

    host.fire('pointermove', tap(120, 100));
    await settle();
    const moved = ci.sent.filter((s) => s.kind === 'relative');
    // 20 guest px east at 2 px/mickey = 10 mickeys, and nothing south.
    expect(moved.reduce((n, s) => n + (s.x ?? 0), 0)).toBe(10);
    expect(moved.reduce((n, s) => n + (s.y ?? 0), 0)).toBe(0);
  });

  it('re-anchors after a blur, because the belief died with the focus', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    host.fire('pointerdown', tap(100, 100));
    await settle();
    window.dispatchEvent(new Event('blur'));
    ci.sent.length = 0;

    host.fire('pointerdown', tap(100, 100));
    await settle();
    const moves = ci.sent.filter((s) => s.kind === 'relative');
    expect(moves.length).toBeGreaterThan(1); // an anchor is many pieces; a delta is one or two
    let anchorEnd = 0;
    while (anchorEnd < moves.length && (moves[anchorEnd]!.x ?? 0) < 0) anchorEnd += 1;
    expect(anchorEnd).toBeGreaterThan(1);
  });

  it('pairs the button: pointerup releases what pointerdown pressed', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    host.fire('pointerdown', tap(90, 90));
    await settle();
    host.fire('pointerup', tap(90, 90));
    await settle();
    expect(ci.sent.filter((s) => s.kind === 'button').map((s) => s.pressed)).toEqual([true, false]);
  });

  it('releases a pointer that vanished mid-press', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    host.fire('pointerdown', tap(90, 90));
    await settle();
    host.fire('pointercancel', tap(90, 90));
    await settle();
    expect(ci.sent.filter((s) => s.kind === 'button').map((s) => s.pressed)).toEqual([true, false]);
  });

  it('leaves the absolute path exactly as ADR 0014 measured it', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'absolute' });
    host.fire('pointerdown', tap(160, 120));
    await settle();
    expect(ci.sent.filter((s) => s.kind === 'relative')).toEqual([]);
    expect(ci.sent[0]).toEqual({ kind: 'absolute', x: 0.25, y: 0.25 });
    expect(ci.sent[1]).toEqual({ kind: 'button', button: 0, pressed: true });
  });

  it('repeats the press position on a tap — three motions, the shape ADR 0019 measured (ADR 0020)', async () => {
    // `mouse_emulation=integration` saw one motion move the picture in 9 of 22
    // tries and three in 19 of 21 (0019's abs-mpi/mpi3 pair), so a tap writes
    // the press point before the press, after the press, and before the release
    // — and nothing relative, which is the mode that must stay untouched.
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'absolute' });
    host.fire('pointerdown', tap(160, 120));
    host.fire('pointerup', tap(160, 120));
    await settle();
    const press = { kind: 'absolute', x: 0.25, y: 0.25 } as const;
    expect(ci.sent).toEqual([
      press,
      { kind: 'button', button: 0, pressed: true },
      press,
      press,
      { kind: 'button', button: 0, pressed: false },
    ]);
  });

  it('still sends a lone motion for a plain move — only taps get the burst', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'absolute' });
    host.fire('pointermove', tap(320, 240));
    await settle();
    expect(ci.sent).toEqual([{ kind: 'absolute', x: 0.5, y: 0.5 }]);
  });

  it('stops everything when the game is detached', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    const detach = attachPointerInput(host as unknown as HTMLElement, ci as never, { mode: 'relative' });
    detach();
    host.fire('pointerdown', tap(320, 240));
    await settle();
    expect(ci.sent).toEqual([]);
  });
});
