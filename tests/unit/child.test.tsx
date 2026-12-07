/**
 * Child screens: the shelf (empty / populated / first-run redirect) and the
 * play session state machine with a registered test-double runtime.
 *
 * The fake runtime is registered here only — src/runtime/index.ts is the real
 * registry, the adapters (jsdos/scummvm) are another worker's files.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import { clearAllTables, db, getSetting, setSetting } from '../../src/lib/db';
import { readLogs } from '../../src/lib/log';
import type { GameRecord, SaveKind, SaveRecord } from '../../src/lib/types';
import { clearRuntimes, registerRuntime, type Runtime, type RunningGame, type StartOptions } from '../../src/runtime';
import Shelf from '../../src/child/Shelf';
import PlayScreen from '../../src/child/PlayScreen';
import { __resetSpeechForTests } from '../../src/ui/speech';

/**
 * jsdom implements neither SpeechSynthesis nor SpeechSynthesisUtterance, so
 * say() is a silent no-op there — which is the graceful fallback we also want to
 * prove. Tests that care about the words install this stub and read back the
 * utterances handed to the platform.
 */
interface SpeechStub {
  spoken: string[];
  utterances: { text: string; rate: number; pitch: number; voice: unknown; lang: string }[];
  cancels: number;
}

function installSpeechStub(): SpeechStub {
  const stub: SpeechStub = { spoken: [], utterances: [], cancels: 0 };
  class Utterance {
    text: string;
    voice: unknown = null;
    lang = 'en-US';
    rate = 1;
    pitch = 1;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }
  const api = {
    speak: (u: Utterance): void => {
      stub.spoken.push(u.text);
      stub.utterances.push(u);
      api.speaking = true;
    },
    cancel: (): void => {
      stub.cancels += 1;
      api.speaking = false;
    },
    getVoices: () => [{ lang: 'en-US', name: 'Test Voice', localService: true }],
    speaking: false,
    pending: false,
    addEventListener: (): void => undefined,
  };
  Object.defineProperty(window, 'speechSynthesis', { value: api, configurable: true, writable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    value: Utterance,
    configurable: true,
    writable: true,
  });
  return stub;
}

function removeSpeechStub(): void {
  Object.defineProperty(window, 'speechSynthesis', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', {
    value: undefined,
    configurable: true,
    writable: true,
  });
}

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
    focus: vi.fn((): void => {}),
  } satisfies RunningGame;
}

type FakeRunning = ReturnType<typeof makeRunning>;

/** How many times the game was handed the keyboard. */
function focusCalls(running: FakeRunning): number {
  return running.focus.mock.calls.length;
}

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

/** Wait until PlayScreen has actually handed the runtime a start() to do (the
 * loading overlay appears before the game record is even read). */
async function started(manual: ManualRuntime): Promise<StartOptions> {
  await waitFor(() => expect(manual.start).toHaveBeenCalledTimes(1));
  return manual.options();
}

/**
 * A runtime the test drives by hand: `start` records the options and stays
 * pending until the test resolves or rejects it. This is how a real adapter
 * behaves — an iframe that is still fetching a wasm, a bundle still streaming —
 * and it is the only way to exercise "the child pressed Home mid-start" and "the
 * start never came back" (the fault injection the resilience task asks for).
 */
interface ManualRuntime {
  start: ReturnType<typeof vi.fn>;
  running: FakeRunning;
  /** The StartOptions the runtime was handed (asserts on them / drives callbacks). */
  options(): StartOptions;
  resolve(): Promise<void>;
  reject(err: Error): Promise<void>;
  progress(fraction: number): Promise<void>;
  trouble(err: Error): Promise<void>;
}

