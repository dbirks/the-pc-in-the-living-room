/**
 * The launcher cover (docs/adr/0025's 2026-12-08 update, docs/design.md "Get
 * Ready"): while the app presses a recipe's launcher for the child, the child is
 * looking at their own loading screen, not at a Windows File Chooser.
 *
 * Two layers are pinned here, and the split is the point:
 *
 *  1. the runtime (`runLaunchSteps`, `LaunchScriptWatch`) — the script reports
 *     every step, and while the screen says it is covered a child's key does not
 *     stand the script down (that is ADR 0025's original rule, restored the moment
 *     the cover comes down);
 *  2. the screen (`PlayScreen`) — the loading screen stays up over the stage for
 *     the whole script, its bar walks one notch per step, keystrokes are swallowed
 *     before they reach the guest, Home is still the way out, and however the
 *     script ends the child ends up playing. No dead end.
 *
 * The screen half drives a fake `RunningGame` that exposes a fake script; the
 * runtime half drives the real runner with fake timers and a fake guest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import type { GameRecord, SaveRecord } from '../../src/lib/types';
import {
  clearRuntimes,
  registerRuntime,
  type LaunchScriptOutcome,
  type Runtime,
  type RunningGame,
  type RunningLaunchScript,
  type StartOptions,
} from '../../src/runtime';
import { LaunchScriptWatch, LAUNCH_STEP, runLaunchSteps, type LaunchStepIo } from '../../src/runtime/jsdos';
import PlayScreen, { coverFraction } from '../../src/child/PlayScreen';
import { __resetSpeechForTests } from '../../src/ui/speech';

// ---------------------------------------------------------------------------
// the screen: a PlayScreen session with a launcher script in flight
// ---------------------------------------------------------------------------

function makeGame(id: string): GameRecord {
  return {
    recipeId: `recipe-${id}`,
    title: 'Math Blaster Ages 6-9',
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 1024,
    installedAt: 1_000,
    launch: {},
    id,
  };
}

function makeRunning(launchScript?: RunningLaunchScript): RunningGame & { focus: ReturnType<typeof vi.fn> } {
  return {
    pause: vi.fn((): void => {}),
    resume: vi.fn((): void => {}),
    save: vi.fn(async (): Promise<SaveRecord | null> => null),
    screenshot: vi.fn(async (): Promise<Blob | null> => null),
    stop: vi.fn(async (): Promise<void> => {}),
    focus: vi.fn((): void => {}),
    ...(launchScript === undefined ? {} : { launchScript }),
  };
}

/** A script the test presses by hand: the runtime is a stranger to this screen. */
function fakeScript(of: number) {
  const listeners = new Set<(ran: number, of: number) => void>();
  let ran = 0;
  let covered = false;
  const coveredSeen: boolean[] = [];
  let settle!: (outcome: LaunchScriptOutcome) => void;
  const done = new Promise<LaunchScriptOutcome>((resolve) => {
    settle = resolve;
  });
  const script: RunningLaunchScript = {
    of,
    ran: () => ran,
    done,
    onStep: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setCovered: (value) => {
      covered = value;
      coveredSeen.push(value);
    },
  };
  return {
    script,
    coveredSeen,
    isCovered: () => covered,
    /** The runner carried out step `next`. */
    step: (next: number) => {
      ran = next;
      for (const listener of [...listeners]) listener(next, of);
    },
    end: (aborted: LaunchScriptOutcome['aborted']) => settle({ ran, of, aborted }),
  };
}

/** A runtime that resolves with this game, so a test can drive the script. */
function useRuntime(running: RunningGame): void {
  const runtime: Runtime = {
    kind: 'jsdos',
    start: async (options: StartOptions): Promise<RunningGame> => {
      options.onProgress?.(0.9);
      return running;
    },
  };
  registerRuntime(runtime);
}

function renderPlay(gameId: string): ReturnType<typeof render> {
  const ui: ReactElement = (
    <Routes>
      <Route path="/play/:gameId" element={<PlayScreen />} />
      <Route path="/" element={<div data-testid="shelf-marker" />} />
    </Routes>
  );
  return render(<MemoryRouter initialEntries={[`/play/${gameId}`]}>{ui}</MemoryRouter>);
}

