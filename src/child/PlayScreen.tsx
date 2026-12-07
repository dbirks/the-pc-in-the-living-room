/**
 * PlayScreen (`/play/:gameId`) — the whole child session for one game.
 *
 * Small state machine:
 *
 *   boot ─▶ choose ─▶ loading ─▶ playing ⇄ menu ─▶ saving ─▶ /
 *        └▶ loading                (Home/Esc)   (Home)
 *        └▶ trouble  (any step that fails lands on the friendly screen)
 *
 * One game at a time, across tabs: the whole session holds the Web Lock named
 * 'runtime' (docs/ARCHITECTURE.md). If another tab holds it we go to Trouble
 * rather than queue behind it, because a child should never watch a spinner
 * that is waiting for a game they cannot see.
 *
 * Docs relied on:
 *   https://developer.mozilla.org/en-US/docs/Web/API/LockManager/request
 *   https://developer.mozilla.org/en-US/docs/Web/API/LockOptions/ifAvailable
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { db, markPlayed } from '../lib/db';
import { latestSave } from '../lib/saves';
import { logEvent } from '../lib/log';
import { fileUrl } from '../lib/opfs';
import type { GameRecord, SaveRecord } from '../lib/types';
import { getRuntime, type RunningGame } from '../runtime';
import { HomeButton, ProgressBar, Twinkle, say, useCancelSpeechOnRouteChange } from '../ui';
import DoneOverlay from './DoneOverlay';
import GetReady from './GetReady';
import Trouble from './Trouble';
import './child.css';

type Phase = 'choose' | 'loading' | 'playing' | 'menu' | 'saving' | 'trouble';

/** After this many ms of loading we add a calm second line (docs/design.md). */
const SLOW_MS = 20_000;

/**
 * No keyboard/mouse input on the play screen for this long pauses the game and
 * shows the two familiar choices (docs/research/design-review.md §3.3): a child
 * who walked away should not leave a half-finished game running, and the overlay
 * is a pause, not a punishment — "Keep playing" resumes immediately.
 */
export const IDLE_MENU_MS = 5 * 60_000;

const RUNTIME_LOCK = 'runtime';

export interface PlayScreenProps {
  /** Test/dev override of the in-game idle timeout in ms; defaults to IDLE_MENU_MS. */
  idleMenuMs?: number;
}

export default function PlayScreen({ idleMenuMs = IDLE_MENU_MS }: PlayScreenProps = {}) {
  const params = useParams<{ gameId: string }>();
  const gameId = params.gameId ?? '';
  // Keyed by gameId: moving to another game remounts the session, which resets
  // the state machine and stops the previous game in its unmount cleanup.
  return <PlaySession key={gameId} gameId={gameId} idleMenuMs={idleMenuMs} />;
}

