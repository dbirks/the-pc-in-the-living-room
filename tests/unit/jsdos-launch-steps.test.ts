// docs/adr/0025-recipe-launch-steps.md — an opt-in `launchSteps` key lets a recipe
// ask the app to press its launcher once per session, so the child of seven sees a
// player roster instead of a File Chooser. Three things are worth testing, and none
// of them needs an emulator:
//
//  1. the builder's bounds (`parseLaunchSteps`): the key is bounded, and a recipe
//     that steps outside the bounds fails at build time rather than at play time;
//  2. what a validated step is turned into (`launchStepKeys`, `launchStepOps`): a
//     menu accelerator must hold the modifier *under* the letter and release it
//     last, and a click must look like a click on the wire a child's tap uses;
//  3. the runner (`runLaunchSteps`): one wait at a time on a real timer, and a
//     child who touches anything stops it immediately, mid-wait, without waiting
//     for the next step boundary — because their input wins.
//
// `spikes/mb69-launchsteps/run.mjs` is the end-to-end counterpart and the source of
// the waits; this file only pins the code they run through.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LAUNCH_STEP_MAX,
  LAUNCH_STEP_WAIT_MAX_MS,
  LAUNCH_TEXT_MAX,
  launchStepKeys,
  parseJsdosBuild,
  parseLaunchSteps,
  type JsdosBuildSpec,
  type JsdosLaunchStep,
} from '../../src/runtime/jsdos-builder';
import {
  LAUNCH_STEP,
  launchStepOps,
  readLaunchSteps,
  runLaunchSteps,
  type LaunchStepIo,
} from '../../src/runtime/jsdos';

const SCRIPT: JsdosLaunchStep[] = [
  { waitMs: 60_000 },
  { waitMs: 50_000 },
  { waitMs: 4_000, click: { x: 0.625, y: 0.0417 } },
  { waitMs: 3_000, key: 'Alt+F' },
  { waitMs: 5_000, key: 'Enter' },
];

function buildSpec(overrides: Record<string, unknown>): JsdosBuildSpec {
  // The minimal valid `build` block, so every assertion below is about launchSteps.
  return parseJsdosBuild({
    mounts: [{ drive: 'C', source: 'MB69.bin' }],
    autoexec: ['boot c:'],
    ...overrides,
  });
}

