/**
 * The play-screen zoom (design/handoff/README.md note 11, docs/adr/0027-game-zoom.md,
 * docs/adr/0034-zoom-on-picture-cue.md).
 *
 * Four things are checked: the arithmetic that turns a recipe's `zoomTo`
 * rectangle into one CSS scale, the switch (`game.zoom === false` is the only
 * thing that turns a declared zoom off), the picture cue (`cueSeen` on
 * synthetic frames AND on the real screenshots the cue was measured off), and
 * the wiring — that PlayScreen puts the rule on the stage only once the
 * picture has shown the cue twice in a row, never on Kids Setup or any other
 * full-screen picture, and stops sampling when the session does.
 *
 * The rectangle and the cue are the real measurements off
 * `docs/screenshots/msb-solar-system/r-19-board-105.png` (see the comment on
 * the recipe); the numbers checked here are the ones ADR 0027/0034 record.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import { clearRuntimes, registerRuntime, type RunningGame, type StartOptions } from '../../src/runtime';
import type { GameRecord } from '../../src/lib/types';
import { getRecipe } from '../../src/catalog/recipes';
import PlayScreen, { CUE_READ_TIMEOUT_MS, CUE_SAMPLE_MS } from '../../src/child/PlayScreen';
import {
  cueSeen,
  pictureFractions,
  zoomedFractionOfGuest,
  zoomEnabled,
  zoomRuleFor,
  zoomStageStyle,
  zoomTransformFor,
  type CueImage,
} from '../../src/child/zoom';

/** The shipped Solar System rectangle, spelled out so the maths is readable. */
const SOLAR = { x: 161, y: 112, width: 328, height: 248, screenWidth: 640, screenHeight: 480 };
/** The cue the shipped recipe carries (measured in docs/adr/0034-zoom-on-picture-cue.md). */
const SOLAR_CUE = { rgb: [223, 89, 12] as [number, number, number], tolerance: 40, minFraction: 0.3 };
/** The dark (8,0,0) sky the classroom card is drawn on. */
const SKY: [number, number, number] = [8, 0, 0];

/** The shipped Solar System zoom declaration, rectangle and cue together. */
const SOLAR_WITH_CUE = { ...SOLAR, cue: SOLAR_CUE };

describe('the recipe’s zoomTo', () => {
  it('is measured on msb-solar-system, and nowhere it was not measured', () => {
    expect(getRecipe('msb-solar-system')?.zoomTo).toEqual(SOLAR_WITH_CUE);
    // A rectangle is a measurement, not a guess: no other recipe carries one.
    expect(getRecipe('msb-human-body')?.zoomTo).toBeUndefined();
    expect(getRecipe('busytown-1993')?.zoomTo).toBeUndefined();
  });
});

describe('pictureFractions', () => {
  it('is the rectangle as fractions of the picture', () => {
    const f = pictureFractions(SOLAR);
    expect(f).not.toBeNull();
    const fit = f as NonNullable<typeof f>;
    expect(fit.left).toBeCloseTo(161 / 640, 6);
    expect(fit.top).toBeCloseTo(112 / 480, 6);
    expect(fit.width).toBeCloseTo(328 / 640, 6);
    expect(fit.height).toBeCloseTo(248 / 480, 6);
  });

  it('contains the rectangle in the stage, never stretches it', () => {
    const fit = pictureFractions(SOLAR) as NonNullable<ReturnType<typeof pictureFractions>>;
    expect(fit.scale).toBeCloseTo(Math.min(640 / 328, 480 / 248), 6); // 1.9355
    expect(fit.scale * fit.width).toBeLessThanOrEqual(1 + 1e-9);
    expect(fit.scale * fit.height).toBeLessThanOrEqual(1 + 1e-9);
    expect(Math.max(fit.scale * fit.width, fit.scale * fit.height)).toBeCloseTo(1, 6);
    // Guest pixels are square and the stage is 4:3 like the 640x480 screen, so one
    // uniform scale keeps the room's own shape: 328x248 is 1.32, the stage is 1.33.
    expect(328 / 248).toBeGreaterThan(1.3);
    expect(328 / 248).toBeLessThan(1.35);
  });

  it('refuses a rectangle that is not an area', () => {
    expect(pictureFractions(undefined)).toBeNull();
    expect(pictureFractions({ ...SOLAR, width: 0 })).toBeNull();
    expect(pictureFractions({ ...SOLAR, height: -10 })).toBeNull();
    expect(pictureFractions({ ...SOLAR, screenWidth: 0 })).toBeNull();
    expect(pictureFractions({ ...SOLAR, x: Number.NaN })).toBeNull();
  });
});

