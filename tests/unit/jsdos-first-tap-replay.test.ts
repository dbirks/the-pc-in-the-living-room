/**
 * The first-tap replay (docs/adr/0023, Update 2026-12-08 busytown-aim).
 *
 * Twelve fresh boots through the app measured the eaten first tap as an AGE
 * effect, not a wire effect: the first tap into a fresh screen is eaten at 2-3 %
 * of the picture at ages 2 s, 8 s and 20 s (both aims, idle 0.58 %); the same
 * tap at age 45 s opens a place (94.8-97.3 %, 12/12 row bands); and the second
 * tap exactly 16 s after an eaten one opened in six of six boots at the same
 * numbers. The game ignores input until its screen has settled; the eaten tap
 * wakes it, and a press sixteen seconds after the wake is the press that lands.
 *
 * `attachPointerInput` therefore replays the first tap gesture once,
 * `retryFirstTapMs` after the session's first press, and cancels that replay
 * the moment the child taps again themselves. The js-dos launch path arms it
 * only for a relative wire that declares its own vertical ratio — the DOS
 * fingerprint, today only `busytown-1993` — so every other recipe keeps the
 * wire it was measured with. These tests pin the shape and the silence.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { attachPointerInput, POINTER_FIRST_TAP } from '../../src/runtime/jsdos';

/** A host element that records its listeners (same device as jsdos-pointer.test.ts). */
function fakeHost(box: { left: number; top: number; width: number; height: number }) {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const on = (type: string, fn: (event: unknown) => void): void => {
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  };
  const host = {
    canvas: { getBoundingClientRect: () => ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: box.left, y: box.top }) },
    addEventListener: (type: string, fn: (event: unknown) => void) => on(type, fn),
    removeEventListener: (type: string, fn: (event: unknown) => void) => {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    querySelector: () => host.canvas,
    fire(type: string, event: Record<string, unknown>): void {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return host;
}

function tap(clientX: number, clientY: number, pointerId = 1): Record<string, unknown> {
  return { isTrusted: true, clientX, clientY, pointerId, stopPropagation: () => undefined };
}

function fakeCi(width = 640, height = 480) {
  const sent: { kind: string; x?: number; y?: number; button?: number; pressed?: boolean }[] = [];
  return {
    sent,
    width: () => width,
    height: () => height,
    pause: () => undefined,
    resume: () => undefined,
    exit: async () => undefined,
    screenshot: async () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 } as unknown as ImageData),
    events: () => ({}),
    sendMouseMotion: (x: number, y: number) => sent.push({ kind: 'absolute', x, y }),
    sendMouseRelativeMotion: (x: number, y: number) => sent.push({ kind: 'relative', x, y }),
    sendMouseButton: (button: number, pressed: boolean) => sent.push({ kind: 'button', button, pressed }),
  };
}

async function settle(ms = 1200): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

const RETRY_MS = 3000; // the tests shrink the 16 s; the shipped value is POINTER_FIRST_TAP.retryMs
const BUSYTOWN = {
  mode: 'relative' as const,
  scale: 1,
  scaleY: 0.5,
  chunkMickeys: 120,
  flushMs: 150,
  retryFirstTapMs: RETRY_MS,
};
/** A Win 3.1 relative recipe: a ratio pair is not declared, so no replay. */
const WIN31 = {
  mode: 'relative' as const,
  scale: 2,
  chunkMickeys: 120,
  flushMs: 150,
};

describe('attachPointerInput: the first-tap replay (ADR 0023 Update)', () => {
  beforeAll(() => {
    Object.defineProperty(document, 'pointerLockElement', { value: null, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('replays the first tap once: anchor, walk, press, a 450 ms hold, release', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, BUSYTOWN);
    host.fire('pointerdown', tap(320, 240));
    host.fire('pointerup', tap(320, 240));
    await settle();
    const first = [...ci.sent];
    expect(first.filter((s) => s.kind === 'button')).toEqual([
      { kind: 'button', button: 0, pressed: true },
      { kind: 'button', button: 0, pressed: false },
    ]);
    ci.sent.length = 0;

    // The replay fires at retryFirstTapMs (t = RETRY_MS), walks (2 × 150 ms of
    // pacing) and presses at t = RETRY_MS + 300. The clock already stands at
    // the 1200 ms of the first `settle`, so advance exactly to the press.
    await vi.advanceTimersByTimeAsync(RETRY_MS + 300 - 1200);
    const moves = ci.sent.filter((s) => s.kind === 'relative');
    expect(moves.length).toBeGreaterThan(0);
    let anchorEnd = 0;
    while (anchorEnd < moves.length && (moves[anchorEnd]!.x ?? 0) < 0) anchorEnd += 1;
    expect(anchorEnd).toBeGreaterThan(0); // it re-homed first, like every tap
    const walk = moves.slice(anchorEnd).reduce((acc, m) => ({ x: acc.x + (m.x ?? 0), y: acc.y + (m.y ?? 0) }), { x: 0, y: 0 });
    // (320,240) guest px at 1 px/mickey in x and 0.5 in y: 320 east, 480 south.
    expect(walk).toEqual({ x: 320, y: 480 });
    const buttons = ci.sent.filter((s) => s.kind === 'button');
    expect(buttons[0]).toEqual({ kind: 'button', button: 0, pressed: true });
    expect(buttons.length).toBe(1); // still held: the replay press is not a 12 ms click
    await settle(POINTER_FIRST_TAP.holdMs);
    expect(ci.sent.filter((s) => s.kind === 'button')).toEqual([
      { kind: 'button', button: 0, pressed: true },
      { kind: 'button', button: 0, pressed: false },
    ]);

    // Exactly one replay: more time, more nothing.
    ci.sent.length = 0;
    await settle(10 * RETRY_MS);
    expect(ci.sent).toEqual([]);
  });

  it('cancels the replay when the child taps again: no ghost click', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, BUSYTOWN);
    host.fire('pointerdown', tap(320, 240));
    host.fire('pointerup', tap(320, 240));
    await settle();
    host.fire('pointerdown', tap(320, 240)); // the child's own second tap
    host.fire('pointerup', tap(320, 240));
    await settle();
    ci.sent.length = 0;
    await settle(10 * RETRY_MS);
    expect(ci.sent).toEqual([]); // and it does not come back later either
  });

  it('is off when the option is absent — the Win 3.1 relative wire is untouched', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    attachPointerInput(host as unknown as HTMLElement, ci as never, WIN31);
    host.fire('pointerdown', tap(320, 240));
    host.fire('pointerup', tap(320, 240));
    await settle();
    ci.sent.length = 0;
    await settle(10 * RETRY_MS);
    expect(ci.sent).toEqual([]);
  });

  it('detaching cancels a pending replay', async () => {
    vi.useFakeTimers();
    const host = fakeHost({ left: 0, top: 0, width: 640, height: 480 });
    const ci = fakeCi();
    const detach = attachPointerInput(host as unknown as HTMLElement, ci as never, BUSYTOWN);
    host.fire('pointerdown', tap(320, 240));
    host.fire('pointerup', tap(320, 240));
    await settle();
    detach();
    ci.sent.length = 0;
    await settle(10 * RETRY_MS);
    expect(ci.sent).toEqual([]);
  });
});
