/**
 * Play-time Sound Blaster IRQ for the Windows 95 disk runtime (src/runtime/win95-sound.ts).
 *
 * The conf is stored at install, so a Windows 95 row installed with `irq=5` must reach js-dos
 * with `irq=7`, the IRQ the base image's Windows drives its card on. This drives the real
 * `jsdosRuntime.start()` with a fake js-dos and reads the conf it was handed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameRecord, LaunchConfig } from '../../src/lib/types';
import { __resetMemoryOpfs, __setOpfsBackend, writeFile } from '../../src/lib/opfs';
import { jsdosRuntime, type CommandInterfaceLike, type DosGlobal, type DosPropsLike } from '../../src/runtime/jsdos';
import type { RunningGame } from '../../src/runtime/types';
import { WIN95_SB_IRQ, withWin95SoundIrq } from '../../src/runtime/win95-sound';
import { win95DosboxConf } from '../../src/runtime/win95';

const OLD_CONF = '[cpu]\ncycles=max\n\n[sblaster]\nsbtype=sb16vibra\nirq=5\ndma=1\n\n[mixer]\nnosound=false\n';

let serviceWorkerDescriptor: PropertyDescriptor | undefined;
let dosDescriptor: PropertyDescriptor | undefined;
const running: { run: RunningGame; container: HTMLElement }[] = [];

function restoreProperty(target: object, key: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor === undefined) Reflect.deleteProperty(target, key);
  else Object.defineProperty(target, key, descriptor);
}

function game(id: string, launch: LaunchConfig): GameRecord {
  return { id, recipeId: id, title: id, runtime: 'jsdos', status: 'ready', approved: true, sizeBytes: 1, installedAt: 0, launch };
}

/** Start through the production entry point and return the options js-dos was given. */
async function confHandedToJsdos(record: GameRecord): Promise<Record<string, unknown>> {
  __resetMemoryOpfs();
  __setOpfsBackend('memory');
  await writeFile(`games/${record.id}/c.img`, new Blob(['disk']));
  const container = document.createElement('div');
  document.body.appendChild(container);
  let seen: Record<string, unknown> = {};
  const command: CommandInterfaceLike = {
    width: () => 640,
    height: () => 480,
    pause: () => undefined,
    resume: () => undefined,
    exit: async () => undefined,
    screenshot: async () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) as unknown as ImageData,
    events: () => ({}),
    sendMouseRelativeMotion: () => undefined,
    sendMouseButton: () => undefined,
  };
  const props: DosPropsLike = {
    save: async () => false,
    stop: async () => undefined,
    getLocalChanges: async () => null,
    setMouseCapture: () => undefined,
    setPaused: () => undefined,
  };
  const dos: DosGlobal = (host, options) => {
    seen = options;
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    host.appendChild(canvas);
    (options['onEvent'] as ((name: string, arg: unknown) => void) | undefined)?.('ci-ready', command);
    return props;
  };
  window.Dos = dos;
  const run = await jsdosRuntime.start({ game: record, container });
  running.push({ run, container });
  run.pause();
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  serviceWorkerDescriptor = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  dosDescriptor = Object.getOwnPropertyDescriptor(window, 'Dos');
  const serviceWorker = new EventTarget();
  Object.defineProperty(serviceWorker, 'controller', { value: {} });
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200 }) as Response));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(async () => {
  for (const { run, container } of running.splice(0)) {
    await run.stop();
    container.remove();
  }
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  restoreProperty(navigator, 'serviceWorker', serviceWorkerDescriptor);
  restoreProperty(window, 'Dos', dosDescriptor);
  __setOpfsBackend(null);
  __resetMemoryOpfs();
});

describe('withWin95SoundIrq', () => {
  it('sets only the [sblaster] irq', () => {
    const conf = '[serial]\nirq=4\n\n[sblaster]\nsbtype=sb16vibra\nirq=5\ndma=1\n\n[gus]\nirq=5\n';
    expect(withWin95SoundIrq(conf)).toBe('[serial]\nirq=4\n\n[sblaster]\nsbtype=sb16vibra\nirq=7\ndma=1\n\n[gus]\nirq=5\n');
  });

  it('leaves a conf without a Sound Blaster IRQ as it is', () => {
    expect(withWin95SoundIrq('[cpu]\ncycles=max\n')).toBe('[cpu]\ncycles=max\n');
  });

  it('is what a fresh install stores', () => {
    expect(WIN95_SB_IRQ).toBe(7);
    expect(withWin95SoundIrq(win95DosboxConf())).toBe(win95DosboxConf());
  });
});

describe('jsdosRuntime.start Sound Blaster IRQ', () => {
  it('plays a Windows 95 game installed with irq=5 on irq=7', async () => {
    const launch: LaunchConfig = {
      backend: 'dosboxX',
      disks: { files: [{ name: 'C', path: 'games/w95/c.img' }] },
      dosboxConf: OLD_CONF,
    };
    const options = await confHandedToJsdos(game('w95', launch));
    expect(options['dosboxConf']).toMatch(/\[sblaster\]\nsbtype=sb16vibra\nirq=7\n/);
    expect(launch['dosboxConf']).toBe(OLD_CONF);
  });
});
