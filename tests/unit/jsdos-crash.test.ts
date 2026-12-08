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