function PlaySession({ gameId, idleMenuMs }: { gameId: string; idleMenuMs: number }) {
  const navigate = useNavigate();
  useCancelSpeechOnRouteChange();

  const [phase, setPhase] = useState<Phase>('loading');
  const [game, setGame] = useState<GameRecord | null>(null);
  const [save, setSave] = useState<SaveRecord | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [slow, setSlow] = useState(false);
  const [coverUrl, setCoverUrl] = useState<string | undefined>(undefined);
  const [thumbUrl, setThumbUrl] = useState<string | undefined>(undefined);
  const [launchNonce, setLaunchNonce] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<Phase>('loading');
  const gameRef = useRef<GameRecord | null>(null);
  const restoreRef = useRef<SaveRecord | undefined>(undefined);
  const runningRef = useRef<RunningGame | null>(null);
  const releaseLockRef = useRef<(() => void) | null>(null);
  const launchedRef = useRef(false);
  const goingHomeRef = useRef(false);
  const failedRef = useRef(false);
  const mountedRef = useRef(true);
  const slowTimerRef = useRef<number | null>(null);

  // -------------------------------------------------------------------------
  // shared steps
  // -------------------------------------------------------------------------

  /** Phase lives in a ref too, so the window keydown handler can be attached once. */
  const goPhase = useCallback((next: Phase): void => {
    phaseRef.current = next;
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

  const stopAndRelease = useCallback(async (): Promise<void> => {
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
      clearTimer(slowTimerRef);
      await stopAndRelease();
      setProgress(null);
      setSlow(false);
      goPhase('trouble');
    },
    [gameId, goPhase, stopAndRelease],
  );

  /** Home from the menu: save, stop, release, leave. Never twice. */
  const goHome = useCallback(async (): Promise<void> => {
    if (goingHomeRef.current) return; // mashing Home must not save or stop twice
    goingHomeRef.current = true;
    clearTimer(slowTimerRef);
    goPhase('saving');
    const running = runningRef.current;
    if (running !== null) {
      try {
        await running.save();
      } catch (err) {
        // A game that cannot save still goes home; the parent can read why.
        await logEvent('error', 'Play: could not save this game', { gameId, detail: describe(err) });
      }
    }
    await stopAndRelease();
    navigate('/');
  }, [gameId, goPhase, navigate, stopAndRelease]);

  const launch = useCallback(
    async (container: HTMLElement, row: GameRecord, restore: SaveRecord | undefined): Promise<void> => {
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
      slowTimerRef.current = window.setTimeout(() => {
        slowTimerRef.current = null;
        if (mountedRef.current) setSlow(true);
      }, SLOW_MS);

      try {
        const running = await runtime.start({
          container,
          game: row,
          restore,
          onProgress: (fraction) => {
            if (mountedRef.current) setProgress(clampFraction(fraction));
          },
          onTrouble: (err) => {
            void failToStart('The game stopped working', err);
          },
        });
        clearTimer(slowTimerRef);
        if (!mountedRef.current || goingHomeRef.current) {
          void running.stop().catch(() => undefined);
          return;
        }
        runningRef.current = running;
        goPhase('playing');
        // The loading screen covered the game until now; the child's next key
        // must reach the guest, not die on a document that has no focus target
        // (docs/design.md "Playing": the game gets the keyboard).
        focusGame();
        void markPlayed(row.id).catch((err: unknown) => {
          void logEvent('warn', 'Play: could not record when this game was last played', { gameId, detail: describe(err) });
        });
      } catch (err) {
        clearTimer(slowTimerRef);
        await failToStart('The game could not start', err);
      }
    },
    [failToStart, focusGame, gameId, goPhase],
  );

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

      if (!row || row.status !== 'ready' || row.approved !== true) {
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
  }, [failToStart, focusGame, goPhase]);

  // The window itself can lose the focus too (another app, another tab). When it
  // comes back mid-game, hand the keyboard to the game again.
  useEffect(() => {
    window.addEventListener('focus', focusGame);
    return () => window.removeEventListener('focus', focusGame);
  }, [focusGame]);

  // Attached once for the whole session; phaseRef decides what Esc means, so a
  // test (or a child) that presses it the moment the button appears is never
  // racing a re-registering effect.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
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
  }, [openMenu, keepPlaying]);

  // Leaving the route stops the game (docs/design.md: nothing keeps running).
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer(slowTimerRef);
      void stopAndRelease();
    };
  }, [stopAndRelease]);

  // -------------------------------------------------------------------------
  // speech and idling
  // -------------------------------------------------------------------------

  // One spoken line per loading spell — the bar already shows the progress.
  const loadingSaidRef = useRef(false);
  useEffect(() => {
    if (phase !== 'loading') {
      loadingSaidRef.current = false;
      return;
    }
    if (loadingSaidRef.current) return;
    loadingSaidRef.current = true;
    say('Getting your game ready!');
  }, [phase]);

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
  // render
  // -------------------------------------------------------------------------

  const goReady = (restore: SaveRecord | undefined) => {
    restoreRef.current = restore;
    goPhase('loading');
    setLaunchNonce((n) => n + 1);
  };

  if (phase === 'trouble') {
    return <Trouble onHome={() => navigate('/')} />;
  }

  if (phase === 'choose' && game !== null && save !== null) {
    return (
      <GetReady
        game={game}
        save={save}
        thumbUrl={thumbUrl}
        onKeepGoing={() => goReady(save)}
        onStartOver={() => goReady(undefined)} // old saves stay as backup generations
      />
    );
  }

  return (
    <div className="child-play" data-testid="play-screen">
      {game !== null ? <div className="child-stage" ref={containerRef} /> : null}

      {phase === 'loading' ? (
        <div className="child-loading" data-testid="play-loading">
          {coverUrl ? <img className="child-loading__cover" src={coverUrl} alt="" draggable={false} /> : null}
          <div className="child-loading__panel">
            <Twinkle size={160} bounce />
            <p className="child-loading__text">Getting your game ready…</p>
            <ProgressBar value={progress} label="Getting your game ready" className="child-loading__bar" />
            {slow ? <p className="child-loading__slow">Almost there!</p> : null}
          </div>
        </div>
      ) : null}

      {phase === 'playing' ? <HomeButton testId="play-home" onPress={openMenu} /> : null}

      {phase === 'menu' ? (
        <DoneOverlay
          onHome={() => void goHome()}
          onKeepPlaying={keepPlaying}
          coverUrl={coverUrl}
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
