/**
 * An early emulator crash restarts the game once, by itself (docs/adr/0030-win31-wasm-trap.md).
 *
 * Measured there: 5 of 26 launches of Magic School Bus: Human Body trap 9.5 – 10.5 s after
 * the tap, as `WIN.COM` takes over — an asyncify defect in the shipped wasm, with nothing
 * of the child's in the session yet (the persistence archive is byte-identical across the
 * trap). The child on the TV saw two black stages in a row and a Trouble card.
 *
 * This file holds the screen's half of the answer with a test-double runtime that says
 * the runtime's sentence: the marked error is `EmulatorCrashError`, and the screen may not
 * import the module to build one (js-dos is lazily loaded, docs/ARCHITECTURE.md), so the
 * tests hand it an object with the same markers and the runtime's own unit test
 * (`jsdos-crash.test.ts`) proves the real error carries them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import { readLogs } from '../../src/lib/log';
import type { GameRecord, SaveRecord } from '../../src/lib/types';
import { clearRuntimes, registerRuntime, type RunningGame, type StartOptions } from '../../src/runtime';
import PlayScreen from '../../src/child/PlayScreen';
import { EARLY_CRASH_MS } from '../../src/runtime/jsdos';

function makeGame(id: string): GameRecord {
  return {
    recipeId: `recipe-${id}`,
    title: 'Magic School Bus: Human Body',
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 1024,
    installedAt: 1_000,
    launch: {},
    id,
  };
}

function makeRunning() {
  return {
    pause: vi.fn((): void => {}),
    resume: vi.fn((): void => {}),
    save: vi.fn(async (): Promise<SaveRecord | null> => null),
    screenshot: vi.fn(async (): Promise<Blob | null> => null),
    stop: vi.fn(async (): Promise<void> => {}),
    focus: vi.fn((): void => {}),
  } satisfies RunningGame;
}

/** The runtime's marked crash error, as `src/runtime/jsdos.ts` builds it (ADR 0030). */
function crashError(info: { msSinceStart: number; guestTookInput: boolean }): Error & {
  emulatorCrashed: boolean;
  earlyRelaunch: boolean;
  msSinceStart: number;
} {
  const text = 'Uncaught RuntimeError: null function';
  return Object.assign(
    new Error(`the game stopped working: the emulator crashed (${text})`),
    {
      name: 'EmulatorCrashError',
      emulatorCrashed: true,
      msSinceStart: info.msSinceStart,
      guestTookInput: info.guestTookInput,
      // The gate lives with the measurement, so the marker carries its answer.
      earlyRelaunch: info.msSinceStart < EARLY_CRASH_MS && info.guestTookInput === false,
    },
  );
}

type FakeRunning = ReturnType<typeof makeRunning>;

/**
 * A runtime the test drives by hand: `start` records the options and stays pending until
 * the test resolves it, which is the only way to reach into the `StartOptions` PlayScreen
 * was handed and say `onTrouble(err)` — twice, once per session.
 */
interface FakeRuntime {
  start: ReturnType<typeof vi.fn>;
  running: FakeRunning;
  runs: FakeRunning[];
  options(at?: number): StartOptions;
  resolve(at?: number): Promise<void>;
  trouble(err: Error, at?: number): Promise<void>;
}

function useRuntime(): FakeRuntime {
  const captured: StartOptions[] = [];
  const settles: Array<(game: RunningGame) => void> = [];
  const runs: FakeRunning[] = [];
  const start = vi.fn((options: StartOptions): Promise<RunningGame> => {
    captured.push(options);
    const running = makeRunning();
    runs.push(running);
    return new Promise<RunningGame>((resolve) => {
      settles.push(resolve);
      options.onProgress?.(1);
    });
  });
  registerRuntime({ kind: 'jsdos', start });
  const need = (at = captured.length - 1): StartOptions => {
    expect(captured[at], `the runtime was asked to start (session ${at + 1})`).not.toBeNull();
    return captured[at] as StartOptions;
  };
  const run = async (fn: () => void): Promise<void> => {
    await act(async () => {
      fn();
      await Promise.resolve();
    });
  };
  return {
    start,
    get running() {
      return runs[0]!;
    },
    runs,
    options: need,
    resolve: (at = captured.length - 1) => run(() => settles[at]?.(runs[at]!)),
    trouble: (err, at = captured.length - 1) => run(() => need(at).onTrouble?.(err)),
  };
}

