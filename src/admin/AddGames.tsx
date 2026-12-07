/**
 * Add games (/admin/add): three tabs.
 *  - Recommended: the curated recipes (src/catalog/recipes.ts), each card showing
 *    its cover picture (the Archive item tile through the relay; see
 *    RecommendedCover below).
 *  - Search Archive.org: live search; an item that carries Archive's own
 *    DOSBox emulation hints installs through recipeFromArchiveItem.
 *  - From this computer: install a locally supplied file via the installer's
 *    `localFiles` option (docs/ARCHITECTURE.md "Install pipeline").
 * Install always routes to /admin/install/<gameId>; plain admin styling
 * (admin.css) plus the tab/card classes in add.css.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { recipes } from '../catalog/recipes';
import { recipeFromArchiveItem } from '../catalog/fromArchive';
import type { Recipe } from '../catalog/types';
import {
  getItemMetadata,
  parentSearchQuery,
  searchArchive,
  thumbnailRelayUrl,
  type ArchiveItemMetadata,
  type ArchiveSearchHit,
} from '../lib/archive';
import { startInstall } from '../lib/installer';
import './admin.css';
import './add.css';

const NETWORK_ERROR = "Couldn't reach Archive.org. Check the internet connection.";
const NOT_READY_LINE = "This one can't be installed automatically yet";

type Tab = 'recommended' | 'search' | 'local';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'recommended', label: 'Recommended' },
  { id: 'search', label: 'Search Archive.org' },
  { id: 'local', label: 'From this computer' },
];

/** KB for small files, MB for < 1 GB, GB above; manifests mix all three. */
export function formatSize(bytes: number): string {
  if (bytes < 128 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}

function totalRecipeSize(recipe: Recipe): number {
  return recipe.sources.reduce((sum, source) => sum + source.size, 0);
}

/** Badge colour + honest wording per compat level (design.md "Add games"). */
function compatBadge(recipe: Recipe): ReactNode {
  const level = Number(recipe.compat.level.slice(1));
  const cls =
    level >= 5 ? 'add__badge add__badge--green' : level >= 3 ? 'add__badge add__badge--blue' : 'add__badge add__badge--grey';
  const label =
    level >= 5 ? 'Tested: plays + saves' : level >= 3 ? 'Starts — not fully tested' : 'Not tested yet';
  return <span className={cls}>{label}</span>;
}

function yearLabel(recipe: Recipe): string {
  return metaLine(recipe.year, recipe.platform);
}

/**
 * " 1992 · software" — or whichever half exists. Row 26: a lone em-dash where a
 * missing year or size should be read as a rendering glitch, so a missing field
 * leaves the line short instead of leaving punctuation behind.
 */
function metaLine(...parts: Array<string | number | null | undefined>): string {
  return parts
    .map((part) => (part === null || part === undefined ? '' : String(part).trim()))
    .filter((part) => part !== '')
    .join(' · ');
}

/**
 * One slot, shared by every Recommended card. The relay refuses a third concurrent
 * stream from this client (`maxStreamsPerClient = 2` in server/archive-relay.mjs, and an
 * install in flight already holds one), so a card grid that asked for all five covers in
 * one frame would answer 503 — and could starve the install next to it. Covers therefore
 * load one at a time: a card claims the slot, paints, gives it back, and whoever is
 * waiting wakes up to claim it. Nothing is ever queued by a card that has gone away, so
 * the slot cannot leak.
 */
const coverSlot = (() => {
  let busy = false;
  const sleepers = new Set<() => void>();
  return {
    /** Claim the slot; false means another card holds it. */
    claim(): boolean {
      if (busy) return false;
      busy = true;
      return true;
    },
    /** Give it back and wake everyone who is waiting for it. */
    release(): void {
      busy = false;
      for (const wake of [...sleepers]) wake();
    },
    /** Register a card as waiting; the returned function unregisters it. */
    watch(wake: () => void): () => void {
      sleepers.add(wake);
      return () => sleepers.delete(wake);
    },
  };
})();

/**
 * The cover picture on a Recommended card: the item's own tile
 * (`__ia_thumb.jpg`) through the same-origin relay, which is exactly what the
 * installer later stores as `games/<id>/cover.jpg`. It is a convenience before the
 * install, so it must never spoil the card: no `coverFrom`, a refused or offline relay
 * call, or an item without a tile all fall back to the same letter placeholder the
 * child's shelf uses.
 */
function RecommendedCover({ recipe }: { recipe: Recipe }): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  /** Handed back on load, on error or on unmount; idempotent while mounted. */
  const release = useRef<() => void>(() => undefined);

  useEffect(() => {
    const identifier = recipe.coverFrom;
    if (identifier === undefined) return undefined; // the card is a letter from the start
    let cancelled = false;
    let holding = false;

    const attempt = (): void => {
      if (cancelled || holding) return;
      if (!coverSlot.claim()) return;
      holding = true;
      setUrl(thumbnailRelayUrl(identifier));
    };
    const unwatch = coverSlot.watch(attempt);
    attempt();

    const giveBack = (): void => {
      if (!holding) return;
      holding = false;
      unwatch(); // this card has asked its last question: loaded, failed or going away
      coverSlot.release();
    };
    release.current = giveBack;

    return () => {
      cancelled = true;
      giveBack(); // painted or not, a card that goes away gives the slot back
      unwatch();
      release.current = () => undefined;
    };
  }, [recipe.id, recipe.coverFrom]);

  const letter = (recipe.title.trim().slice(0, 1) || '?').toUpperCase();
  if (recipe.coverFrom === undefined || url === null || failed) {
    return (
      <span
        className="add__card-cover add__card-cover--empty"
        data-testid={`add-recommended-cover-${recipe.id}`}
        aria-hidden="true"
      >
        {letter}
      </span>
    );
  }
  const done = (): void => release.current();
  return (
    <img
      className="add__card-cover"
      data-testid={`add-recommended-cover-${recipe.id}`}
      src={url}
      alt=""
      width={96}
      height={72}
      loading="lazy"
      onLoad={done}
      onError={() => {
        done();
        setFailed(true);
      }}
    />
  );
}

