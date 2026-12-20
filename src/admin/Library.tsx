/**
 * Library (/admin, /admin/library) — screen 01 of design/handoff/README.md.
 * A grid of cover cards, not a table: one installed game per card, the shelf
 * switch, ▶ Test play and a ⋯ menu. Approval is the switch a parent flips
 * often, so it is the whole band on the card and its label never changes
 * (note 8: "Show to kids" vs Visible/Hidden read as the opposite of what they
 * did). Games go on the shelf by default now (note 9), so the switch is mostly
 * a confirmation. Removal lives in the ⋯ menu.
 *
 * Platform and year come from the recipe, not from the game row: the row keeps
 * the runtime it was built for, the recipe is the thing that says "Windows 3.1,
 * 1994". A game whose recipe is gone (a hand-added or Archive-installed title)
 * shows what we do know.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { deleteSaves } from '../lib/saves';
import { logEvent } from '../lib/log';
import * as opfs from '../lib/opfs';
import { getRecipe } from '../catalog/recipes';
import type { GameRecord } from '../lib/types';
import './admin.css';
import './library.css';

/** "150 MB" the way the design writes it: whole megabytes, KB for small things. */
function formatSize(bytes: number | undefined): string {
  if (!bytes || bytes < 1) return 'unknown size';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * The card's second line: platform and year come from the recipe (the row only keeps
 * the runtime it was built for), and the size is what is on disk — for a game that
 * has not finished installing, what the download will be.
 */
function metaLine(game: GameRecord, recipe: ReturnType<typeof getRecipe>, downloadBytes: number): string {
  const parts: string[] = [];
  if (recipe) {
    parts.push(recipe.platform === 'Win3.1' ? 'Windows 3.1' : recipe.platform);
    if (recipe.year) parts.push(String(recipe.year));
  } else if (game.runtime === 'jsdos') {
    parts.push('DOS');
  }
  parts.push(formatSize(game.sizeBytes > 0 ? game.sizeBytes : downloadBytes));
  return parts.join(' · ');
}

/** Cover picture out of OPFS; a letter tile when there is no file or it won't read. */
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
  return (
    <span className="lib__cover" aria-hidden="true">
      {url === null ? (
        <span className="lib__tile">{initial}</span>
      ) : (
        <img className="lib__cover-img" src={url} alt="" width={280} height={210} />
      )}
    </span>
  );
}

/**
 * The ⋯ popover: a real menu button (aria-expanded), role="menu" items, Escape and
 * an outside click close it, arrows move through the items, and focus goes back to
 * the button on the way out.
 */