function useManualRuntime(onStart?: (options: StartOptions) => void, kind = 'jsdos'): ManualRuntime {
  const running = makeRunning();
  let captured: StartOptions | null = null;
  let settle: ((running: RunningGame) => void) | null = null;
  let breakOut: ((err: Error) => void) | null = null;

  const start = vi.fn(
    (options: StartOptions): Promise<RunningGame> =>
      new Promise<RunningGame>((resolve, reject) => {
        captured = options;
        settle = resolve;
        breakOut = reject;
        onStart?.(options);
      }),
  );
  registerRuntime({ kind, start });

  const need = (): StartOptions => {
    expect(captured, 'the runtime was asked to start').not.toBeNull();
    return captured as StartOptions;
  };

  return {
    start,
    running,
    options: need,
    resolve: async () => {
      await act(async () => {
        settle?.(running);
        await Promise.resolve();
      });
    },
    reject: async (err: Error) => {
      await act(async () => {
        breakOut?.(err);
        await Promise.resolve();
      });
    },
    progress: async (fraction: number) => {
      await act(async () => {
        captured?.onProgress?.(fraction);
        await Promise.resolve();
      });
    },
    trouble: async (err: Error) => {
      await act(async () => {
        captured?.onTrouble?.(err);
        await Promise.resolve();
      });
    },
  };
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

/** The real shelf and the real play screen in one router: how a child moves. */
function renderShelfAndPlay() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<Shelf />} />
        <Route path="/play/:gameId" element={<PlayScreen />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** PlayScreen with a shortened in-game idle timeout (the idleMenuMs test hook). */
function renderPlayIdle(gameId: string, idleMenuMs: number) {
  return render(
    <MemoryRouter initialEntries={[`/play/${gameId}`]}>
      <Routes>
        <Route path="/play/:gameId" element={<PlayScreen idleMenuMs={idleMenuMs} />} />
        <Route path="/" element={<div data-testid="shelf-marker" />} />
      </Routes>
    </MemoryRouter>,
  );
}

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
  removeSpeechStub();
  __resetSpeechForTests();
  await setSetting('setupDone', true);
});