/**
 * The bar as the child sees it: ProgressBar publishes its value as
 * `aria-valuenow`, rounded to a hundredth — which is also how a parent's screen
 * reader reads it.
 */
async function barValue(): Promise<number> {
  const bar = await screen.findByTestId('ui-progress');
  return Number(bar.getAttribute('aria-valuenow'));
}

/**
 * One keystroke aimed at the window, and whether it survived the walk. A test
 * cannot forge `isTrusted` (jsdom keeps it non-configurable, as the platform
 * does), which is no handicap here: the cover's swallow does not look at trust —
 * while the cover is up no key goes anywhere — and the trust rule that *does*
 * exist, the one that decides whether a key cancels a script, is pinned with a
 * fake target in `runLaunchSteps` below.
 */
function pressKey(key: string): { reachedWindowBubble: boolean; event: KeyboardEvent } {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  let reachedWindowBubble = false;
  const spy = (): void => {
    reachedWindowBubble = true;
  };
  // Registered now, i.e. *after* PlayScreen's mount-time capture listener and after
  // js-dos' own — the same position the emulator's listener holds in the app. If
  // this never runs, the swallow happened first and the guest heard nothing.
  window.addEventListener('keydown', spy);
  window.dispatchEvent(event);
  window.removeEventListener('keydown', spy);
  return { reachedWindowBubble, event };
}

beforeEach(async () => {
  await clearAllTables();
  clearRuntimes();
  __resetSpeechForTests();
  await setSetting('setupDone', true);
  await db.games.add(makeGame('mb69'));
});

afterEach(() => {
  cleanup();
  clearRuntimes();
  __resetSpeechForTests();
});

