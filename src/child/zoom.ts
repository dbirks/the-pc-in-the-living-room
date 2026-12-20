/**
 * The play-screen zoom (design/handoff/README.md note 11, docs/adr/0027-game-zoom.md).
 *
 * Some titles draw the thing worth looking at inside a much bigger frame — Magic
 * School Bus: Solar System plays its classroom board inside a starry 640x480 sky,
 * so the room is about half the width of the screen. The recipe declares the
 * interesting rectangle in *guest* pixels; here it becomes one CSS rule.
 *
 * The rule is a pure scale about a chosen origin:
 *
 *   transform: scale(k);  transform-origin: OX% OY%;
 *
 * and the origin is picked so that the rectangle's centre lands on the centre of
 * the stage: a scale about `O` is the map `p → k·p + (1 − k)·O`, so with the
 * rectangle's centre at fraction `c` of the picture, `O = (0.5 − k·c) / (1 − k)`.
 *
 * It is a scale on the *canvas*, not on an ancestor, for one measured reason:
 * js-dos sizes the canvas from its parent's `getBoundingClientRect()`, which
 * already includes any ancestor transform, so a transform above the canvas is
 * applied twice (proved on the first attempt at this feature — a `scale(1.94)`
 * wrapper came back as a 3.74× picture). The canvas is the picture (ADR 0014), so
 * scaling it hits exactly the pixels we mean, and js-dos' own
 * `overflow: hidden` frame clips the crop for us.
 *
 * Why this keeps clicks right (the risk note 11 calls out): a pointer event
 * becomes a guest position through the canvas's `getBoundingClientRect()`, both
 * in js-dos' own mouse plugin and in our forwarder (`src/runtime/jsdos.ts`,
 * `attachPointerInput`). That rect is the *transformed* box, and a scale maps the
 * picture linearly, so `(clientX - box.left) / box.width` is the same guest
 * fraction it was before the zoom. Nothing needs compensating — ADR 0027 has the
 * in-browser proof, and the clipped-out part of the picture takes no clicks.
 */
import type { CSSProperties } from 'react';

/** A rectangle in guest pixels, as a recipe declares it (`Recipe.zoomTo`). */
export interface ZoomRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** The guest screen the rectangle was measured against. */
  screenWidth: number;
  screenHeight: number;
  /** The optional picture cue the rectangle only exists while it is on screen (ADR 0034). */
  cue?: ZoomCue;
}

/**
 * A colour cue for a zoom rectangle (docs/adr/0034-zoom-on-picture-cue.md): the
 * picture shows its cue while at least `minFraction` of the pixels sampled along
 * the rectangle's border are within `tolerance` (per channel) of `rgb`.
 */
export interface ZoomCue {
  rgb: [number, number, number];
  /** Per-channel absolute difference that still counts as the cue's colour. */
  tolerance: number;
  /** 0…1; the cue counts as seen while the matched fraction reaches this. */
  minFraction: number;
}

/** A picture to sample: ImageData's sampling half, so any frame shape fits. */
export interface CueImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** The same rectangle in fractions of the picture, with the scale that fits it. */
export interface ZoomFit {
  /** Fractions of the picture (0 … 1), not pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** The uniform scale that makes this rectangle as large as it can get on stage. */
  scale: number;
}

/** One CSS scale, and the origin that makes it centred on the rectangle. */
export interface ZoomTransform {
  scale: number;
  /** Percentages of the picture box, as `transform-origin` wants them. */
  originXPercent: number;
  originYPercent: number;
}

/** The class the play screen puts on the stage while the picture is zoomed. */
export const ZOOM_STAGE_CLASS = 'child-stage--zoom';

/**
 * How the picture cue is sampled ({@link cueSeen}, docs/adr/0034): three lines,
 * one to three guest pixels inside each edge of the rectangle, stepped every 8
 * guest pixels along the edge. Measured off the real frames: the classroom
 * board's border is 2–4 screenshot pixels thick and the recipe rectangle sits a
 * pixel or two outside it, so the exact border line alone would sample sky or
 * the pale outer line; the inset band always carries the cue's own colour.
 */
const CUE_INSETS = [1, 2, 3] as const;
const CUE_STEP = 8;

