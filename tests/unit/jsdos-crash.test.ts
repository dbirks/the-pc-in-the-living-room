/**
 * The emulator thread can die mid-game (msb-ocean, math-blaster-6-9: `RuntimeError: unreachable`).
 * That surfaces only as the js-dos Worker's `error` event; watchWorkerErrors re-broadcasts it on the
 * window so jsdos.ts can send the child to the Trouble screen.
 */
import { describe, expect, it } from 'vitest';
import { WORKER_ERROR_EVENT, watchWorkerErrors } from '../../src/runtime/jsdos';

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
