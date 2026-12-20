/**
 * PlayScreen (`/play/:gameId`) — the whole child session for one game.
 *
 * Small state machine:
 *
 *   boot ─▶ choose ─▶ loading ─▶ playing ⇄ menu ─▶ saving ─▶ /
 *             │         │        (Home/Esc)   (Home)
 *      (Home) ┘   (Home) ┘
 *             └─────────┴─────────────────────────────▶ /  (nothing to save yet)
 *   any of them ─▶ trouble (a start that fails, dies or goes quiet lands on the
 *                           friendly screen; Home on that one is the way out)
 *
 * One game at a time, across tabs: the whole session holds the Web Lock named
 * 'runtime' (docs/ARCHITECTURE.md). If another tab holds it we go to Trouble
 * rather than queue behind it, because a child should never watch a spinner
 * that is waiting for a game they cannot see.
 *
 * One loading spell can have two halves. A recipe whose launcher the app presses
 * for the child (docs/adr/0025) stays behind the loading screen until the last
 * step has run — the *cover*, `holdCover` below — because minutes of a Windows
 * launcher being driven is not a game a seven-year-old can watch, and a tap that
 * cancelled the script used to leave them stranded on it.
 *
 * One loading spell can have two halves. A recipe whose launcher the app presses
 * for the child (docs/adr/0025) stays behind the loading screen until the last
 * step has run — the *cover*, `holdCover` below — because three-and-a-half minutes
 * of a Windows launcher being driven is not a game a seven-year-old can watch, and
 * a tap that cancels the script mid-flight leaves them stranded on it.
 *
 * When the game's recipe declares a `zoomTo` rectangle and the parent has not
 * switched it off, the picture is scaled up about that rectangle so the child
 * sees the interesting part of the guest screen filling the stage
 * (design/handoff/README.md note 11, docs/adr/0027-game-zoom.md). The scale is
 * one `<style>` rule on the stage's own canvas — the runtime still mounts
 * exactly as before — so the round Home button and every overlay, which are
 * siblings of the stage, stay unscaled and on top.
 *
 * Docs relied on:
 *   https://developer.mozilla.org/en-US/docs/Web/API/LockManager/request
 *   https://developer.mozilla.org/en-US/docs/Web/API/LockOptions/ifAvailable
 *   https://developer.mozilla.org/en-US/docs/Web/API/CSS_Transform_Property
 *   https://drafts.csswg.org/css-transforms-2/#transform-rendering
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { getRecipe } from '../catalog/recipes';
import { db, markPlayed } from '../lib/db';
import { isUnlocked } from '../lib/auth';
import { latestSave } from '../lib/saves';
import { logEvent } from '../lib/log';
import { fileUrl } from '../lib/opfs';
import type { GameRecord, SaveRecord } from '../lib/types';
import { getRuntime, type RunningGame, type RunningLaunchScript } from '../runtime';
import { HomeButton, ProgressBar, Twinkle } from '../ui';
import DoneOverlay from './DoneOverlay';
import GetReady from './GetReady';
import ResumeHint from './ResumeHint';
import Trouble from './Trouble';
import { ZOOM_STAGE_CLASS, cueSeen, zoomRuleFor, zoomStageStyle, type CueImage } from './zoom';
import './child.css';

type Phase = 'choose' | 'loading' | 'playing' | 'menu' | 'ended' | 'saving' | 'trouble';

/** After this many ms of loading we add a calm second line (docs/design.md). */
const SLOW_MS = 20_000;

/**
 * The launcher cover (docs/adr/0025 and its 2026-12-08 update; docs/design.md
 * "Get Ready"): while the app is pressing a recipe's launcher for the child the
 * child is *loading*, so the loading screen stays over the stage — the same star,
 * the same words, the same round Home button, and a bar that walks one step per
 * script step. Their keys are swallowed and their taps land on the cover, so
 * neither reaches the guest, and the script is told the input is covered so it
 * does not stand down. A seven-year-old fidgeting cannot strand themselves.
 *
 * This is a state of the loading screen rather than a phase of its own, so that
 * everything the loading phase already gets right — Home as the way out, the calm
 * "Almost there!" line, no idle pause, no Escape, no "My saved game" button over a
 * picture nobody can see yet — carries over instead of being reinvented. What it
 * adds is the swallow, an opaque background, and a bar that counts steps.
 */
const COVER_STEP = 'Pressing the launcher';

/**
 * The cover's own bar: one notch per step, and never empty — the first step of
 * the Math Blaster script is a 60 s wait, and a bar sitting at nought for a
 * minute is the frozen loading screen the design rules are written against. The
 * `+1` on both sides lands the last step on 1.0.
 */
export function coverFraction(ran: number, of: number): number {
  if (of <= 0) return 0.5;
  return Math.min(1, (ran + 1) / (of + 1));
}

/**
 * Loading watchdog (docs/design.md "Get Ready"): a start that has not resolved
 * this long *and* has reported nothing for `PROGRESS_SILENCE_MS` is not a slow
 * game any more, it is a game that is not coming. Measured before writing this:
 * the ScummVM wasm failing to fetch left the child on "Getting your game ready…"
 * forever, progress bar at 0, with no button on the screen at all
 * (`docs/screenshots/walk/before/02-loading-stuck-no-home.png`).
 *
 * Both halves are needed: a 371 MB bundle legitimately spends minutes moving
 * bytes, so a live progress event restarts the silence clock and only a *quiet*
 * dead start counts.
 */
export const START_DEADLINE_MS = 90_000;
export const PROGRESS_SILENCE_MS = 45_000;

/** Smallest watchdog interval a test hook may ask for (a busy loop helps nobody). */
const MIN_HOOK_MS = 50;
const MAX_HOOK_MS = 600_000;

declare global {
  interface Window {
    /**
     * Test hook, read once at the start of every launch and honoured only when
     * set: a number (both clocks) or `{ startMs, silenceMs }`. Production builds
     * never set it, so they run on the real 90 s / 45 s limits.
     */
    __RL_WATCHDOG_MS?: number | { startMs?: number; silenceMs?: number };
    /**
     * Test/dev hook for the resume hint, read once at the start of every launch
     * and honoured only when `true`: pretend the child continued a save
     * generation that holds save files. It fakes the two save conditions only —
     * the runtime must still offer `openLoadScreen`, so a js-dos game shows
     * nothing — which is how the button gets photographed on the Putt-Putt
     * demo, a game that cannot save (docs/adr/0004). Production never sets it.
     */
    __RL_FORCE_RESUME_HINT?: boolean;
    /**
     * Test hook for the picture-cue sampler (docs/adr/0034-zoom-on-picture-cue.md),
     * read on every sample and honoured only when set: an ImageData-like frame,
     * `null` for "no picture right now", or a promise of either for lifecycle
     * tests. It is how the unit tests drive the cue without an emulator.
     * Production never sets it.
     */
    __RL_CUE_FRAME?: CueImage | null | Promise<CueImage | null>;
  }
}

interface WatchdogLimits {
  startMs: number;
  silenceMs: number;
  /** Tick length: both clocks are counted in ticks, so no wall clock is read. */
  checkMs: number;
}

