/**
 * Saves & backups (/admin/saves). We show every save generation we kept (newest
 * first, max 3 per game, lib/saves.ts) and let the parent roll back to one,
 * delete a game's saves, or move everything to/from a single file.
 *
 * "Restore" re-adds the old bytes as a brand-new newest generation via
 * addSave(): lib/saves.ts has no promote/undo API, and re-adding keeps the
 * audit trail honest (the restore itself is a generation you can roll back).
 * The cost is that restoring the oldest of three pushes it past KEEP_GENERATIONS
 * and the previous newest-but-one can be pruned — the file we just restored
 * survives, so nothing the parent asked to keep disappears.
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { addSave, deleteSaves, exportAllSaves, importSaves, listSaves, readSave } from '../lib/saves';
import type { ImportResult } from '../lib/saves';
import { logEvent } from '../lib/log';
import type { GameRecord, SaveKind, SaveRecord } from '../lib/types';
import './admin.css';

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString();
}

function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** YYYY-MM-DD in local time, for the export file name. */
function stamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}


/** What each save kind is called in front of a parent: no internal words. */
const KIND_LABEL: Record<SaveKind, string> = {
  fs: 'game files',
  snapshot: 'whole machine',
  native: 'kept by the game (too big for backups)',
};

export default function Saves() {
  const games = useLiveQuery(async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)), []);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (games === undefined) return <div className="admin__section" data-testid="admin-saves"><p>Loading…</p></div>;

  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(String(err));
      await logEvent('error', 'Save operation failed', { detail: { error: String(err) } });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="admin__section" data-testid="admin-saves">
      <h1 className="admin__h1">Saves &amp; backups</h1>
      <p className="admin__lede">
        We keep the three most recent save points for each game, so a broken &quot;Keep going&quot; can be rolled back.
      </p>

      <div className="admin__toolbar">
        <button
          type="button"
          className="admin__button admin__button--primary"
          data-testid="saves-export"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const blob = await exportAllSaves();
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `retro-learning-saves-${stamp()}.rlsaves`;
              link.click();
              URL.revokeObjectURL(url);
              setNotice(`Exported ${blob.size} bytes of saves.`);
            })
          }
        >
          Export all saves
        </button>
        {/* Row 29: this was the only unstyled pixel in the app — a raw browser
            "Choose File / No file chosen" floating next to a styled button. It is a
            labelled field now, like the From-this-computer picker on Add games, and
            admin.css makes the button inside it match the buttons outside it. */}
        <label className="admin__field admin__file-field">
          <span className="admin__label">Import a backup file</span>
          <input
            type="file"
            accept=".rlsaves,application/octet-stream"
            data-testid="saves-import"
            ref={fileRef}
            disabled={busy}
            onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void run(async () => {
              const result: ImportResult = await importSaves(file);
              setNotice(
                `Imported ${result.imported} save${result.imported === 1 ? '' : 's'}` +
                  (result.skipped > 0 ? `, skipped ${result.skipped} already present` : '') +
                  (result.warnings.length > 0 ? `, ${result.warnings.length} problem(s)` : '') +
                  '.',
              );
              // Every warning is shown, not just counted: "no checksums", "not installed",
              // "damaged" are things the parent has to see after importing someone else's
              // file (docs/security-review.md §SEC-SAVE-*).
              setImportWarnings(result.warnings.slice(0, 12));
              for (const warning of result.warnings) {
                await logEvent('warn', 'Save import warning', { detail: { warning } });
              }
            });
          }}
          />
        </label>
      </div>

      {notice !== null ? <p className="admin__notice">{notice}</p> : null}
      {error !== null ? <p className="admin__error">{error}</p> : null}
      {importWarnings.length > 0 ? (
        <details className="admin__details" data-testid="saves-import-warnings">
          <summary>
            {importWarnings.length} warning{importWarnings.length === 1 ? '' : 's'} from the last import
          </summary>
          <ul>
            {importWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {games.length === 0 ? <p className="admin__lede">No games installed yet.</p> : null}

      {games.map((game) => (
        <GameSaves key={game.id} game={game} busy={busy} onBusy={run} />
      ))}
    </section>
  );
}

function GameSaves({
  game,
  busy,
  onBusy,
}: {
  game: GameRecord;
  busy: boolean;
  onBusy: (fn: () => Promise<void>) => Promise<void>;
}): ReactElement {
  const [saves, setSaves] = useState<SaveRecord[] | undefined>(undefined);
  const [sizes, setSizes] = useState<Record<number, number>>({});

  const refresh = useCallback(async () => {
    const rows = await listSaves(game.id);
    const nextSizes: Record<number, number> = {};
    for (const row of rows) {
      try {
        const file = await readSave(row);
        nextSizes[row.createdAt] = file.size;
      } catch {
        /* the file is gone; the row stays listed with an unknown size */
      }
    }
    setSaves(rows);
    setSizes(nextSizes);
  }, [game.id]);

  useEffect(() => {
    // Async IIFE: see the note in Storage.tsx about react-hooks/set-state-in-effect.
    void (async () => {
      try {
        await refresh();
      } catch {
        setSaves([]);
      }
    })();
  }, [refresh]);

  const remove = async (): Promise<void> => {
    if (!window.confirm(`Delete every saved game of "${game.title}"?`)) return;
    await onBusy(async () => {
      await deleteSaves(game.id);
      await refresh();
    });
  };

  const restore = async (save: SaveRecord): Promise<void> => {
    await onBusy(async () => {
      const file = await readSave(save);
      await addSave(game.id, save.kind, file);
      await refresh();
    });
  };

  return (
    <section className="admin__group" data-testid={`saves-game-${game.id}`}>
      <div className="admin__group-head">
        <h2 className="admin__h2">{game.title}</h2>
        <button
          type="button"
          className="admin__button admin__button--sm admin__button--danger"
          data-testid={`saves-delete-all-${game.id}`}
          disabled={busy || (saves?.length ?? 0) === 0}
          onClick={() => void remove()}
        >
          Delete all
        </button>
      </div>
      {saves === undefined ? <p className="admin__sub">Loading…</p> : null}
      {saves !== undefined && saves.length === 0 ? <p className="admin__sub">No saves yet.</p> : null}
      {saves !== undefined && saves.length > 0 ? (
        <table className="admin__table">
          <thead>
            <tr>
              <th scope="col">Saved</th>
              <th scope="col">Kind</th>
              <th scope="col">Size</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {saves.map((save, index) => (
              <tr key={`${save.gameId}/${save.createdAt}`} data-testid={`saves-row-${game.id}-${save.createdAt}`}>
                <td>
                  {formatDate(save.createdAt)}
                  {index === 0 ? <span className="admin__sub"> (current)</span> : null}
                </td>
                <td className="admin__sub">{KIND_LABEL[save.kind]}</td>
                <td className="admin__num">{save.kind === 'native' ? '—' : formatSize(sizes[save.createdAt])}</td>
                <td>
                  <button
                    type="button"
                    className="admin__button admin__button--sm"
                    data-testid={`saves-restore-${game.id}-${save.createdAt}`}
                    disabled={busy || index === 0 || save.kind === 'native'}
                    onClick={() => void restore(save)}
                  >
                    Restore
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}