/**
 * Is the zoom on for this game? A recipe with no rectangle can never zoom; a
 * recipe with one zooms **by default** (design/handoff/README.md open question
 * R2-2, decided 2026-12-08), and the parent's per-game `zoom: false` is the only
 * thing that turns it off.
 */
export function zoomEnabled(zoomTo: ZoomRect | undefined, gameZoom: boolean | undefined): boolean {
  return zoomRuleFor(zoomTo, gameZoom) !== null;
}

/**
 * The rectangle as fractions of the picture, and the scale that fits it into a
 * stage of the same aspect. `contain`, deliberately: the whole rectangle is
 * always visible, and the leftover is the black the stage already draws. A
 * `cover` fit would fill the stage better and cut the room's own border — a
 * child would feel that as the game losing the QUIT sign.
 */
export function pictureFractions(zoomTo: ZoomRect | undefined): ZoomFit | null {
  if (!isUsableRect(zoomTo)) return null;
  const width = clampFraction(zoomTo.width / zoomTo.screenWidth);
  const height = clampFraction(zoomTo.height / zoomTo.screenHeight);
  if (width <= 0 || height <= 0) return null;
  return {
    left: clampFraction(zoomTo.x / zoomTo.screenWidth),
    top: clampFraction(zoomTo.y / zoomTo.screenHeight),
    width,
    height,
    scale: Math.min(1 / width, 1 / height),
  };
}

/**
 * The transform for one rectangle, or null when there is nothing to zoom: no
 * rectangle, a degenerate one, or one that already is the whole screen.
 */
export function zoomTransformFor(zoomTo: ZoomRect | undefined): ZoomTransform | null {
  const fit = pictureFractions(zoomTo);
  if (fit === null) return null;
  // 1.0001: a rectangle one guest pixel inside the screen *is* the screen, and a
  // 1.0001x transform on a canvas is a stacking context for nothing.
  if (fit.scale <= 1.0001) return null;
  const centreX = fit.left + fit.width / 2;
  const centreY = fit.top + fit.height / 2;
  return {
    scale: fit.scale,
    originXPercent: ((0.5 - fit.scale * centreX) / (1 - fit.scale)) * 100,
    originYPercent: ((0.5 - fit.scale * centreY) / (1 - fit.scale)) * 100,
  };
}

/**
 * The CSS text that zooms the picture — `null` when this game does not zoom, so
 * the play screen renders no rule at all. Scoped to the stage class the play
 * screen adds for the same game, so it can never touch another game's canvas.
 */
export function zoomRuleFor(zoomTo: ZoomRect | undefined, gameZoom: boolean | undefined): string | null {
  if (gameZoom === false) return null;
  const transform = zoomTransformFor(zoomTo);
  if (transform === null) return null;
  return (
    `.${ZOOM_STAGE_CLASS} :is(canvas, iframe){` +
    `transform:scale(${round(transform.scale, 5)});` +
    `transform-origin:${round(transform.originXPercent)}% ${round(transform.originYPercent)}%;}`
  );
}

/**
 * Inline style for the stage while zoomed: the crop, and the positioning the crop
 * needs. `position: relative` is load-bearing, not cosmetics: the runtime's host
 * is `position: absolute; inset: 0`, so an unpositioned stage leaves that host
 * sized against `.child-play` and outside the stage's `overflow`, and the enlarged
 * picture then bleeds over the letterbox to the window edges. Measured both ways
 * on the same scene: without it the full-viewport shot's corners are the guest's
 * own black `(8,0,0)`; with it they are the app's `--ink` `(31,41,51)` and the
 * canvas's own (scaled) box stops at the stage.
 */
export function zoomStageStyle(zoomTo: ZoomRect | undefined, gameZoom: boolean | undefined): CSSProperties | undefined {
  return zoomRuleFor(zoomTo, gameZoom) === null ? undefined : { position: 'relative', overflow: 'hidden' };
}

/**
 * Where one guest pixel sits on the child's screen while the zoom is on, as a
 * fraction of the picture box (0 … 1 covers the whole stage, so anything outside
 * is cropped away and untappable). The inverse of the pointer mapping, which is
 * what the click proof is checked against.
 */