describe('PlayScreen — the launcher cover', () => {
  it('keeps the loading screen over the stage for the whole script, and hands over when it ends', async () => {
    const script = fakeScript(6);
    const running = makeRunning(script.script);
    useRuntime(running);

    renderPlay('mb69');
    await screen.findByTestId('play-loading');

    // The emulator is up (`start()` resolved), which is normally the moment the
    // loading screen goes away. With a script to press it does not.
    await waitFor(() => expect(script.coveredSeen).toContain(true));
    expect(screen.getByTestId('play-loading')).toBeTruthy();
    expect(screen.getByTestId('play-loading').getAttribute('data-launch-cover')).toBe('true');
    expect(screen.queryByTestId('play-home'), 'no in-game Home: the child is not playing yet').toBeNull();
    expect(running.focus, 'the guest gets no keyboard while it is being pressed for them').toHaveBeenCalledTimes(0);

    // The bar counts steps and never sits at nought (the script's first step is a
    // 60 s wait; an empty bar for a minute reads as a frozen screen).
    expect(await barValue()).toBe(Number((1 / 7).toFixed(2)));
    await act(async () => {
      script.step(3);
    });
    expect(await barValue()).toBe(Number((4 / 7).toFixed(2)));
    expect(screen.getByTestId('play-loading').getAttribute('data-launch-step')).toBe('3/6');

    // The script ends. The cover comes down, the game gets the keyboard.
    await act(async () => {
      script.end(null);
      await Promise.resolve();
    });
    expect(screen.queryByTestId('play-loading'), 'the cover is down').toBeNull();
    expect(screen.getByTestId('play-home')).toBeTruthy();
    expect(script.isCovered(), 'the script is told the cover came down').toBe(false);
    await waitFor(() => expect(running.focus).toHaveBeenCalled());
  });

  it('swallows the child’s keys while the cover is up, and stops afterwards', async () => {
    const script = fakeScript(2);
    const running = makeRunning(script.script);
    useRuntime(running);

    renderPlay('mb69');
    await screen.findByTestId('play-loading');
    await waitFor(() => expect(script.coveredSeen).toContain(true));

    // Ten of them, because a child who is bored does not press one key.
    for (let i = 0; i < 10; i += 1) {
      const { reachedWindowBubble, event } = pressKey('a');
      expect(reachedWindowBubble, 'the keystroke died at the cover, as it would at js-dos').toBe(false);
      expect(event.defaultPrevented, 'but it was not cancelled: Enter still presses a focused button').toBe(false);
    }
    // Escape included: during the cover it means nothing (docs/adr/0025, cover update).
    pressKey('Escape');
    expect(screen.getByTestId('play-loading'), 'still the loading screen').toBeTruthy();
    expect(screen.queryByTestId('done-overlay'), 'Escape did not open the pause card').toBeNull();
    expect(running.pause, 'and did not pause the guest').toHaveBeenCalledTimes(0);
    expect(script.isCovered(), 'and did not cancel the script').toBe(true);

    await act(async () => {
      script.end(null);
      await Promise.resolve();
    });
    await screen.findByTestId('play-home');
    // The cover is down; the keyboard belongs to the game again.
    expect(pressKey('a').reachedWindowBubble, 'after the cover a key travels normally').toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(await screen.findByTestId('done-overlay'), 'and Escape is the pause card again').toBeTruthy();
  });

  it('Home during the cover stops the session and leaves, exactly as Home while loading does', async () => {
    const script = fakeScript(4);
    const running = makeRunning(script.script);
    useRuntime(running);

    renderPlay('mb69');
    await screen.findByTestId('play-loading');
    await waitFor(() => expect(script.coveredSeen).toContain(true));

    fireEvent.click(screen.getByTestId('loading-home'));

    expect(await screen.findByTestId('shelf-marker'), 'one tap, one way out, and it works').toBeTruthy();
    expect(running.stop, 'Home stopped the session, which stops the script with it').toHaveBeenCalledTimes(1);
    expect(running.save, 'nothing was played, so nothing was saved').toHaveBeenCalledTimes(0);
  });

  it.each([
    ['halted', 'the guest froze'],
    ['never-painted', 'the first frame never came'],
    ['child-input', 'the rule was in force and a key landed'],
  ])('a script that ends early (%1 — %s) still gets the child to the game', async (aborted) => {
    const script = fakeScript(9);
    const running = makeRunning(script.script);
    useRuntime(running);

    renderPlay('mb69');
    await screen.findByTestId('play-loading');
    await waitFor(() => expect(script.coveredSeen).toContain(true));

    await act(async () => {
      script.step(2);
      script.end(aborted as LaunchScriptOutcome['aborted']);
      await Promise.resolve();
    });

    // No dead end: no card, no spinner, the game — which is what the child can do
    // something about. If the emulator had died, `onTrouble` had already said so.
    expect(screen.queryByTestId('play-loading')).toBeNull();
    expect(screen.getByTestId('play-home')).toBeTruthy();
    expect(screen.queryByTestId('trouble-screen'), 'the Trouble screen is not a guess').toBeNull();
    expect(script.isCovered()).toBe(false);
  });

  it('changes nothing for a game with no launcher script', async () => {
    const running = makeRunning(); // no launchScript at all
    useRuntime(running);

    renderPlay('mb69');
    await screen.findByTestId('play-home');
    expect(screen.queryByTestId('play-loading')).toBeNull();
    expect(pressKey('a').reachedWindowBubble, 'the keys are the guest’s').toBe(true);
    expect(await barValue().catch(() => -1), 'no cover bar, no step counting').toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// the runtime: the runner reports steps, and a covered script is not cancelled
// ---------------------------------------------------------------------------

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

/** The fake `window` of `jsdos-launch-steps.test.ts`: capture listeners we invoke. */
function fakeTarget(): {
  target: EventTarget;
  fire: (kind: 'keydown' | 'pointerdown') => void;
} {
  type Handler = (event: { isTrusted: boolean }) => void;
  const byType = new Map<string, Handler[]>();
  const target = {
    addEventListener(type: string, handler: Handler): void {
      byType.set(type, [...(byType.get(type) ?? []), handler]);
    },
    removeEventListener(): void {
      /* detach is the real target's job */
    },
  } as unknown as EventTarget;
  return {
    target,
    fire: (kind) => {
      for (const handler of byType.get(kind) ?? []) handler({ isTrusted: true });
    },
  };
}

/**
 * `LAUNCH_STEP` is `as const`, so its type is the numbers themselves and a test
 * cannot hand the runner a faster clock without saying it means the same shape.
 */
function clock(over: Partial<Record<keyof typeof LAUNCH_STEP, number>>): typeof LAUNCH_STEP {
  return { ...LAUNCH_STEP, ...over } as unknown as typeof LAUNCH_STEP;
}

describe('runLaunchSteps — the cover gate and the step report', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function pass(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
  }

  it('reports every step it carries out, and counts a pure wait as a step', async () => {
    const { io } = fakeIo();
    const steps: Array<[number, number]> = [];
    const run = runLaunchSteps(
      [{ waitMs: 1_000 }, { waitMs: 500, key: 'Enter' }, { waitMs: 1_000 }],
      io,
      { timings: clock({ keyHoldMs: 10, keyGapMs: 10, tapHoldMs: 10 }), onStep: (ran, of) => steps.push([ran, of]) },
    );
    await pass(1_030);
    expect(steps).toEqual([[1, 3]]);
    await pass(560);
    expect(steps).toEqual([
      [1, 3],
      [2, 3],
    ]);
    await pass(1_030);
    expect(steps.at(-1)).toEqual([3, 3]);
    expect((await run.done).ran).toBe(3);
  });

  it('does not stand down when the child taps the cover — and does when it is down', async () => {
    const { io, log } = fakeIo();
    const guest = fakeTarget();
    let covered = true;
    const run = runLaunchSteps([{ waitMs: 2_000, key: 'Enter' }], io, {
      inputTarget: guest.target,
      ignoreInput: () => covered,
      timings: clock({ checkMs: 100 }),
    });

    await pass(200);
    guest.fire('pointerdown'); // a tap on the loading screen
    guest.fire('keydown'); // and a key, and ten more
    expect(log, 'nothing was cancelled; the script is still waiting').toEqual([]);
    await pass(2_100);
    expect(log, 'and it went on to press the launcher as if nothing had happened').toEqual(['down:257', 'up:257']);
    expect((await run.done).aborted).toBeNull();

    // The same watcher with the cover down is ADR 0025 unchanged: the child's key
    // wins, at once, mid-wait.
    const other = fakeTarget();
    const second = runLaunchSteps([{ waitMs: 2_000, key: 'Enter' }], io, {
      inputTarget: other.target,
      ignoreInput: () => false,
      timings: clock({ checkMs: 100 }),
    });
    await pass(100);
    other.fire('keydown');
    expect((await second.done).aborted).toBe('child-input');
    covered = false;
  });
});

describe('LaunchScriptWatch — what the child’s screen is handed', () => {
  it('sits at nought until the script starts, walks per step, and never walks back', () => {
    const watch = new LaunchScriptWatch(12);
    const seen: number[] = [];
    watch.onStep((ran) => seen.push(ran));
    expect(watch.of).toBe(12);
    expect(watch.ran()).toBe(0);
    expect(watch.covered, 'a script the app is pressing is a covered script by default').toBe(true);
    watch.step(4);
    watch.step(2); // out of order / a repeat: the bar does not go backwards
    watch.step(4);
    expect(seen).toEqual([4]);
    expect(watch.ran()).toBe(4);
  });

  it('settles exactly once, whoever gets there first, and stops reporting after', async () => {
    const watch = new LaunchScriptWatch(3);
    const seen: number[] = [];
    const off = watch.onStep((ran) => seen.push(ran));
    watch.end({ ran: 1, of: 3, aborted: 'halted' });
    watch.end({ ran: 3, of: 3, aborted: null }); // the runner finishing after a stop()
    watch.step(2);
    expect(await watch.done).toEqual({ ran: 1, of: 3, aborted: 'halted' });
    expect(seen, 'a settled watch tells nobody anything').toEqual([]);
    expect(() => off()).not.toThrow();
  });

  it('is the object the runner is gated on: setCovered is the whole API', () => {
    const watch = new LaunchScriptWatch(1);
    watch.setCovered(false);
    expect(watch.covered).toBe(false);
    watch.setCovered(true);
    expect(watch.covered).toBe(true);
  });
});

describe('coverFraction — the bar the child watches', () => {
  it('is never empty, moves per step, and lands on 1.0 at the last step', () => {
    expect(coverFraction(0, 12)).toBeCloseTo(1 / 13, 5);
    expect(coverFraction(0, 6)).toBeCloseTo(1 / 7, 5);
    expect(coverFraction(3, 6)).toBeCloseTo(4 / 7, 5);
    expect(coverFraction(6, 6)).toBe(1);
    expect(coverFraction(1, 0), 'a script with no steps is still a half-full bar, not an empty one').toBe(0.5);
  });
});