/** PlayScreen with a shelf stub to navigate home to. */
function renderPlay(gameId: string) {
  return render(
    <MemoryRouter initialEntries={[`/play/${gameId}`]}>
      <Routes>
        <Route path="/play/:gameId" element={<PlayScreen />} />
        <Route path="/" element={<div data-testid="shelf-marker" />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await clearAllTables();
  clearRuntimes();
  await setSetting('setupDone', true);
  await db.games.add(makeGame('hb1'));
});

afterEach(() => {
  cleanup();
  clearRuntimes();
});

/** The child is looking at a running game: the state a 10-second trap lands in. */
async function playing(runtime: FakeRuntime): Promise<void> {
  await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
  await runtime.resolve();
  await screen.findByTestId('play-home');
}

describe('PlayScreen — an early emulator crash is answered with a relaunch (up to two, ADR 0038)', () => {
  it('restarts the session once, out loud in the parent\'s log, and never shows Trouble', async () => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    await runtime.trouble(crashError({ msSinceStart: 10_400, guestTookInput: false }));

    // A second session was asked for, the first was stopped, and the child is back
    // at a game rather than at the card that needs a grown-up.
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    expect(runtime.runs[0]!.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('trouble-screen')).toBeNull();
    await runtime.resolve(1);
    await screen.findByTestId('play-home');

    const logs = await readLogs({ gameId: 'hb1' });
    const warn = logs.find((entry) => entry.level === 'warn');
    expect(warn?.message).toBe('Play: the emulator crashed while starting, so the app started it again');
    expect(warn?.detail).toContain('10400 ms');
    expect(warn?.detail).toContain('no key or tap had reached it');
    // The emulator's own words are in the log the parent reads, not only ours.
    expect(JSON.stringify(warn?.detail)).toContain('null function');
    // One crash is not a fault yet; the row that names it is the warn, and the crash
    // itself is the runtime's own error row.
    expect(logs.filter((entry) => entry.level === 'error').map((entry) => entry.message)).toEqual([]);
  });

  it('a second early crash gets a second relaunch, and a third lands on Trouble (ADR 0038)', async () => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    await runtime.trouble(crashError({ msSinceStart: 9_800, guestTookInput: false }));
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    await runtime.resolve(1);
    await screen.findByTestId('play-home');

    await runtime.trouble(crashError({ msSinceStart: 10_100, guestTookInput: false }), 1);
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(3));
    expect(screen.queryByTestId('trouble-screen')).toBeNull();
    await runtime.resolve(2);
    await screen.findByTestId('play-home');

    await runtime.trouble(crashError({ msSinceStart: 7_300, guestTookInput: false }), 2);
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(runtime.start).toHaveBeenCalledTimes(3); // never a fourth boot
    const logs = await readLogs({ gameId: 'hb1' });
    expect(logs.filter((entry) => entry.level === 'warn')).toHaveLength(2);
    expect(logs.find((entry) => entry.level === 'error')?.message).toBe('Play: The game stopped working');
  });

  it.each([
    ['after the child had put a key or a tap into the guest', { msSinceStart: 10_400, guestTookInput: true }],
    ['long after the game had begun', { msSinceStart: EARLY_CRASH_MS + 1_000, guestTookInput: false }],
  ])('no relaunch for a crash %s: the Trouble screen it has today', async (_name, info) => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    await runtime.trouble(crashError(info));

    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(runtime.start).toHaveBeenCalledTimes(1);
    const logs = await readLogs({ gameId: 'hb1' });
    expect(logs.some((entry) => entry.level === 'warn')).toBe(false);
    expect(logs.find((entry) => entry.level === 'error')?.message).toBe('Play: The game stopped working');
  });

  it('a crash on an unmarked error is not relaunchable either', async () => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    await runtime.trouble(new Error('the game stopped working: the emulator crashed (boom)'));

    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(runtime.start).toHaveBeenCalledTimes(1);
  });

  it('one counter for both: a wedge then a crash relaunches once more, and a third failure is Trouble', async () => {
    // ADR 0028's black session and ADR 0030's trap share one counter (ADR 0038): a trap may
    // use the second relaunch, so a tap never puts more than three boots in front of the child.
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    const wedged = Object.assign(new Error('black'), { pictureNeverReachedScreen: true });
    await runtime.trouble(wedged);
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    expect((await readLogs({ gameId: 'hb1' })).some((entry) => entry.message.includes('came up black'))).toBe(true);
    await runtime.resolve(1);
    await screen.findByTestId('play-home');

    await runtime.trouble(crashError({ msSinceStart: 10_000, guestTookInput: false }), 1);
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(3));
    await runtime.resolve(2);
    await screen.findByTestId('play-home');
    await runtime.trouble(crashError({ msSinceStart: 9_000, guestTookInput: false }), 2);
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(runtime.start).toHaveBeenCalledTimes(3);
  });

  it('a black stage after a crash relaunch is Trouble: only the first relaunch may be for a black stage', async () => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);

    await runtime.trouble(crashError({ msSinceStart: 8_000, guestTookInput: false }));
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    await runtime.resolve(1);
    await screen.findByTestId('play-home');
    await runtime.trouble(Object.assign(new Error('black'), { pictureNeverReachedScreen: true }), 1);
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(runtime.start).toHaveBeenCalledTimes(2);
  });

  it('a fresh ask from the child gets its own single retry', async () => {
    const runtime = useRuntime();
    renderPlay('hb1');
    await playing(runtime);
    await runtime.trouble(crashError({ msSinceStart: 10_400, guestTookInput: false }));
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    await runtime.resolve(1);
    await screen.findByTestId('play-home');

    // Home to the shelf and back in: the budget is refilled with the new session.
    fireEvent.click(screen.getByTestId('play-home'));
    expect(await screen.findByTestId('done-overlay')).toBeTruthy();
    fireEvent.click(screen.getByTestId('done-home'));
    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    // The session on screen was the relaunched one, and it is the one that was asked to save.
    expect(runtime.runs[1]!.save).toHaveBeenCalledTimes(1);
    expect(runtime.runs[0]!.save).toHaveBeenCalledTimes(0);
  });
});