/** Strip IA's description HTML to a readable excerpt. */
export function stripHtml(html: string, limit = 400): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

/** Identifier-shaped queries open the item directly (search hides some items). */
const IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/;

interface Detail {
  hit: ArchiveSearchHit;
  meta: ArchiveItemMetadata;
  recipe: Recipe | null;
}

export default function AddGames() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('recommended');

  const games = useLiveQuery(() => db.games.toArray(), [], undefined);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);

  const install = async (recipe: Recipe, localFiles?: Map<string, File>): Promise<void> => {
    setInstallError(null);
    setInstallingId(recipe.id);
    try {
      const gameId = await startInstall(recipe, localFiles ? { localFiles } : {});
      navigate(`/admin/install/${gameId}`);
    } catch (err) {
      setInstallError(`Could not start the install: ${String(err)}`);
      setInstallingId(null);
    }
  };

  // ---------- recommended ----------

  const renderRecommended = (): ReactNode => {
    if (games === undefined) return <p className="admin__lede">Loading…</p>;
    if (recipes.length === 0) {
      return (
        <div className="admin__empty" data-testid="add-recommended-empty">
          <p className="admin__lede">No recommended games yet.</p>
        </div>
      );
    }
    return (
      <div className="add__cards">
        {recipes.map((recipe) => {
          const row = games.find((game) => game.id === recipe.id);
          return (
            <article className="add__card" data-testid={`add-recommended-${recipe.id}`} key={recipe.id}>
              <div className="add__card-head">
                <RecommendedCover recipe={recipe} />
                <div className="add__card-body">
                  <h2 className="add__card-title">{recipe.title}</h2>
                  <p className="add__card-sub">
                    {metaLine(recipe.edition, yearLabel(recipe), formatSize(totalRecipeSize(recipe)))}
                  </p>
                  <p className="add__card-sub">
                    {compatBadge(recipe)} {recipe.compat.summary}
                  </p>
                </div>
              </div>
              <div className="add__card-actions admin__actions">
                {row === undefined ? (
                  <button
                    type="button"
                    className="admin__button admin__button--primary"
                    data-testid={`add-recommended-install-${recipe.id}`}
                    disabled={installingId !== null}
                    onClick={() => void install(recipe)}
                  >
                    {installingId === recipe.id ? 'Starting…' : 'Install'}
                  </button>
                ) : row.status === 'ready' ? (
                  <Link className="admin__button admin__link-button" to="/admin/library">
                    Installed
                  </Link>
                ) : (
                  <Link className="admin__button admin__link-button" to={`/admin/install/${row.id}`}>
                    Installing…
                  </Link>
                )}
              </div>
            </article>
          );
        })}
      </div>
    );
  };

  // ---------- search ----------

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hits, setHits] = useState<ArchiveSearchHit[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [lastQuery, setLastQuery] = useState('');

  const runSearch = async (rawQuery: string): Promise<void> => {
    const q = rawQuery.trim();
    if (q === '' || searching) return;
    setLastQuery(q);
    setSearching(true);
    setSearchError(null);
    setDetail(null);
    setDetailError(null);
    setSelected(null);
    try {
      let found = await searchArchive(parentSearchQuery(q), { rows: 30 });
      if (found.length === 0 && parentSearchQuery(q) !== q) {
        found = await searchArchive(parentSearchQuery(q, true), { rows: 30 });
      }
      // A query that is exactly an identifier opens that item even when the
      // public search index omits it (some items are not in the index at all).
      if (IDENTIFIER_RE.test(q)) {
        try {
          const probed = await getItemMetadata(q);
          // Only software: a one-word query like "Busytown" is also the identifier
          // of a soundtrack, which must not jump to the top of a game search.
          const probedType = typeof probed.metadata.mediatype === 'string' ? probed.metadata.mediatype : 'unknown';
          const isSoftware = probedType === 'software' || probedType === 'unknown';
          if (!probed.empty && isSoftware && !found.some((hit) => hit.identifier === probed.identifier)) {
            found.unshift({
              identifier: probed.identifier,
              title: probed.metadata.title ?? probed.identifier,
              year: typeof probed.metadata.year === 'string' ? probed.metadata.year : undefined,
              mediatype: probedType,
              downloads: 0,
            });
          }
        } catch {
          // Probe failures never spoil the search results.
        }
      }
      setHits(found);
    } catch {
      setHits(null);
      setSearchError(NETWORK_ERROR);
    } finally {
      setSearching(false);
    }
  };

  const openDetail = async (hit: ArchiveSearchHit): Promise<void> => {
    setSelected(hit.identifier);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const meta = await getItemMetadata(hit.identifier);
      const recipe = await recipeFromArchiveItem(hit.identifier, meta);
      setDetail({ hit, meta, recipe });
    } catch {
      setDetailError(NETWORK_ERROR);
    } finally {
      setDetailLoading(false);
    }
  };

  const renderSearch = (): ReactNode => (
    <>
      <div className="add__search-row">
        <input
          type="text"
          className="admin__input"
          data-testid="add-search-input"
          placeholder="Search Archive.org, e.g. busytown"
          aria-label="Search Archive.org"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void runSearch(query);
          }}
        />
        <button
          type="button"
          className="admin__button admin__button--primary"
          data-testid="add-search-submit"
          disabled={searching || query.trim() === ''}
          onClick={() => void runSearch(query)}
        >
          {searching ? 'Searching…' : 'Search'}
        </button>
      </div>
      {installError !== null ? <p className="admin__error">{installError}</p> : null}
      {searching ? <p className="admin__lede">Searching…</p> : null}
      {searchError !== null ? (
        <p className="admin__error" data-testid="add-search-error">
          {searchError}{' '}
          <button type="button" className="admin__button admin__button--sm" onClick={() => void runSearch(lastQuery)}>
            Retry
          </button>
        </p>
      ) : null}
      {hits !== null && hits.length === 0 && !searching ? (
        <p className="admin__lede" data-testid="add-search-empty">
          Nothing found for “{lastQuery}”.
        </p>
      ) : null}
      {hits !== null && hits.length > 0 ? (
        <ul className="add__results" data-testid="add-search-results">
          {hits.map((hit) => (
            <li key={hit.identifier}>
              <button
                type="button"
                className="add__result-btn"
                data-testid={`add-search-result-${hit.identifier}`}
                onClick={() => void openDetail(hit)}
              >
                <span className="add__result-title">{hit.title}</span>
                <span className="add__result-meta">{metaLine(hit.year, hit.mediatype)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {selected !== null && detailLoading ? <p className="admin__lede">Loading item…</p> : null}
      {detailError !== null ? (
        <p className="admin__error" data-testid="add-detail-error">
          {detailError}{' '}
          <button
            type="button"
            className="admin__button admin__button--sm"
            onClick={() => {
              const hit = hits?.find((candidate) => candidate.identifier === selected);
              if (hit) void openDetail(hit);
            }}
          >
            Retry
          </button>
        </p>
      ) : null}
      {detail !== null ? (
        <div className="add__detail" data-testid={`add-detail-${detail.hit.identifier}`}>
          <h2 className="admin__h2" style={{ margin: 0 }}>
            {detail.meta.metadata.title ?? detail.hit.title}
          </h2>
          {typeof detail.meta.metadata.description === 'string' ? (
            <p className="add__card-sub">{stripHtml(detail.meta.metadata.description)}</p>
          ) : null}
          <table className="add__filetable">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Size</th>
              </tr>
            </thead>
            <tbody>
              {detail.meta.files.map((file) => (
                <tr key={file.name}>
                  <td>{file.name}</td>
                  <td>{formatSize(file.size)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {detail.meta.accessRestricted ? (
            <p className="add__not-ready-line" data-testid="add-not-ready">
              This item is access-restricted on Archive.org, so it can&apos;t be installed from here.
            </p>
          ) : detail.recipe !== null ? (
            <>
              <p className="add__ready-line">Ready to install (Archive runs it in DOSBox)</p>
              <button
                type="button"
                className="admin__button admin__button--primary"
                data-testid={`add-install-${detail.hit.identifier}`}
                disabled={installingId !== null}
                onClick={() => void install(detail.recipe as Recipe)}
              >
                {installingId === detail.recipe.id ? 'Starting…' : 'Install'}
              </button>
            </>
          ) : (
            <p className="add__not-ready-line" data-testid="add-not-ready">
              {NOT_READY_LINE}.
            </p>
          )}
        </div>
      ) : null}
    </>
  );

  // ---------- from this computer ----------

  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [localName, setLocalName] = useState('');
  const [localStart, setLocalStart] = useState('');

  const installLocal = async (): Promise<void> => {
    const title = localName.trim();
    if (title === '' || localFiles.length === 0) return;
    const id = `local-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const recipe: Recipe = {
      id,
      title,
      edition: `From this computer (${localFiles.map((file) => file.name).join(', ')})`,
      year: null,
      platform: 'DOS',
      runtime: 'jsdos',
      // No identifier/relayPath: the installer takes the bytes from localFiles,
      // matched by `name` (see StartInstallOptions in lib/installer.ts).
      sources: localFiles.map((file) => ({ name: file.name, size: file.size, role: 'game' as const })),
      build: {
        mounts: [{ drive: 'C', source: localFiles[0].name }],
        ...(localStart.trim() ? { start: localStart.trim() } : {}),
      },
      compat: { level: 'C1', saves: 'unknown', summary: 'Not tested yet' },
    };
    await install(recipe, new Map(localFiles.map((file) => [file.name, file])));
  };

  const renderLocal = (): ReactNode => (
    <div style={{ maxWidth: 480 }}>
      <div className="admin__field">
        <label className="admin__label" htmlFor="add-local-file">
          Game file (zip / iso / cue + bin / img)
        </label>
        <input
          id="add-local-file"
          type="file"
          accept=".zip,.iso,.cue,.bin,.img"
          multiple
          data-testid="add-local-file"
          onChange={(event) => setLocalFiles(Array.from(event.target.files ?? []))}
        />
        {localFiles.length > 0 ? (
          <p className="admin__hint" data-testid="add-local-files">
            {localFiles.map((file) => `${file.name} (${formatSize(file.size)})`).join(', ')}
          </p>
        ) : (
          <p className="admin__hint">Nothing selected yet. The file stays on this computer.</p>
        )}
      </div>
      <div className="admin__field">
        <label className="admin__label" htmlFor="add-local-name">
          Name
        </label>
        <input
          id="add-local-name"
          type="text"
          data-testid="add-local-name"
          value={localName}
          onChange={(event) => setLocalName(event.target.value)}
          placeholder="Math Blaster"
        />
      </div>
      <div className="admin__field">
        <label className="admin__label" htmlFor="add-local-start">
          Start command
        </label>
        <input
          id="add-local-start"
          type="text"
          data-testid="add-local-start"
          value={localStart}
          onChange={(event) => setLocalStart(event.target.value)}
          placeholder="GAME.EXE"
        />
        <span className="admin__hint">What DOSBox runs after mounting the file as C:.</span>
      </div>
      <div className="admin__field">
        <span className="admin__label">Platform</span>
        <p className="admin__hint" data-testid="add-local-platform">
          DOS
        </p>
      </div>
      {installError !== null ? <p className="admin__error">{installError}</p> : null}
      <button
        type="button"
        className="admin__button admin__button--primary"
        data-testid="add-local-install"
        disabled={localFiles.length === 0 || localName.trim() === '' || installingId !== null}
        onClick={() => void installLocal()}
      >
        Install
      </button>
    </div>
  );

  // ---------- shell ----------

  return (
    <section className="admin__section" data-testid="admin-add">
      <h1 className="admin__h1">Add games</h1>
      <p className="admin__lede">Install a curated game, search Archive.org, or use a file from this computer.</p>
      <div className="add__tabs" role="tablist" aria-label="Add games">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`add-tab-${entry.id}`}
            aria-selected={tab === entry.id}
            aria-controls={`add-panel-${entry.id}`}
            className="add__tab"
            data-testid={`add-tab-${entry.id}`}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      <div
        className="add__tabpanel"
        role="tabpanel"
        id={`add-panel-${tab}`}
        aria-labelledby={`add-tab-${tab}`}
        tabIndex={0}
      >
        {tab === 'recommended' ? renderRecommended() : null}
        {tab === 'search' ? renderSearch() : null}
        {tab === 'local' ? renderLocal() : null}
      </div>
    </section>
  );
}