describe('build.launchSteps bounds', () => {
  it('takes the sequence the recipe ships, in order, unchanged', () => {
    expect(buildSpec({ launchSteps: SCRIPT }).launchSteps).toEqual(SCRIPT);
  });

  it('has no script at all when the recipe says nothing (the common case)', () => {
    expect(buildSpec({}).launchSteps).toBeUndefined();
  });

  it('is opt-in by shape, not by silence: an empty array is a mistake, not "off"', () => {
    expect(() => buildSpec({ launchSteps: [] })).toThrow(/1…20 steps/);
    expect(() => buildSpec({ launchSteps: { waitMs: 1 } })).toThrow(/must be an array/);
    expect(() => buildSpec({ launchSteps: 'Alt+F' })).toThrow(/must be an array/);
  });

  it('caps the script at LAUNCH_STEP_MAX steps', () => {
    const long = Array.from({ length: LAUNCH_STEP_MAX + 1 }, () => ({ waitMs: 1_000 }));
    expect(() => buildSpec({ launchSteps: long })).toThrow(/must be an array of 1…20 steps/);
    expect(parseLaunchSteps(long.slice(0, LAUNCH_STEP_MAX))).toHaveLength(LAUNCH_STEP_MAX);
  });

  it('caps every wait, so no single step can hold the guest for minutes', () => {
    expect(() => buildSpec({ launchSteps: [{ waitMs: LAUNCH_STEP_WAIT_MAX_MS + 1 }] }))
      .toThrow(/waitMs must be a number of 0…60000 ms/);
    expect(() => buildSpec({ launchSteps: [{ waitMs: -1 }] })).toThrow(/waitMs/);
    expect(() => buildSpec({ launchSteps: [{ waitMs: '1000' }] })).toThrow(/waitMs/);
    expect(() => buildSpec({ launchSteps: [{ waitMs: Number.NaN }] })).toThrow(/waitMs/);
    // A wait at the bound is fine — that is what the bound is for.
    expect(parseLaunchSteps([{ waitMs: LAUNCH_STEP_WAIT_MAX_MS }])).toEqual([{ waitMs: 60_000 }]);
  });

  it('rejects a key it cannot type, and a key longer than the allow-list', () => {
    // `F13` is not on the allow-list as a key — but it is typeable text, so it is not
    // in this list; what may not be there is a chord with a modifier or a base this
    // app cannot send, and anything a DOS keyboard has no code for.
    const bad = ['Cmd+F', 'Alt+', '+', 'Alt+Win+F', 'Hyper+F', 'a'.repeat(LAUNCH_TEXT_MAX + 1), 'Hello!', 'x+y', '', 'Shift+!'];
    for (const key of bad) {
      expect(() => buildSpec({ launchSteps: [{ waitMs: 1, key }] }), key).toThrow(/is not a key or typeable text|1…32 characters/);
    }
    // The allow-list the recipe uses, in one go.
    expect(() => buildSpec({
      launchSteps: [
        { waitMs: 1, key: 'Alt+F' },
        { waitMs: 1, key: 'Ctrl+A' },
        { waitMs: 1, key: 'Delete' },
        { waitMs: 1, key: 'Tab' },
        { waitMs: 1, key: 'Escape' },
        { waitMs: 1, key: 'Enter' },
        { waitMs: 1, key: 'F12' },
        { waitMs: 1, key: 'megamb.bap' },
        { waitMs: 1, key: 'ZOE' },
        { waitMs: 1, key: 'player 1' },
      ],
    })).not.toThrow();
  });

  it('wants a click inside the picture, guest-relative', () => {
    expect(() => buildSpec({ launchSteps: [{ waitMs: 1, click: { x: 400, y: 20 } }] }))
      .toThrow(/guest-relative/);
    expect(() => buildSpec({ launchSteps: [{ waitMs: 1, click: { x: 0.5, y: -0.1 } }] }))
      .toThrow(/guest-relative/);
    expect(() => buildSpec({ launchSteps: [{ waitMs: 1, click: [0.5, 0.5] }] }))
      .toThrow(/guest-relative/);
    expect(parseLaunchSteps([{ waitMs: 1, click: { x: 0, y: 1 } }])).toEqual([{ waitMs: 1, click: { x: 0, y: 1 } }]);
  });

  it('wants one action per step, but allows a step that only waits', () => {
    expect(() => buildSpec({ launchSteps: [{ waitMs: 1, key: 'Enter', click: { x: 0.5, y: 0.5 } }] }))
      .toThrow(/cannot press a key and click/);
    // A pure wait is how a two-minute boot is crossed under the 60 s bound, and how
    // the script ends on a screen rather than on a key press.
    expect(parseLaunchSteps([{ waitMs: 1 }])).toEqual([{ waitMs: 1 }]);
  });

  it('refuses to click on a wire that cannot land a click', () => {
    // `pointerForward: 'relative'` walks the guest cursor in mickeys and aims through
    // a belief; a scripted click there would be a guess about where the cursor is.
    // `parseJsdosBuild` reads `pointerForward` after `launchSteps`, so the refusal is
    // a cross-key check at the end, not part of the step parse.
    expect(() => buildSpec({
      launchSteps: [{ waitMs: 1, click: { x: 0.5, y: 0.5 } }],
      pointerForward: 'relative',
    })).toThrow(/need the absolute pointer wire/);
    expect(() => buildSpec({
      launchSteps: [{ waitMs: 1, key: 'Enter' }],
      pointerForward: 'relative',
    })).not.toThrow();
    expect(() => buildSpec({
      launchSteps: [{ waitMs: 1, click: { x: 0.5, y: 0.5 } }],
      pointerForward: 'absolute',
    })).not.toThrow();
  });
});

