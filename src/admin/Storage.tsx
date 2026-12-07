/**
 * Storage (/admin/storage): how much of the disk we hold, whether the browser
 * promised to keep it, and where the bytes are. Sizes come from OPFS directory
 * walks (games/<id>), not from the sizeBytes we were told at install time —
 * installed games can be repaired and shrunk.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { estimate, requestPersist } from '../lib/opfs';
import * as opfs from '../lib/opfs';
import { logEvent } from '../lib/log';
import './admin.css';

/** OPFS size of a game directory: '…' while loading, 'missing' when it is gone. */
function formatDirSize(value: number | 'unknown' | undefined): string {
  if (value === undefined) return '…';
  if (value === 'unknown') return 'missing';
  return formatBytes(value);
}

/**
 * Sizes for grown-ups. Library.tsx imports this so the two pages can never
 * disagree about what 3.4 KB of game is (review row 24: "0.0 MB" read like the
 * install had done nothing).
 */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function Storage() {
  const games = useLiveQuery(async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)), []);
  const [usage, setUsage] = useState<{ usage?: number; quota?: number; persisted?: boolean }>({});
  const [sizes, setSizes] = useState<Record<string, number | 'unknown'>>({});
  const [persistBusy, setPersistBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const est = await estimate();
      setUsage({ usage: est.usage, quota: est.quota, persisted: est.persisted });
    } catch (err) {
      setUsage({});
      await logEvent('warn', 'Storage estimate failed', { detail: { error: String(err) } });
    }
    if (!games) return;
    const next: Record<string, number | 'unknown'> = {};
    for (const game of games) {
      try {
        next[game.id] = await opfs.dirSize(`games/${game.id}`);
      } catch {
        next[game.id] = 'unknown'; // not installed (yet) or the directory is gone
      }
    }
    setSizes(next);
  }, [games]);

  useEffect(() => {
    // Wrapped in an async IIFE: the rule against synchronous setState in an
    // effect body also fires on an async callback the compiler can't follow.
    void (async () => {
      await refresh();
    })();
  }, [refresh]);

  const percent =
    usage.usage !== undefined && usage.quota !== undefined && usage.quota > 0
      ? Math.min(100, (usage.usage / usage.quota) * 100)
      : null;

  return (
    <section className="admin__section" data-testid="admin-storage">
      <h1 className="admin__h1">Storage</h1>
      <p className="admin__lede">Games live in this browser&apos;s private file storage, on this computer only.</p>

      <h2 className="admin__h2">Used by this app</h2>
      <p className="admin__storage-line" data-testid="storage-usage">
        {formatBytes(usage.usage)} of {formatBytes(usage.quota)}
      </p>
      <div className="admin__bar" role="img" aria-label={`Storage used ${percent === null ? 'unknown' : `${percent.toFixed(1)}%`}`}>
        <div className="admin__bar-fill" style={{ width: `${percent ?? 0}%` }} />
      </div>

      <h2 className="admin__h2">Persistence</h2>
      <p className="admin__storage-line" data-testid="storage-persisted">
        {usage.persisted === true
          ? 'This browser promised to keep the games, even when the disk gets tight.'
          : 'Not protected — the browser may delete the games if the disk fills up.'}
      </p>
      <button
        type="button"
        className="admin__button admin__button--primary"
        data-testid="storage-request-persist"
        disabled={persistBusy || usage.persisted === true}
        onClick={() => {
          setPersistBusy(true);
          void requestPersist()
            .then(async (granted) => {
              setNotice(
                granted
                  ? 'Thank you — this browser will keep the games.'
                  : 'The browser did not grant persistent storage.',
              );
              if (!granted) {
                await logEvent('warn', 'requestPersist() was denied', {
                  detail: { hint: 'Needs a user gesture and some free disk.' },
                });
              }
              await refresh();
            })
            .catch((err: unknown) => {
              setNotice(`Could not ask for persistent storage: ${String(err)}`);
            })
            .finally(() => setPersistBusy(false));
        }}
      >
        {persistBusy ? 'Asking the browser…' : 'Keep games safe on this computer'}
      </button>
      {notice !== null ? <p className="admin__notice">{notice}</p> : null}

      <h2 className="admin__h2">Per game</h2>
      {games === undefined || games.length === 0 ? <p className="admin__sub">No games installed yet.</p> : null}
      {games !== undefined && games.length > 0 ? (
        <table className="admin__table">
          <thead>
            <tr>
              <th scope="col">Game</th>
              <th scope="col">On disk</th>
              <th scope="col">At install</th>
            </tr>
          </thead>
          <tbody>
            {games.map((game) => (
              <tr key={game.id} data-testid={`storage-row-${game.id}`}>
                <td className="admin__title">{game.title}</td>
                <td className="admin__num">{formatDirSize(sizes[game.id])}</td>
                <td className="admin__sub">{formatBytes(game.sizeBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
