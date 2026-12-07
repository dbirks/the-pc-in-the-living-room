/**
 * Library (/admin, /admin/library): every installed game, what the child sees,
 * and the removal path. Approval is the only switch a parent flips often, so it
 * is a plain checkbox in the row; "Test play" opens the game without touching
 * approval (a ready-but-unapproved game still plays at /play/:id).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { deleteSaves } from '../lib/saves';
import { logEvent } from '../lib/log';
import * as opfs from '../lib/opfs';
import type { GameRecord, GameStatus } from '../lib/types';
import { formatBytes } from './Storage';
import './admin.css';

function Chip({ status }: { status: GameStatus }): ReactNode {
  if (status === 'ready') return <span className="admin__chip admin__chip--ready">Ready</span>;
  if (status === 'installing') return <span className="admin__chip admin__chip--installing">Installing</span>;
  return <span className="admin__chip admin__chip--broken">Needs attention</span>;
}

/** Cover picture out of OPFS; nothing when the file is missing or unreadable. */
function Cover({ game }: { game: GameRecord }): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoked: string | null = null;
    let active = true;
    if (!game.coverPath) return;
    void opfs
      .fileUrl(game.coverPath)
      .then((value) => {
        if (!active) {
          URL.revokeObjectURL(value);
          return;
        }
        revoked = value;
        setUrl(value);
      })
      .catch(() => {
        /* no picture is a normal state, not an error */
      });
    return () => {
      active = false;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [game.coverPath]);

  const initial = game.title.trim().charAt(0).toUpperCase() || '?';
  if (url === null) {
    return (
      <span className="admin__cover-ph" aria-hidden="true">
        {initial}
      </span>
    );
  }
  return <img className="admin__cover" src={url} alt="" width={64} height={48} />;
}

export default function Library() {
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const games = useLiveQuery(
    async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)),
    [],
    undefined,
  );

  const setApproved = async (game: GameRecord, approved: boolean): Promise<void> => {
    await db.games.update(game.id, { approved });
  };

  const removeGame = async (game: GameRecord): Promise<void> => {
    const question = `Remove "${game.title}" from this computer? The game files and its saves go away.`;
    if (!window.confirm(question)) return;
    setBusyId(game.id);
    try {
      await deleteSaves(game.id);
      // A game that never finished installing has no directory at all; that is
      // not a removal failure.
      await opfs.remove(`games/${game.id}`, { recursive: true }).catch((err: unknown) => {
        if ((err as Error).name !== 'NotFoundError') throw err;
      });
      await db.transaction('rw', db.games, db.saves, db.installs, async () => {
        await db.games.delete(game.id);
        await db.saves.where('gameId').equals(game.id).delete();
        await db.installs.delete(game.id);
      });
      await logEvent('info', 'Game removed', { gameId: game.id, detail: { title: game.title } });
    } catch (err) {
      window.alert(`Could not remove the game: ${String(err)}`);
      await logEvent('error', 'Game removal failed', { gameId: game.id, detail: { error: String(err) } });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="admin__section" data-testid="admin-library">
      <h1 className="admin__h1">Library</h1>
      {games === undefined ? <p className="admin__lede">Loading…</p> : null}
      {games !== undefined && games.length === 0 ? (
        <div className="admin__empty" data-testid="library-empty">
          <p className="admin__lede">No games yet.</p>
          <Link className="admin__button admin__button--primary admin__link-button" to="/admin/add">
            Add games
          </Link>
        </div>
      ) : null}
      {games !== undefined && games.length > 0 ? (
        <table className="admin__table" data-testid="library-table">
          <thead>
            <tr>
              <th scope="col">Game</th>
              <th scope="col">Runtime</th>
              <th scope="col">Status</th>
              <th scope="col">Size</th>
              <th scope="col">Show to kids</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {games.map((game) => (
              <tr key={game.id} data-testid={`library-row-${game.id}`}>
                <td>
                  <div className="admin__row-title">
                    <Cover game={game} />
                    <span className="admin__title">{game.title}</span>
                  </div>
                </td>
                <td className="admin__sub">{game.runtime}</td>
                <td>
                  <Chip status={game.status} />
                </td>
                <td className="admin__num">{formatBytes(game.sizeBytes)}</td>
                <td>
                  <label className={game.status === 'ready' ? 'admin__switch' : 'admin__switch admin__switch--off'}>
                    <input
                      type="checkbox"
                      data-testid={`library-approve-${game.id}`}
                      checked={game.approved}
                      disabled={game.status !== 'ready'}
                      title={game.status === 'ready' ? undefined : 'Ready games only'}
                      onChange={(event) => void setApproved(game, event.target.checked)}
                    />
                    <span>{game.approved ? 'Visible' : 'Hidden'}</span>
                  </label>
                </td>
                <td>
                  <div className="admin__actions">
                    <button
                      type="button"
                      className="admin__button admin__button--sm"
                      data-testid={`library-test-${game.id}`}
                      onClick={() => navigate(`/play/${game.id}`)}
                    >
                      Test play
                    </button>
                    <button
                      type="button"
                      className="admin__button admin__button--sm admin__button--danger"
                      data-testid={`library-remove-${game.id}`}
                      disabled={busyId === game.id}
                      onClick={() => void removeGame(game)}
                    >
                      {busyId === game.id ? 'Removing…' : 'Remove'}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