afterEach(() => {
  cleanup();
  clearRuntimes();
  removeSpeechStub();
  __resetSpeechForTests();
  delete window.__RL_WATCHDOG_MS;
  vi.useRealTimers();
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

  it('sends grown-ups from the plain "Grown-ups" word to the lock screen', async () => {
    renderShelf();
    const door = await screen.findByTestId('parent-gear');
    expect(door.textContent).toBe('Grown-ups');
    expect(door.querySelector('svg')).toBeNull(); // no icon for a child to mine-sweep
    fireEvent.click(door);
    expect(await screen.findByTestId('login-marker')).toBeTruthy();
  });

  it('says the empty shelf out loud', async () => {
    const speech = installSpeechStub();
    renderShelf();
    await screen.findByTestId('shelf-empty');
    await waitFor(() =>
      expect(speech.spoken).toContain('No games yet! Ask a grown-up to add some.'),
    );
  });

  it('says a tile name 300ms after the pointer reaches it, and again on press', async () => {
    const speech = installSpeechStub();
    await db.games.add(makeGame({ id: 'msb', title: 'Magic School Bus' }));
    renderShelfAndPlay();

    const tile = await screen.findByTestId('shelf-tile-msb');
    fireEvent.pointerEnter(tile);
    expect(speech.spoken).toEqual([]); // debounced, not on every mouse move
    await wait(400);
    expect(speech.spoken).toEqual(['Magic School Bus']);
    expect(speech.utterances[0].rate).toBe(0.95);
    expect(speech.utterances[0].pitch).toBe(1.1);
    expect(speech.utterances[0].voice).toBeTruthy(); // an English voice was picked

    fireEvent.click(tile);
    expect(speech.spoken[1]).toBe(`Magic School Bus! Let's go!`);
  });

  it('stays quiet when the pointer leaves before the tile-name debounce', async () => {
    const speech = installSpeechStub();
    await db.games.add(makeGame({ id: 'msb', title: 'Magic School Bus' }));
    renderShelfAndPlay();

    const tile = await screen.findByTestId('shelf-tile-msb');
    fireEvent.pointerEnter(tile);
    fireEvent.pointerLeave(tile);
    await wait(400);
    expect(speech.spoken).toEqual([]);
  });

  it('nudges an idle child: Twinkle wiggles at 10s, the last-played tile glows 30s later', async () => {
    const speech = installSpeechStub();
    await db.games.bulkAdd([
      makeGame({ id: 'older', title: 'Older', lastPlayedAt: 1_000 }),
      makeGame({ id: 'newest', title: 'Newest', lastPlayedAt: 2_000 }),
    ]);
    renderShelfAndPlay();
    await screen.findByTestId('shelf-tile-newest');

    vi.useFakeTimers();
    fireEvent.pointerMove(window); // any input restarts the idle clock
    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(speech.spoken).not.toContain('Tap a picture to play!');

    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(speech.spoken).toContain('Tap a picture to play!');
    expect(document.querySelector('.ui-twinkle--wiggle')).toBeTruthy();
    expect(screen.getByTestId('shelf-tile-newest').getAttribute('data-nudged')).toBeNull();

    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    const ringed = screen.getByTestId('shelf-tile-newest'); // newest play gets the ring
    expect(ringed.getAttribute('data-nudged')).toBe('on');
    expect(ringed.className).toContain('child-shelf__tile--ring');
    expect(screen.getByTestId('shelf-tile-older').getAttribute('data-nudged')).toBeNull();
    vi.useRealTimers();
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
    expect(overlay.textContent).toContain('Stop playing?');
    expect(overlay.textContent).toContain('Back to my games');
    expect(overlay.textContent).toContain('Keep playing');
    expect(screen.queryByTestId('play-home')).toBeNull();

    fireEvent.click(screen.getByTestId('done-keep-playing'));
    expect(running.resume).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('done-overlay')).toBeNull();
    expect(screen.getByTestId('play-home')).toBeTruthy();
    expect(running.save).toHaveBeenCalledTimes(0);
  });

  it('gives the game the keyboard when it starts, after "Keep playing", and when the window comes back', async () => {
    const running = makeRunning();
    useFakeRuntime(running);

    renderPlay('msb');
    await screen.findByTestId('play-home');
    await wait(400); // PlayScreen focuses on the next frame, and once more after js-dos' overlay fades
    expect(focusCalls(running), 'the game gets the keyboard when the loading screen goes').toBeGreaterThan(0);

    // The pause overlay must not eat it: its "Keep playing" button is focused
    // and is unmounted by the same click, so focus has to come back to the game.
    fireEvent.click(screen.getByTestId('play-home'));
    await screen.findByTestId('done-overlay');
    const beforeResume = focusCalls(running);
    fireEvent.click(screen.getByTestId('done-keep-playing'));
    expect(running.resume).toHaveBeenCalledTimes(1);
    await wait(400);
    expect(focusCalls(running), '"Keep playing" hands the keyboard back to the game').toBeGreaterThan(beforeResume);

    // Coming back to the window from another app, mid-game: same.
    const afterResume = focusCalls(running);
    window.dispatchEvent(new Event('focus'));
    await wait(400);
    expect(focusCalls(running), 'a window that regains focus gives the keys back to the game').toBeGreaterThan(afterResume);
  });

  it('does not grab the keyboard back while the pause overlay is open', async () => {
    const running = makeRunning();
    useFakeRuntime(running);

    renderPlay('msb');
    await screen.findByTestId('play-home');
    await wait(400);

    fireEvent.click(screen.getByTestId('play-home'));
    await screen.findByTestId('done-overlay');
    const whilePaused = focusCalls(running);
    window.dispatchEvent(new Event('focus'));
    fireEvent.focus(screen.getByTestId('done-keep-playing'));
    await wait(400);
    expect(focusCalls(running), 'the overlay keeps its button focused so Enter/Space continues').toBe(whilePaused);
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

  it('speaks the two choices and puts the big "Keep going" card on the right', async () => {
    const speech = installSpeechStub();
    useFakeRuntime(makeRunning());
    await db.saves.add({
      gameId: 'msb',
      createdAt: 1_700_000_000_000,
      kind: 'snapshot',
      opfsPath: 'saves/msb/x.bin',
    });

    renderPlay('msb');
    await waitFor(() => expect(speech.spoken).toContain('Keep going, or start over?'));

    const keepGoing = screen.getByTestId('ready-keep-going');
    const startOver = screen.getByTestId('ready-start-over');
    // continue is the right-hand choice here and in the overlay
    expect(keepGoing.compareDocumentPosition(startOver) & Node.DOCUMENT_POSITION_PRECEDING).toBeGreaterThan(0);
    expect(keepGoing.className).toContain('child-ready__card--go');
    expect(startOver.className).toContain('child-ready__card--plain');
  });

  it('speaks the loading line exactly once per launch', async () => {
    const speech = installSpeechStub();
    useFakeRuntime(makeRunning());

    renderPlay('msb');
    expect(await screen.findByTestId('play-loading')).toBeTruthy();
    await waitFor(() => expect(speech.spoken).toContain('Getting your game ready!'));
    expect(speech.spoken.filter((line) => line === 'Getting your game ready!')).toHaveLength(1);
  });

  it('pauses to the overlay after 5 minutes of no input; Keep playing resumes', async () => {
    const running = makeRunning();
    useFakeRuntime(running);
    renderPlayIdle('msb', 80);

    await screen.findByTestId('play-home');
    expect(screen.queryByTestId('done-overlay')).toBeNull();
    await wait(200); // the child walked away: no keyboard, no mouse

    expect(await screen.findByTestId('done-overlay')).toBeTruthy();
    expect(running.pause).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('done-keep-playing'));
    expect(screen.queryByTestId('done-overlay')).toBeNull();
    expect(running.resume).toHaveBeenCalledTimes(1);
  });

  it('never starts two runtimes when the tile is hammered and Home pressed fast', async () => {
    const running = makeRunning();
    const { start } = useFakeRuntime(running);

    renderShelfAndPlay(); // 'msb' was added by the describe-level fixture
    const tile = await screen.findByTestId('shelf-tile-msb');
    for (let i = 0; i < 10; i += 1) fireEvent.click(tile); // ten hammers, one navigation

    await screen.findByTestId('play-home');
    expect(start).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('play-home')); // Home asks first
    fireEvent.click(await screen.findByTestId('done-home')); // then leaves

    expect(await screen.findByTestId('child-home')).toBeTruthy();
    await waitFor(() => expect(running.stop).toHaveBeenCalledTimes(1));
    expect(start).toHaveBeenCalledTimes(1);
    expect(running.save).toHaveBeenCalledTimes(1);
  });

  it('goes to Trouble when another window already holds the runtime Web Lock', async () => {
    const real = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        // ifAvailable: a busy lock comes back as `null`, never queued
        request: (_name: string, _opts: unknown, callback: (lock: { name: string } | null) => unknown) =>
          Promise.resolve(callback(null)),
      },
    });

    try {
      const running = makeRunning();
      const { start } = useFakeRuntime(running);
      renderPlayWithHomeStub('msb');
      expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
      expect(start).toHaveBeenCalledTimes(0);
      const logs = await readLogs({ gameId: 'msb' });
      expect(logs[0].message).toContain('already open');
    } finally {
      if (real) Object.defineProperty(navigator, 'locks', real);
      else delete (navigator as unknown as { locks?: unknown }).locks;
    }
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
    const speech = installSpeechStub();
    const running = makeRunning();
    const { start } = useFakeRuntime(running);

    renderPlayWithHomeStub('nope');
    const trouble = await screen.findByTestId('trouble-screen');
    expect(trouble.textContent).toContain('Uh-oh! This game needs a grown-up.');
    await waitFor(() => expect(speech.spoken).toContain('Uh-oh. This game needs a grown-up.'));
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