describe('zoomTransformFor', () => {
  it('is one scale, centred on the rectangle', () => {
    const t = zoomTransformFor(SOLAR);
    expect(t).not.toBeNull();
    const transform = t as NonNullable<typeof t>;
    expect(transform.scale).toBeCloseTo(480 / 248, 6); // the height is the tight axis
    // A scale about O is p → k·p + (1 − k)·O; solved for the centre to land at 0.5.
    const centreX = (161 + 328 / 2) / 640;
    const centreY = (112 + 248 / 2) / 480;
    expect(transform.scale * centreX + (1 - transform.scale) * (transform.originXPercent / 100))
      .toBeCloseTo(0.5, 6);
    expect(transform.scale * centreY + (1 - transform.scale) * (transform.originYPercent / 100))
      .toBeCloseTo(0.5, 6);
  });

  it('puts the middle of the room in the middle of the stage', () => {
    const centre = zoomedFractionOfGuest(SOLAR, { x: SOLAR.x + SOLAR.width / 2, y: SOLAR.y + SOLAR.height / 2 });
    expect(centre?.x).toBeCloseTo(0.5, 6);
    expect(centre?.y).toBeCloseTo(0.5, 6);
  });

  it('keeps every hotspot of the board on the visible stage', () => {
    // EARTH is the poster the C5 round presses at guest (412,146); QUIT is the
    // card's own exit, about (252,152). On screen means inside 0…1, because the
    // cropped part of the picture takes no clicks.
    for (const guest of [
      { x: 412, y: 146 },
      { x: 252, y: 152 },
      { x: 320, y: 146 }, // SOLAR SYSTEM, the widest card in the row
      { x: SOLAR.x, y: SOLAR.y }, // the top-left of the card itself
      { x: SOLAR.x + SOLAR.width, y: SOLAR.y + SOLAR.height }, // and the bottom-right
    ]) {
      const on = zoomedFractionOfGuest(SOLAR, guest);
      expect(on, `guest ${JSON.stringify(guest)} is on screen`).not.toBeNull();
      const point = on as { x: number; y: number };
      expect(point.x).toBeGreaterThanOrEqual(-1e-9);
      expect(point.x).toBeLessThanOrEqual(1 + 1e-9);
      expect(point.y).toBeGreaterThanOrEqual(-1e-9);
      expect(point.y).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('is nothing at all for a rectangle that already is the screen', () => {
    expect(zoomTransformFor({ x: 0, y: 0, width: 640, height: 480, screenWidth: 640, screenHeight: 480 })).toBeNull();
    expect(zoomTransformFor(undefined)).toBeNull();
  });
});

describe('the switch', () => {
  it('is on by default for a recipe that declares a rectangle (R2-2)', () => {
    expect(zoomEnabled(SOLAR, undefined)).toBe(true); // installed, nobody touched it
    expect(zoomEnabled(SOLAR, true)).toBe(true);
    expect(zoomRuleFor(SOLAR, undefined)).toContain('scale(1.93548');
  });

  it('is off when the parent set game.zoom === false', () => {
    expect(zoomEnabled(SOLAR, false)).toBe(false);
    // …and the rule is the whole mechanism, so “off” really means “no transform”.
    expect(zoomRuleFor(SOLAR, false)).toBeNull();
    expect(zoomStageStyle(SOLAR, false)).toBeUndefined();
  });

  it('is off for a game whose recipe has no rectangle, whatever the row says', () => {
    expect(zoomEnabled(undefined, true)).toBe(false);
    expect(zoomRuleFor(undefined, true)).toBeNull();
    expect(zoomRuleFor(undefined, undefined)).toBeNull();
  });
});

/* --------------------------------------------------------------------------
 * The picture cue (docs/adr/0034-zoom-on-picture-cue.md): a pure function over
 * an ImageData-like frame. Synthetic frames prove the arithmetic; the real
 * screenshots the cue was measured off prove the arithmetic means what it says.
 * -------------------------------------------------------------------------- */

/**
 * An ImageData-like frame of the guest screen: `fill` everywhere, and — for the
 * cue tests — the cue's orange inside the Solar System rectangle (`rect`) or
 * inside its left half (`leftHalf`), painted in guest pixels and scaled to the
 * image's size the way a real frame of a 640x480 guest would be.
 */
function frame(
  width: number,
  height: number,
  fill: [number, number, number],
  orange: 'none' | 'rect' | 'leftHalf' = 'none',
): CueImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const gx = (x * SOLAR.screenWidth) / width;
      const gy = (y * SOLAR.screenHeight) / height;
      const inRect = gx >= SOLAR.x && gx < SOLAR.x + SOLAR.width && gy >= SOLAR.y && gy < SOLAR.y + SOLAR.height;
      const isOrange = inRect
        && (orange === 'rect' || (orange === 'leftHalf' && gx < SOLAR.x + SOLAR.width / 2));
      const i = (y * width + x) * 4;
      if (isOrange) {
        data[i] = 223;
        data[i + 1] = 89;
        data[i + 2] = 12;
      } else {
        data[i] = fill[0];
        data[i + 1] = fill[1];
        data[i + 2] = fill[2];
      }
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

/** A real frame from docs/screenshots/msb-solar-system/, as the cue sees it. */
function readFrame(name: string): CueImage {
  // import.meta.url here is the jsdom URL (https://localhost/…), not a file:
  // read from the project root vitest runs in instead.
  const png = PNG.sync.read(
    readFileSync(resolve(process.cwd(), `docs/screenshots/msb-solar-system/${name}`)),
  );
  return { data: new Uint8ClampedArray(png.data), width: png.width, height: png.height };
}

describe('cueSeen', () => {
  it('is true when the picture carries the cue along the rectangle border', () => {
    expect(cueSeen(frame(640, 480, SKY, 'rect'), SOLAR_WITH_CUE)).toBe(true);
  });

  it('scales the rectangle to the picture: the same board at another size is still seen', () => {
    // The emulator's frame is not always the guest's 640x480; the rect is scaled
    // to the image's actual size, so the answer must not depend on it.
    expect(cueSeen(frame(1280, 960, SKY, 'rect'), SOLAR_WITH_CUE)).toBe(true);
    expect(cueSeen(frame(320, 240, SKY, 'rect'), SOLAR_WITH_CUE)).toBe(true);
  });

  it('is false on a full-screen setup-like picture', () => {
    // Kids Setup's grey screen (r-02 is 195,195,195 over black): no cue anywhere.
    expect(cueSeen(frame(640, 480, [195, 195, 195], 'none'), SOLAR_WITH_CUE)).toBe(false);
    expect(cueSeen(frame(1067, 800, SKY, 'none'), SOLAR_WITH_CUE)).toBe(false);
  });

  it('lets minFraction decide a half-covered border', () => {
    // Orange over the left half of the rect covers ~half the sampled border
    // (measured: 50.7 % of the samples ADR 0034's scheme takes). Below the
    // threshold the cue is seen; above it, it is not — the same picture, two
    // declarations.
    const half = frame(640, 480, SKY, 'leftHalf');
    expect(cueSeen(half, { ...SOLAR, cue: { ...SOLAR_CUE, minFraction: 0.4 } })).toBe(true);
    expect(cueSeen(half, { ...SOLAR, cue: { ...SOLAR_CUE, minFraction: 0.6 } })).toBe(false);
  });

  it('is false for a rectangle that declares no cue, and for a broken frame', () => {
    expect(cueSeen(frame(640, 480, SKY, 'rect'), SOLAR)).toBe(false); // no cue
    expect(cueSeen(frame(640, 480, SKY, 'rect'), undefined)).toBe(false);
    expect(cueSeen({ data: new Uint8ClampedArray(10), width: 640, height: 480 }, SOLAR_WITH_CUE)).toBe(false);
  });

  it('agrees with the real frames the cue was measured off (ADR 0034)', () => {
    // The classroom board, up: r-11 (80 s), r-12 (110 s), r-16 (85 s) and r-19
    // (105 s) all read 49.3-49.5 % of samples in tolerance.
    for (const name of ['r-11-zero-80.png', 'r-12-zero-110.png', 'r-16-board-85.png', 'r-19-board-105.png']) {
      expect(cueSeen(readFrame(name), SOLAR_WITH_CUE), name).toBe(true);
    }
    // Kids Setup page 1 and 2, Program Manager, and the full-screen room with
    // Ms Frizzle: 0 %, 0 %, 0 % and 1.4-2.8 % — all far under minFraction.
    for (const name of ['r-02-kids-setup-page1.png', 'r-03-kids-setup-page2.png', 'r-05-after-done.png',
      'r-13-zero-150.png', 'r-14-earth-20.png', 'r-21-earth-50.png']) {
      expect(cueSeen(readFrame(name), SOLAR_WITH_CUE), name).toBe(false);
    }
  });
});

/* --------------------------------------------------------------------------
 * PlayScreen wiring: the rule is on the stage only once the picture has shown
 * the cue (docs/adr/0034), and absent for one the parent switched off. The
 * runtime is a test double; the game row points at the real recipe so `zoomTo`
 * comes from the catalog, not a fixture.
 * -------------------------------------------------------------------------- */
describe('PlayScreen mounts the zoom on the stage', () => {
  /** A start that never comes back: the stage is mounted, the game is not. */
  function usePendingRuntime(): void {
    registerRuntime({
      kind: 'jsdos',
      start: (): Promise<RunningGame> => new Promise<RunningGame>(() => undefined),
    });
  }

  async function gameRow(overrides: Partial<GameRecord>): Promise<void> {
    await db.games.add({
      id: 'solar',
      recipeId: 'msb-solar-system',
      title: 'Magic School Bus: Solar System',
      runtime: 'jsdos',
      status: 'ready',
      approved: true,
      sizeBytes: 143_515_458,
      installedAt: 1_700_000_000_000,
      // Played before. For a recipe WITH a cue this no longer decides anything —
      // the zoom waits for the picture on every launch (docs/adr/0034, the bug
      // this replaces) — and for a recipe without one it is the first-launch rule
      // of ADR 0027. The cue tests below cover both halves.
      lastPlayedAt: 1_700_000_100_000,
      launch: {},
      ...overrides,
    });
  }

  beforeEach(async () => {
    await clearAllTables();
    clearRuntimes();
    await setSetting('setupDone', true);
  });

  afterEach(() => {
    cleanup();
    clearRuntimes();
  });

  /** /play/solar with a stub home to navigate to (this file is .ts, so createElement). */
  async function renderPlay(gameId: string): Promise<void> {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: [`/play/${gameId}`] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/play/:gameId', element: createElement(PlayScreen) }),
          createElement(Route, { path: '/', element: createElement('div', { 'data-testid': 'shelf-marker' }) }),
        ),
      ),
    );
    await screen.findByTestId('play-loading');
    // The stage appears once the game row has been read (PlayScreen's boot).
    await waitFor(() => expect(screen.getByTestId('play-screen').querySelector('.child-stage')).toBeTruthy());
  }

  function stage(): HTMLElement {
    return screen.getByTestId('play-screen').querySelector('.child-stage') as HTMLElement;
  }

  it('stays unzoomed — even a second launch — until the picture shows the cue', async () => {
    usePendingRuntime();
    await gameRow({}); // lastPlayedAt is set: the old rule would have zoomed here
    await renderPlay('solar');

    // The rule of ADR 0027 ("on from the second launch") is gone for cue
    // recipes: with no picture sampled yet there is no zoom, on ANY launch
    // (docs/adr/0034 — the bug was a quit during Kids Setup coming back
    // zoomed, its Next button cropped off screen).
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');
    expect(stage().className).toBe('child-stage');
    expect(screen.queryByTestId('play-zoom-rule')).toBeNull();
  });

  it('renders no rule, no class and no crop when game.zoom === false', async () => {
    usePendingRuntime();
    await gameRow({ zoom: false });
    await renderPlay('solar');

    expect(stage().className).toBe('child-stage');
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().style.overflow).toBe('');
    expect(screen.queryByTestId('play-zoom-rule')).toBeNull();
  });

  it('renders no rule for a game whose recipe declares nothing', async () => {
    usePendingRuntime();
    await gameRow({ id: 'busytown', recipeId: 'busytown-1993', title: 'Busytown' });
    await renderPlay('busytown');
    expect(screen.queryByTestId('play-zoom-rule')).toBeNull();
    expect(stage().className).toBe('child-stage');
  });
});

