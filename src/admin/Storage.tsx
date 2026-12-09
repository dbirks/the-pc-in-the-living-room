/**
 * Storage (/admin/storage) — screen 07 of design/handoff/README.md.
 *
 * Three cards: what the app holds on this disk (a stacked bar, one colour per
 * game), whether the browser promised not to throw the games away, and a row
 * per game. Sizes come from OPFS directory walks (`games/<id>`), not from the
 * `sizeBytes` we were told at install time — an installed game can be repaired
 * and shrunk, and the disk is the thing the parent is reading about.
 *
 * The ⓘ next to "Keep games safe on this computer" is note 6: the sentence is
 * the browser's, not ours, so it gets an explanation. It is a real
 * `<button aria-expanded>`; Escape and a click outside close it.
 *
 * No jargon on this screen (handoff "Copy"): the API is `navigator.storage
 * .persist()`; the parent reads "Protect the games".
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { estimate, requestPersist } from '../lib/opfs';
import * as opfs from '../lib/opfs';
import { logEvent } from '../lib/log';
import type { GameRecord } from '../lib/types';
import './admin.css';
import './storage.css';

/** The two sentences of the info bubble, word for word (handoff screen 07). */
export const STORAGE_INFO_LINES = [
  "Browsers clean out website data on their own when the disk runs low. Games are big, so they’d be first to go.",
  "Turning this on asks the browser to never do that here. The games and saves then stay until you remove them yourself. It doesn’t use any extra space.",
] as const;

/**
 * Sizes for grown-ups, the way the design writes them (handoff "Copy": numbers
 * like "191 MB"): bytes, KB, then whole megabytes from 10 MB up, one decimal
 * below that, gigabytes above a gig. Never "0.0 MB" for something that really
 * took a while (review row 24).
 */
