/**
 * The install-time guest-script runner (src/runtime/win95.ts, docs/adr/0033): the exact
 * call sequence `runPrepareSteps` drives into a GuestDriver — including its auto-settle
 * rule and the `shutdown` key wire — the `onStep` callback, the `keyCodes` key wire, the
 * `looksLikeDesktop` detector, and `guestDriver`'s patience rules (settle, type, waitFor)
 * against a fake command interface. Fake timers throughout: the runner's pauses (1.2 s,
 * 1.5 s, 300 ms per key, 4 s …) and settle's polling must not cost real seconds.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  guestDriver,
  keyCodes,
  looksLikeDesktop,
  runPrepareSteps,
  type GuestDriver,
} from '../../src/runtime/win95';
import type { Win95PrepareStep } from '../../src/catalog/win95Steps';
import type { CommandInterfaceLike } from '../../src/runtime/jsdos';

type SettleOptions = { minMs?: number; quietMs?: number; maxMs?: number };

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** A synthetic ImageData filled per pixel (same shape tests/unit/win95.test.ts uses). */
function paintedFrame(fill: (x: number, y: number) => [number, number, number], w = 640, h = 480): ImageData {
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
}

/** A small flat frame; `r` varies so consecutive frames have different fingerprints. */
function solidFrame(r: number, w = 32, h = 24): ImageData {
  return paintedFrame(() => [r, 0, 0], w, h);
}

/** Windows 95's desktop: teal field, grey taskbar under y=452. */
function desktopFrame(teal: [number, number, number] = [0, 128, 128]): ImageData {
  return paintedFrame((_x, y) => (y > 452 ? [192, 192, 192] : teal));
}

interface FakeDriver {
  driver: GuestDriver;
  /** One entry per driver call plus one `step(i)` per onStep, in order. */
  trace: string[];
  /** The options object of every settle() call, in order (undefined = the bare auto-settle). */
  settleCalls: (SettleOptions | undefined)[];
  /** The test function of every waitFor() call, in order. */
  waitForTests: ((image: ImageData) => boolean)[];
}

/** A GuestDriver that records everything; waitFor answers `waitForResult`. */
function makeDriver(waitForResult = true): FakeDriver {
  const trace: string[] = [];
  const settleCalls: (SettleOptions | undefined)[] = [];
  const waitForTests: ((image: ImageData) => boolean)[] = [];
  const driver: GuestDriver = {
    async key(spec) {
      trace.push(`key(${spec})`);
    },
    async type(text) {
      trace.push(`type(${text})`);
    },
    async click(x, y, double) {
      trace.push(`click(${x},${y}${double ? ',double' : ''})`);
    },
    async settle(o) {
      settleCalls.push(o);
      trace.push(o === undefined ? 'settle(auto)' : 'settle(explicit)');
    },
    async waitFor(test, timeoutMs) {
      waitForTests.push(test);
      trace.push(`waitFor(${timeoutMs})`);
      return waitForResult;
    },
  };
  return { driver, trace, settleCalls, waitForTests };
}

/**
 * Runs a promise to completion under vitest fake timers: the runner's and the driver's
 * `pause()`s are setTimeouts, so time only moves when this loop advances it.
 */
async function runWithFakeTimers<T>(promise: Promise<T>): Promise<T> {
  let finished = false;
  void promise.then(
    () => { finished = true; },
    () => { finished = true; },
  );
  let ticks = 0;
  while (!finished) {
    await vi.advanceTimersByTimeAsync(100);
    ticks += 1;
    if (ticks > 4000) throw new Error('the promise never finished under fake timers');
  }
  return promise;
}