/**
 * The "My saved game" hint (docs/design.md "Playing", docs/adr/0010). A child
 * who picked "Keep going" on a Humongous game is back at the opening cutscene
 * with their save files on the machine, and the only door into them is the
 * game's own Load panel — `L`, a key a 7-year-old neither knows nor reads about.
 * The hint is one picture button that presses that key for them: it appears 4 s
 * after the first frame, only when the runtime really has something to open and
 * the generation the child continued holds save files, says one line, pulses
 * once, and removes itself.
 */
describe('PlayScreen — the "My saved game" hint', () => {
  const HINT_LINE = 'Tap the star to go back to your saved game!';

  beforeEach(async () => {
    await db.games.add(makeGame({ id: 'putt', title: 'Putt-Putt', runtime: 'scummvm' }));
    await db.games.add(makeGame({ id: 'counter', title: 'Counter' }));
  });

  /** A running game whose runtime can open the game's own load screen. */
  function makeResumable() {
    return { ...makeRunning(), openLoadScreen: vi.fn((): void => {}) } satisfies RunningGame;
  }

  function useResumableRuntime(running: RunningGame, kind = 'scummvm'): void {
    const runtime: Runtime = {
      kind,
      start: async (options: StartOptions): Promise<RunningGame> => {
        options.onProgress?.(0.5);
        return running;
      },
    };
    registerRuntime(runtime);
  }

  function addGeneration(gameId: string, kind: SaveKind): Promise<number> {
    return db.saves.add({ gameId, createdAt: 1_700_000_000_000, kind, opfsPath: `saves/${gameId}/1.bin` });
  }

  /** The clocks the hint is judged by (fake timers, so 60 s is not slow). */
  function tick(ms: number): void {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  /**
   * The whole launch, under a fake clock. The timers have to be installed
   * before the click: the hint's 4 s clock is armed when the first frame goes
   * up, so a clock that only starts being fake afterwards would miss it. The
   * launch is microtasks all the way down (Web Lock → start() → a resolved
   * promise), so flushing those is enough to get to `playing`.
   */
  async function keepGoingUnderFakeClock(): Promise<void> {
    vi.useFakeTimers();
    fireEvent.click(screen.getByTestId('ready-keep-going'));
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    expect(screen.getByTestId('play-home'), 'the first frame is up').toBeTruthy();
    expect(screen.queryByTestId('resume-hint'), 'not one second before the engine settled').toBeNull();
  }

  /** Get Ready for a game that has a save; the real clock is still running. */
  async function openGetReady(gameId: string): Promise<void> {
    renderPlay(gameId);
    expect(await screen.findByTestId('ready-keep-going')).toBeTruthy();
  }

  it('appears 4 s after the first frame and says its line once', async () => {
    const speech = installSpeechStub();
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    await openGetReady('putt');
    await keepGoingUnderFakeClock();

    tick(3_900);
    expect(screen.queryByTestId('resume-hint'), '3.9 s is not 4 s').toBeNull();

    tick(200);
    const hint = screen.getByTestId('resume-hint');
    expect(hint.textContent).toContain('My saved game');
    expect(hint.querySelector('svg'), 'the pictogram carries the meaning').toBeTruthy();
    expect(speech.spoken.filter((line) => line === HINT_LINE)).toHaveLength(1);
    expect(document.activeElement, 'it does not steal the game keyboard').not.toBe(hint);
    vi.useRealTimers();
  });

  it('opens the game panel exactly once however hard it is mashed, then never again', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    await openGetReady('putt');
    await keepGoingUnderFakeClock();
    tick(4_000);

    const hint = screen.getByTestId('resume-hint');
    for (let tap = 0; tap < 10; tap += 1) fireEvent.click(hint);

    expect(running.openLoadScreen, 'ten taps, one key press').toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('resume-hint'), 'a used hint is gone').toBeNull();
    tick(120_000);
    expect(screen.queryByTestId('resume-hint'), 'it does not come back later this session').toBeNull();
    vi.useRealTimers();
  });

  it('goes away by itself after a minute without ever being tapped', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    await openGetReady('putt');
    await keepGoingUnderFakeClock();
    tick(4_000);
    expect(screen.getByTestId('resume-hint')).toBeTruthy();

    tick(59_000);
    expect(screen.queryByTestId('resume-hint'), '59 s: still there, it is the child call').toBeTruthy();
    tick(2_000);
    expect(screen.queryByTestId('resume-hint'), 'a minute is the limit').toBeNull();
    expect(running.openLoadScreen, 'dismissing is not pressing the key').toHaveBeenCalledTimes(0);
    vi.useRealTimers();
  });

  it('never appears after Start over', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    renderPlay('putt');
    fireEvent.click(await screen.findByTestId('ready-start-over'));
    vi.useFakeTimers();
    for (let i = 0; i < 8; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
    }
    expect(screen.getByTestId('play-home')).toBeTruthy();

    tick(65_000);
    expect(screen.queryByTestId('resume-hint'), 'a fresh game has no saved spot to go back to').toBeNull();
    expect(running.openLoadScreen).toHaveBeenCalledTimes(0);
    vi.useRealTimers();
  });

  it('never appears for a runtime with nothing to open (js-dos)', async () => {
    const running = makeRunning(); // no openLoadScreen at all
    useResumableRuntime(running, 'jsdos');
    await addGeneration('counter', 'fs');

    await openGetReady('counter');
    await keepGoingUnderFakeClock();

    tick(65_000);
    expect(screen.queryByTestId('resume-hint'), 'a DOS snapshot game resumes by itself; no button, no L').toBeNull();
    vi.useRealTimers();
  });

  it('never appears when the generation holds no save files (a state snapshot)', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'snapshot');

    await openGetReady('putt');
    await keepGoingUnderFakeClock();

    tick(65_000);
    expect(screen.queryByTestId('resume-hint'), 'a Load panel with nothing in it is not a promise').toBeNull();
    expect(running.openLoadScreen).toHaveBeenCalledTimes(0);
    vi.useRealTimers();
  });

  it('is gone when Home opens the menu and does not return after Keep playing', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    renderPlayWithHomeStub('putt');
    await screen.findByTestId('ready-keep-going');
    await keepGoingUnderFakeClock();
    tick(4_000);
    expect(screen.getByTestId('resume-hint')).toBeTruthy();

    fireEvent.click(screen.getByTestId('play-home')); // Home/overlay open = the hint is done
    expect(screen.queryByTestId('done-overlay')).toBeTruthy();
    expect(screen.queryByTestId('resume-hint')).toBeNull();

    fireEvent.click(screen.getByTestId('done-keep-playing'));
    tick(65_000);
    expect(screen.queryByTestId('resume-hint'), 'one hint per session').toBeNull();
    vi.useRealTimers();
  });

  it('is gone the first time the child plays on', async () => {
    const running = makeResumable();
    useResumableRuntime(running);
    await addGeneration('putt', 'fs');

    await openGetReady('putt');
    await keepGoingUnderFakeClock();
    tick(4_000);
    expect(screen.getByTestId('resume-hint')).toBeTruthy();

    const stage = document.querySelector('.child-stage');
    expect(stage).toBeTruthy();
    fireEvent.pointerDown(stage as HTMLElement); // they chose to play, not to load

    expect(screen.queryByTestId('resume-hint')).toBeNull();
    tick(30_000);
    expect(screen.queryByTestId('resume-hint'), 'they said play on once, and meant it').toBeNull();
    vi.useRealTimers();
  });
});

