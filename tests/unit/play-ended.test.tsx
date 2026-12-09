/**
 * The game ended by itself (docs/adr/0029-game-ended.md).
 *
 * The measured bug: a child mashing keys in Word Rescue hits Escape, the game
 * quits to its shareware screen and then to a bare `C:\>`, and nothing in the
 * app reacts (`docs/screenshots/walk/final/23-kids-after-mashing-1366.png`). The
 * runtime now turns the emulator's end into a `StartOptions.onGameEnded` call,
 * and this file holds the screen's half of the answer with a test-double runtime
 * that says that sentence: the child gets the card they already know, the
 * parent's log keeps no error, and the card's two buttons do what a finished
 * game can actually honour.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import { readLogs } from '../../src/lib/log';
import type { GameRecord, SaveRecord } from '../../src/lib/types';
import { clearRuntimes, registerRuntime, type RunningGame, type StartOptions } from '../../src/runtime';
import PlayScreen from '../../src/child/PlayScreen';

function makeGame(id: string): GameRecord {
  return {
    recipeId: `recipe-${id}`,
    title: 'Word Rescue',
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

type FakeRunning = ReturnType<typeof makeRunning>;

/**
 * A runtime the test drives by hand: `start` records the options and stays pending
 * until the test resolves it, which is how a real adapter behaves and the only way
 * to reach into the `StartOptions` PlayScreen was handed and say `onGameEnded()`.
 */
interface FakeRuntime {
  start: ReturnType<typeof vi.fn>;
  running: FakeRunning;
  options(): StartOptions;
  resolve(): Promise<void>;
  end(): Promise<void>;
  trouble(err: Error): Promise<void>;
}

function useRuntime(id: string, running = makeRunning()): FakeRuntime {
  let captured: StartOptions | null = null;
  let settle: ((game: RunningGame) => void) | null = null;
  const start = vi.fn(
    (options: StartOptions): Promise<RunningGame> =>
      new Promise<RunningGame>((resolve) => {
        captured = options;
        settle = resolve;
        options.onProgress?.(1);
      }),
  );
  registerRuntime({ kind: 'jsdos', start });
  void id;
  const need = (): StartOptions => {
    expect(captured, 'the runtime was asked to start').not.toBeNull();
    return captured as StartOptions;
  };
  const run = async (fn: () => void): Promise<void> => {
    await act(async () => {
      fn();
      await Promise.resolve();
    });
  };
  return {
    start,
    running,
    options: need,
    resolve: () => run(() => settle?.(running)),
    end: () => run(() => need().onGameEnded?.()),
    trouble: (err: Error) => run(() => need().onTrouble?.(err)),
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
  await db.games.add(makeGame('wr1'));
});

afterEach(() => {
  cleanup();
  clearRuntimes();
});

describe('PlayScreen — the game ended by itself', () => {
  it('answers onGameEnded with the done card, not with an error', async () => {
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home'); // playing, the game is the child's

    await runtime.end();

    const overlay = await screen.findByTestId('done-overlay');
    expect(overlay.textContent).toContain('All done!');
    expect(overlay.textContent).toContain('Play again');
    expect(overlay.textContent).not.toContain('Stop playing?');
    expect(overlay.textContent).toContain('Back to my games');
    // The card replaced the game; the round Home button is gone with it.
    expect(screen.queryByTestId('play-home')).toBeNull();
    expect(screen.queryByTestId('play-loading')).toBeNull();

    // Nothing about a game that finished is a fault: no error in the parent's log,
    // and the child was never pushed at the Trouble screen.
    expect(screen.queryByTestId('trouble')).toBeNull();
    const logs = await readLogs({ gameId: 'wr1' });
    expect(logs.filter((entry) => entry.level === 'error')).toEqual([]);
    // ...and the dead session was not paused, which is what the Home flow does.
    expect(runtime.running.pause).toHaveBeenCalledTimes(0);
  });

  it('the card of an ended game goes home without asking a dead session to save', async () => {
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home');
    await runtime.end();

    fireEvent.click(screen.getByTestId('done-home'));

    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    // The emulator is gone: asking it for a filesystem diff is a wait for nothing.
    expect(runtime.running.save).toHaveBeenCalledTimes(0);
    expect(runtime.running.stop).toHaveBeenCalledTimes(1);
    const logs = await readLogs({ gameId: 'wr1' });
    expect(logs.filter((entry) => entry.level === 'error')).toEqual([]);
  });

  it('the card of an ended game plays it again instead of resuming it', async () => {
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home');
    await runtime.end();

    fireEvent.click(screen.getByTestId('done-keep-playing'));

    // A second session, started from the same card, and the old one released.
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    expect(runtime.running.resume).toHaveBeenCalledTimes(0);
    expect(runtime.running.stop).toHaveBeenCalledTimes(1);
    await runtime.resolve();
    await screen.findByTestId('play-home');
  });

  it('a crash that arrives after the card does not take the card away', async () => {
    // js-dos reports a wasm trap both as a worker error and as the session ending;
    // the child looking at "all done" has already been told the truth.
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home');
    await runtime.end();
    await runtime.trouble(new Error('the game stopped working'));

    expect(screen.getByTestId('done-overlay')).toBeTruthy();
    expect(screen.queryByTestId('trouble')).toBeNull();
  });

  it('Escape on the card of an ended game starts it again', async () => {
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home');
    await runtime.end();

    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
  });

  it('the card a paused game opens still resumes', async () => {
    const runtime = useRuntime('wr1');
    renderPlay('wr1');
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await runtime.resolve();
    await screen.findByTestId('play-home');

    fireEvent.click(screen.getByTestId('play-home'));
    expect(runtime.running.pause).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('done-keep-playing'));

    expect(runtime.running.resume).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('done-overlay')).toBeNull();
  });
});