export function zoomedFractionOfGuest(
  zoomTo: ZoomRect | undefined,
  guest: { x: number; y: number },
): { x: number; y: number } | null {
  const transform = zoomTransformFor(zoomTo);
  if (transform === null || !isUsableRect(zoomTo)) return null;
  const k = transform.scale;
  const originX = transform.originXPercent / 100;
  const originY = transform.originYPercent / 100;
  return {
    x: k * (guest.x / zoomTo.screenWidth) + (1 - k) * originX,
    y: k * (guest.y / zoomTo.screenHeight) + (1 - k) * originY,
  };
}

/**
 * Is the picture showing this rectangle's cue right now? (docs/adr/0034)
 *
 * The rectangle is scaled to the image's actual size — the emulator hands back
 * its own frame geometry, which is not always the guest's 640x480 — and pixels
 * are sampled along three lines one to three guest pixels *inside* each edge of
 * the rectangle, stepped every {@link CUE_STEP} guest pixels along the edge.
 * Inside, because the measured border of Solar System's classroom board sits a
 * pixel or two inside the recipe rectangle's own edge (the rectangle was rounded
 * out one pixel each way in ADR 0027 so the whole border stays in the crop):
 * on the real frames the sampled lines hit the board's rgb(223,89,12) border on
 * ~49 % of samples, the full-screen room on ≤2.8 %, and Kids Setup, Program
 * Manager and the boot screens on 0 % (measured off docs/screenshots/msb-solar-
 * system/r-*.png, the numbers ADR 0034 records).
 *
 * A rectangle without a cue has no cue to see: this answers false, and the play
 * screen falls back to the plain default for it (ADR 0027).
 */
export function cueSeen(image: CueImage, zoomTo: ZoomRect | undefined): boolean {
  if (!isUsableRect(zoomTo) || zoomTo.cue === undefined) return false;
  const cue = zoomTo.cue;
  if (!Number.isFinite(cue.tolerance) || cue.tolerance < 0) return false;
  if (!Number.isFinite(cue.minFraction) || cue.minFraction <= 0 || cue.minFraction > 1) return false;
  if (!Number.isFinite(image.width) || !Number.isFinite(image.height)) return false;
  if (image.width <= 0 || image.height <= 0 || image.data.length < image.width * image.height * 4) return false;
  const colour = cue.rgb;
  if (colour.length !== 3) return false;
  const sx = image.width / zoomTo.screenWidth;
  const sy = image.height / zoomTo.screenHeight;
  let hits = 0;
  let total = 0;
  const sample = (guestX: number, guestY: number): void => {
    total += 1;
    const x = Math.min(image.width - 1, Math.max(0, Math.round(guestX * sx)));
    const y = Math.min(image.height - 1, Math.max(0, Math.round(guestY * sy)));
    const i = (y * image.width + x) * 4;
    if (
      Math.abs(image.data[i]! - colour[0]) <= cue.tolerance
      && Math.abs(image.data[i + 1]! - colour[1]) <= cue.tolerance
      && Math.abs(image.data[i + 2]! - colour[2]) <= cue.tolerance
    ) {
      hits += 1;
    }
  };
  for (const inset of CUE_INSETS) {
    for (let gx = zoomTo.x + inset; gx <= zoomTo.x + zoomTo.width - inset; gx += CUE_STEP) {
      sample(gx, zoomTo.y + inset);
      sample(gx, zoomTo.y + zoomTo.height - inset);
    }
    for (let gy = zoomTo.y + inset; gy <= zoomTo.y + zoomTo.height - inset; gy += CUE_STEP) {
      sample(zoomTo.x + inset, gy);
      sample(zoomTo.x + zoomTo.width - inset, gy);
    }
  }
  return total > 0 && hits / total >= cue.minFraction;
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function isUsableRect(rect: ZoomRect | undefined | null): rect is ZoomRect {
  if (rect === null || rect === undefined) return false;
  const numbers = [rect.x, rect.y, rect.width, rect.height, rect.screenWidth, rect.screenHeight];
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  if (rect.width <= 0 || rect.height <= 0) return false;
  return rect.screenWidth > 0 && rect.screenHeight > 0;
}

function clampFraction(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** CSS does not need fifteen significant digits, and a test can read the rule. */
function round(value: number, digits = 4): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
