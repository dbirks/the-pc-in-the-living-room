/**
 * Saves & backups (/admin/saves) — screen 06 of design/handoff/README.md.
 *
 * We show every save generation we kept (newest first, max 3 per game,
 * lib/saves.ts) and let the parent roll one back, delete a game's saves, or move
 * everything to and from a single file.
 *
 * "Go back to this" re-adds the old bytes as a brand-new newest generation via
 * addSave(): lib/saves.ts has no promote/undo API, and re-adding keeps the audit
 * trail honest (the restore itself is a generation you can roll back). The cost
 * is that restoring the oldest of three pushes it past KEEP_GENERATIONS and the
 * previous newest-but-one can be pruned — the file we just restored survives, so
 * nothing the parent asked to keep disappears.
 *
 * Kinds are named in the parent's words (note: no internal vocabulary on this
 * screen): a snapshot is "where they left off", a game's own save file is
 * "the game's own saves".
 */
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { addSave, deleteSaves, exportAllSaves, importSaves, listSaves, readSave } from '../lib/saves';
import type { ImportResult } from '../lib/saves';
import { logEvent } from '../lib/log';
import { formatBytes } from './Storage';
import * as opfs from '../lib/opfs';
import type { GameRecord, SaveKind, SaveRecord } from '../lib/types';
import './admin.css';
import './saves.css';

/** What the design calls the two kinds a parent can act on. */
const KIND_LABEL: Record<SaveKind, string> = {
  snapshot: 'Where they left off',
  fs: 'The game’s own saves',
  native: 'The game’s own saves',
};

/** Sizes, in the same words Storage uses (so a save and its game never disagree). */
function formatSize(bytes: number | undefined): string {
  return bytes === undefined ? '—' : formatBytes(bytes);
}

/**
 * "Today, 4:12 PM" · "Yesterday, 6:40 PM" · "Sun 6 Dec, 10:02 AM": a clock time
 * with the day it happened, in the local calendar, with no year and no seconds.
 */
export function formatSaveWhen(ms: number, now: Date = new Date()): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= dayStart) return `Today, ${time}`;
  if (ms >= dayStart - 86_400_000) return `Yesterday, ${time}`;
  const parts = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  // "Sun 6 Dec", in that order: the browser's own order puts a comma in the middle.
  return `${value('weekday')} ${value('day')} ${value('month')}, ${time}`;
}

/** YYYY-MM-DD in local time, for the export file name. */
function stamp(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Cover picture out of OPFS; a letter tile when there is none or it won't read. */
function Cover({ game }: { game: GameRecord }): ReactElement {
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
  return (
    <span className="sav-cover" aria-hidden="true">
      {url === null ? (
        <span className="sav-cover-tile">{initial}</span>
      ) : (
        <img className="sav-cover-img" src={url} alt="" width={112} height={84} />
      )}
    </span>
  );
}

export default function Saves() {
  const games = useLiveQuery(async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)), []);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = useCallback(async (fn: () => Promise<void>): Promise<void> => {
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
  }, []);

  const download = useCallback(async (): Promise<void> => {
    await run(async () => {
      const blob = await exportAllSaves();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `living-room-pc-saves-${stamp()}.rlsaves`;
      link.click();
      URL.revokeObjectURL(url);
      setNotice(`Saved ${formatSize(blob.size)} of saves to a file.`);
    });
  }, [run]);

  const chooseFile = useCallback((): void => {
    fileRef.current?.click();
  }, []);

  const onFile = useCallback(
    async (file: File): Promise<void> => {
      await run(async () => {
        const result: ImportResult = await importSaves(file);
        setNotice(
          `Restored ${result.imported} save${result.imported === 1 ? '' : 's'}` +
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
    },
    [run],
  );

  return (
    <section className="admin__section sav" data-testid="admin-saves">
      <header className="sav-head">
        <h1 className="sav-h1">Saves &amp; backups</h1>
        <p className="sav-lede">We keep the last three save points of each game, so a bad &ldquo;Keep going&rdquo; can be rolled back.</p>
      </header>

      <section className="sav-card sav-card--backup">
        <div className="sav-backup-text">
          <h2 className="sav-h2">Back up every save to a file</h2>
          <p className="sav-sub">Keep it somewhere safe, or move the saves to another computer.</p>
        </div>
        <button
          type="button"
          className="sav-btn sav-btn--primary"
          data-testid="saves-export"
          disabled={busy}
          onClick={() => void download()}
        >
          Download backup
        </button>
        {/* The raw browser file picker stays out of the design: the second button
            opens it. It is still a real <input type="file"> (row 29), labelled for
            a screen reader, and it is what the e2e suite feeds a file to. */}
        <button
          type="button"
          className="sav-btn"
          data-testid="saves-restore-file"
          disabled={busy}
          onClick={chooseFile}
        >
          Restore from a file…
        </button>
        <input
          ref={fileRef}
          type="file"
          className="sav-file"
          accept=".rlsaves,application/octet-stream"
          aria-label="Restore saves from a file"
          data-testid="saves-import"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void onFile(file);
          }}
        />
      </section>

      {notice !== null ? (
        <p className="sav-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error !== null ? (
        <p className="sav-error" role="alert">
          {error}
        </p>
      ) : null}
      {importWarnings.length > 0 ? (
        <details className="sav-warnings" data-testid="saves-import-warnings">
          <summary>
            {importWarnings.length} thing{importWarnings.length === 1 ? '' : 's'} to know about that file
          </summary>
          <ul>
            {importWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* The page frame is there from the first paint; only the game cards wait
          on the database. */}
      {games === undefined ? <p className="sav-sub">Loading…</p> : null}
      {games !== undefined && games.length === 0 ? <p className="sav-lede">No games installed yet.</p> : null}

      {games?.map((game) => (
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

  const rows: SaveRecord[] = saves ?? [];

  return (
    <section className="sav-card" data-testid={`saves-game-${game.id}`}>
      <div className="sav-game">
        <Cover game={game} />
        <div className="sav-game-body">
          <div className="sav-game-head">
            <h2 className="sav-h2">{game.title}</h2>
            <button
              type="button"
              className="sav-btn sav-btn--danger"
              data-testid={`saves-delete-all-${game.id}`}
              disabled={busy || rows.length === 0}
              onClick={() => void remove()}
            >
              Delete saves
            </button>
          </div>

          {saves === undefined ? <p className="sav-sub">Loading…</p> : null}
          {saves !== undefined && rows.length === 0 ? (
            <p className="sav-none">This game has no saves of its own. Nothing to back up.</p>
          ) : null}

          {rows.map((save, index) => {
            const current = index === 0;
            const canGoBack = !current && save.kind !== 'native';
            return (
              <div
                className="sav-row"
                key={`${save.gameId}/${save.createdAt}`}
                data-testid={`saves-row-${game.id}-${save.createdAt}`}
              >
                <span className="sav-when">
                  {formatSaveWhen(save.createdAt)}{' '}
                  {current ? <span className="sav-current">· current</span> : null}
                </span>
                <span className="sav-kind">{KIND_LABEL[save.kind]}</span>
                <span className="sav-size">{save.kind === 'native' ? '—' : formatSize(sizes[save.createdAt])}</span>
                <button
                  type="button"
                  className={`sav-btn sav-btn--sm${canGoBack ? '' : ' sav-btn--dim'}`}
                  data-testid={`saves-restore-${game.id}-${save.createdAt}`}
                  disabled={busy || !canGoBack}
                  title={save.kind === 'native' ? 'The game keeps these itself, so there is nothing to go back to here' : undefined}
                  onClick={() => void restore(save)}
                >
                  Go back to this
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