/**
 * No keyboard/mouse input on the play screen for this long pauses the game and
 * shows the two familiar choices (docs/research/design-review.md §3.3): a child
 * who walked away should not leave a half-finished game running, and the overlay
 * is a pause, not a punishment — "Keep playing" resumes immediately.
 */
export const IDLE_MENU_MS = 5 * 60_000;

/**
 * The "My saved game" hint (docs/design.md "Playing", docs/adr/0010): how long
 * after the first painted frame it may appear. 4 s lets the engine draw its
 * first real picture and its own audio settle before the hint covers any of it.
 */
export const RESUME_HINT_AFTER_MS = 4_000;

/** The hint never outstays its welcome: a minute, then it is gone by itself. */
export const RESUME_HINT_MAX_MS = 60_000;

/**
 * The picture cue (docs/adr/0034-zoom-on-picture-cue.md): how often the sampler
 * asks the session for its picture, and the hysteresis that keeps the zoom from
 * flickering at a scene change — on after two consecutive cue hits, off after
 * three consecutive misses. One 640x480 ImageData a second is cheap; sampling
 * every animation frame is not.
 */
export const CUE_SAMPLE_MS = 1_000;
export const CUE_READ_TIMEOUT_MS = 3_000;
export const CUE_ON_HITS = 2;
export const CUE_OFF_MISSES = 3;

/** One sampler read, shared by effect cleanups so pause/resume cannot overlap reads. */
interface CueReadOperation {
  running: RunningGame;
  session: number;
  timeout: number | null;
  settled: boolean;
}

const RUNTIME_LOCK = 'runtime';

export interface PlayScreenProps {
  /** Test/dev override of the in-game idle timeout in ms; defaults to IDLE_MENU_MS. */
  idleMenuMs?: number;
}

/**
 * Back to the shelf in a *fresh document*. A second emulator session in the same
 * page is what ADR 0014 fought ("Keep going" stays black): the wake/settle fix
 * cut it down, but e2e/play-dos still measured a black second session in about
 * one run of four (2026-12-08, reproduced on the commit before any of that day's
 * changes). A full load of `/` costs nothing the child can see — the service
 * worker serves the shell from its cache, online or off — and every game then
 * starts in a page no earlier emulator has touched. Under jsdom (unit tests)
 * there is no navigation, so the router is used there.
 */
/**
 * The runtime's "my emulator is up and the child's canvas is black" signal, read off
 * the error rather than imported: `src/runtime/jsdos.ts` is a lazily loaded module
 * (docs/ARCHITECTURE.md "Runtime interface") and this screen must not pull it in at
 * module scope for every engine. See `PictureNeverReachedScreenError` and docs/adr/0028.
 */
function pictureNeverReachedScreen(err: unknown): boolean {
  return (
    typeof err === 'object'
    && err !== null
    && (err as { pictureNeverReachedScreen?: unknown }).pictureNeverReachedScreen === true
  );
}

/**
 * The runtime's "the emulator thread trapped" signal, read off the error the same way
 * `pictureNeverReachedScreen` is read — `src/runtime/jsdos.ts` is lazily loaded and this
 * screen must not pull it in at module scope (docs/ARCHITECTURE.md "Runtime interface").
 * ADR 0030 measures 5 traps in 26 launches of one Win 3.1 title, all 9.5 – 10.5 s after
 * the tap, with the session's persistence archive byte-identical before and after; the
 * gate is the runtime's own (`earlyEmulatorCrash`): under 60 s old, and not one key or
 * tap of the child's had reached the guest. Anything else — a trap mid-game, a crash on
 * an unmarked error — stays the Trouble screen it is today.
 */
function crashRelaunchOf(err: unknown): { msSinceStart: number } | null {
  if (typeof err !== 'object' || err === null) return null;
  const e = err as { emulatorCrashed?: unknown; earlyRelaunch?: unknown; msSinceStart?: unknown };
  if (e.emulatorCrashed !== true || e.earlyRelaunch !== true) return null;
  return { msSinceStart: typeof e.msSinceStart === 'number' ? e.msSinceStart : 0 };
}

function leaveToShelf(navigate: (to: string) => void): void {
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')) {
    navigate('/');
    return;
  }
  window.location.replace('/');
}

/** How many automatic relaunches one tap may spend on early emulator traps (docs/adr/0038). */
export const EARLY_TRAP_RELAUNCHES = 2;

export default function PlayScreen({ idleMenuMs = IDLE_MENU_MS }: PlayScreenProps = {}) {
  const params = useParams<{ gameId: string }>();
  const gameId = params.gameId ?? '';
  // Keyed by gameId: moving to another game remounts the session, which resets
  // the state machine and stops the previous game in its unmount cleanup.
  return <PlaySession key={gameId} gameId={gameId} idleMenuMs={idleMenuMs} />;
}

