/**
 * The play-screen zoom (design/handoff/README.md note 11, docs/adr/0027-game-zoom.md).
 *
 * Three things are checked: the arithmetic that turns a recipe's `zoomTo`
 * rectangle into one CSS scale, the switch (`game.zoom === false` is the only
 * thing that turns a declared zoom off), and the wiring — that PlayScreen really
 * puts the rule on the stage for a game whose recipe declares it, and really
 * does not for a game whose parent switched it off.
 *
 * The rectangle is the real measurement off
 * `docs/screenshots/msb-solar-system/r-19-board-105.png` (see the comment on the
 * recipe); the numbers checked here are the ones ADR 0027 measures on screen.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { createElement } from 'react';
import { clearAllTables, db, setSetting } from '../../src/lib/db';
import { clearRuntimes, registerRuntime, type RunningGame } from '../../src/runtime';
import type { GameRecord } from '../../src/lib/types';
import { getRecipe } from '../../src/catalog/recipes';
import PlayScreen from '../../src/child/PlayScreen';
import {
  pictureFractions,
  zoomedFractionOfGuest,
  zoomEnabled,
  zoomRuleFor,
  zoomStageStyle,
  zoomTransformFor,
} from '../../src/child/zoom';

/** The shipped Solar System rectangle, spelled out so the maths is readable. */
const SOLAR = { x: 161, y: 112, width: 328, height: 248, screenWidth: 640, screenHeight: 480 };

describe('the recipe’s zoomTo', () => {
  it('is measured on msb-solar-system, and nowhere it was not measured', () => {
    expect(getRecipe('msb-solar-system')?.zoomTo).toEqual(SOLAR);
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
 * PlayScreen wiring: the rule is on the stage for a zooming game and absent
 * for one the parent switched off. The runtime is a test double; the game row
 * points at the real recipe so `zoomTo` comes from the catalog, not a fixture.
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
      // Played before: the zoom stays off on a first launch (the title's own Setup
      // wizard runs full screen then), see the first-launch test below.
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

  it('puts the scale on the stage for a recipe that declares one', async () => {
    usePendingRuntime();
    await gameRow({});
    await renderPlay('solar');

    expect(stage().className).toContain('child-stage--zoom');
    expect(stage().getAttribute('data-zoom')).toBe('on');
    expect(stage().style.position).toBe('relative'); // the host must size to the stage, not the viewport
    expect(stage().style.overflow).toBe('hidden');
    const rule = await screen.findByTestId('play-zoom-rule');
    expect(rule.textContent).toContain('transform:scale(1.93548');
  });

  it('leaves the picture whole on the first launch, when Setup runs full screen', async () => {
    usePendingRuntime();
    await gameRow({ lastPlayedAt: undefined });
    await renderPlay('solar');

    expect(stage().getAttribute('data-zoom')).toBeNull();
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
