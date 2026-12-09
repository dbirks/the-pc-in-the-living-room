/**
 * Frame proof: did the canvas in front of the child actually receive a draw?
 *
 * ADR 0014's wake asks the emulator for a frame (`CommandInterface.screenshot()`)
 * and calls the session painted when that buffer is not black. Measured
 * 2026-12-09 (`~/.cache/rl-work/spike-readback2.mjs`, `spike-recover.mjs`), that is
 * not the same question:
 *
 *   session 2 wedged: screenshot of the canvas 0.8 (black) · ci.screenshot() lit
 *                     (`js-dos: first lit frame, settling the picture` in the console)
 *                     · WebGL draw calls on the page: **0**
 *   session 2 painted: screenshot 89 · draw calls **1**
 *
 * So js-dos can hold a frame it never puts on the screen, and the wake stops trying
 * exactly then — a child who tapped "Keep going" gets a black stage with no Trouble
 * card, which is the bug this file exists to end.
 *
 * Why count draws instead of reading the pixels back: the game canvas is a WebGL
 * context created with `preserveDrawingBuffer: false` (measured: `getContextAttributes()`
 * says so, and `drawImage`, `readPixels` and `toDataURL` all return an empty frame on a
 * *healthy* session too). Counting `drawArrays`/`drawElements`/`fill`/`putImageData`
 * calls per canvas element works on both render backends and costs one increment.
 */

/**
 * The attribute on a canvas that the *app* paints (src/runtime/app-painter.ts).
 * Counting those would be counting our own work and calling it the game's, so
 * `bump` skips them: the wake loop's question is whether js-dos' painter drew.
 */
export const APP_PAINTER_ATTRIBUTE = 'rlAppPainter';

/** Draws seen per canvas element, since this module was installed. */
const counts = new WeakMap<HTMLCanvasElement, number>();
let installed = false;

function bump(canvas: unknown): void {
  if (canvas instanceof HTMLCanvasElement && canvas.dataset[APP_PAINTER_ATTRIBUTE] !== 'true') {
    counts.set(canvas, (counts.get(canvas) ?? 0) + 1);
  }
}

/**
 * Wrap the draw entry points once per document. Every wrapper does is add one to a
 * counter and call through; a page without these prototypes (jsdom) is left alone.
 */
export function installFrameProof(): void {
  if (installed) return;
  installed = true;
  const holders: Array<{ proto: unknown; names: string[] }> = [
    { proto: typeof WebGLRenderingContext !== 'undefined' ? WebGLRenderingContext.prototype : undefined, names: ['drawArrays', 'drawElements'] },
    { proto: typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext.prototype : undefined, names: ['drawArrays', 'drawElements'] },
    // The `renderBackend: 'canvas'` fallback (a machine without WebGL) paints with 2D calls.
    { proto: typeof CanvasRenderingContext2D !== 'undefined' ? CanvasRenderingContext2D.prototype : undefined, names: ['putImageData', 'drawImage'] },
  ];
  for (const holder of holders) {
    const proto = holder.proto as Record<string, unknown> | undefined;
    if (proto === undefined) continue;
    for (const name of holder.names) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function (this: { canvas?: unknown }, ...args: unknown[]): unknown {
        bump(this?.canvas);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    }
  }
}

/** Draws recorded on any canvas inside `root` (js-dos may build its own children). */
export function frameProofOf(root: ParentNode | null): number {
  if (root === null) return 0;
  let total = 0;
  const canvases = root instanceof HTMLCanvasElement ? [root] : [...root.querySelectorAll('canvas')];
  for (const canvas of canvases) total += counts.get(canvas) ?? 0;
  return total;
}

/** True when `root` holds a canvas that drew at least `since + 1` times. */
export function drewSince(root: ParentNode | null, since: number): boolean {
  return frameProofOf(root) > since;
}

/** The test hook: what the counters say for one element. */
export function frameProofCount(canvas: HTMLCanvasElement | null | undefined): number {
  return canvas ? (counts.get(canvas) ?? 0) : 0;
}