describe('what a step is turned into', () => {
  it('presses a menu accelerator with the modifier held under the letter', () => {
    // The order is the whole point. js-dos' own `simulateKeyPress(codes)` presses
    // every code at one instant and releases them in the same order 16 ms later,
    // lifting Alt off *before* the letter — which on a Win 3.1 guest types an `f`
    // into the File Name field instead of opening the File menu.
    expect(launchStepKeys('Alt+F')).toEqual([[342, 70]]);
    expect(launchStepKeys('Ctrl+A')).toEqual([[341, 65]]);
    expect(launchStepKeys('Shift+Tab')).toEqual([[340, 258]]);
    expect(launchStepOps([{ waitMs: 0, key: 'Alt+F' }])).toEqual([
      { step: 0, last: false, kind: 'down', codes: [342, 70] },
      { step: 0, last: false, kind: 'wait', ms: LAUNCH_STEP.keyHoldMs },
      { step: 0, last: false, kind: 'up', codes: [70, 342] },
      { step: 0, last: true, kind: 'wait', ms: LAUNCH_STEP.keyGapMs },
    ]);
  });

  it('names the keys by their DOSBox-X code, off the vendored KBD_ table', () => {
    expect(launchStepKeys('Enter')).toEqual([[257]]);
    expect(launchStepKeys('Escape')).toEqual([[256]]);
    expect(launchStepKeys('Tab')).toEqual([[258]]);
    expect(launchStepKeys('Delete')).toEqual([[261]]);
    expect(launchStepKeys('F1')).toEqual([[290]]);
    expect(launchStepKeys('F12')).toEqual([[301]]);
    expect(launchStepKeys('UP')).toEqual([[265]]);
    // Lowercase letters and digits are their own uppercased ASCII, as in `KBD_a:65`.
    expect(launchStepKeys('f')).toEqual([[70]]);
    expect(launchStepKeys('7')).toEqual([[55]]);
  });

  it('types plain text one character at a time, with a held Shift only where it is needed', () => {
    expect(launchStepKeys('megamb.bap')).toEqual([[77], [69], [71], [65], [77], [66], [46], [66], [65], [80]]);
    expect(launchStepKeys('ZOE')).toEqual([[340, 90], [340, 79], [340, 69]]);
    expect(launchStepKeys('a b')).toEqual([[65], [32], [66]]);
  });

  it('sends a click in the shape a child tap takes on the absolute wire', () => {
    // motion, press, motion, hold, motion, release — docs/adr/0019 says a single
    // motion per aim move reached the picture in 9 of 22 tries and three motions in
    // 19 of 21, which is why the forwarder repeats the press position. A click from
    // the app must not be a weaker gesture than a click from the child.
    expect(launchStepOps([{ waitMs: 0, click: { x: 0.5, y: 0.5 } }])).toEqual([
      { step: 0, last: false, kind: 'move', x: 0.5, y: 0.5 },
      { step: 0, last: false, kind: 'button', pressed: true },
      { step: 0, last: false, kind: 'move', x: 0.5, y: 0.5 },
      { step: 0, last: false, kind: 'wait', ms: LAUNCH_STEP.tapHoldMs },
      { step: 0, last: false, kind: 'move', x: 0.5, y: 0.5 },
      { step: 0, last: false, kind: 'button', pressed: false },
      { step: 0, last: true, kind: 'wait', ms: LAUNCH_STEP.keyGapMs },
    ]);
  });

  it('keeps a wait that ends the script a step, so `ran` counts it', () => {
    const ops = launchStepOps([{ waitMs: 1_000, key: 'Enter' }, { waitMs: 2_000 }]);
    expect(ops.filter((op) => op.last)).toEqual([
      { step: 0, last: true, kind: 'wait', ms: LAUNCH_STEP.keyGapMs },
      { step: 1, last: true, kind: 'wait', ms: 2_000 },
    ]);
  });

  it('drops a step whose key no longer parses, rather than pressing something else', () => {
    // Stored launch data (an older app wrote it), not recipe source.
    expect(launchStepOps([{ waitMs: 0, key: 'Hyper+Q' }])).toEqual([]);
  });
});