function PlaySession({ gameId, idleMenuMs }: { gameId: string; idleMenuMs: number }) {
  const navigate = useNavigate();

  const [phase, setPhase] = useState<Phase>('loading');
  const [game, setGame] = useState<GameRecord | null>(null);
  const [save, setSave] = useState<SaveRecord | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [thumbUrl, setThumbUrl] = useState<string | undefined>(undefined);
  const [launchNonce, setLaunchNonce] = useState(0);
  const [resumeHint, setResumeHint] = useState(false);
  /**
   * Non-null while the launcher cover is up: how far the script has got, and how
   * many steps it has. `coverRef` is the same thing read by the keydown swallow,
   * which is attached once for the session and must not be rebuilt per step.
   */
  const [cover, setCover] = useState<{ ran: number; of: number } | null>(null);
  const coverRef = useRef<{ ran: number; of: number } | null>(null);

  /**
   * The picture cue (docs/adr/0034): whether the zoom is on *because the picture
   * showed its cue*, and the two counters that carry the hysteresis. Reset with
   * every new session, so every launch starts unzoomed and waits for its own
   * proof — that is the bug this replaces (ADR 0027's first-launch rule came
   * back zoomed on the second launch, cropping Kids Setup's Next button away).
   */
  const [cueOn, setCueOn] = useState(false);
  /** Re-runs the sampler even when pause+resume are batched into one render. */
  const [cueEpoch, setCueEpoch] = useState(0);
  const cueOnRef = useRef(false);
  const cueHitsRef = useRef(0);
  const cueMissesRef = useRef(0);
  /** Bumped whenever a phase or running session changes, invalidating old reads. */
  const cueSessionRef = useRef(0);
  /** Kept across effect cleanups: a resumed sampler waits for the old read. */
  const cueReadRef = useRef<CueReadOperation | null>(null);

  /**
   * What this game's recipe says about zooming (docs/adr/0027 + 0034): the
   * rectangle, and the optional picture cue that decides *when* it applies.
   */
  const zoomTo = game === null ? undefined : getRecipe(game.recipeId)?.zoomTo;
  const cue = zoomTo?.cue;

  /** 'idle' = not evaluated yet, 'armed' = waiting out the 4 s, 'shown', 'gone' = never again. */
  const hintStateRef = useRef<'idle' | 'armed' | 'shown' | 'gone'>('idle');
  const hintEligibleRef = useRef(false);
  const hintAppearRef = useRef<number | null>(null);
  const hintHideRef = useRef<number | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const watchdogRef = useRef<{ cancel(): void } | null>(null);
  const phaseRef = useRef<Phase>('loading');
  const gameRef = useRef<GameRecord | null>(null);
  const restoreRef = useRef<SaveRecord | undefined>(undefined);
  const runningRef = useRef<RunningGame | null>(null);
  const releaseLockRef = useRef<(() => void) | null>(null);
  const launchedRef = useRef(false);
  /**
   * The app-owned relaunches spent on the game the child asked for (reset by each fresh ask).
   *
   * A session whose emulator came up and whose canvas stayed black (docs/adr/0028) gets one:
   * a black stage is not a thing a seven-year-old can act on, and a second session in a
   * clean host paints (measured: 4 of 4 after the first stayed black).
   *
   * An early wasm trap (docs/adr/0030) gets up to {@link EARLY_TRAP_RELAUNCHES}, from the same
   * counter (docs/adr/0038): the DOSBox-X build's `null function` trap lands in about half the
   * launches of Math Blaster 6-9, each launch on its own (docs/research/mb69-trap-core.md:
   * 5 of 10 and 6 of 10), so one relaunch still left about one tap in four on Trouble, and
   * the trap lands 6-35 s in, before the child has a key or a tap in it. A black stage after
   * any relaunch is still Trouble, so no child watches more than three boots for one tap.
   */
  const relaunchesRef = useRef(0);
  /**
   * True once the *game* ended by itself — the guest quit, the emulator session came
   * down (docs/adr/0029-game-ended.md). The child then gets the same done card the
   * round Home button opens, with one difference that matters: there is nothing
   * left to resume, so the green button starts the game again rather than waking a
   * dead emulator, and Home goes to the shelf without asking a session that is
   * already gone for a save it cannot give.
   */
  const endedRef = useRef(false);
  /** `launch` through a ref, so its own `onTrouble` can call it again. */
  const launchRef = useRef<((container: HTMLElement, row: GameRecord, restore: SaveRecord | undefined) => Promise<void>) | null>(null);
  const goingHomeRef = useRef(false);
  const failedRef = useRef(false);
  /** Any `running.save()` this session answered; ADR 0030's relaunch asks it. */
  const savedThisSessionRef = useRef(false);
  const mountedRef = useRef(true);
  const slowTimerRef = useRef<number | null>(null);

  // -------------------------------------------------------------------------
  // shared steps
  // -------------------------------------------------------------------------

  /** Phase lives in a ref too, so the window keydown handler can be attached once. */
  const goPhase = useCallback((next: Phase): void => {
    phaseRef.current = next;
    // A phase transition ends the session to which any picture read belongs.
    cueSessionRef.current += 1;
    setCueEpoch((epoch) => epoch + 1);
    setPhase(next);
  }, []);

  /**
   * Hand the keyboard to the game — one frame *after* the render that took it
   * away. Calling `focus()` straight from the click handler is too early: React
   * unmounts the focused "Keep playing" button right afterwards (docs/design.md
   * gives that button the default focus), focus drops back to `<body>`, and the
   * child's next arrow key does nothing — measured on Mice Men in
   * `research/ci-test-game.md`, and proved on the counter fixture in
   * `e2e/play-dos.spec.ts`. js-dos fades its own start-up overlay a moment after
   * `ci-ready`, so grab the focus once more after that.
   */
  const focusGame = useCallback((): void => {
    const grab = (): void => {
      if (phaseRef.current === 'playing') runningRef.current?.focus?.();
    };
    window.requestAnimationFrame(grab);
    window.setTimeout(grab, 250);
  }, []);

  /** Stop the “Almost there!” timer and the loading watchdog. Idempotent. */
  const clearLoadingTimers = useCallback((): void => {
    clearTimer(slowTimerRef);
    const watchdog = watchdogRef.current;
    watchdogRef.current = null;
    watchdog?.cancel();
  }, []);

  const stopAndRelease = useCallback(async (): Promise<void> => {
    // Invalidate immediately, before awaiting stop(): a late frame must not
    // update the zoom while the Trouble/saving/loading transition is in flight.
    cueSessionRef.current += 1;
    const running = runningRef.current;
    runningRef.current = null;
    const release = releaseLockRef.current;
    releaseLockRef.current = null;
    if (running !== null) {
      try {
        await running.stop(); // idempotent by contract
      } catch (err) {
        void logEvent('error', 'Play: the game did not stop cleanly', { gameId, detail: describe(err) });
      }
    }
    if (release !== null) release();
  }, [gameId]);

  const failToStart = useCallback(
    async (message: string, cause: unknown): Promise<void> => {
      if (failedRef.current) return; // one Trouble screen per session; onTrouble may fire twice
      failedRef.current = true;
      await logEvent('error', `Play: ${message}`, { gameId, detail: describe(cause) });
      clearLoadingTimers();
      await stopAndRelease();
      setProgress(null);
      setSlow(false);
      goPhase('trouble');
    },
    [clearLoadingTimers, gameId, goPhase, stopAndRelease],
  );

  /**
   * Home from the loading screen / Get Ready: nothing has been played, so there
   * is nothing to save and no “Stop playing?” question to ask — the child is
   * simply back on the shelf (docs/design.md principle 3). Mid-start is the
   * tricky half: `start()` has not given us a `RunningGame` to stop yet, so the
   * half-booted engine's own surface is taken out of the DOM, which destroys an
   * in-flight iframe/worker, and a `start()` that resolves later is stopped by
   * the continuation in `launch` (it sees `goingHomeRef`).
   */
  const leaveLoading = useCallback(async (): Promise<void> => {
    if (goingHomeRef.current) return; // ten taps, one navigation
    goingHomeRef.current = true;
    clearLoadingTimers();
    await stopAndRelease();
    containerRef.current?.replaceChildren();
    leaveToShelf(navigate);
  }, [clearLoadingTimers, navigate, stopAndRelease]);

  /** Home from the menu: save, stop, release, leave. Never twice. */
  const goHome = useCallback(async (): Promise<void> => {
    if (goingHomeRef.current) return; // mashing Home must not save or stop twice
    goingHomeRef.current = true;
    clearLoadingTimers();
    // A game that ended by itself has nothing to save: the emulator took its
    // filesystem with it, and `save()` after that is a wait for a reply that will
    // never come (docs/adr/0029).
    if (endedRef.current) {
      await logEvent('info', 'Play: the game had already ended, so there was nothing to save', { gameId });
      await stopAndRelease();
      leaveToShelf(navigate);
      return;
    }
    goPhase('saving');
    const running = runningRef.current;
    if (running !== null) {
      savedThisSessionRef.current = true; // ADR 0030: from here on a crash is not relaunchable
      try {
        await running.save();
      } catch (err) {
        // A game that cannot save still goes home; the parent can read why.
        await logEvent('error', 'Play: could not save this game', { gameId, detail: describe(err) });
      }
    }
    await stopAndRelease();
    leaveToShelf(navigate);
  }, [clearLoadingTimers, gameId, goPhase, navigate, stopAndRelease]);

  /**
   * Keep the child's loading screen over the stage for the whole of a recipe's
   * launcher script (docs/adr/0025, the cover update). Resolves when the script
   * ends, however it ends; the caller then decides what the child sees, so the
   * cover can never be the thing that strands them.
   */
  const holdCover = useCallback((script: RunningLaunchScript): Promise<void> => {
    // Before anything else: while the cover is up the child's input belongs to
    // the loading screen, and the script must not read a tap on it as a takeover.
    script.setCovered(true);
    const paint = (ran: number): void => {
      const next = { ran, of: script.of };
      coverRef.current = next;
      if (mountedRef.current) setCover(next);
    };
    paint(script.ran());
    const unsubscribe = script.onStep(paint);
    const down = (): void => {
      unsubscribe();
      coverRef.current = null;
      // The cover is down, so from here a key or a tap is the child's again. Every
      // way the script ends has already stood itself down; this is the sentence
      // that keeps the promise rather than an unused flag.
      script.setCovered(false);
      if (mountedRef.current) setCover(null);
    };
    // The watch never rejects; should a runtime ever break that promise the child
    // still gets their game rather than a screen with nothing on it.
    return script.done.then(down, down);
  }, []);

  const launch = useCallback(
    async (container: HTMLElement, row: GameRecord, restore: SaveRecord | undefined): Promise<void> => {
      // A replacement session invalidates reads belonging to the previous one.
      cueSessionRef.current += 1;
      // A new session starts with the cue unevaluated (docs/adr/0034): whatever
      // the last session's picture did, this launch's zoom waits for its own proof.
      cueHitsRef.current = 0;
      cueMissesRef.current = 0;
      if (cueOnRef.current) {
        cueOnRef.current = false;
        if (mountedRef.current) setCueOn(false);
      }
      const release = await acquireRuntimeLock();
      if (!mountedRef.current) {
        release?.();
        return;
      }
      if (release === null) {
        await failToStart('Another game is already open in another window', new Error(`Web Lock "${RUNTIME_LOCK}" unavailable`));
        return;
      }
      releaseLockRef.current = release;

      const runtime = getRuntime(row.runtime);
      if (runtime === undefined) {
        await failToStart(`No ${row.runtime} game machine is loaded`, new Error(`getRuntime(${row.runtime}) returned undefined`));
        return;
      }

      setProgress(null);
      setSlow(false);
      // The resume hint's conditions are decided here, because this is the one
      // place that knows what the child chose (docs/design.md "Playing").
      // "the generation had at least one save file" is exactly what an `fs`
      // generation means: the ScummVM adapter returns no generation at all when
      // the game's save directory was empty (src/runtime/scummvm.ts `save()`),
      // while a `snapshot` row is a state blob no in-game Load panel can list.
      const forcedHint = typeof window === 'undefined' ? undefined : window.__RL_FORCE_RESUME_HINT;
      hintEligibleRef.current = forcedHint === true || (restore !== undefined && restore.kind === 'fs');
      slowTimerRef.current = window.setTimeout(() => {
        slowTimerRef.current = null;
        if (mountedRef.current) setSlow(true);
      }, SLOW_MS);

      const limits = watchdogLimits();
      const startTicks = Math.max(1, Math.ceil(limits.startMs / limits.checkMs));
      const silenceTicks = Math.max(1, Math.ceil(limits.silenceMs / limits.checkMs));
      let ticks = 0;
      let quietTicks = 0;
      let lastProgress: number | null = null;
      let timer: number | null = null;
      const cancelWatchdog = (): void => {
        if (timer !== null) window.clearTimeout(timer);
        timer = null;
      };
      // Self-scheduling tick: both clocks are counted in ticks, so the watchdog
      // never reads a wall clock and behaves identically under fake timers.
      const tick = (): void => {
        timer = null;
        ticks += 1;
        quietTicks += 1;
        if (ticks < startTicks || quietTicks < silenceTicks) {
          timer = window.setTimeout(tick, limits.checkMs);
          return;
        }
        // Both clocks ran out: the game is not coming. The child gets the
        // friendly screen; the numbers go to the parent's Diagnostics log.
        void failToStart(
          `The game is not starting (runtime ${runtime.kind}, last progress ${progressText(lastProgress)})`,
          new Error(
            `loading watchdog: start() unresolved after ${Math.round((ticks * limits.checkMs) / 1000)}` +
              ` s with no progress event for ${Math.round((quietTicks * limits.checkMs) / 1000)} s`,
          ),
        );
      };
      watchdogRef.current = { cancel: cancelWatchdog };
      timer = window.setTimeout(tick, limits.checkMs);

      try {
        const running = await runtime.start({
          container,
          game: row,
          restore,
          onProgress: (fraction) => {
            // A progress event is proof of life: only the silence clock resets.
            quietTicks = 0;
            lastProgress = clampFraction(fraction);
            if (mountedRef.current) setProgress(lastProgress);
          },
          onTrouble: (err) => {
            // A game that ended by itself is not a broken game: once the child is
            // looking at the done card, the session has said all it has to say, and
            // a late crash signal must not take the card away from them.
            if (endedRef.current) return;
            // Two failures look the same to a seven-year-old — a stage with no game on it,
            // and no way out but Home — and both get the same answer: the app starts the
            // session it was already asked for **once**, by itself, out loud in the parent's
            // log, and shows Trouble if the second attempt fails too.
            //   * the emulator is up and the canvas stayed black: `PictureNeverReachedScreenError`
            //     (docs/adr/0028);
            //   * the emulator thread trapped while the game was starting, before the child
            //     had a key or a tap into it: `EmulatorCrashError` with `earlyRelaunch`
            //     (docs/adr/0030 — 5 traps in 26 launches of one Win 3.1 title, all ~10 s in,
            //     the session's persistence archive byte-identical across them).
            // The budget is per game the child asked for, one counter for the two (see
            // `relaunchesRef`: a black stage only as the first, an early trap up to twice), and
            // the crash half additionally asks that nothing has been
            // saved in this session: `save()` is the app's own signal that it took a state the
            // child cared about, and a relaunch would then be a rewind nobody asked for.
            // Only relaunch the session the child is actually looking at. These errors
            // arrive from the runtime's background listeners, which can report seconds after
            // the child left (Home, the shelf, an unmount) — relaunching then would start a
            // game behind their back and hold the runtime Web Lock from under the next tile
            // they tap.
            const crash = crashRelaunchOf(err);
            const relaunch = pictureNeverReachedScreen(err)
              ? ('black' as const)
              : crash !== null && !savedThisSessionRef.current
                ? ('crash' as const)
                : null;
            if (
              relaunch !== null
              && relaunchesRef.current < (relaunch === 'crash' ? EARLY_TRAP_RELAUNCHES : 1)
              && !goingHomeRef.current
              && mountedRef.current
              // A scripted launch (ADR 0025) keeps the loading screen up while the app
              // presses the launcher: that is still "starting", and the trap lands in it
              // (Math Blaster 6-9, 2026-12-20: 4 of 4 first launches trapped ~6 s in, each
              // one a Trouble screen, and the next launch played).
              && (phaseRef.current === 'playing' || (phaseRef.current === 'loading' && coverRef.current !== null))
            ) {
              relaunchesRef.current += 1;
              void (async (): Promise<void> => {
                await logEvent('warn', relaunch === 'crash'
                  ? 'Play: the emulator crashed while starting, so the app started it again'
                  : 'Play: the game came up black, so the app started it again', {
                  gameId,
                  detail: relaunch === 'crash'
                    ? `${describe(err)} — ${crash?.msSinceStart ?? 0} ms into the session, no key or tap had reached it`
                      + ' and nothing was saved, so one relaunch, no child action needed'
                    : `${describe(err)} — one relaunch, no child action needed`,
                });
                await stopAndRelease();
                if (!mountedRef.current || goingHomeRef.current) return;
                container.replaceChildren();
                setProgress(null);
                setSlow(false);
                goPhase('loading');
                await launchRef.current?.(container, row, restore);
              })();
              return;
            }
            void failToStart('The game stopped working', err);
          },
          // The guest program ended: the child gets the same card the round Home
          // button opens, and nothing here is logged as an error — a game that
          // quits is a game that finished (docs/adr/0029-game-ended.md).
          onGameEnded: () => {
            if (!mountedRef.current || goingHomeRef.current || failedRef.current) return;
            // Home is already taking the child out, or Trouble already answered for
            // this session; the card that belongs to the screen is the one on it.
            if (phaseRef.current === 'saving' || phaseRef.current === 'trouble') return;
            endedRef.current = true;
            clearLoadingTimers();
            goPhase('ended');
          },
        });
        cancelWatchdog();
        if (!mountedRef.current || goingHomeRef.current || failedRef.current) {
          // Home was pressed (or the screen already went to Trouble) while this
          // start was in flight: it is somebody's job to stop it, and the child
          // must not be pushed back into a game they already left.
          clearLoadingTimers();
          void running.stop().catch(() => undefined);
          return;
        }
        runningRef.current = running;
        // A scripted launch is part of loading (docs/adr/0025's cover update): the
        // child keeps the loading screen — the star, the words, the round Home
        // button, and a bar that walks one step per step — until the app has
        // finished pressing the launcher. Everything the loading screen already
        // means still holds, so `goPhase('playing')` waits for the script.
        const script = running.launchScript;
        if (script !== undefined) {
          await holdCover(script);
          // Home, Trouble, an unmount or the app's own relaunch during the script: the
          // continuation that owns the child's screen is elsewhere, and pushing them
          // back into a game they already left (or onto a session that was replaced)
          // is exactly what this function must not do.
          if (!mountedRef.current || goingHomeRef.current || failedRef.current || runningRef.current !== running) return;
        }
        goPhase('playing');
        // The loading screen covered the game until now; the child's next key
        // must reach the guest, not die on a document that has no focus target
        // (docs/design.md "Playing": the game gets the keyboard). With a script
        // there was a cover on top of the loading screen for minutes, and during
        // it the guest had no keyboard at all — this is when it gets one.
        focusGame();
        void markPlayed(row.id).catch((err: unknown) => {
          void logEvent('warn', 'Play: could not record when this game was last played', { gameId, detail: describe(err) });
        });
      } catch (err) {
        cancelWatchdog();
        await failToStart('The game could not start', err);
      }
    },
    [clearLoadingTimers, failToStart, focusGame, gameId, goPhase, holdCover, stopAndRelease],
  );
  // Published through an effect, not during render (react-hooks/refs): the wake
  // loop's relaunch calls the *current* launch, whatever closure it was built from.
  useEffect(() => {
    launchRef.current = launch;
  }, [launch]);

  // -------------------------------------------------------------------------
  // boot: read the game record, then Get Ready or straight into loading
  // -------------------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      let row: GameRecord | undefined;
      try {
        row = await db.games.get(gameId);
      } catch (err) {
        await failToStart('Could not read this game from the library', err);
        return;
      }
      if (cancelled) return;

      // A game off the kids' shelf (a test game, or one a grown-up took off) still
      // plays from the grown-up area's Test play while that area is unlocked; a child
      // can't reach it, because the shelf lists approved games only and the unlock
      // window is the grown-up's (design/handoff note 1, src/lib/auth.ts).
      if (!row || row.status !== 'ready' || (row.approved !== true && !isUnlocked())) {
        await failToStart(
          `Game "${gameId}" is not ready to play`,
          new Error(row ? `status=${row.status}, approved=${String(row.approved)}` : 'no such game record'),
        );
        return;
      }

      gameRef.current = row;

      let newest: SaveRecord | null = null;
      try {
        newest = await latestSave(gameId);
      } catch (err) {
        await logEvent('warn', 'Play: could not read the saved spot', { gameId, detail: describe(err) });
      }
      if (cancelled) return;

      setGame(row);
      setSave(newest);
      restoreRef.current = newest ?? undefined;
      if (newest === null) {
        goPhase('loading');
        setLaunchNonce((n) => n + 1);
      } else {
        goPhase('choose');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [gameId, failToStart, goPhase, stopAndRelease]);

  // Start once the launch container is in the DOM (phase/nonce changed with it).
  useEffect(() => {
    if (phase !== 'loading' || launchedRef.current || gameRef.current === null) return;
    const container = containerRef.current;
    if (container === null) return;
    launchedRef.current = true;
    relaunchesRef.current = 0; // a fresh ask from the child gets its own retries
    savedThisSessionRef.current = false; // a new session has not been asked to save anything
    endedRef.current = false; // and a fresh game has not ended yet (docs/adr/0029)
    void launch(container, gameRef.current, restoreRef.current);
  }, [launchNonce, phase, launch]);

  // Picture behind the loading screen; the object URL is revoked on unmount.
  const coverPath = game?.coverPath;
  useEffect(() => {
    if (!coverPath) return;
    let cancelled = false;
    let created: string | null = null;
    void fileUrl(coverPath).then(
      (url) => {
        if (cancelled) {
          revoke(url);
          return;
        }
        created = url;
        setCoverUrl(url);
      },
      () => {
        /* no cover picture: the loading screen just shows Twinkle */
      },
    );
    return () => {
      cancelled = true;
      if (created !== null) revoke(created);
    };
  }, [coverPath]);

  // Thumbnail for the "Keep going" card.
  const thumbPath = save?.thumbPath;
  useEffect(() => {
    if (!thumbPath) return;
    let cancelled = false;
    let created: string | null = null;
    void fileUrl(thumbPath).then(
      (url) => {
        if (cancelled) {
          revoke(url);
          return;
        }
        created = url;
        setThumbUrl(url);
      },
      () => {
        /* no thumbnail: the card shows a plain ▶ */
      },
    );
    return () => {
      cancelled = true;
      if (created !== null) revoke(created);
    };
  }, [thumbPath]);

  // -------------------------------------------------------------------------
  // the game ended by itself — see the `onGameEnded` handed to the runtime in
  // `launch`, and docs/adr/0029-game-ended.md
  // -------------------------------------------------------------------------

  /**
   * Play this title again from the beginning, in the same document: the answer the
   * card gives a child who finished a game and wants more of it. The same shape
   * ADR 0028's relaunch uses — stop the session that is over, empty the stage, ask
   * for a new one — and the only place the app restarts a game on the child's word.
   */
  const playAgain = useCallback((): void => {
    if (goingHomeRef.current) return; // Home wins the race with the green button
    endedRef.current = false;
    relaunchesRef.current = 0; // a fresh ask gets its own retries
    savedThisSessionRef.current = false; // and this one has not been asked to save either
    void (async (): Promise<void> => {
      await stopAndRelease();
      if (!mountedRef.current || goingHomeRef.current) return;
      const container = containerRef.current;
      const row = gameRef.current;
      if (container === null || row === null) return;
      container.replaceChildren();
      setProgress(null);
      setSlow(false);
      goPhase('loading');
      await launchRef.current?.(container, row, restoreRef.current);
    })();
  }, [goPhase, stopAndRelease]);

  // -------------------------------------------------------------------------
  // menu (pause) and the Esc key
  // -------------------------------------------------------------------------

  const openMenu = useCallback((): void => {
    if (goingHomeRef.current) return;
    const running = runningRef.current;
    if (running === null) return;
    try {
      running.pause();
    } catch (err) {
      void failToStart('The game could not pause', err);
      return;
    }
    goPhase('menu');
  }, [failToStart, goPhase]);

  const keepPlaying = useCallback((): void => {
    if (goingHomeRef.current) return;
    // The game is over: the green button on the same card now means "play it
    // again", because resuming an emulator that quit is how a black stage is
    // manufactured (docs/adr/0029).
    if (endedRef.current) {
      void playAgain();
      return;
    }
    const running = runningRef.current;
    goPhase('playing');
    if (running === null) return;
    try {
      running.resume();
    } catch (err) {
      void failToStart('The game could not continue', err);
    }
    // The overlay's "Keep playing" button had the focus and is gone now; take
    // the keyboard back to the game, or the next arrow key does nothing.
    focusGame();
  }, [failToStart, focusGame, goPhase, playAgain]);

  // The window itself can lose the focus too (another app, another tab). When it
  // comes back mid-game, hand the keyboard to the game again.
  useEffect(() => {
    window.addEventListener('focus', focusGame);
    return () => window.removeEventListener('focus', focusGame);
  }, [focusGame]);

  // -------------------------------------------------------------------------
  // the launcher cover: while it is up, keys belong to nobody
  // -------------------------------------------------------------------------

  /**
   * Swallow keystrokes while the launcher cover is up (docs/adr/0025's cover
   * update: "Child keys/taps do not reach the guest and do NOT cancel the script
   * while the cover is up").
   *
   * Registered once for the whole session, at mount — which is *before* js-dos
   * attaches its own keyboard listeners, and before the script's cancellation
   * watcher, both of which also live on `window`. Capture phase on `window` is the
   * first thing any keystroke meets, and `stopImmediatePropagation` ends the event
   * there, so neither the emulator's forwarder nor the script's watcher sees it.
   * `pointerdown` is not swallowed: the cover is over the stage, so a tap aimed at
   * the guest dies on the cover anyway, and the round Home button — which is *on*
   * the cover, and is the child's way out — has to keep receiving its taps.
   *
   * No `preventDefault()`: Enter and Space are how a keyboard child presses the
   * Home button, and stopping propagation does not stop that default click.
   */
  useEffect(() => {
    const swallow = (event: KeyboardEvent): void => {
      if (coverRef.current === null) return; // not covered: the guest's keys are the guest's
      event.stopPropagation();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', swallow, true);
    return () => window.removeEventListener('keydown', swallow, true);
  }, []);

  // Attached once for the whole session; phaseRef decides what Esc means, so a
  // test (or a child) that presses it the moment the button appears is never
  // racing a re-registering effect.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Escape on the card of a game that ended is that card's green button: the
      // game is over, so "back into it" can only mean "again" (docs/adr/0029).
      if (phaseRef.current === 'ended') {
        event.stopPropagation();
        event.preventDefault();
        playAgain();
        return;
      }
      if (phaseRef.current !== 'playing' && phaseRef.current !== 'menu') return;
      // Capture phase on window: the emulator has the keyboard, so this event
      // must be eaten before it reaches the game.
      event.stopPropagation();
      event.preventDefault();
      if (phaseRef.current === 'playing') openMenu();
      else keepPlaying();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [openMenu, keepPlaying, playAgain]);

  // Leaving the route stops the game (docs/design.md: nothing keeps running).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearLoadingTimers();
      clearTimer(hintAppearRef); // a hint that never got to appear must not pop up over an empty screen
      clearTimer(hintHideRef);
      void stopAndRelease();
    };
  }, [clearLoadingTimers, stopAndRelease]);

  // -------------------------------------------------------------------------
  // the "My saved game" hint (docs/design.md "Playing", docs/adr/0010)
  // -------------------------------------------------------------------------

  /** Dismiss the hint for good. Idempotent, and a no-op before it was armed. */
  const hideResumeHint = useCallback((): void => {
    if (hintStateRef.current !== 'armed' && hintStateRef.current !== 'shown') return;
    hintStateRef.current = 'gone';
    clearTimer(hintAppearRef);
    clearTimer(hintHideRef);
    setResumeHint(false);
  }, []);

  /** The child tapped it: press the game's Load key, exactly once, and stand down. */
  const takeResumeHint = useCallback((): void => {
    if (hintStateRef.current !== 'shown') return; // ten taps, one key press (principle 5)
    const running = runningRef.current;
    hideResumeHint(); // first: the panel is the game's from here on, the button is ours
    try {
      running?.openLoadScreen?.();
    } catch (err) {
      void logEvent('error', 'Play: the game could not open its saved games', { gameId, detail: describe(err) });
    }
  }, [gameId, hideResumeHint]);

  // Arm it once, when this launch's first frame went up. Every way out of
  // 'playing' (Home, the menu, Trouble) dismisses it for good: a child who is
  // looking at our own buttons does not need a floating one as well.
  useEffect(() => {
    if (phase !== 'playing') {
      hideResumeHint();
      return;
    }
    if (hintStateRef.current !== 'idle') return;
    if (!hintEligibleRef.current || typeof runningRef.current?.openLoadScreen !== 'function') {
      hintStateRef.current = 'gone'; // a js-dos game, or a start from the beginning
      return;
    }
    hintStateRef.current = 'armed';
    hintAppearRef.current = window.setTimeout(() => {
      hintAppearRef.current = null;
      if (hintStateRef.current !== 'armed') return;
      hintStateRef.current = 'shown';
      setResumeHint(true); // one hint per session; it never comes back once shown
      hintHideRef.current = window.setTimeout(hideResumeHint, RESUME_HINT_MAX_MS);
    }, RESUME_HINT_AFTER_MS);
  }, [phase, hideResumeHint]);

  // The child played on. One press inside the game picture and the hint is gone
  // for good — they have said what they want to do, and the button must not nag.
  // (A press that lands *inside* the engine's own iframe never reaches this
  // document; the letterboxed stage, js-dos' canvas and any DOS overlay do come
  // through, and the 60 s auto-hide is the backstop for the rest.)
  useEffect(() => {
    if (phase !== 'playing') return;
    const stage = containerRef.current;
    if (stage === null) return;
    const onPointerDown = (): void => hideResumeHint();
    stage.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    return () => stage.removeEventListener('pointerdown', onPointerDown, { capture: true });
  }, [phase, hideResumeHint]);

  // -------------------------------------------------------------------------
  // idling
  // -------------------------------------------------------------------------

  // Five minutes of silence in a running game pauses it behind the overlay.
  useEffect(() => {
    if (phase !== 'playing') return;
    let timer = window.setTimeout(() => undefined, 0);
    const arm = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(openMenu, idleMenuMs);
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    for (const name of events) window.addEventListener(name, arm, { passive: true, capture: true });
    arm();
    return () => {
      window.clearTimeout(timer);
      for (const name of events) window.removeEventListener(name, arm, { capture: true });
    };
  }, [phase, idleMenuMs, openMenu]);

  // -------------------------------------------------------------------------
  // the picture cue (docs/adr/0034-zoom-on-picture-cue.md)
  // -------------------------------------------------------------------------

  /**
   * While the game is being looked at and the recipe's zoom carries a cue, ask
   * the session for its picture about once a second and let the cue decide the
   * zoom: on after two consecutive hits, off after three consecutive misses.
   * The sampler stops with the phase (the session ending, the pause card, Home)
   * and never runs at all when the parent turned the zoom off (`game.zoom ===
   * false`), because then there is no zoom for it to switch.
   */
  useEffect(() => {
    if (phase !== 'playing' || cue === undefined || zoomTo === undefined || game?.zoom === false) return;
    const effectSession = cueSessionRef.current;
    let stopped = false;
    let timer: number | null = null;

    const schedule = (): void => {
      if (!mountedRef.current || stopped || cueSessionRef.current !== effectSession || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        tick();
      }, CUE_SAMPLE_MS);
    };

    const apply = (image: CueImage | null, failed: boolean): void => {
      let counted = false;
      if (image !== null && !failed) {
        let seen = false;
        try {
          seen = cueSeen(image, zoomTo);
        } catch {
          failed = true;
        }
        if (!failed) {
          if (seen) {
            cueMissesRef.current = 0;
            cueHitsRef.current += 1;
          } else {
            cueHitsRef.current = 0;
            cueMissesRef.current += 1;
          }
          counted = true;
        }
      }
      if (!counted && (failed || image === null) && cueOnRef.current) {
        // A broken read is a miss only once zoom is on. While it is off,
        // undecodable frames remain neutral, so a broken reader cannot turn on.
        cueHitsRef.current = 0;
        cueMissesRef.current += 1;
        counted = true;
      }
      if (!counted) return;
      const on = cueOnRef.current
        ? cueMissesRef.current < CUE_OFF_MISSES
        : cueHitsRef.current >= CUE_ON_HITS;
      if (on !== cueOnRef.current) {
        cueOnRef.current = on;
        if (mountedRef.current) setCueOn(on);
      }
    };

    const finish = (read: CueReadOperation, image: CueImage | null, failed: boolean): void => {
      // A timed-out read, or one superseded by a new effect, is inert. In
      // particular it must not clear a newer read's timeout or change the cue.
      if (read.settled || cueReadRef.current !== read) return;
      read.settled = true;
      if (read.timeout !== null) window.clearTimeout(read.timeout);
      read.timeout = null;
      cueReadRef.current = null;
      const current = mountedRef.current
        && !stopped
        && cueSessionRef.current === effectSession
        && read.session === effectSession
        && runningRef.current === read.running
        && phaseRef.current === 'playing';
      if (!current) return; // stopped, paused, or replaced: drop the result
      apply(image, failed);
      schedule();
    };

    function tick(): void {
      if (!mountedRef.current || stopped || cueSessionRef.current !== effectSession || phaseRef.current !== 'playing') return;
      if (cueReadRef.current !== null) {
        // The previous effect may have been cleaned up for a pause. Wait for
        // its read (or its 3 s timeout) instead of starting an overlapping one.
        schedule();
        return;
      }
      const running = runningRef.current;
      if (running === null) return; // stopped: never start another read
      const read: CueReadOperation = { running, session: effectSession, timeout: null, settled: false };
      cueReadRef.current = read;
      const isCurrent = (): boolean => (
        mountedRef.current
        && !stopped
        && !read.settled
        && cueReadRef.current === read
        && read.session === effectSession
        && cueSessionRef.current === effectSession
        && runningRef.current === running
        && phaseRef.current === 'playing'
      );
      read.timeout = window.setTimeout(() => finish(read, null, true), CUE_READ_TIMEOUT_MS);
      void cueFrameOf(running, isCurrent).then(
        (image) => finish(read, image, false),
        () => finish(read, null, true),
      );
    }

    schedule();
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
      if (cueSessionRef.current === effectSession) cueSessionRef.current += 1;
      // Leave an in-flight read and its timeout in cueReadRef. The resumed
      // effect waits for it; its continuation is invalidated by the session.
    };
  }, [phase, cue, zoomTo, game, cueEpoch]);

  // -------------------------------------------------------------------------
  // render
  // -------------------------------------------------------------------------

  /**
   * The zoom for this session (design/handoff note 11, docs/adr/0027; the
   * picture cue in docs/adr/0034-zoom-on-picture-cue.md): the recipe says *what*
   * is worth enlarging, the game row says whether this installation wants it,
   * and a recipe's `cue` says *when* — for a cue recipe the zoom is on only
   * while the picture itself shows the cue (Solar System's classroom board), on
   * every launch. Undefined style = the plain letterboxed stage, exactly the
   * picture every other game shows.
   */
  const zoomChoice = cue === undefined
    // No cue: the old rule stands (docs/adr/0027) — never on a game's first
    // launch, because that is when the title's own Setup wizard runs full
    // screen. `game` is the row as read before this launch's markPlayed().
    ? (game?.lastPlayedAt === undefined ? false : game.zoom)
    : game?.zoom;
  const zoomRule = cue !== undefined && !cueOn ? null : zoomRuleFor(zoomTo, zoomChoice);
  const zoomStyle = zoomRule === null ? undefined : zoomStageStyle(zoomTo, zoomChoice);

  const goReady = (restore: SaveRecord | undefined) => {
    restoreRef.current = restore;
    relaunchesRef.current = 0; // "Keep going"/"Start over" is a fresh ask
    savedThisSessionRef.current = false; // and the child's choice starts a session that has saved nothing
    goPhase('loading');
    setLaunchNonce((n) => n + 1);
  };

  if (phase === 'trouble') {
    return <Trouble onHome={() => leaveToShelf(navigate)} />;
  }

  if (phase === 'choose' && game !== null && save !== null) {
    return (
      <GetReady
        game={game}
        save={save}
        thumbUrl={thumbUrl}
        onHome={() => void leaveLoading()}
        onKeepGoing={() => goReady(save)}
        onStartOver={() => goReady(undefined)} // old saves stay as backup generations
      />
    );
  }

  return (
    <div
      className={
        'child-play'
        // The card, however it opened: the same dimming rule covers the pause and
        // the end of the game, and `--ended` says which one this is (ADR 0029).
        + ((phase === 'menu' || phase === 'ended') ? ' child-play--menu' : '')
        + (phase === 'ended' ? ' child-play--ended' : '')
      }
      data-phase={phase}
      data-testid="play-screen"
    >
      {game !== null ? (
        <div
          className={zoomRule === null ? 'child-stage' : `child-stage ${ZOOM_STAGE_CLASS}`}
          ref={containerRef}
          style={zoomStyle ?? undefined}
          data-zoom={zoomRule === null ? undefined : 'on'}
          data-zoom-cue={cue === undefined ? undefined : cueOn ? 'on' : 'off'}
        />
      ) : null}

      {zoomRule !== null ? <style data-testid="play-zoom-rule">{zoomRule}</style> : null}

      {phase === 'loading' ? (
        <div
          className={cover === null ? 'child-loading' : 'child-loading child-loading--cover'}
          data-testid="play-loading"
          data-launch-cover={cover === null ? undefined : 'true'}
          data-launch-step={cover === null ? undefined : `${cover.ran}/${cover.of}`}
        >
          {/* A loading screen with no way out is the bug this button exists for
              (docs/design.md principle 3, `walk/before/02-loading-stuck-no-home.png`).
              Under the launcher cover it is the only way out, and it works: Home
              stops the session, which stops the script with it. */}
          <HomeButton testId="loading-home" onPress={() => void leaveLoading()} />
          {coverUrl ? <img className="child-loading__cover" src={coverUrl} alt="" draggable={false} /> : null}
          <div className="child-loading__panel">
            <Twinkle size={160} bounce />
            <p className="child-loading__text">Getting your game ready…</p>
            <ProgressBar
              value={cover === null ? progress : coverFraction(cover.ran, cover.of)}
              label={cover === null ? 'Getting your game ready' : COVER_STEP}
              className="child-loading__bar"
            />
            {slow ? <p className="child-loading__slow">Almost there!</p> : null}
          </div>
        </div>
      ) : null}

      {phase === 'playing' ? <HomeButton testId="play-home" onPress={openMenu} /> : null}

      {phase === 'playing' && resumeHint ? <ResumeHint onPress={takeResumeHint} /> : null}

      {phase === 'menu' || phase === 'ended' ? (
        <DoneOverlay
          onHome={() => void goHome()}
          onKeepPlaying={phase === 'ended' ? playAgain : keepPlaying}
          coverUrl={coverUrl}
          ended={phase === 'ended'}
        />
      ) : null}

      {phase === 'saving' ? (
        <div className="child-saving" data-testid="play-saving">
          <Twinkle size={160} bounce />
          <p className="child-loading__text">Saving…</p>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// module helpers
// ---------------------------------------------------------------------------

/**
 * The watchdog's clocks for one launch: the real 90 s / 45 s unless the test
 * hook says otherwise (read once here, at the start of the launch, so a hook set
 * mid-game cannot change a running session). Values are clamped to 50 ms …
 * 10 min; the tick length is ≤ 1/8 of the shorter clock, so the hook can be
 * tested in milliseconds without becoming a timer storm.
 */
function watchdogLimits(): WatchdogLimits {
  let startMs = START_DEADLINE_MS;
  let silenceMs = PROGRESS_SILENCE_MS;
  const hook = typeof window === 'undefined' ? undefined : window.__RL_WATCHDOG_MS;
  const number = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(MAX_HOOK_MS, Math.max(MIN_HOOK_MS, value)) : undefined;
  if (typeof hook === 'number') {
    const both = number(hook);
    if (both !== undefined) {
      startMs = both;
      silenceMs = both;
    }
  } else if (hook !== null && typeof hook === 'object') {
    startMs = number(hook.startMs) ?? startMs;
    silenceMs = number(hook.silenceMs) ?? silenceMs;
  }
  return {
    startMs,
    silenceMs,
    checkMs: Math.min(1_000, Math.max(50, Math.floor(Math.min(startMs, silenceMs) / 8))),
  };
}

/** “last progress” for the diagnostics line: a percentage, or “none”. */
function progressText(fraction: number | null): string {
  return fraction === null ? 'none' : `${Math.round(fraction * 100)}%`;
}

/**
 * Take the exclusive 'runtime' lock without queueing (ifAvailable). Returns a
 * release function, or null when somebody else already holds it. Environments
 * without Web Locks (jsdom) get a no-op release instead of a false alarm.
 */
async function acquireRuntimeLock(): Promise<(() => void) | null> {
  const locks: LockManager | undefined = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks || typeof locks.request !== 'function') return () => undefined;

  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let decide: (granted: boolean) => void = () => undefined;
  const granted = new Promise<boolean>((resolve) => {
    decide = resolve;
  });

  const request = locks.request(RUNTIME_LOCK, { mode: 'exclusive', ifAvailable: true }, (lock) => {
    if (lock === null) {
      decide(false);
      return undefined;
    }
    decide(true);
    return held;
  });
  request.catch(() => undefined); // released by us, aborted, or page unload

  const ok = await granted;
  if (!ok) {
    await request.catch(() => undefined);
    return null;
  }
  return () => release();
}

function clearTimer(ref: { current: number | null }): void {
  if (ref.current !== null) {
    window.clearTimeout(ref.current);
    ref.current = null;
  }
}

function clampFraction(fraction: number): number {
  if (typeof fraction !== 'number' || !Number.isFinite(fraction)) return 0;
  return Math.max(0, Math.min(1, fraction));
}

/**
 * One frame for the picture cue (docs/adr/0034): the session's own picture as
 * ImageData, or null when there is none to read. The runtime's public surface
 * ({@link RunningGame.screenshot}) hands back a PNG blob, so it is decoded here;
 * a frame that will not decode — "No frame received" from the emulator, a
 * browser without `createImageBitmap` — is null. The sampler counts that as a
 * miss only while zoom is on; while off it is neutral. `isCurrent` is checked
 * after every await so a paused, stopped, or replaced session cannot decode or
 * publish a late frame. The test hook replaces both halves in unit tests.
 */
async function cueFrameOf(running: RunningGame, isCurrent: () => boolean): Promise<CueImage | null> {
  if (!isCurrent()) return null;
  if (typeof window !== 'undefined' && window.__RL_CUE_FRAME !== undefined) {
    const hooked = window.__RL_CUE_FRAME;
    const image = await hooked; // a promise is a test-only way to hold a read open
    return isCurrent() ? image : null;
  }
  const blob = await running.screenshot();
  if (!isCurrent() || blob === null) return null;
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const bitmap = await createImageBitmap(blob);
    if (!isCurrent()) {
      bitmap.close?.();
      return null;
    }
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    if (context === null) {
      bitmap.close?.();
      return null;
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return { data: image.data, width: image.width, height: image.height };
  } catch {
    return null;
  }
}

function describe(cause: unknown): string {
  if (cause instanceof Error) {
    return `${cause.name}: ${cause.message}${cause.stack ? `\n${cause.stack}` : ''}`;
  }
  return String(cause);
}

function revoke(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // no object URLs here — nothing to clean up
  }
}
