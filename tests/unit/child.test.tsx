/**
 * Child screens: the shelf (empty / populated / first-run redirect) and the
 * play session state machine with a registered test-double runtime.
 *
 * The fake runtime is registered here only — src/runtime/index.ts is the real
 * registry, the adapters (jsdos/scummvm) are another worker's files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import { clearAllTables, db, getSetting, setSetting } from '../../src/lib/db';
import { readLogs } from '../../src/lib/log';
import type { GameRecord, SaveRecord } from '../../src/lib/types';
import { clearRuntimes, registerRuntime, type Runtime, type RunningGame, type StartOptions } from '../../src/runtime';
import Shelf from '../../src/child/Shelf';
import PlayScreen from '../../src/child/PlayScreen';

function makeGame(overrides: Partial<GameRecord> & { id: string }): GameRecord {
  return {
    recipeId: `recipe-${overrides.id}`,
    title: overrides.id.toUpperCase(),
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 1024,
    installedAt: 1_000,
    launch: {},
    ...overrides,
  };
}

function makeRunning() {
  return {
    pause: vi.fn((): void => {}),
    resume: vi.fn((): void => {}),
    save: vi.fn(async (): Promise<SaveRecord | null> => null),
    screenshot: vi.fn(async (): Promise<Blob | null> => null),
    stop: vi.fn(async (): Promise<void> => {}),
  } satisfies RunningGame;
}

type FakeRunning = ReturnType<typeof makeRunning>;

/** Test double registered as the 'jsdos' runtime for the duration of one test. */
function useFakeRuntime(running: FakeRunning, onTrouble?: (o: StartOptions) => void) {
  const start = vi.fn(async (options: StartOptions): Promise<RunningGame> => {
    options.onProgress?.(0.5);
    onTrouble?.(options);
    return running;
  });
  const runtime: Runtime = { kind: 'jsdos', start };
  registerRuntime(runtime);
  return { start };
}

function renderIn(ui: ReactElement, at: string) {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route path="/" element={ui} />
        <Route path="/setup" element={<div data-testid="setup-marker" />} />
        <Route path="/admin/login" element={<div data-testid="login-marker" />} />
        <Route path="/play/:gameId" element={ui} />
      </Routes>
    </MemoryRouter>,
  );
}

const renderShelf = () => renderIn(<Shelf />, '/');
const renderPlay = (gameId: string) => renderIn(<PlayScreen />, `/play/${gameId}`);