export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/** The browser's allowance, in the round words the design uses: "about 10 GB". */
function formatAllowance(bytes: number | undefined): string {
  if (bytes === undefined) return 'unknown';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${Math.round(gb)} GB`;
  return formatBytes(bytes);
}

/** OPFS size of a game directory: '…' while loading, 'missing' when it is gone. */
function formatDirSize(value: number | 'unknown' | undefined): string {
  if (value === undefined) return '…';
  if (value === 'unknown') return 'missing';
  return formatBytes(value);
}

/** The colour a game gets in the bar and the legend; index-cycled, stable per list. */
const GAME_COLOURS = ['--pa-red', '--pa-blue', '--pa-sun', '--pa-green-ink', '--pa-blue-dark', '--pa-muted'] as const;
const colourFor = (index: number): string => `var(${GAME_COLOURS[index % GAME_COLOURS.length]})`;

/**
 * `navigator.storage.persist()` asked and answered. `pending` is the state
 * before we know, `unknown` the state after a failed question.
 */
type AskState = 'idle' | 'asking' | 'granted' | 'refused' | 'failed';

/** Cover picture out of OPFS; a letter tile when there is none or it won't read. */
function Cover({ game, size = 72 }: { game: GameRecord; size?: number }): ReactNode {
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
    <span className="sto-cover" style={{ width: size }} aria-hidden="true">
      {url === null ? (
        <span className="sto-cover-tile">{initial}</span>
      ) : (
        <img className="sto-cover-img" src={url} alt="" width={size} height={Math.round((size * 3) / 4)} />
      )}
    </span>
  );
}

/**
 * The ⓘ bubble (note 6). Open with mouse or keyboard, close with Escape, a click
 * outside, or the button again. `aria-expanded` and `aria-controls` keep it
 * honest for a screen reader; the text is a tooltip, not a dialog, so focus
 * stays on the button.
 */
function InfoBubble({ id }: { id: string }): ReactNode {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span className="sto-info" ref={wrap}>
      <button
        type="button"
        className="sto-info-btn"
        aria-label="What does this mean?"
        aria-expanded={open}
        aria-controls={id}
        data-testid="storage-info"
        ref={button}
        onClick={() => setOpen((value) => !value)}
      >
        i
      </button>
      <span
        className="sto-bubble"
        id={id}
        role="tooltip"
        data-testid="storage-info-bubble"
        hidden={!open}
      >
        {STORAGE_INFO_LINES.map((line) => (
          <p className="sto-bubble-line" key={line}>
            {line}
          </p>
        ))}
      </span>
    </span>
  );
}

export default function Storage() {
  const games = useLiveQuery(async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)), []);
  const [usage, setUsage] = useState<{ usage?: number; quota?: number; persisted?: boolean }>({});
  const [sizes, setSizes] = useState<Record<string, number | 'unknown'>>({});
  const [ask, setAsk] = useState<AskState>('idle');

  const refresh = useCallback(async () => {
    try {
      const est = await estimate();
      let persisted = est.persisted;
      if (persisted === undefined && typeof navigator !== 'undefined') {
        try {
          persisted = await navigator.storage?.persisted?.();
        } catch {
          /* answered "unknown" below */
        }
      }
      setUsage({ usage: est.usage, quota: est.quota, ...(persisted === undefined ? {} : { persisted }) });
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

  const protected_ = usage.persisted === true;
  const percent =
    usage.usage !== undefined && usage.quota !== undefined && usage.quota > 0
      ? Math.min(100, (usage.usage / usage.quota) * 100)
      : null;

  // The bar is one segment per game, sized against the whole allowance, which
  // is what the track shows: 3 % of 10 GB really is a sliver. With no quota
  // (a browser that will not say) the games fill the track against each other.
  const withSize = (games ?? [])
    .filter((game) => typeof sizes[game.id] === 'number')
    .sort((a, b) => (sizes[b.id] as number) - (sizes[a.id] as number));
  const total = withSize.reduce((sum, game) => sum + (sizes[game.id] as number), 0);
  const segmentWidth = (bytes: number): number => {
    if (usage.quota !== undefined && usage.quota > 0) return (bytes / usage.quota) * 100;
    if (total > 0) return (bytes / total) * (percent ?? 100);
    return 0;
  };

  const askBrowser = async (): Promise<void> => {
    setAsk('asking');
    try {
      const granted = await requestPersist();
      setAsk(granted ? 'granted' : 'refused');
      if (!granted) {
        await logEvent('warn', 'Persistent storage was not granted', {
          detail: { hint: 'Needs a user gesture and some free disk.' },
        });
      }
      await refresh();
    } catch (err) {
      setAsk('failed');
      await logEvent('warn', 'Storage protection failed', { detail: { error: String(err) } });
    }
  };

  const noteFor = (game: GameRecord): string => {
    if (sizes[game.id] === 'unknown') return 'files are missing';
    if (game.status === 'broken') return 'needs attention';
    if (game.status === 'installing') return 'still installing';
    return 'ready to play';
  };

  return (
    <section className="admin__section sto" data-testid="admin-storage">
      <header className="sto-head">
        <h1 className="sto-h1">Storage</h1>
        <p className="sto-lede">Games are kept inside this browser, on this computer only.</p>
      </header>

      <section className="sto-card">
        <div className="sto-usage-head">
          <h2 className="sto-h2" data-testid="storage-usage">
            {formatBytes(usage.usage)} used
          </h2>
          <span className="sto-usage-quota">of about {formatAllowance(usage.quota)} the browser allows</span>
        </div>
        <div
          className="sto-bar"
          role="img"
          aria-label={`Storage used ${percent === null ? 'unknown' : `${percent.toFixed(1)} percent`}`}
        >
          {withSize.map((game, index) => (
            <span
              key={game.id}
              className="sto-bar-seg"
              data-testid={`storage-seg-${game.id}`}
              style={{ width: `${segmentWidth(sizes[game.id] as number)}%`, background: colourFor(index) }}
            />
          ))}
        </div>
        {withSize.length > 0 ? (
          <div className="sto-legend">
            {withSize.map((game, index) => (
              <span className="sto-legend-item" key={game.id}>
                <span className="sto-dot" style={{ background: colourFor(index) }} aria-hidden="true" />
                {game.title} <span className="sto-num">{formatBytes(sizes[game.id] as number)}</span>
              </span>
            ))}
          </div>
        ) : (
          <p className="sto-sub">No games on this computer yet.</p>
        )}
      </section>

      <section className="sto-card">
        <div className="sto-protect-head">
          <h2 className="sto-h2">Keep games safe on this computer</h2>
          <InfoBubble id="sto-protect-info" />
        </div>

        {protected_ ? (
          <p className="sto-state sto-state--ok" data-testid="storage-persisted">
            Protected. The browser won’t clear the games on its own.
          </p>
        ) : (
          <div className="sto-state sto-state--warn">
            <p className="sto-state-text" data-testid="storage-persisted">
              {ask === 'refused'
                ? 'The browser said no this time. It usually says yes once the app is installed, or used often.'
                : ask === 'failed'
                  ? 'This browser cannot be asked. It may clear the games if the disk fills up.'
                  : 'Not protected yet. The browser may clear the games if the disk fills up.'}
            </p>
            <button
              type="button"
              className="sto-btn sto-btn--primary"
              data-testid="storage-request-persist"
              disabled={ask === 'asking'}
              onClick={() => void askBrowser()}
            >
              {ask === 'asking' ? 'Asking the browser…' : 'Protect the games'}
            </button>
          </div>
        )}
      </section>

      <section className="sto-card">
        <h2 className="sto-h2">Each game</h2>
        {games === undefined ? <p className="sto-sub">Loading…</p> : null}
        {games !== undefined && games.length === 0 ? <p className="sto-sub">No games installed yet.</p> : null}
        {games?.map((game) => (
          <div className="sto-row" key={game.id} data-testid={`storage-row-${game.id}`}>
            <Cover game={game} />
            <span className="sto-row-title">{game.title}</span>
            <span className="sto-row-size sto-num">{formatDirSize(sizes[game.id])}</span>
            <span className="sto-row-note">{noteFor(game)}</span>
          </div>
        ))}
      </section>
    </section>
  );
}
