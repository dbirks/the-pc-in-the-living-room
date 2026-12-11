/**
 * The emulator thread can die mid-game (msb-ocean, math-blaster-6-9: `RuntimeError: unreachable`).
 * That surfaces only as the js-dos Worker's `error` event; watchWorkerErrors re-broadcasts it on the
 * window so jsdos.ts can send the child to the Trouble screen.
 */
import { describe, expect, it } from 'vitest';
import {
  earlyEmulatorCrash,
  EARLY_CRASH_MS,
  EmulatorCrashError,
  PictureNeverReachedScreenError,
  WORKER_ERROR_EVENT,
  watchWorkerErrors,
} from '../../src/runtime/jsdos';

class FakeWorker extends EventTarget {
  constructor(public url: string | URL) {
    super();
  }
}

describe('watchWorkerErrors', () => {
  it('re-broadcasts a worker error as a window event, once wrapped', () => {
    const target = new EventTarget() as EventTarget & { Worker?: typeof Worker };
    target.Worker = FakeWorker as unknown as typeof Worker;
    watchWorkerErrors(target);
    watchWorkerErrors(target); // idempotent: no double wrap
    const seen: string[] = [];
    target.addEventListener(WORKER_ERROR_EVENT, (event) => seen.push((event as CustomEvent<string>).detail));
    const worker = new target.Worker('blob:x') as unknown as EventTarget;
    const error = new Event('error') as Event & { message?: string };
    error.message = 'Uncaught RuntimeError: unreachable';
    worker.dispatchEvent(error);
    expect(seen).toEqual(['Uncaught RuntimeError: unreachable']);
  });
});

/**
 * The same wrapper also reads the worker's own `ws-exit`, which is the signal a
 * guest-initiated end leaves behind in js-dos 8.5.4 — `events().onExit` is wired to
 * the host's `exit()` promise only. Docs/adr/0029-game-ended.md.
 */
describe('watchWorkerErrors — the exit message', () => {
  it('re-broadcasts ws-exit with the moment the worker was built', async () => {
    const { WORKER_EXIT_EVENT, watchWorkerErrors: watch } = await import('../../src/runtime/jsdos');
    const target = new EventTarget() as EventTarget & { Worker?: typeof Worker };
    target.Worker = FakeWorker as unknown as typeof Worker;
    watch(target);
    const seen: unknown[] = [];
    target.addEventListener(WORKER_EXIT_EVENT, (event) => seen.push((event as CustomEvent).detail));
    const worker = new target.Worker('blob:x') as unknown as EventTarget;
    // A frame first: not every message is a sentence about the session.
    worker.dispatchEvent(message({ name: 'ws-update-lines', props: {} }));
    expect(seen).toEqual([]);
    worker.dispatchEvent(message({ name: 'ws-exit', props: { sessionId: 'session-1' } }));
    expect(seen).toHaveLength(1);
    const detail = seen[0] as { createdAt: number; crashed: boolean };
    expect(detail.createdAt).toBeTypeOf('number');
    expect(detail.crashed).toBe(false);
  });

  it('marks an exit that follows a crash message as a crash, not a finish', async () => {
    const { WORKER_EXIT_EVENT, watchWorkerErrors: watch } = await import('../../src/runtime/jsdos');
    const target = new EventTarget() as EventTarget & { Worker?: typeof Worker };
    target.Worker = FakeWorker as unknown as typeof Worker;
    watch(target);
    const seen: { crashed: boolean }[] = [];
    target.addEventListener(WORKER_EXIT_EVENT, (event) => seen.push((event as CustomEvent<{ crashed: boolean }>).detail));
    const worker = new target.Worker('blob:x') as unknown as EventTarget;
    worker.dispatchEvent(message({ name: 'ws-err', props: { tag: 'ws', message: 'Backend crashed, cause: RuntimeError: unreachable' } }));
    worker.dispatchEvent(message({ name: 'ws-exit', props: {} }));
    expect(seen.map((detail) => detail.crashed)).toEqual([true]);
  });
});

/** A `message` event carrying one js-dos worker protocol message. */
function message(data: unknown): Event {
  const event = new Event('message');
  Object.defineProperty(event, 'data', { value: data });
  return event;
}

/**
 * The same trap, now marked (docs/adr/0030): PlayScreen gives an early one the app's own
 * relaunch and a late one the Trouble screen, and it decides from the error alone — it
 * may not import this lazily loaded module at module scope (docs/ARCHITECTURE.md).
 */
describe('EmulatorCrashError — what the screen is allowed to read off a crash', () => {
  const at = (msSinceStart: number, guestTookInput: boolean): EmulatorCrashError =>
    new EmulatorCrashError('Uncaught RuntimeError: null function', { msSinceStart, guestTookInput, paintedBefore: true });

  it('carries the emulator\'s own words, the moment it landed, and the child\'s input', () => {
    const err = at(10_400, false);
    expect(err.name).toBe('EmulatorCrashError');
    expect(err.message).toContain('the emulator crashed');
    expect(err.message).toContain('Uncaught RuntimeError: null function');
    expect(err.msSinceStart).toBe(10_400);
    expect(err.guestTookInput).toBe(false);
    // ADR 0030's five traps all landed with the DOS banner on the canvas: the picture is
    // not the data-loss gate, the child's own input is.
    expect(err.paintedBefore).toBe(true);
  });

  it('says relaunchable for a trap in the first minute with no input, and not otherwise', () => {
    expect(at(9_500, false).earlyRelaunch).toBe(true);
    expect(at(EARLY_CRASH_MS - 1, false).earlyRelaunch).toBe(true);
    expect(at(10_400, true).earlyRelaunch).toBe(false); // the child had a key into the guest
    expect(at(EARLY_CRASH_MS, false).earlyRelaunch).toBe(false); // mid-game: Keep going may have a state
    expect(at(300_000, true).earlyRelaunch).toBe(false);
  });

  it('is read off an unknown error by the marker pair, and by nothing else', () => {
    expect(earlyEmulatorCrash(at(10_000, false))).toBe(true);
    expect(earlyEmulatorCrash(at(10_000, true))).toBe(false);
    expect(earlyEmulatorCrash(new Error('the game stopped working: the emulator crashed (boom)'))).toBe(false);
    expect(earlyEmulatorCrash(new PictureNeverReachedScreenError())).toBe(false);
    expect(earlyEmulatorCrash(null)).toBe(false);
    expect(earlyEmulatorCrash('the emulator crashed')).toBe(false);
    // A crash that says so but carries no gate is not a licence to restart.
    expect(earlyEmulatorCrash({ emulatorCrashed: true })).toBe(false);
  });
});
