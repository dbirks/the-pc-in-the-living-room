/**
 * Game Shelf (`/`) — the child's home screen.
 *
 * Behaviour (docs/design.md "Game Shelf"):
 *  - Redirects to /setup when the parent has not finished first-run setup.
 *  - Entering the child area always locks the parent session (lib/auth.lock()).
 *  - Shows only games that are installed, ready and parent-approved, newest play first.
 *  - Every tile is one tap to the play screen; the grown-up door is the quiet gear.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router';
import { getSetting, listApprovedReadyGames } from '../lib/db';
import { lock } from '../lib/auth';
import { fileUrl } from '../lib/opfs';
import type { GameRecord } from '../lib/types';
import { Tile, Twinkle, unlockAudio, useMashSafePress } from '../ui';
import './child.css';

const GEAR_ICON = (
  <svg viewBox="0 0 24 24" width="30" height="30" focusable="false" aria-hidden="true">
    <path
      fill="currentColor"
      d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Zm0 5.2a1.8 1.8 0 1 1 0-3.6 1.8 1.8 0 0 1 0 3.6Z"
    />
    <path
      fill="currentColor"
      d="M21.6 12.02c0-.5-.05-1-.13-1.47l1.7-1.33-1.7-2.94-2 .83c-.6-.5-1.3-.9-2.05-1.18L15.6 4.2H8.4l-.8 2.33c-.76.28-1.45.68-2.06 1.18l-2-.83L1.83 12.2l1.7 1.33c-.08.47-.13.97-.13 1.49s.05 1 .13 1.47l-1.7 1.33 1.71 2.94 2-.83c.6.5 1.3.9 2.06 1.18l.8 2.32h7.2l.8-2.32c.75-.28 1.45-.68 2.05-1.18l2 .83 1.7-2.94-1.7-1.33c.08-.47.13-.97.13-1.47Z"
      opacity=".35"
    />
  </svg>
);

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

  const openGame = (gameId: string) => {
    unlockAudio(); // the tap that starts a game is the audio unlock gesture
    navigate(`/play/${encodeURIComponent(gameId)}`);
  };

  const isEmpty = games !== undefined && games.length === 0;

  return (
    <main className="child-shelf" data-testid="child-home">
      <header className="child-shelf__header">
        <Twinkle size={96} />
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
              onPress={() => openGame(game.id)}
            />
          ))}
        </div>
      )}

      <button
        type="button"
        className="child-gear"
        aria-label="Grown-ups"
        data-testid="parent-gear"
        onClick={() => press(() => navigate('/admin/login'))}
      >
        {GEAR_ICON}
      </button>
    </main>
  );
}