/** Route the play screen can navigate home to without mounting the real shelf. */
function renderPlayWithHomeStub(gameId: string) {
  return render(
    <MemoryRouter initialEntries={[`/play/${gameId}`]}>
      <Routes>
        <Route path="/play/:gameId" element={<PlayScreen />} />
        <Route path="/" element={<div data-testid="shelf-marker" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Real sleep: long enough for a deferred cleanup task (and the 400 ms button debounce) to run. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

beforeEach(async () => {
  await clearAllTables();
  clearRuntimes();
  await setSetting('setupDone', true);
});

afterEach(() => {
  cleanup();
  clearRuntimes();
});

describe('Shelf', () => {
  it('shows the friendly empty state when nothing is installed', async () => {
    renderShelf();
    expect(await screen.findByTestId('shelf-empty')).toBeTruthy();
    expect(screen.getByText('No games yet!')).toBeTruthy();
    expect(screen.getByText('Ask a grown-up to add some.')).toBeTruthy();
  });

  it('lists only approved, ready games as tiles', async () => {
    await db.games.bulkAdd([
      makeGame({ id: 'msb', title: 'Magic School Bus' }),
      makeGame({ id: 'mathblaster', approved: false }),
      makeGame({ id: 'putt', status: 'installing' }),
      makeGame({ id: 'dk', status: 'broken' }),
    ]);

    renderShelf();
    const tile = await screen.findByTestId('shelf-tile-msb');
    expect(tile.textContent).toContain('Magic School Bus');
    expect(screen.queryByTestId('shelf-tile-mathblaster')).toBeNull();
    expect(screen.queryByTestId('shelf-tile-putt')).toBeNull();
    expect(screen.queryByTestId('shelf-tile-dk')).toBeNull();
    expect(screen.queryByTestId('shelf-empty')).toBeNull();
  });

  it('sends a child to first-run setup when setupDone is missing', async () => {
    await db.settings.delete('setupDone');
    expect(await getSetting('setupDone')).toBeUndefined();
    renderShelf();
    expect(await screen.findByTestId('setup-marker')).toBeTruthy();
  });

  it('sends grown-ups from the quiet gear to the lock screen', async () => {
    renderShelf();
    fireEvent.click(await screen.findByTestId('parent-gear'));
    expect(await screen.findByTestId('login-marker')).toBeTruthy();
  });

  it('locks the parent session when the child shelf opens', async () => {
    window.sessionStorage.setItem('unlockedUntil', String(Date.now() + 60_000));
    renderShelf();
    await screen.findByTestId('shelf-empty');
    expect(window.sessionStorage.getItem('unlockedUntil')).toBeNull();
  });
});

describe('PlayScreen', () => {
  beforeEach(async () => {
    await db.games.add(makeGame({ id: 'msb', title: 'Magic School Bus' }));
  });

  it('goes loading → playing and records the play', async () => {
    const running = makeRunning();
    const { start } = useFakeRuntime(running);

    renderPlay('msb');
    expect(await screen.findByTestId('play-loading')).toBeTruthy();

    await screen.findByTestId('play-home');
    expect(start).toHaveBeenCalledTimes(1);
    const options = start.mock.calls[0][0] as StartOptions;
    expect(options.game.id).toBe('msb');
    expect(options.container).toBeInstanceOf(HTMLElement);
    expect(options.restore).toBeUndefined();
    expect(screen.queryByTestId('play-loading')).toBeNull();
    expect(screen.getByTestId('play-screen')).toBeTruthy();

    await waitFor(async () => {
      expect((await db.games.get('msb'))?.lastPlayedAt).toBeTypeOf('number');
    });
    expect(running.stop).toHaveBeenCalledTimes(0);
  });

  it('Home pauses and asks; Keep playing resumes', async () => {
    const running = makeRunning();
    useFakeRuntime(running);

    renderPlay('msb');
    fireEvent.click(await screen.findByTestId('play-home'));

    expect(running.pause).toHaveBeenCalledTimes(1);
    const overlay = await screen.findByTestId('done-overlay');
    expect(overlay.textContent).toContain('All done?');
    expect(screen.queryByTestId('play-home')).toBeNull();

    fireEvent.click(screen.getByTestId('done-keep-playing'));
    expect(running.resume).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('done-overlay')).toBeNull();
    expect(screen.getByTestId('play-home')).toBeTruthy();
    expect(running.save).toHaveBeenCalledTimes(0);
  });

  it('Escape opens and closes the menu', async () => {
    const running = makeRunning();
    useFakeRuntime(running);
    renderPlay('msb');
    await screen.findByTestId('play-home');
    await wait(0); // let the mount effects (window keydown listener) settle

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(await screen.findByTestId('done-overlay')).toBeTruthy();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByTestId('done-overlay')).toBeNull();
    expect(running.pause).toHaveBeenCalledTimes(1);
    expect(running.resume).toHaveBeenCalledTimes(1);
  });

  it('Home in the menu saves and stops exactly once when mashed', async () => {
    const running = makeRunning();
    useFakeRuntime(running);

    renderPlayWithHomeStub('msb');
    fireEvent.click(await screen.findByTestId('play-home'));
    const home = await screen.findByTestId('done-home');

    for (let i = 0; i < 5; i += 1) fireEvent.click(home);

    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    await wait(30); // give the unmount cleanup any chance of stopping it a second time
    expect(running.save).toHaveBeenCalledTimes(1);
    expect(running.stop).toHaveBeenCalledTimes(1);
  });

  it('offers Keep going with the saved spot, and Start over without it', async () => {
    const running = makeRunning();
    const { start } = useFakeRuntime(running);
    const save: SaveRecord = { gameId: 'msb', createdAt: 1_700_000_000_000, kind: 'snapshot', opfsPath: 'saves/msb/x.bin' };
    await db.saves.add(save);

    renderPlay('msb');
    expect(await screen.findByTestId('ready-keep-going')).toBeTruthy();
    expect(screen.getByTestId('ready-start-over')).toBeTruthy();
    expect(start).toHaveBeenCalledTimes(0);

    fireEvent.click(screen.getByTestId('ready-start-over'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect((start.mock.calls[0][0] as StartOptions).restore).toBeUndefined();
  });

  it('Keep going restores the newest save', async () => {
    const running = makeRunning();
    const { start } = useFakeRuntime(running);
    await db.saves.add({ gameId: 'msb', createdAt: 1, kind: 'fs', opfsPath: 'saves/msb/1.bin' });
    const newest: SaveRecord = { gameId: 'msb', createdAt: 2, kind: 'fs', opfsPath: 'saves/msb/2.bin' };
    await db.saves.add(newest);

    renderPlay('msb');
    fireEvent.click(await screen.findByTestId('ready-keep-going'));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect((start.mock.calls[0][0] as StartOptions).restore?.createdAt).toBe(2);
  });

  it('shows Trouble for a game that is missing, and logs the reason', async () => {
    const running = makeRunning();
    const { start } = useFakeRuntime(running);

    renderPlayWithHomeStub('nope');
    const trouble = await screen.findByTestId('trouble-screen');
    expect(trouble.textContent).toContain('Uh-oh! This game needs a grown-up.');
    expect(start).toHaveBeenCalledTimes(0);

    const logs = await readLogs({ gameId: 'nope' });
    expect(logs.length).toBeGreaterThan(0);
    expect(logs[0].level).toBe('error');
    expect(logs[0].detail).toContain('no such game record');

    fireEvent.click(screen.getByTestId('trouble-home'));
    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
  });

  it('shows Trouble when the game is not approved', async () => {
    await db.games.add(makeGame({ id: 'secret', approved: false }));
    renderPlayWithHomeStub('secret');
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
  });

  it('shows Trouble when no runtime is registered for the game', async () => {
    clearRuntimes();
    renderPlayWithHomeStub('msb');
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    const logs = await readLogs({ gameId: 'msb' });
    expect(logs[0].message).toContain('game machine');
  });

  it('shows Trouble when the runtime reports a fatal error', async () => {
    const running = makeRunning();
    useFakeRuntime(running, (options) => {
      options.onTrouble?.(new Error('emulator exploded'));
    });
    renderPlayWithHomeStub('msb');
    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    const logs = await readLogs({ gameId: 'msb' });
    expect(logs[0].detail).toContain('emulator exploded');
  });

  it('stops the game when the child navigates away', async () => {
    const running = makeRunning();
    useFakeRuntime(running);
    const view = renderPlayWithHomeStub('msb');
    await screen.findByTestId('play-home');

    view.unmount();
    await waitFor(() => expect(running.stop).toHaveBeenCalledTimes(1));
  });
});