function CardMenu({
  game,
  zoomable,
  onRemove,
  onZoom,
}: {
  game: GameRecord;
  zoomable: boolean;
  onRemove: () => void;
  onZoom: () => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    items.current[0]?.focus();
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  const close = (): void => {
    setOpen(false);
    button.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const live = items.current.filter((node): node is HTMLButtonElement => node !== null);
      if (live.length === 0) return;
      const at = live.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
      live[(next + live.length) % live.length]?.focus();
    }
  };

  return (
    <div className="lib__more" ref={wrap}>
      <button
        type="button"
        className="lib__btn lib__btn--menu"
        ref={button}
        aria-label={`More for ${game.title}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid={`library-menu-${game.id}`}
        onClick={() => setOpen((was) => !was)}
      >
        ⋯
      </button>
      {open ? (
        <div className="lib__menu" role="menu" onKeyDown={onKeyDown}>
          {zoomable ? (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={game.zoom !== false}
              className="lib__menu-item"
              ref={(node) => {
                items.current[0] = node;
              }}
              data-testid={`library-zoom-${game.id}`}
              onClick={() => {
                onZoom();
                close();
              }}
            >
              Zoom in on the game
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className="lib__menu-item lib__menu-item--danger"
            ref={(node) => {
              items.current[zoomable ? 1 : 0] = node;
            }}
            data-testid={`library-remove-${game.id}`}
            onClick={() => {
              close();
              onRemove();
            }}
          >
            Remove from this computer
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default function Library() {
  const navigate = useNavigate();
  const [busyId, setBusyId] = useState<string | null>(null);
  const games = useLiveQuery(
    async () => (await db.games.toArray()).sort((a, b) => a.title.localeCompare(b.title)),
    [],
    undefined,
  );
  // The installing cards read their bar off the install rows; this query only
  // reads, it never starts or resumes anything.
  const installs = useLiveQuery(() => db.installs.toArray(), [], undefined);

  const percentOf = (gameId: string): number | null => {
    const row = installs?.find((install) => install.gameId === gameId);
    if (!row) return null;
    const total = row.files.reduce((sum, file) => sum + file.size, 0);
    if (total <= 0) return null;
    const done = row.files.reduce((sum, file) => sum + file.bytesDone, 0);
    return Math.min(100, Math.round((done / total) * 100));
  };

  /** What the download will weigh, for a game whose files are not all on disk yet. */
  const expectedBytes = (gameId: string): number =>
    installs?.find((install) => install.gameId === gameId)?.files.reduce((sum, file) => sum + file.size, 0) ?? 0;

  const setApproved = async (game: GameRecord, approved: boolean): Promise<void> => {
    await db.games.update(game.id, { approved });
  };

  const setZoom = async (game: GameRecord): Promise<void> => {
    // Zoom is ON unless the row says false (the play screen's default, ADR
    // 0027 R2-2), so the item reads checked for an untouched row and the first
    // click really turns it off — the old `game.zoom !== true` showed "off"
    // while the game zoomed and its first click wrote the same state back.
    await db.games.update(game.id, { zoom: game.zoom !== false ? false : true });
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

  const onShelf = games?.filter((game) => game.approved).length ?? 0;

  return (
    <section className="admin__section lib" data-testid="admin-library">
      <header className="lib__head">
        <div>
          <h1 className="lib__h1">Library</h1>
          {games !== undefined && games.length > 0 ? (
            <p className="lib__count">
              {games.length} {games.length === 1 ? 'game' : 'games'} · {onShelf} on the kids’ shelf
            </p>
          ) : null}
        </div>
        <Link className="lib__add" to="/admin/add">
          + Add games
        </Link>
      </header>

      {games === undefined ? <p className="lib__loading">Loading…</p> : null}

      {games !== undefined && games.length === 0 ? (
        <div className="lib__empty" data-testid="library-empty">
          <p className="lib__empty-title">No games yet.</p>
          <p className="lib__empty-text">Install a game and it shows up here, then on the kids’ shelf.</p>
          <Link className="lib__add" to="/admin/add">
            Add games
          </Link>
        </div>
      ) : null}

      {games !== undefined && games.length > 0 ? (
        <div className="lib__grid">
          {games.map((game) => {
            const recipe = getRecipe(game.recipeId);
            const percent = percentOf(game.id);
            const downloadBytes = expectedBytes(game.id);
            return (
              <article className="lib__card" key={game.id} data-testid={`library-row-${game.id}`}>
                <Cover game={game} />
                <div className="lib__body">
                  <h2 className="lib__title">{game.title}</h2>
                  <p className="lib__meta">{metaLine(game, recipe, downloadBytes)}</p>

                  {game.status === 'ready' ? (
                    <>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={game.approved === true}
                        className={`lib__shelf${game.approved ? ' lib__shelf--on' : ''}`}
                        data-testid={`library-approve-${game.id}`}
                        onClick={() => void setApproved(game, game.approved !== true)}
                      >
                        <span className="lib__shelf-label">On the kids’ shelf</span>
                        <span className="lib__knob" aria-hidden="true" />
                      </button>
                      <div className="lib__row">
                        <button
                          type="button"
                          className="lib__btn"
                          data-testid={`library-test-${game.id}`}
                          onClick={() => navigate(`/play/${game.id}`)}
                        >
                          ▶ Test play
                        </button>
                        <CardMenu
                          game={game}
                          zoomable={recipe?.zoomTo !== undefined}
                          onZoom={() => void setZoom(game)}
                          onRemove={() => void removeGame(game)}
                        />
                      </div>
                    </>
                  ) : game.status === 'installing' ? (
                    <Link className="lib__install" to={`/admin/install/${game.id}`}>
                      <span className="lib__track" aria-hidden="true">
                        <span className="lib__fill" style={{ width: `${percent ?? 0}%` }} />
                      </span>
                      <span className="lib__install-text">
                        Installing{percent === null ? '' : ` · ${percent}%`}
                      </span>
                    </Link>
                  ) : (
                    <div className="lib__row">
                      <p className="lib__broken">
                        Needs attention ·{' '}
                        <Link className="lib__broken-link" to="/admin/diagnostics">
                          See what happened
                        </Link>
                      </p>
                      <CardMenu
                        game={game}
                        zoomable={false}
                        onZoom={() => undefined}
                        onRemove={() => void removeGame(game)}
                      />
                    </div>
                  )}
                  {busyId === game.id ? <p className="lib__busy">Removing…</p> : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