/* --------------------------------------------------------------------------
 * The cue sampler on the play screen (docs/adr/0034): a start that resolves at
 * once, and the picture handed over through the __RL_CUE_FRAME test hook —
 * unit tests have no emulator and no canvas, so the sampler's frames come from
 * there. Fake timers at the shipped 1 s interval: every tick below is a real
 * tick of the shipped clock, stepped by hand, so no wait is a race.
 * -------------------------------------------------------------------------- */
describe('the picture cue sampler (ADR 0034)', () => {
  /** A start that resolves at once: the session exists; its picture comes from the hook. */
  function useInstantRuntime(screenshot: RunningGame['screenshot'] = async () => null): void {
    registerRuntime({
      kind: 'jsdos',
      start: async (): Promise<RunningGame> => ({
        pause: () => undefined,
        resume: () => undefined,
        save: async () => null,
        // The hook supplies the picture in tests; this is the path production
        // takes when there is no frame yet.
        screenshot,
        stop: async () => undefined,
      }),
    });
  }

  async function gameRow(overrides: Partial<GameRecord>): Promise<void> {
    // fake-indexeddb schedules its transactions through setImmediate, which fake
    // timers hold back — and the fake clock only re-fires an immediate scheduled
    // at the *current* time when it advances by at least 1 ms (advance(0) runs
    // the first one and then goes quiet; measured in this file's development).
    // So step the clock by 1 ms until the row is in, then await it. A bare
    // `await db.games.add(...)` would hang here.
    let settled = false;
    const added = db.games.add({
      id: 'solar',
      recipeId: 'msb-solar-system',
      title: 'Magic School Bus: Solar System',
      runtime: 'jsdos',
      status: 'ready',
      approved: true,
      sizeBytes: 143_515_458,
      installedAt: 1_700_000_000_000,
      // Played before: the old rule zoomed from here. The cue must not.
      lastPlayedAt: 1_700_000_100_000,
      launch: {},
      ...overrides,
    }).then(() => {
      settled = true;
    });
    for (let i = 0; i < 20 && !settled; i += 1) {
      await vi.advanceTimersByTimeAsync(1);
    }
    await added;
  }

  beforeAll(() => {
    // focusGame() asks for an animation frame; jsdom has none unless the
    // environment pretends to be visual, and this file's doubles reach that path.
    if (typeof window.requestAnimationFrame !== 'function') {
      window.requestAnimationFrame = (callback: FrameRequestCallback): number =>
        window.setTimeout(() => callback(0), 0);
    }
  });

  beforeEach(async () => {
    await clearAllTables();
    clearRuntimes();
    await setSetting('setupDone', true);
    window.__RL_CUE_FRAME = null; // hook armed: "no picture right now"
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    clearRuntimes();
    window.__RL_CUE_FRAME = undefined; // hook disarmed again
    vi.useRealTimers();
  });

  /** Step the shipped clock by `ms`, flushing every promise and React render behind it. */
  async function flush(ms: number): Promise<void> {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  async function renderPlaying(): Promise<void> {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ['/play/solar'] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/play/:gameId', element: createElement(PlayScreen) }),
          createElement(Route, { path: '/', element: createElement('div', { 'data-testid': 'shelf-marker' }) }),
        ),
      ),
    );
    // The boot chain (read row → start → phase playing) is promises and IndexedDB
    // transactions on the fake clock; 1-ms steps walk it to the end. Each step is
    // far below the sampler's 1 s tick, so no cue sample is spent on the boot.
    for (let i = 0; i < 12; i += 1) {
      await flush(1);
      if (screen.getByTestId('play-screen').getAttribute('data-phase') === 'playing') return;
    }
    expect(screen.getByTestId('play-screen').getAttribute('data-phase')).toBe('playing');
  }

  function stage(): HTMLElement {
    return screen.getByTestId('play-screen').querySelector('.child-stage') as HTMLElement;
  }

  it('turns the zoom on after two consecutive cue hits, on a launch that was played before', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect'); // the classroom board is up
    await gameRow({});
    await renderPlaying();

    // Not sampled yet: no zoom, and the cue says so — even though lastPlayedAt
    // is set and the old rule would have zoomed here (docs/adr/0034).
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');

    await flush(CUE_SAMPLE_MS); // one hit is not enough — no flicker at a scene change
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');

    await flush(CUE_SAMPLE_MS); // two in a row: the shipped rule lands
    expect(stage().getAttribute('data-zoom')).toBe('on');
    expect(stage().getAttribute('data-zoom-cue')).toBe('on');
    expect(stage().className).toContain('child-stage--zoom');
    expect(stage().style.position).toBe('relative'); // the host must size to the stage, not the viewport
    expect(stage().style.overflow).toBe('hidden');
    const rule = screen.getByTestId('play-zoom-rule');
    expect(rule.textContent).toContain('transform:scale(1.93548');
  });

  it('hysteresis: three consecutive misses turn the zoom back off', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect');
    await gameRow({});
    await renderPlaying();
    await flush(2 * CUE_SAMPLE_MS); // two hits: on
    expect(stage().getAttribute('data-zoom')).toBe('on');

    // Now a Kids-Setup-like picture. One miss, two misses: the zoom stays.
    window.__RL_CUE_FRAME = frame(640, 480, [195, 195, 195], 'none');
    await flush(CUE_SAMPLE_MS);
    await flush(CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBe('on');

    // The third miss: off, and the cue says so.
    await flush(CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');
    expect(screen.queryByTestId('play-zoom-rule')).toBeNull();
  });

  it('never samples and never zooms when the parent turned zoom off', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect'); // would be on twice over by now
    await gameRow({ zoom: false });
    await renderPlaying();

    await flush(5 * CUE_SAMPLE_MS);
    expect(screen.queryByTestId('play-zoom-rule')).toBeNull();
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');
  });

  it('stops sampling while the game is paused, and picks up again after', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect');
    await gameRow({});
    await renderPlaying();
    await flush(2 * CUE_SAMPLE_MS); // on
    expect(stage().getAttribute('data-zoom')).toBe('on');

    // Escape pauses: the sampler stops with the phase, so misses behind the
    // card are never counted and the zoom stays as the child left it.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('play-screen').getAttribute('data-phase')).toBe('menu');
    window.__RL_CUE_FRAME = frame(640, 480, [195, 195, 195], 'none');
    for (let i = 0; i < 3; i += 1) await flush(CUE_SAMPLE_MS); // misses that must NOT happen
    expect(stage().getAttribute('data-zoom')).toBe('on');

    // Keep playing: sampling resumes, and the setup picture now turns it off.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('play-screen').getAttribute('data-phase')).toBe('playing');
    await flush(CUE_SAMPLE_MS); // miss 1
    await flush(CUE_SAMPLE_MS); // miss 2: still on
    expect(stage().getAttribute('data-zoom')).toBe('on');
    await flush(CUE_SAMPLE_MS); // miss 3: off
    expect(stage().getAttribute('data-zoom')).toBeNull();
  });

  it('counts three null reads as misses after the zoom is on', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect');
    await gameRow({});
    await renderPlaying();
    await flush(2 * CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBe('on');

    window.__RL_CUE_FRAME = null;
    await flush(CUE_SAMPLE_MS);
    await flush(CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBe('on');
    await flush(CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');
  });

  it('times out a stuck read and keeps ticking until three misses turn zoom off', async () => {
    useInstantRuntime();
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect');
    await gameRow({});
    await renderPlaying();
    await flush(2 * CUE_SAMPLE_MS);
    expect(stage().getAttribute('data-zoom')).toBe('on');

    // The promise never settles. Each 3 s timeout is one miss; the next read
    // starts one sample interval later, rather than awaiting it forever.
    window.__RL_CUE_FRAME = new Promise<CueImage | null>(() => undefined);
    await flush(CUE_SAMPLE_MS); // start the stuck read
    await flush(CUE_READ_TIMEOUT_MS); // miss 1
    expect(stage().getAttribute('data-zoom')).toBe('on');
    await flush(CUE_SAMPLE_MS + CUE_READ_TIMEOUT_MS); // miss 2
    expect(stage().getAttribute('data-zoom')).toBe('on');
    await flush(CUE_SAMPLE_MS + CUE_READ_TIMEOUT_MS); // miss 3
    expect(stage().getAttribute('data-zoom')).toBeNull();
    expect(stage().getAttribute('data-zoom-cue')).toBe('off');
  });

  it('drops a read that resolves after stop', async () => {
    let options: StartOptions | undefined;
    let resolveRead: (image: CueImage | null) => void = () => undefined;
    let resolveStop: () => void = () => undefined;
    let stopCalled = false;
    const stuck = new Promise<CueImage | null>((resolve) => {
      resolveRead = resolve;
    });
    const running: RunningGame = {
      pause: () => undefined,
      resume: () => undefined,
      save: async () => null,
      screenshot: async () => null,
      stop: () => {
        stopCalled = true;
        return new Promise<void>((resolve) => {
          resolveStop = resolve;
        });
      },
    };
    registerRuntime({
      kind: 'jsdos',
      start: async (startOptions): Promise<RunningGame> => {
        options = startOptions;
        return running;
      },
    });
    window.__RL_CUE_FRAME = frame(640, 480, SKY, 'rect');
    await gameRow({});
    await renderPlaying();
    await flush(2 * CUE_SAMPLE_MS); // on
    window.__RL_CUE_FRAME = frame(640, 480, [195, 195, 195], 'none');
    await flush(2 * CUE_SAMPLE_MS); // two misses; still on
    expect(stage().getAttribute('data-zoom')).toBe('on');

    window.__RL_CUE_FRAME = stuck;
    await flush(CUE_SAMPLE_MS); // this read is still pending
    await act(async () => {
      options?.onTrouble?.(new Error('engine stopped'));
      await Promise.resolve();
    });
    // failToStart awaits stop(); holding it open keeps the old playing effect
    // alive long enough to prove that a late result cannot change the stage.
    for (let i = 0; i < 20 && !stopCalled; i += 1) await flush(1);
    expect(stopCalled).toBe(true);
    expect(screen.getByTestId('play-screen').getAttribute('data-phase')).toBe('playing');

    await act(async () => {
      resolveRead(frame(640, 480, [195, 195, 195], 'none')); // would be miss 3
      await Promise.resolve();
    });
    await flush(0);
    expect(stage().getAttribute('data-zoom')).toBe('on');

    await act(async () => {
      resolveStop();
      await Promise.resolve();
    });
    for (let i = 0; i < 20 && screen.queryByTestId('trouble-screen') === null; i += 1) {
      await flush(1);
    }
    expect(screen.getByTestId('trouble-screen')).toBeTruthy();
    await act(async () => {
      await vi.runAllTimersAsync();
    });
  });

  it.each([false, true])('does not overlap reads across pause and resume (batched=%s)', async (batched) => {
    const pending: Array<(blob: Blob | null) => void> = [];
    const screenshot = vi.fn((): Promise<Blob | null> => new Promise((resolve) => {
      pending.push(resolve);
    }));
    useInstantRuntime(screenshot);
    window.__RL_CUE_FRAME = undefined; // use the runtime read path
    await gameRow({});
    await renderPlaying();
    await flush(CUE_SAMPLE_MS);
    expect(screenshot).toHaveBeenCalledTimes(1);

    if (batched) {
      act(() => {
        fireEvent.keyDown(window, { key: 'Escape' }); // pause
        fireEvent.keyDown(window, { key: 'Escape' }); // resume in the same batch
      });
    } else {
      fireEvent.keyDown(window, { key: 'Escape' }); // pause
      fireEvent.keyDown(window, { key: 'Escape' }); // resume immediately
    }
    await flush(CUE_SAMPLE_MS);
    // The first read is still pending. A resumed effect must wait for it (or
    // its timeout), not call screenshot a second time underneath it.
    expect(screenshot).toHaveBeenCalledTimes(1);

    pending[0]?.(null);
    await flush(0);
    await flush(CUE_SAMPLE_MS);
    expect(screenshot).toHaveBeenCalledTimes(2); // resume really samples again
  });
});