/**
 * The child is never stuck (docs/design.md "Get Ready" / "Trouble"). Found
 * walking the production build: the ScummVM wasm failed to fetch, `start()` never
 * came back, and the loading screen had no button at all
 * (`docs/screenshots/walk/before/02-loading-stuck-no-home.png`).
 */
describe('PlayScreen — never stuck', () => {
  beforeEach(async () => {
    await db.games.add(makeGame({ id: 'msb', title: 'Magic School Bus' }));
  });

  it('has a Home button on the loading screen that stops a start still in flight', async () => {
    // A runtime mid-start has already put its own surface in the DOM (an iframe
    // for ScummVM, a host div for js-dos) — that is the orphan to prove against.
    const manual = useManualRuntime((options) => {
      const frame = document.createElement('iframe');
      frame.title = 'half-booted engine';
      options.container.appendChild(frame);
    });
    window.__RL_WATCHDOG_MS = 60_000; // this start is slow, not dead: no watchdog here

    renderPlayWithHomeStub('msb');
    const home = await screen.findByTestId('loading-home');
    expect(screen.getByTestId('play-loading')).toBeTruthy();
    const options = await started(manual); // the start is in flight now

    fireEvent.click(home);

    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    expect(document.querySelectorAll('iframe'), 'no orphaned iframe left behind').toHaveLength(0);
    expect(options.container.children, 'the half-booted surface is taken out, not just unmounted').toHaveLength(0);
    expect(screen.queryByTestId('play-saving'), 'nothing was played, so nothing is saved').toBeNull();

    // The start that was in flight resolves *after* the child left: it gets stopped.
    await manual.resolve();
    expect(manual.start).toHaveBeenCalledTimes(1);
    expect(manual.running.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('play-home'), 'a game the child left does not come back').toBeNull();
    expect(screen.queryByTestId('trouble-screen'), 'leaving on purpose is not a problem').toBeNull();
  });

  it('navigates once when a child hammers the loading Home ten times', async () => {
    const manual = useManualRuntime((options) => {
      options.container.appendChild(document.createElement('iframe'));
    });
    window.__RL_WATCHDOG_MS = 60_000;

    renderPlayWithHomeStub('msb');
    const home = await screen.findByTestId('loading-home');
    await started(manual);
    for (let tap = 0; tap < 10; tap += 1) fireEvent.click(home);

    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    await wait(60); // a second navigation or a second launch would still show up
    expect(manual.start).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('play-loading')).toBeNull();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('has the same Home on Get Ready, and leaving there never starts the game', async () => {
    await db.saves.add({ gameId: 'msb', createdAt: 1_700_000_000_000, kind: 'snapshot', opfsPath: 'saves/msb/x.bin' });
    const manual = useManualRuntime();

    renderPlayWithHomeStub('msb');
    const ready = await screen.findByTestId('get-ready');
    expect(within(ready).getByTestId('loading-home')).toBeTruthy();

    fireEvent.click(screen.getByTestId('loading-home'));

    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
    expect(manual.start).toHaveBeenCalledTimes(0);
  });

  it('turns a start that never comes back into Trouble, with the reason in the log', async () => {
    window.__RL_WATCHDOG_MS = { startMs: 300, silenceMs: 200 }; // 90 s / 45 s, timed down
    const manual = useManualRuntime(); // start() stays pending, and says nothing

    renderPlayWithHomeStub('msb');
    await started(manual);
    expect(screen.getByTestId('play-loading')).toBeTruthy();
    await wait(200);
    expect(screen.queryByTestId('trouble-screen'), '300 ms of silence is not a dead game yet').toBeNull();

    await wait(700);
    expect(screen.getByTestId('trouble-screen')).toBeTruthy();
    const logs = await readLogs({ gameId: 'msb' });
    expect(logs[0].message, 'the log names the runtime kind and the last progress').toMatch(
      /not starting.*jsdos.*last progress none/,
    );
    expect(String(logs[0].detail)).toContain('watchdog');
    expect(manual.start).toHaveBeenCalledTimes(1);

    // and the Trouble screen is the way out it already had
    fireEvent.click(screen.getByTestId('trouble-home'));
    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
  });

  it('does not trip the watchdog while the game keeps reporting progress', async () => {
    window.__RL_WATCHDOG_MS = { startMs: 300, silenceMs: 250 };
    const manual = useManualRuntime();

    renderPlayWithHomeStub('msb');
    await started(manual);
    for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
      await wait(150); // a 371 MB bundle: alive, just slow
      await manual.progress(fraction);
    }

    expect(screen.getByTestId('play-loading'), 'progress is proof of life, past the 90 s mark too').toBeTruthy();
    expect(screen.queryByTestId('trouble-screen')).toBeNull();
    expect((await readLogs({ gameId: 'msb' })).length).toBe(0);
    expect(screen.getByTestId('ui-progress').getAttribute('aria-valuenow')).toBe('0.8');

    await manual.resolve();
    expect(await screen.findByTestId('play-home')).toBeTruthy();
  });

  it('watches over the ScummVM runtime the same way (both kinds land on Trouble)', async () => {
    // The state machine does not know runtimes, but the *log line* has to say
    // which one went quiet, so a parent can read it: exercised with a second kind.
    await db.games.add(makeGame({ id: 'putt', runtime: 'scummvm' }));
    window.__RL_WATCHDOG_MS = { startMs: 300, silenceMs: 200 };
    const manual = useManualRuntime(undefined, 'scummvm'); // never resolves, never speaks

    renderPlayWithHomeStub('putt');
    await started(manual);
    await wait(900);

    expect(screen.getByTestId('trouble-screen')).toBeTruthy();
    const logs = await readLogs({ gameId: 'putt' });
    expect(logs[0].message, 'the log names the runtime kind and the last progress').toMatch(
      /not starting.*scummvm.*last progress none/,
    );
    fireEvent.click(screen.getByTestId('trouble-home'));
    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
  });

  it('shows Trouble when the runtime rejects the start, and logs the reason', async () => {
    const manual = useManualRuntime();

    renderPlayWithHomeStub('msb');
    await started(manual);
    await manual.reject(new Error('both async and sync fetching of the wasm failed'));

    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    const logs = await readLogs({ gameId: 'msb' });
    expect(String(logs[0].detail)).toContain('fetching of the wasm failed');
    expect(screen.getByTestId('trouble-home')).toBeTruthy();
    expect(manual.running.stop, 'a start that failed never produced a game to stop').toHaveBeenCalledTimes(0);
  });

  it('shows Trouble when the engine dies after it started, and stops it once', async () => {
    const manual = useManualRuntime();

    renderPlayWithHomeStub('msb');
    await started(manual);
    await manual.resolve();
    await screen.findByTestId('play-home');

    await manual.trouble(new Error('the game engine stopped')); // host Module.onAbort → onTrouble

    expect(await screen.findByTestId('trouble-screen')).toBeTruthy();
    expect(manual.running.stop).toHaveBeenCalledTimes(1);
    expect(manual.running.save, 'a dead engine is not asked to save').toHaveBeenCalledTimes(0);
    fireEvent.click(screen.getByTestId('trouble-home'));
    expect(await screen.findByTestId('shelf-marker')).toBeTruthy();
  });
});