function fakeCi(overrides: Partial<CommandInterfaceLike> = {}): {
  ci: CommandInterfaceLike;
  keys: { code: number; pressed: boolean }[];
} {
  const keys: { code: number; pressed: boolean }[] = [];
  const base: CommandInterfaceLike = {
    pause: () => undefined,
    resume: () => undefined,
    exit: async () => undefined,
    screenshot: async () => solidFrame(0),
    width: () => 640,
    height: () => 480,
    sendKeyEvent: (code, pressed) => { keys.push({ code, pressed }); },
    events: () => ({}),
  };
  return { ci: Object.assign(base, overrides), keys };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 1 + 2: runPrepareSteps' exact call sequence, the auto-settle rule, onStep
// ---------------------------------------------------------------------------

describe('runPrepareSteps: the script walk', () => {
  it('drives the exact call sequence the timing rules dictate, and reports every index', async () => {
    const steps: Win95PrepareStep[] = [
      { op: 'desktop' },
      { op: 'run', text: 'regedit /s test.reg' },
      { op: 'keys', keys: ['a', 'b'] },
      { op: 'keys', keys: ['c'] },
      { op: 'settle', minMs: 100, quietMs: 200, maxMs: 300 },
      { op: 'keys', keys: ['d'] },
      { op: 'wait', ms: 50 },
      { op: 'click', x: 12, y: 34, double: true },
      { op: 'shutdown' },
    ];
    const fake = makeDriver();
    const stepIndices: number[] = [];
    await runWithFakeTimers(
      runPrepareSteps(fake.driver, steps, (i) => {
        stepIndices.push(i);
        fake.trace.push(`step(${i})`);
      }),
    );

    // onStep fires for every index, in order, before that step's driver calls.
    expect(stepIndices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(fake.trace).toEqual([
      // desktop: wait for the desktop, then settle with its fixed options.
      'step(0)', 'waitFor(240000)', 'settle(explicit)',
      // run: CTRL+ESC, r, the text, ENTER — then a longer settle (4 s minimum, 4 s quiet): windows open slowly.
      'step(1)', 'key(CTRL+ESC)', 'key(r)', 'type(regedit /s test.reg)', 'key(ENTER)', 'settle(explicit)',
      // keys a, b — next is keys, so a bare auto-settle.
      'step(2)', 'key(a)', 'key(b)', 'settle(auto)',
      // keys c — next is settle, so NO auto-settle; the settle step itself follows.
      'step(3)', 'key(c)',
      'step(4)', 'settle(explicit)',
      // keys d — next is wait, so no auto-settle.
      'step(5)', 'key(d)',
      // wait: the driver is not touched at all.
      'step(6)',
      // click — next is shutdown (not settle/wait), so a bare auto-settle.
      'step(7)', 'click(12,34,double)', 'settle(auto)',
      // shutdown: CTRL+ESC, u, ENTER, then the "Windows is down" wait.
      'step(8)', 'key(CTRL+ESC)', 'key(u)', 'key(ENTER)', 'waitFor(90000)',
    ]);

    // Five settles: desktop's, run's longer settle, two bare auto-settles, and the settle step's own.
    expect(fake.settleCalls).toHaveLength(5);
    expect(fake.settleCalls.filter((o) => o === undefined)).toHaveLength(2);
    expect(fake.settleCalls[0]).toEqual({ minMs: 1000, quietMs: 3000, maxMs: 30_000 });
    // The settle step hands its whole step object to driver.settle.
    expect(fake.settleCalls[3]).toBe(steps[4]);

    // The desktop step waits for looksLikeDesktop itself.
    expect(fake.waitForTests).toHaveLength(2);
    expect(fake.waitForTests[0]).toBe(looksLikeDesktop);

    // The shutdown wait: not the desktop, and no taller than 400 px.
    const shutdownPredicate = fake.waitForTests[1];
    expect(shutdownPredicate(desktopFrame())).toBe(false); // still drawing Windows
    expect(shutdownPredicate(paintedFrame(() => [0, 0, 0], 640, 300))).toBe(true); // down, small
    expect(shutdownPredicate(paintedFrame(() => [0, 0, 0], 640, 500))).toBe(false); // not a desktop but too tall
  });

  it('throws when the desktop never arrives', async () => {
    const fake = makeDriver(false);
    await expect(runPrepareSteps(fake.driver, [{ op: 'desktop' }])).rejects.toThrow(
      'Windows did not reach its desktop',
    );
    // And it throws before touching the driver any further.
    expect(fake.trace).toEqual(['waitFor(240000)']);
  });
});

// ---------------------------------------------------------------------------
// 3: keyCodes
// ---------------------------------------------------------------------------

describe('keyCodes: the js-dos key wire', () => {
  it('parses chords, holding the modifiers in order', () => {
    expect(keyCodes('ALT+F4')).toEqual([342, 293]);
    expect(keyCodes('CTRL+ALT+DEL')).toEqual([341, 342, 261]);
    expect(keyCodes('ALT+DOWN')).toEqual([342, 264]); // a named key as the chord's base
    expect(keyCodes('ALT+K')).toEqual([342, 75]); // a plain letter as the chord's base
  });

  it('parses named keys to their js-dos codes', () => {
    expect(keyCodes('DEL')).toEqual([261]);
    expect(keyCodes('TAB')).toEqual([258]);
    expect(keyCodes('ENTER')).toEqual([257]);
    expect(keyCodes('ESC')).toEqual([256]);
    expect(keyCodes('F4')).toEqual([293]);
  });

  it('sends lowercase letters bare and capitals with Shift held', () => {
    expect(keyCodes('n')).toEqual([78]); // the N key's code, no Shift
    expect(keyCodes('N')).toEqual([340, 78]);
    expect(keyCodes('d')).toEqual([68]);
    expect(keyCodes('D')).toEqual([340, 68]);
  });

  it('sends shifted punctuation with Shift held and the unshifted key code', () => {
    expect(keyCodes(':')).toEqual([340, 59]);
    expect(keyCodes('"')).toEqual([340, 39]);
    expect(keyCodes('!')).toEqual([340, 49]);
    expect(keyCodes('.')).toEqual([46]); // unshifted punctuation: no Shift
    expect(keyCodes(',')).toEqual([44]);
    expect(keyCodes('\\')).toEqual([92]);
    expect(keyCodes(' ')).toEqual([32]);
  });
});

// ---------------------------------------------------------------------------
// 4: looksLikeDesktop
// ---------------------------------------------------------------------------

describe('looksLikeDesktop', () => {
  it('knows the teal desktop with its grey taskbar, in either teal', () => {
    expect(looksLikeDesktop(desktopFrame([0, 128, 128]))).toBe(true);
    expect(looksLikeDesktop(desktopFrame([85, 170, 170]))).toBe(true);
  });

  it('rejects anything too small, and screens that are not the desktop', () => {
    // 640x400: below the 440 px floor, even with taskbar and teal field.
    expect(looksLikeDesktop(paintedFrame((_x, y) => (y > 372 ? [192, 192, 192] : [0, 128, 128]), 640, 400))).toBe(false);
    // Too narrow (below the 600 px floor), teal and taskbar notwithstanding.
    expect(looksLikeDesktop(paintedFrame((_x, y) => (y > 452 ? [192, 192, 192] : [0, 128, 128]), 500, 480))).toBe(false);
    // A blue setup screen.
    expect(looksLikeDesktop(paintedFrame(() => [0, 0, 255]))).toBe(false);
    // A white desktop with a grey taskbar (no teal field).
    expect(looksLikeDesktop(paintedFrame((_x, y) => (y > 452 ? [192, 192, 192] : [255, 255, 255])))).toBe(false);
    // A black screen.
    expect(looksLikeDesktop(paintedFrame(() => [0, 0, 0]))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5: guestDriver against a fake command interface
// ---------------------------------------------------------------------------

describe('guestDriver: settle', () => {
  it('resolves once the picture changed and then held still for quietMs', async () => {
    // Frame 0 is one picture, every later call the next: the picture changes once,
    // then holds. settle must notice the change, then wait out quietMs of stillness.
    const frames = [solidFrame(10), solidFrame(200)];
    let shotCount = 0;
    const shotTimes: number[] = [];
    const { ci } = fakeCi({
      screenshot: async () => {
        shotTimes.push(Date.now());
        return frames[Math.min(shotCount++, frames.length - 1)];
      },
    });
    const driver = guestDriver(ci);
    const started = Date.now();
    await runWithFakeTimers(driver.settle({ minMs: 200, quietMs: 1000, maxMs: 30_000 }));

    // Under fake timers: first shot at +200 (minMs honoured), the change at +700,
    // then two 500 ms polls; the stillness check passes at +1700 — long before maxMs.
    expect(shotTimes).toHaveLength(4);
    expect(shotTimes[0] - started).toBe(200);
    expect(shotTimes[shotTimes.length - 1] - started).toBe(1700);
    expect(shotTimes[shotTimes.length - 1] - started).toBeLessThan(30_000);
  });

  it('gives up at maxMs when the picture never holds still', async () => {
    let shotCount = 0;
    const { ci } = fakeCi({
      // Every screenshot is a different frame: the picture never quiets down.
      screenshot: async () => solidFrame((shotCount += 1)),
    });
    const driver = guestDriver(ci);
    const started = Date.now();
    await runWithFakeTimers(driver.settle({ minMs: 0, quietMs: 500, maxMs: 3000 }));

    // It ran the whole maxMs (a quiet return would have happened near quietMs,
    // ~1000 ms in, with a still picture) and resolved anyway.
    expect(Date.now() - started).toBeGreaterThanOrEqual(3000);
    expect(shotCount).toBeGreaterThanOrEqual(2);
  });

  it('does not count a stretch with no pictures as quiet: it waits to maxMs', async () => {
    // shot() turns a throwing screenshot() into null; a blind stretch is not stillness.
    const { ci } = fakeCi({
      screenshot: async () => {
        throw new Error('guest is gone');
      },
    });
    const driver = guestDriver(ci);
    const started = Date.now();
    await runWithFakeTimers(driver.settle({ minMs: 0, quietMs: 1000, maxMs: 60_000 }));
    expect(Date.now() - started).toBeGreaterThanOrEqual(60_000);
  });
});

describe('guestDriver: type', () => {
  it("presses Shift for ':' in 'a:b', one key at a time", async () => {
    const { ci, keys } = fakeCi();
    const driver = guestDriver(ci);
    await runWithFakeTimers(driver.type('a:b'));

    // 'a' and 'b' are bare letter keys (65, 66); ':' holds Shift (340) down, taps ';'
    // (59), lifts ';' first, then Shift — the reverse of the press order.
    expect(keys).toEqual([
      { code: 65, pressed: true },
      { code: 65, pressed: false },
      { code: 340, pressed: true },
      { code: 59, pressed: true },
      { code: 59, pressed: false },
      { code: 340, pressed: false },
      { code: 66, pressed: true },
      { code: 66, pressed: false },
    ]);
  });
});

describe('guestDriver: waitFor', () => {
  it('polls until the test passes, and gives up at timeoutMs', async () => {
    let shotCount = 0;
    const { ci } = fakeCi({
      // The first two frames fail the test, the third passes it.
      screenshot: async () => solidFrame(shotCount++ < 2 ? 200 : 10),
    });
    const driver = guestDriver(ci);
    const seesRed = (image: ImageData): boolean => image.data[0] < 50;

    const ok = await runWithFakeTimers(driver.waitFor(seesRed, 30_000));
    expect(ok).toBe(true);
    expect(shotCount).toBe(3);

    // A test that never passes: every frame stays above the threshold, polled until
    // the deadline, then false.
    let neverCount = 0;
    const stubborn = fakeCi({ screenshot: async () => solidFrame(100 + (neverCount += 1)) }).ci;
    const never = await runWithFakeTimers(guestDriver(stubborn).waitFor(seesRed, 2500));
    expect(never).toBe(false);
    expect(neverCount).toBeGreaterThanOrEqual(2);
  });
});

describe('runPrepareSteps: repeat (Windows 98 registration question, docs/adr/0040)', () => {
  it('presses the keys until the picture changes, then settles', async () => {
    vi.useFakeTimers();
    try {
      const still = paintedFrame(() => [0, 0, 200]);
      const dialog = paintedFrame((x) => (x > 300 ? [192, 192, 192] : [0, 0, 200]));
      let presses = 0;
      const trace: string[] = [];
      const driver: GuestDriver = {
        async key(spec) { trace.push(spec); presses += 1; },
        async type() {},
        async click() {},
        async settle() { trace.push('settle'); },
        async waitFor(test) { test(presses >= 3 ? dialog : still); return true; },
      };
      await runWithFakeTimers(runPrepareSteps(driver, [{ op: 'repeat', keys: ['n'], everyMs: 1000, maxMs: 60_000 }]));
      expect(trace).toEqual(['n', 'n', 'n', 'settle']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up at maxMs when nothing changes', async () => {
    vi.useFakeTimers();
    try {
      const still = paintedFrame(() => [0, 0, 200]);
      let presses = 0;
      const driver: GuestDriver = {
        async key() { presses += 1; },
        async type() {},
        async click() {},
        async settle() {},
        async waitFor(test) { test(still); return true; },
      };
      await runWithFakeTimers(runPrepareSteps(driver, [{ op: 'repeat', keys: ['n'], everyMs: 5000, maxMs: 20_000 }]));
      expect(presses).toBeGreaterThanOrEqual(3);
      expect(presses).toBeLessThanOrEqual(5);
    } finally {
      vi.useRealTimers();
    }
  });
});
