/**
 * Play-time pointer keys for the Windows 95 disk runtime.
 *
 * The launch config is stored at install time, so an old Windows 95 row must not
 * keep the pointer numbers it was installed with. This file drives the real
 * `jsdosRuntime.start()` with a fake js-dos command interface, then taps the
 * real pointer forwarder and observes the mickeys and their timestamps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameRecord, LaunchConfig } from '../../src/lib/types';
import { __resetMemoryOpfs, __setOpfsBackend, writeFile } from '../../src/lib/opfs';
import {
  jsdosRuntime,
  type CommandInterfaceLike,
  type DosGlobal,
  type DosPropsLike,
} from '../../src/runtime/jsdos';
import type { RunningGame } from '../../src/runtime/types';

interface SentMove {
  x: number;
  y: number;
  at: number;
}

interface SentButton {
  pressed: boolean;
  at: number;
}

interface TestSession {
  game: GameRecord;
  running: RunningGame;
  container: HTMLElement;
  moves: SentMove[];
  buttons: SentButton[];
  fire(type: string, event: Record<string, unknown>): void;
}

const active: TestSession[] = [];
let serviceWorkerDescriptor: PropertyDescriptor | undefined;
let dosDescriptor: PropertyDescriptor | undefined;
let pointerLockDescriptor: PropertyDescriptor | undefined;

function restoreProperty(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, key);
  else Object.defineProperty(target, key, descriptor);
}

function makeGame(id: string, launch: LaunchConfig): GameRecord {
  return {
    id,
    recipeId: id,
    title: id,
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 1,
    installedAt: 0,
    launch,
  };
}

function oldDiskLaunch(id: string): LaunchConfig {
  return {
    backend: 'dosboxX',
    disks: { files: [{ name: 'C', path: `games/${id}/disk.img` }] },
    dosboxConf: '[sdl]\nautolock=false\n',
    pointerForward: 'relative',
    pointerScale: 1,
    pointerStepMs: 25,
    pointerChunkMickeys: 6,
  };
}

function oldDosLaunch(id: string): LaunchConfig {
  return {
    backend: 'dosbox',
    bundlePath: `games/${id}/bundle/game.jsdos`,
    pointerForward: 'relative',
    pointerScale: 1,
    pointerStepMs: 25,
    pointerChunkMickeys: 6,
  };
}

function tapEvent(clientX: number, clientY: number): Record<string, unknown> {
  return {
    isTrusted: true,
    clientX,
    clientY,
    pointerId: 1,
    stopPropagation: () => undefined,
  };
}

/**
 * Start through the production entry point. The fake Dos creates the canvas and
 * answers ci-ready; its listener wrapper lets the test invoke the forwarder's
 * trusted handlers without jsdom being able to forge `isTrusted` itself.
 */
async function startSession(game: GameRecord, disk: boolean): Promise<TestSession> {
  __resetMemoryOpfs();
  __setOpfsBackend('memory');
  if (disk) await writeFile(`games/${game.id}/disk.img`, new Blob(['disk']));

  const container = document.createElement('div');
  document.body.appendChild(container);
  const moves: SentMove[] = [];
  const buttons: SentButton[] = [];
  const pointerListeners = new Map<string, ((event: unknown) => void)[]>();

  const fire = (type: string, event: Record<string, unknown>): void => {
    for (const handler of pointerListeners.get(type) ?? []) handler(event);
  };

  const command: CommandInterfaceLike = {
    width: () => 640,
    height: () => 480,
    pause: () => undefined,
    resume: () => undefined,
    exit: async () => undefined,
    screenshot: async () => ({
      data: new Uint8ClampedArray(4),
      width: 1,
      height: 1,
    } as unknown as ImageData),
    events: () => ({}),
    sendMouseRelativeMotion: (x, y) => moves.push({ x, y, at: Date.now() }),
    sendMouseButton: (_button, pressed) => buttons.push({ pressed, at: Date.now() }),
  };
  const props: DosPropsLike = {
    save: async () => false,
    stop: async () => undefined,
    getLocalChanges: async () => null,
    setMouseCapture: () => undefined,
    setPaused: () => undefined,
  };

  const dos: DosGlobal = (host, options) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const box = {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: 640,
      height: 480,
      right: 640,
      bottom: 480,
      toJSON: () => ({}),
    } as DOMRect;
    canvas.getBoundingClientRect = () => box;
    host.appendChild(canvas);

    const originalAdd = host.addEventListener;
    host.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
      if (type.startsWith('pointer') && typeof listener === 'function') {
        pointerListeners.set(type, [...(pointerListeners.get(type) ?? []), listener as (event: unknown) => void]);
      }
      Reflect.apply(originalAdd, host, [type, listener, opts]);
    }) as typeof host.addEventListener;

    const onEvent = options['onEvent'] as ((name: string, arg: unknown) => void) | undefined;
    onEvent?.('ci-ready', command);
    return props;
  };
  window.Dos = dos;

  let running: RunningGame;
  try {
    running = await jsdosRuntime.start({ game, container });
  } catch (error) {
    container.remove();
    throw error;
  }
  const session: TestSession = { game, running, container, moves, buttons, fire };
  active.push(session);
  // Keep the production paint watcher from racing the fake clock while the
  // pointer walk is being driven. Pointer forwarding itself is already installed.
  running.pause();
  return session;
}

