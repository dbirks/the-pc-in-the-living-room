/**
 * ADR 0028: the wake loop must tell "the child can see the game" apart from "the
 * emulator has a frame".
 *
 * The bug this pins down is the one `docs/adr/0014` mitigated and did not end: a
 * session where `CommandInterface.screenshot()` answers with a bright frame, the
 * settle tail runs, and the canvas in front of the child never receives a pixel
 * (`e2e/play-dos.spec.ts` measured `mean 0.0` for two minutes while the console said
 * `js-dos: first lit frame, settling the picture`). The only signal that separates the
 * two on this build is the draw call: the game canvas is a WebGL context with
 * `preserveDrawingBuffer: false`, so `drawImage`, `readPixels` and `toDataURL` all
 * answer "black" on a *healthy* session too (measured 2026-12-09:
 * `spike-readback2.mjs` → screenshot mean 89, every page-side read 0).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PictureNeverReachedScreenError,
  WEDGE_AFTER_MS,
  wakeDecision,
  type WakeVerdict,
} from '../../src/runtime/jsdos';
import { frameProofOf, frameProofCount, installFrameProof } from '../../src/runtime/frame-proof';

const signals = (over: Partial<{ bufferLit: boolean; draws: number; msSinceCiReady: number; budgetOver: boolean }>) => ({
  bufferLit: false,
  draws: 0,
  msSinceCiReady: 0,
  wedgeAfterMs: WEDGE_AFTER_MS,
  budgetOver: false,
  ...over,
});

describe('wakeDecision (ADR 0028)', () => {
  it('says on-screen only when the emulator is lit *and* the canvas drew', () => {
    expect(wakeDecision(signals({ bufferLit: true, draws: 1 }))).toBe<WakeVerdict>('on-screen');
    expect(wakeDecision(signals({ bufferLit: true, draws: 40, msSinceCiReady: 900 }))).toBe<WakeVerdict>('on-screen');
  });

  it('does not believe a lit buffer on its own, however bright or old', () => {
    // The exact shape of the wedged "Keep going" session: ci.screenshot() lit, the screen
    // black. Waiting forever was the old bug; a session that has not drawn is decided on
    // the clock, because asking the emulator again is a readPixels on a stalled GPU.
    expect(wakeDecision(signals({ bufferLit: true, draws: 0, msSinceCiReady: 1_000 }))).toBe<WakeVerdict>('waiting');
    expect(wakeDecision(signals({ bufferLit: false, draws: 0, msSinceCiReady: 1_000 }))).toBe<WakeVerdict>('waiting');
    expect(wakeDecision(signals({ bufferLit: true, draws: 0, msSinceCiReady: WEDGE_AFTER_MS }))).toBe<WakeVerdict>('wedged');
    expect(wakeDecision(signals({ bufferLit: false, draws: 0, msSinceCiReady: WEDGE_AFTER_MS }))).toBe<WakeVerdict>('wedged');
  });

  it('keeps a game that is drawing a black screen — that is a boot, not a wedge', () => {
    // docs/adr/0017: Busytown inflates a 440 MB CD and sits on black for ~150 s. Calling
    // that wedged would take a working game away from a child.
    expect(wakeDecision(signals({ bufferLit: false, draws: 3, msSinceCiReady: 60_000 }))).toBe<WakeVerdict>('waiting');
    expect(wakeDecision(signals({ bufferLit: false, draws: 3, msSinceCiReady: 200_000, budgetOver: true }))).toBe<WakeVerdict>('dark');
  });

  it('gives up as wedged when the budget ends with nothing ever drawn', () => {
    expect(wakeDecision(signals({ bufferLit: false, draws: 0, msSinceCiReady: 130_000, budgetOver: true }))).toBe<WakeVerdict>('wedged');
    // A black-buffer wedge still needs the whole budget: only a lit buffer short-circuits.
    expect(wakeDecision(signals({ bufferLit: false, draws: 0, msSinceCiReady: WEDGE_AFTER_MS - 1 }))).toBe<WakeVerdict>('waiting');
  });

  it('has a marker of its own so the screen can offer one relaunch', () => {
    const error = new PictureNeverReachedScreenError();
    expect(error).toBeInstanceOf(Error);
    expect(error.pictureNeverReachedScreen).toBe(true);
    expect(error.message).toMatch(/screen stayed black/);
    // A wasm crash or a 404 bundle must not be relaunched by this rule.
    expect((new Error('the game stopped working') as { pictureNeverReachedScreen?: unknown }).pictureNeverReachedScreen)
      .toBeUndefined();
  });
});

describe('frame proof (the signal wakeDecision reads)', () => {
  class FakeCanvasContext {
    constructor(public canvas: HTMLCanvasElement) {}
    drawArrays(): void { /* the real one draws; this one only has to be wrapped */ }
    drawElements(): void { /* ditto */ }
    putImageData(): void { /* the renderBackend: 'canvas' path */ }
  }

  beforeEach(() => {
    // installFrameProof patches whatever prototypes exist *now*, so a test document has
    // to carry its own WebGL/2D constructors before it is installed.
    (globalThis as Record<string, unknown>).WebGLRenderingContext = FakeCanvasContext;
    installFrameProof();
  });

  it('counts the draws of the canvases inside one host element', () => {
    const host = document.createElement('div');
    const canvas = document.createElement('canvas');
    host.append(canvas);
    expect(frameProofOf(host)).toBe(0); // ADR 0028: nothing has reached the screen yet
    const gl = new FakeCanvasContext(canvas) as unknown as { drawArrays(): void; drawElements(): void };
    gl.drawArrays();
    expect(frameProofOf(host)).toBe(1);
    gl.drawElements();
    expect(frameProofOf(host)).toBe(2);
    expect(frameProofCount(canvas)).toBe(2);
  });

  it('ignores draws on a canvas that is not in the game host', () => {
    const host = document.createElement('div');
    host.append(document.createElement('canvas'));
    const elsewhere = document.createElement('canvas');
    document.body.append(elsewhere);
    new (FakeCanvasContext as unknown as new (c: HTMLCanvasElement) => { drawArrays(): void })(elsewhere).drawArrays();
    expect(frameProofOf(host)).toBe(0); // a thumbnail painter must not look like a game
  });
});
