/**
 * Game Shelf (`/`) — the child's home screen.
 *
 * Behaviour (docs/design.md "Game Shelf"):
 *  - Redirects to /setup when the parent has not finished first-run setup.
 *  - Entering the child area always locks the parent session (lib/auth.lock()).
 *  - Shows only games that are installed, ready and parent-approved, newest play first.
 *  - Every tile is one tap to the play screen; the grown-up door is a dull word.
 *  - Nothing on this screen depends on reading: every choice is a picture, and
 *    idle nudges are visual (read-aloud was removed; design/handoff/README.md note 7).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import { getSetting, listApprovedReadyGames } from '../lib/db';
import { lock } from '../lib/auth';
import { fileUrl } from '../lib/opfs';
import type { GameRecord } from '../lib/types';
import { Tile, Twinkle, unlockAudio, useMashSafePress } from '../ui';
import './child.css';

/** Sesame/NN/g idle guidance (design-review §3.3): hint after ~10 s of no input. */
const IDLE_NUDGE_MS = 10_000;
/** ... and 30 s after that, point at the most recently played picture. */
const IDLE_POINT_AFTER_NUDGE_MS = 30_000;
/** A nudge never repeats more than twice per visit, and never gets louder. */
const MAX_NUDGE_ROUNDS = 2;

/** Object URLs for each game's cover picture, keyed by game id; revoked on unmount. */
function useCoverUrls(games: GameRecord[]): Record<string, string> {
  const requests = useMemo(
    () => games.filter((game) => typeof game.coverPath === 'string' && game.coverPath !== ''),
    [games],
  );
  // Stable identity for the effect: id+path pairs, so a live-query refresh that
  // changes nothing does not re-fetch (and re-revoke) every picture.
  const key = useMemo(
    () => requests.map((game) => `${game.id}\u0000${game.coverPath}`).join('\n'),
    [requests],
  );
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (key === '') return; // nothing to fetch; stale entries are never rendered
    const wanted = key.split('\n').map((line) => {
      const split = line.indexOf('\u0000');
      return { id: line.slice(0, split), path: line.slice(split + 1) };
    });
    let cancelled = false;
    const created: string[] = [];

    for (const { id, path } of wanted) {
      void fileUrl(path).then(
        (url) => {
          if (cancelled) {
            revoke(url);
            return;
          }
          created.push(url);
          setUrls((previous) => ({ ...previous, [id]: url }));
        },
        () => {
          // Missing cover: the tile falls back to its letter placeholder.
        },
      );
    }

    return () => {
      cancelled = true;
      for (const url of created) revoke(url);
      setUrls({});
    };
  }, [key]);

  return urls;
}

function revoke(url: string): void {
  try {
    URL.revokeObjectURL(url);
  } catch {
    // environment without object URLs — nothing to clean up
  }
}

/**
 * Idle nudges for a child who is sitting in front of the shelf doing nothing.
 * Tier 1 (10 s): Twinkle wiggles.
 * Tier 2 (30 s later): the most recently played tile gets a pulsing sun ring.
 * Any input restarts the clock; after MAX_NUDGE_ROUNDS rounds we leave the child alone.
 */