describe('readLaunchSteps (launch configs are stored data)', () => {
  it('re-validates the script a builder wrote years ago', () => {
    expect(readLaunchSteps(SCRIPT)).toEqual(SCRIPT);
    expect(readLaunchSteps(undefined)).toBeNull();
    expect(readLaunchSteps([])).toBeNull();
    expect(readLaunchSteps([{ waitMs: 999_999 }])).toBeNull();
    expect(readLaunchSteps([{ waitMs: 1, key: 'Cmd+F' }])).toBeNull();
    expect(readLaunchSteps([{ waitMs: 1, click: { x: 336, y: 167 } }])).toBeNull();
    // One bad step kills the whole script rather than running half of it: a script
    // that stops before the click that activates the window would type into DOS.
    expect(readLaunchSteps([{ waitMs: 1, key: 'Enter' }, { waitMs: 1_000_000 }])).toBeNull();
  });
});

/** The fake host of `jsdos-pointer.test.ts`: capture-phase listeners a test invokes. */
function fakeTarget(): {
  target: EventTarget;
  fire: (kind: 'keydown' | 'pointerdown') => void;
  fireUntrusted: (kind: 'keydown' | 'pointerdown') => void;
  detached: () => boolean;
} {
  type Handler = { fn: (event: { isTrusted: boolean }) => void; capture: boolean };
  const byType = new Map<string, Handler[]>();
  let removals = 0;
  const target = {
    addEventListener(type: string, handler: Handler['fn'], opts: unknown) {
      const list = byType.get(type) ?? [];
      list.push({ fn: handler, capture: opts === true || (opts as { capture?: boolean })?.capture === true });
      byType.set(type, list);
    },
    removeEventListener() {
      removals += 1;
    },
  } as unknown as EventTarget;
  const emit = (kind: 'keydown' | 'pointerdown', isTrusted: boolean): void => {
    // `isTrusted` is read-only in the real DOM and false for every event a test can
    // build, so the fake passes the flag the handler is written to read.
    for (const handler of byType.get(kind) ?? []) handler.fn({ isTrusted });
  };
  return {
    target,
    fire: (kind) => emit(kind, true),
    fireUntrusted: (kind) => emit(kind, false),
    detached: () => removals > 0,
  };
}

/** A guest that writes down everything it is told to press. */
function fakeIo(): { io: LaunchStepIo; log: string[] } {
  const log: string[] = [];
  return {
    log,
    io: {
      sendKeyEvent: (code: number, pressed: boolean) => log.push(`${pressed ? 'down' : 'up'}:${code}`),
      sendMouseMotion: (x: number, y: number) => log.push(`move:${x}:${y}`),
      sendMouseButton: (_button: number, pressed: boolean) => log.push(`button:${pressed ? 'down' : 'up'}`),
    },
  };
}

