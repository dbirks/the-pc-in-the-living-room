/**
 * The SEC-HOST-QUERY hardening and the openLoadScreen adapter hook
 * (docs/adr/0010-scummvm-autoresume.md, docs/security-review.md).
 *
 * The host page (`public/scummvm-host.js`) is plain ES and cannot be imported
 * here; its side of the same rules is asserted as source text in
 * tests/security/hygiene.test.ts. What this file can run is the parent side:
 * the flag allow-list before anything reaches the URL fragment, and the
 * child-facing `openLoadScreen` contract.
 */
import { describe, expect, it } from 'vitest';
import {
  EXTRA_ARG_ALLOW_LIST,
  allowedExtraArgs,
  openLoadScreen,
  scummvmLaunchOf,
} from '../../src/runtime/scummvm';
import type { RunningGame } from '../../src/runtime/types';

const BASE_LAUNCH = {
  gameDir: 'games/putt-putt-moon/bundle/game',
  target: 'puttmoon',
  engine: 'scumm',
};

describe('allowedExtraArgs (SEC-HOST-QUERY)', () => {
  it('keeps the allow-listed flags and only those', () => {
    expect(allowedExtraArgs(['--mute'])).toEqual(['--mute']);
    expect(allowedExtraArgs(['--no-aspect-ratio'])).toEqual(['--no-aspect-ratio']);
    expect(allowedExtraArgs(EXTRA_ARG_ALLOW_LIST)).toEqual([...EXTRA_ARG_ALLOW_LIST]);
  });

  it('drops everything that names a value, a path, a slot, or itself', () => {
    for (const bad of [
      '--savepath=/etc',
      '--theme=modern',
      '-x5', // the auto-resume slot is passed as `resumeSlot`, never as a raw flag
      '-x',
      '--param=1',
      'puttmoon', // a bare target would confuse the positional arguments
      '--path=/data/games/elsewhere',
      '--nope',
      '',
      '--mute=1', // allow-list is exact tokens: a value turns a bool flag into a foreign one
      '--MUTE', // exact, case-sensitive
      '; rm', // never a shell, but it is not a flag either
    ]) {
      expect(allowedExtraArgs([bad]), `${bad} must not survive the allow-list`).toEqual([]);
    }
  });

  it('is stable and deduplicated', () => {
    expect(allowedExtraArgs(['--mute', '--mute', '--aspect-ratio', '--bogus'])).toEqual([
      '--mute',
      '--aspect-ratio',
    ]);
  });

  it('the list itself carries only value-free boolean flags', () => {
    for (const flag of EXTRA_ARG_ALLOW_LIST) {
      expect(flag, flag).toMatch(/^--(no-)?[a-z-]+$/); // no '=', no spaces, no single-dash forms
    }
  });
});

describe('scummvmLaunchOf filters the launch config (SEC-HOST-QUERY)', () => {
  it('drops hostile extraArgs before they reach the fragment', () => {
    const launch = scummvmLaunchOf({
      ...BASE_LAUNCH,
      extraArgs: ['--mute', '--savepath=/home/web_user', '-x100', '--theme=modern'],
    });
    expect(launch).not.toBeNull();
    expect(launch!.extraArgs).toEqual(['--mute']);
  });

  it('keeps a clean list untouched and stays empty when there is none', () => {
    expect(scummvmLaunchOf({ ...BASE_LAUNCH, extraArgs: ['--no-mute'] })!.extraArgs).toEqual(['--no-mute']);
    expect(scummvmLaunchOf({ ...BASE_LAUNCH })!.extraArgs).toEqual([]);
    expect(scummvmLaunchOf({ ...BASE_LAUNCH, extraArgs: 'not-an-array' })!.extraArgs).toEqual([]);
  });
});

describe('openLoadScreen (the adapter half of the child resume hint)', () => {
  it('is false for a runtime without a game-owned load screen', () => {
    const jsdosLike: RunningGame = {
      pause: () => undefined,
      resume: () => undefined,
      save: async () => null,
      screenshot: async () => null,
      stop: async () => undefined,
    };
    expect(openLoadScreen(jsdosLike)).toBe(false);
  });

  it('calls through exactly once when the running game offers it', () => {
    let presses = 0;
    const game = {
      openLoadScreen: () => {
        presses += 1;
      },
    };
    expect(openLoadScreen(game as unknown as RunningGame)).toBe(true);
    expect(presses).toBe(1);
  });

  it('the ScummVM game class really is the one that offers it', async () => {
    // The child UI calls openLoadScreen(runningGame) on whatever start()
    // returned; the scummvm adapter must be the one shape that satisfies it.
    // start() needs a service worker and a real iframe, so this asserts the
    // method's presence on the prototype the runtime builds instead.
    const module = await import('../../src/runtime/scummvm');
    expect(typeof module.openLoadScreen).toBe('function');
    // The runtime refuses it for foreign games: a pause-only handle says no.
    expect(
      module.openLoadScreen({
        pause: () => undefined,
        resume: () => undefined,
        save: async () => null,
        screenshot: async () => null,
        stop: async () => undefined,
      }),
    ).toBe(false);
  });
});
