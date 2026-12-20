/**
 * ADR 0030's one relaunch also covers a game whose launcher the app presses (ADR 0025).
 *
 * Measured 2026-12-20: Math Blaster 6-9's first launch after an install trapped ~6 s in, four times out of
 * four, while the loading screen covered its scripted launch; each became a Trouble screen, and the next
 * launch played. The cover keeps the phase at "loading", which the relaunch gate did not count as starting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import { readLogs } from '../../src/lib/log';
import type { GameRecord, SaveRecord } from '../../src/lib/types';
import {
  clearRuntimes,
  registerRuntime,
  type LaunchScriptOutcome,
  type RunningGame,
  type RunningLaunchScript,
  type StartOptions,
} from '../../src/runtime';
import PlayScreen from '../../src/child/PlayScreen';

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

function fakeScript(of: number) {
  let settle!: (outcome: LaunchScriptOutcome) => void;
  const done = new Promise<LaunchScriptOutcome>((resolve) => {
    settle = resolve;
  });
  const script: RunningLaunchScript = {
    of,
    ran: () => 0,
    done,
    onStep: () => () => {},
    setCovered: () => {},
  };
  return { script, end: () => settle({ ran: 0, of, aborted: 'stopped' as LaunchScriptOutcome['aborted'] }) };
}

function crashError() {
  return Object.assign(new Error('the game stopped working: the emulator crashed (Uncaught RuntimeError: null function)'), {
    name: 'EmulatorCrashError',
    emulatorCrashed: true,
    msSinceStart: 6_200,
    guestTookInput: false,
    earlyRelaunch: true,
  });
}

interface Session {
  options: StartOptions;
  running: RunningGame & { focus: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
  script: ReturnType<typeof fakeScript>;
}

function useScriptedRuntime(): { sessions: Session[]; start: ReturnType<typeof vi.fn> } {
  const sessions: Session[] = [];
  const start = vi.fn(async (options: StartOptions): Promise<RunningGame> => {
    const script = fakeScript(6);
    const session: Session = {
      options,
      script,
      running: {
        pause: vi.fn((): void => {}),
        resume: vi.fn((): void => {}),
        save: vi.fn(async (): Promise<SaveRecord | null> => null),
        screenshot: vi.fn(async (): Promise<Blob | null> => null),
        // Stopping a session ends its launcher script, as the runtime's watch does.
        stop: vi.fn(async (): Promise<void> => {
          script.end();
        }),
        focus: vi.fn((): void => {}),
        launchScript: script.script,
      },
    };
    sessions.push(session);
    options.onProgress?.(0.9);
    return session.running;
  });
  registerRuntime({ kind: 'jsdos', start });
  return { sessions, start };
}

beforeEach(async () => {
  await clearAllTables();
  clearRuntimes();
  await setSetting('setupDone', true);
  await db.games.add(makeGame('mb69'));
});

afterEach(() => {
  cleanup();
  clearRuntimes();
});

describe('PlayScreen — an early crash behind the launcher cover', () => {
  it('relaunches once instead of showing Trouble, and the stopped session never takes the screen', async () => {
    const runtime = useScriptedRuntime();
    render(
      <MemoryRouter initialEntries={['/play/mb69']}>
        <Routes>
          <Route path="/play/:gameId" element={<PlayScreen />} />
          <Route path="/" element={<div data-testid="shelf-marker" />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('play-loading').getAttribute('data-launch-cover')).toBe('true'));

    await act(async () => {
      runtime.sessions[0]!.options.onTrouble?.(crashError());
      await Promise.resolve();
    });

    await waitFor(() => expect(runtime.start).toHaveBeenCalledTimes(2));
    expect(runtime.sessions[0]!.running.stop).toHaveBeenCalled();
    expect(screen.queryByTestId('trouble-screen')).toBeNull();
    // The second session's cover is up; the first session's ended script must not have
    // switched the screen to playing or handed it the keyboard.
    await waitFor(() => expect(screen.getByTestId('play-loading').getAttribute('data-launch-cover')).toBe('true'));
    expect(screen.queryByTestId('play-home')).toBeNull();
    expect(runtime.sessions[0]!.running.focus).not.toHaveBeenCalled();

    // The second script finishes: now the child plays.
    await act(async () => {
      runtime.sessions[1]!.script.end();
      await Promise.resolve();
    });
    await screen.findByTestId('play-home');

    const logs = await readLogs({ gameId: 'mb69' });
    expect(logs.find((entry) => entry.level === 'warn')?.message).toBe(
      'Play: the emulator crashed while starting, so the app started it again',
    );
    expect(logs.filter((entry) => entry.level === 'error')).toEqual([]);
  });
});