describe('runLaunchSteps', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Let `ms` of guest time pass, with the timers the runner armed. */
  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  it('holds the first wait instead of pressing into a machine with no picture', async () => {
    const { io, log } = fakeIo();
    const run = runLaunchSteps([{ waitMs: 10_000, key: 'Enter' }], io);
    await pass(1);
    expect(log).toEqual([]); // one timer, nothing sent
    await pass(9_990);
    expect(log).toEqual([]);
    await pass(500);
    expect(log).toEqual(['down:257', 'up:257']);
    expect((await run.done).aborted).toBeNull();
  });

  it('plays the recipe script in order, once, and says it is done', async () => {
    const { io, log } = fakeIo();
    const run = runLaunchSteps(SCRIPT, io);
    for (const ms of [60_000, 50_000, 4_000, 3_000, 5_000]) await pass(ms);
    await pass(1_000);
    expect(log).toEqual([
      // atMenu's title bar, as a child's tap would look.
      'move:0.625:0.0417', 'button:down', 'move:0.625:0.0417', 'move:0.625:0.0417', 'button:up',
      // Alt+F, held.
      'down:342', 'down:70', 'up:70', 'up:342',
      // Enter.
      'down:257', 'up:257',
    ]);
    const outcome = await run.done;
    expect(outcome).toEqual({ ran: 5, of: 5, aborted: null });
  });

  it('types text as separate presses with a hold on each', async () => {
    const { io, log } = fakeIo();
    runLaunchSteps([{ waitMs: 0, key: 'mb' }], io);
    await pass(1);
    expect(log).toEqual(['down:77']); // 'm' is pressed and held
    await pass(LAUNCH_STEP.keyHoldMs + 1);
    expect(log).toEqual(['down:77', 'up:77', 'down:66']);
  });

  it('a keydown from the child stops it where it stands, mid-wait, and it never restarts', async () => {
    const { io, log } = fakeIo();
    const input = fakeTarget();
    const run = runLaunchSteps(SCRIPT, io, { inputTarget: input.target });
    await pass(60_000); // the first boot wait has just completed; nothing has been sent
    expect(log).toEqual([]);
    input.fire('keydown'); // the child reached for the keyboard
    const outcome = await run.done;
    expect(outcome.aborted).toBe('child-input');
    expect(outcome.ran).toBe(1); // only the pure boot wait had completed
    await pass(200_000);
    expect(log).toEqual([]); // nothing on the guest at all, ever
    expect(input.detached()).toBe(true); // and it stopped listening
  });

  it('a tap from the child stops it too — including a tap on the round Home button', async () => {
    // The Home button is outside the runtime host, but a trusted pointerdown anywhere
    // is the child saying "I am here", and the Stop-playing card is one event away.
    const { io, log } = fakeIo();
    const input = fakeTarget();
    const run = runLaunchSteps(SCRIPT, io, { inputTarget: input.target });
    // Through the atMenu click and the File menu, and one wait into the `Enter`
    // that would have opened the file.
    await pass(110_000 + 4_000 + LAUNCH_STEP.keyHoldMs + LAUNCH_STEP.keyGapMs + 3_000 + LAUNCH_STEP.keyHoldMs + LAUNCH_STEP.keyGapMs + 250);
    input.fire('pointerdown');
    expect((await run.done).aborted).toBe('child-input');
    await pass(120_000);
    expect(log).toEqual([
      'move:0.625:0.0417', 'button:down', 'move:0.625:0.0417', 'move:0.625:0.0417', 'button:up',
      'down:342', 'down:70', 'up:70', 'up:342',
    ]); // exactly what had already been sent, and no more
  });

  it('ignores an untrusted event: the runtime wakes js-dos with one of those itself', async () => {
    // `wake()` dispatches a synthetic `pointerdown` on `document` to nudge the audio
    // context, and a script that read its own wake as the child's input would cancel
    // itself on every session. Only a trusted event counts.
    const { io, log } = fakeIo();
    const input = fakeTarget();
    const run = runLaunchSteps([{ waitMs: 5_000, key: 'Enter' }], io, { inputTarget: input.target });
    input.fireUntrusted('pointerdown');
    input.fireUntrusted('keydown');
    await pass(5_000 + LAUNCH_STEP.keyHoldMs + LAUNCH_STEP.keyGapMs + 1);
    expect(log).toEqual(['down:257', 'up:257']);
    expect((await run.done).aborted).toBeNull();
  });

  it('does not run while the Stop-playing card is up', async () => {
    // `halted` is the runtime's own predicate (`running.halted`): the card pauses the
    // emulator, so a key pressed now would reach a guest that is not running.
    const { io, log } = fakeIo();
    let halted = false;
    const run = runLaunchSteps(SCRIPT, io, { halted: () => halted });
    await pass(60_000); // the first boot wait is done; the second one is running
    halted = true;
    await pass(LAUNCH_STEP.checkMs * 2); // the next slice of it notices
    expect((await run.done).aborted).toBe('halted');
    expect(log).toEqual([]);
  });

  it('stops before the next action, not in the middle of a chord', async () => {
    const { io, log } = fakeIo();
    let halted = false;
    runLaunchSteps([{ waitMs: 5_000, key: 'Alt+F' }], io, { halted: () => halted });
    await pass(5_000 - LAUNCH_STEP.checkMs / 2);
    halted = true;
    await pass(LAUNCH_STEP.checkMs);
    expect(log).toEqual([]); // the hold and the release never happened either
  });

  it('cancel() — the child left — stops it, releases its listeners, and sends nothing after', async () => {
    const { io, log } = fakeIo();
    const input = fakeTarget();
    const run = runLaunchSteps(SCRIPT, io, { inputTarget: input.target });
    await pass(60_000 - LAUNCH_STEP.checkMs);
    run.cancel();
    expect((await run.done).aborted).toBe('stopped');
    input.fire('keydown'); // a late event must not resurrect anything
    await pass(200_000);
    expect(log).toEqual([]);
  });
});
