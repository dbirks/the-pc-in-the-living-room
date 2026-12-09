/**
 * The app's own painter, for a session whose emulator has a picture and whose
 * canvas never receives one (docs/adr/0028, Addendum).
 *
 * js-dos 8.5.4 delivers a frame to its canvas in two steps: the emulator posts
 * the picture, and a per-instance painter takes it out on the next
 * `requestAnimationFrame`. The second step can go permanently deaf — measured:
 * zero draw calls on the child's canvas for two whole minutes while
 * `CommandInterface.screenshot()` hands back the game at mean brightness 88 of
 * 255, the WebGL context is not lost, the emulator's worker is alive, and the
 * page's own `requestAnimationFrame` is firing for everybody else. Nothing that
 * can be done to the mounted instance revives it (ADR 0028 tried seven
 * candidates; a restart of the *session* was the only thing that ever worked,
 * and on a bad day the restarted session went deaf the same way).
 *
 * So this module stops depending on js-dos' painter at all. It asks the emulator
 * directly for the picture it already has, on a timer, and puts it on the
 * screen in a canvas of our own, sized and placed exactly over the game canvas
 * it is covering for. The child sees the game; the guest keeps running; the wake
 * loop keeps watching the real canvas, and the moment js-dos' own painter wakes
 * up this one steps down and removes itself.
 *
 * The frames here are honest — they come out of the emulator — but they are
 * *polled*, not pushed, so the picture updates a few times a second instead of
 * sixty. That is the difference between a child playing and a black screen.
 */
import { APP_PAINTER_ATTRIBUTE, frameProofOf } from './frame-proof';

/** How often to ask the emulator for a picture while we are covering for its painter. */
const PAINT_EVERY_MS = 250;

/** A picture this dark is the emulator having nothing to show, not a wedge. */
const LIT_MEAN = 8;

export interface PainterFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** What the rescue needs from the session: the emulator's own picture. */
export interface FrameSource {
  screenshot(): Promise<PainterFrame>;
}

/** Mean of the RGB planes, sampled — the same arithmetic the wake loop uses. */
export function frameMean(frame: PainterFrame): number {
  const stride = 4 * 37;
  let sum = 0;
  let samples = 0;
  for (let i = 0; i + 2 < frame.data.length; i += stride) {
    sum += frame.data[i]! + frame.data[i + 1]! + frame.data[i + 2]!;
    samples += 3;
  }
  return samples > 0 ? sum / samples : 0;
}

/**
 * Copy the geometry of the canvas we are covering for, so our picture lands
 * exactly where js-dos would have put its own (letterbox and all).
 */
function matchGeometry(ours: HTMLCanvasElement, theirs: HTMLCanvasElement | null, host: HTMLElement): void {
  const hostBox = host.getBoundingClientRect();
  const box = theirs?.getBoundingClientRect();
  if (box === undefined || box.width < 8 || box.height < 8 || hostBox.width < 8) {
    ours.style.cssText = `position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;${APP_PAINTER_STYLE}`;
    return;
  }
  ours.style.cssText = 'position:absolute;'
    + `left:${(box.left - hostBox.left).toFixed(1)}px;top:${(box.top - hostBox.top).toFixed(1)}px;`
    + `width:${box.width.toFixed(1)}px;height:${box.height.toFixed(1)}px;image-rendering:pixelated;${APP_PAINTER_STYLE}`;
}

const APP_PAINTER_STYLE = 'z-index:1;background:#000;pointer-events:none';

/**
 * A running rescue: {@link AppPainter.pump} once per tick, {@link AppPainter.stop}
 * when the real painter comes back or the session goes away.
 */
export class AppPainter {
  private canvas: HTMLCanvasElement | null = null;
  private context: CanvasRenderingContext2D | null = null;
  private timer: number | null = null;
  private painting = false;
  private stopped = false;
  private paints = 0;

  constructor(private readonly source: FrameSource, private readonly host: HTMLElement) {}

  /** Frames this painter has put on the screen. */
  get painted(): number {
    return this.paints;
  }

  /**
   * One pull of the emulator's picture. Resolves true when a lit frame is on the
   * child's screen; false when the emulator has nothing to show yet, or is not
   * answering — which is not a wedge, and the caller keeps waiting.
   */
  async pump(): Promise<boolean> {
    if (this.stopped || this.painting) return false;
    // Step down the moment the game's own painter is drawing again: it is faster
    // and it is the picture the child should be looking at.
    if (this.paints > 0 && frameProofOf(this.host) > 0) {
      this.stop();
      return false;
    }
    this.painting = true;
    try {
      let frame: PainterFrame;
      try {
        frame = await this.source.screenshot();
      } catch {
        return false; // "No frame received": the guest has not drawn one yet
      }
      if (this.stopped || frameMean(frame) < LIT_MEAN) return false;
      const ours = this.mount();
      if (this.context === null) {
        this.stop(); // a document that cannot hand out a 2D context cannot take our picture either
        return false;
      }
      ours.width = frame.width;
      ours.height = frame.height;
      matchGeometry(ours, this.gameCanvas(), this.host);
      this.context.putImageData(new ImageData(new Uint8ClampedArray(frame.data), frame.width, frame.height), 0, 0);
      this.paints += 1;
      return true;
    } finally {
      this.painting = false;
    }
  }

  /** Start pumping: the rescue is live as soon as one lit frame has landed. */
  async start(): Promise<boolean> {
    if (await this.pump()) {
      this.timer = window.setInterval(() => {
        void this.pump();
      }, PAINT_EVERY_MS);
      return true;
    }
    return false;
  }

  /** Stop and take our canvas out of the child's screen. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.canvas?.remove();
    this.canvas = null;
    this.context = null;
  }

  private gameCanvas(): HTMLCanvasElement | null {
    return [...this.host.querySelectorAll('canvas')]
      .find((canvas) => canvas.dataset[APP_PAINTER_ATTRIBUTE] !== 'true') ?? null;
  }

  private mount(): HTMLCanvasElement {
    if (this.canvas !== null && this.canvas.isConnected) return this.canvas;
    const canvas = document.createElement('canvas');
    canvas.dataset[APP_PAINTER_ATTRIBUTE] = 'true';
    canvas.setAttribute('aria-hidden', 'true');
    this.host.appendChild(canvas);
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    return canvas;
  }
}