/** The stale configuration is the slowest case; 12 s lets either wire finish. */
async function settlePointer(): Promise<void> {
  await vi.advanceTimersByTimeAsync(12_000);
}

function anchorAndWalk(moves: SentMove[]): { anchor: SentMove[]; walk: SentMove[] } {
  const anchorEnd = moves.findIndex((move) => move.x >= 0);
  if (anchorEnd < 1) throw new Error(`expected an anchor followed by a walk, got ${moves.length} packets`);
  return { anchor: moves.slice(0, anchorEnd), walk: moves.slice(anchorEnd) };
}

function expectPaced(packets: SentMove[], stepMs: number): void {
  expect(packets.length).toBeGreaterThan(1);
  for (let i = 1; i < packets.length; i += 1) {
    expect(packets[i]!.at - packets[i - 1]!.at).toBe(stepMs);
  }
}

function sumWalk(walk: SentMove[]): { x: number; y: number } {
  return walk.reduce((sum, move) => ({ x: sum.x + move.x, y: sum.y + move.y }), { x: 0, y: 0 });
}

function expectChunkLimit(moves: SentMove[], limit: number): void {
  for (const move of moves) {
    expect(Math.abs(move.x)).toBeLessThanOrEqual(limit);
    expect(Math.abs(move.y)).toBeLessThanOrEqual(limit);
  }
  expect(moves.some((move) => Math.abs(move.x) === limit || Math.abs(move.y) === limit)).toBe(true);
}

beforeEach(() => {
  vi.useFakeTimers();
  serviceWorkerDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  dosDescriptor = Object.getOwnPropertyDescriptor(window, 'Dos');
  pointerLockDescriptor = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');

  const serviceWorker = new EventTarget();
  Object.defineProperty(serviceWorker, 'controller', { value: {} });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: null });
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 }) as Response));
  // jsdom has no GPU; avoid its not-implemented WebGL diagnostics in the probe.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(async () => {
  for (const session of active.splice(0)) {
    await session.running.stop();
    session.container.remove();
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  restoreProperty(navigator, 'serviceWorker', serviceWorkerDescriptor);
  restoreProperty(window, 'Dos', dosDescriptor);
  restoreProperty(document, 'pointerLockElement', pointerLockDescriptor);
  __setOpfsBackend(null);
  __resetMemoryOpfs();
});

describe('jsdosRuntime.start pointer override', () => {
  it('uses scale 2, 30 ms pacing and 120-mickey chunks for an old Windows 95 disk launch', async () => {
    const session = await startSession(makeGame('win95-pointer', oldDiskLaunch('win95-pointer')), true);
    session.fire('pointerdown', tapEvent(600, 240));
    session.fire('pointerup', tapEvent(600, 240));
    await settlePointer();

    const { anchor, walk } = anchorAndWalk(session.moves);
    expectChunkLimit(session.moves, 120);
    expectPaced(anchor, 30);
    expectPaced(walk, 30);
    // 600 x 240 guest pixels at two guest pixels per mickey.
    expect(sumWalk(walk)).toEqual({ x: 300, y: 120 });
    expect(session.buttons.map((button) => button.pressed)).toEqual([true, false]);
  });

  it('keeps a plain DOS game’s own stored pointer keys unchanged', async () => {
    const session = await startSession(makeGame('dos-pointer', oldDosLaunch('dos-pointer')), false);
    session.fire('pointerdown', tapEvent(600, 240));
    session.fire('pointerup', tapEvent(600, 240));
    await settlePointer();

    const { anchor, walk } = anchorAndWalk(session.moves);
    expectChunkLimit(session.moves, 6);
    expectPaced(anchor, 25);
    expectPaced(walk, 25);
    // No Windows 95 override: one guest pixel per mickey at the stored scale.
    expect(sumWalk(walk)).toEqual({ x: 600, y: 240 });
    expect(session.buttons.map((button) => button.pressed)).toEqual([true, false]);
  });

  it('does not mutate the stored game object', async () => {
    const game = makeGame('win95-pointer', oldDiskLaunch('win95-pointer'));
    const before = structuredClone(game);
    await startSession(game, true);
    expect(game).toEqual(before);
  });
});