function useShelfIdle(enabled: boolean): { wiggled: boolean; pointed: boolean } {
  const [wiggled, setWiggled] = useState(false);
  const [pointed, setPointed] = useState(false);
  const rounds = useRef(0);
  const wiggledRef = useRef(false);
  const pointedRef = useRef(false);
  const nudgeTimer = useRef<number | null>(null);
  const pointTimer = useRef<number | null>(null);

  const clearTimers = useCallback((): void => {
    if (nudgeTimer.current !== null) window.clearTimeout(nudgeTimer.current);
    if (pointTimer.current !== null) window.clearTimeout(pointTimer.current);
    nudgeTimer.current = null;
    pointTimer.current = null;
  }, []);

  const reset = useCallback((): void => {
    clearTimers();
    if (wiggledRef.current || pointedRef.current) {
      wiggledRef.current = false;
      pointedRef.current = false;
      setWiggled(false);
      setPointed(false);
    }
    if (rounds.current >= MAX_NUDGE_ROUNDS) return;
    nudgeTimer.current = window.setTimeout(() => {
      nudgeTimer.current = null;
      rounds.current += 1;
      wiggledRef.current = true;
      setWiggled(true);
      pointTimer.current = window.setTimeout(() => {
        pointTimer.current = null;
        pointedRef.current = true;
        setPointed(true);
      }, IDLE_POINT_AFTER_NUDGE_MS);
    }, IDLE_NUDGE_MS);
  }, [clearTimers]);

  useEffect(() => {
    if (!enabled) return;
    // Any input — mouse, key, touch — means somebody is there.
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    const onInput = (): void => reset();
    for (const name of events) window.addEventListener(name, onInput, { passive: true, capture: true });
    reset();
    return () => {
      clearTimers();
      for (const name of events) window.removeEventListener(name, onInput, { capture: true });
    };
  }, [enabled, reset, clearTimers]);

  return { wiggled, pointed };
}

export default function Shelf() {
  const navigate = useNavigate();
  const press = useMashSafePress();
  const games = useLiveQuery(listApprovedReadyGames, []);
  const coverUrls = useCoverUrls(games ?? []);

  // First run belongs to the parent; entering the shelf closes the admin window.
  useEffect(() => {
    lock();
    let cancelled = false;
    void (async () => {
      let done: boolean | undefined;
      try {
        done = await getSetting<boolean>('setupDone');
      } catch {
        return; // unreadable database: stay put rather than redirect-looping
      }
      if (!cancelled && !done) navigate('/setup', { replace: true });
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const isEmpty = games !== undefined && games.length === 0;
  const hasTiles = games !== undefined && games.length > 0;

  const idle = useShelfIdle(hasTiles);
  // games are newest-played first, so tile 0 is the one the child last enjoyed.
  const recentGameId = hasTiles ? games[0].id : undefined;

  const openGame = (game: GameRecord) => {
    unlockAudio(); // the tap that starts a game is the audio unlock gesture
    navigate(`/play/${encodeURIComponent(game.id)}`);
  };

  return (
    <main className="child-shelf" data-testid="child-home">
      <header className="child-shelf__header">
        <Twinkle size={96} wiggle={idle.wiggled} />
        <h1 className="child-shelf__title">My Games</h1>
      </header>

      {isEmpty ? (
        <div className="child-shelf__empty" data-testid="shelf-empty">
          <Twinkle mood="sleepy" size={220} />
          <p className="child-shelf__empty-title">No games yet!</p>
          <p className="child-shelf__empty-sub">Ask a grown-up to add some.</p>
        </div>
      ) : games === undefined ? (
        <div className="child-shelf__empty" data-testid="shelf-loading">
          <Twinkle size={120} bounce />
          <p className="child-shelf__empty-sub">Getting your games…</p>
        </div>
      ) : (
        <div className="child-shelf__grid">
          {games.map((game) => (
            <Tile
              key={game.id}
              title={game.title}
              imageUrl={coverUrls[game.id]}
              testId={`shelf-tile-${game.id}`}
              className={idle.pointed && game.id === recentGameId ? 'child-shelf__tile--ring' : undefined}
              nudged={idle.pointed && game.id === recentGameId}
              onPress={() => openGame(game)}
            />
          ))}
        </div>
      )}

      {/*
        The grown-up door: a dull grey word, bottom-centre, no icon, no colour, no
        shadow — see docs/research/design-review.md §3.2 (gears are high-interest
        symbols a 7-year-old taps; boring text is what NN/g found keeps them away).
      */}
      <button
        type="button"
        className="child-parent-entry"
        data-testid="parent-gear"
        onClick={() => press(() => navigate('/admin/login'))}
      >
        Grown-ups
      </button>
    </main>
  );
}
