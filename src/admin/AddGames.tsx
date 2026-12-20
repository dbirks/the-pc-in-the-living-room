/**
 * Add games (/admin/add): three pills — Shortlist · Archive.org · From this computer
 * (design/handoff/README.md screens 02, 04, 05; look "A · Toy box").
 *  - Shortlist: the curated recipes (src/catalog/recipes.ts) in two groups, "Tested here"
 *    (C5+) and "Worth a try". `testOnly` recipes are pipeline checks and live under
 *    Diagnostics › Test games instead (handoff note 1); they keep the same test ids there.
 *  - Archive.org: live search, or a pasted archive.org link that opens one item straight
 *    away (parseArchiveLink in lib/archive.ts).
 *  - From this computer: install a locally supplied file via the installer's `localFiles`
 *    option (docs/ARCHITECTURE.md "Install pipeline").
 * Install always routes to /admin/install/<gameId>. Own styling in add.css on top of the
 * shared shell in admin.css.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { recipes } from '../catalog/recipes';
import { recipeFromArchiveItem } from '../catalog/fromArchive';
import { classifyHit, classifyItem, KIND_TEXT, type ItemClass, type ItemKind } from '../catalog/classify';
import { peekCandidateFile, peekItem, relayRangeReader, type ItemPeek } from '../catalog/peek';
import { TryItPanel } from './TryItPanel';
import type { Recipe } from '../catalog/types';
import {
  getItemMetadata,
  parseArchiveLink,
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
/** Screen 02: what the hint line under the input promises. */
const LINK_HINT =
  'A link like archive.org/details/HUMANBODY_WIN opens that game straight away, even when search can’t find it.';
/** Screen 02: the line under Install, and the reason we can promise it (note 9). */
const SHELF_NOTE = "It goes on the kids' shelf as soon as it's installed.";

type Tab = 'recommended' | 'search' | 'local';

/** Tab ids stay `recommended`/`search`/`local`: e2e and unit tests address `add-tab-*`. */
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'recommended', label: 'Shortlist' },
  { id: 'search', label: 'Archive.org' },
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

/** "Win3.1" reads as a shrug; the screen says "Windows 3.1". */
export function platformLabel(platform: Recipe['platform']): string {
  switch (platform) {
    case 'DOS':
      return 'DOS';
    case 'Win3.1':
      return 'Windows 3.1';
    case 'Win95':
      return 'Windows 95';
    case 'Win98':
      return 'Windows 98';
  }
}

function totalRecipeSize(recipe: Recipe): number {
  return recipe.sources.reduce((sum, source) => sum + source.size, 0);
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
 * The publisher for a curated card. `Recipe` has no publisher field (it is not load-bearing
 * for the install), so this reads it back out of the edition line, which every curated recipe
 * writes as "<title> (<publisher> <year>, …)": the segment that carries the year, minus the
 * year and the format words. Null when the edition says nothing of the sort (Math Blaster 6-9,
 * whose year sits outside the parentheses) — the card then just shows a shorter line.
 * Follow-up: a real `publisher` on Recipe would retire this.
 */
export function publisherFromEdition(recipe: Recipe): string | null {
  const year = recipe.year === null ? null : String(recipe.year);
  if (year === null) return null;
  for (const group of recipe.edition.match(/\(([^()]*)\)/g) ?? []) {
    const inner = group.slice(1, -1);
    if (!new RegExp(`\\b${year}\\b`).test(inner)) continue;
    for (const segment of inner.split(',')) {
      const publisher = segment
        .replace(new RegExp(`\\b${year}\\b`, 'g'), ' ')
        // Archive's own words about the file, not about who made the game.
        .replace(/\b(DOS|Windows(?: ?(?:3\.1|95|98|32|NT))?|CD-?ROM|Archive\.org\s*\S*|official|demo|repack|data|ISO|edition)\b/gi, ' ')
        .replace(/\s*\/\s*/g, ' / ') // a shared credit stays "Novotrade / Paramount"
        .replace(/\s+/g, ' ')
        .replace(/^[-–(),]+|[-–(),]+$/g, '')
        .trim();
      if (publisher.length >= 3 && /[A-Za-z]{3}/.test(publisher)) return publisher;
    }
  }
  return null;
}

/** "✓ Tested: plays + saves" — the short form of what the C5+ evidence says. */
function testedShort(recipe: Recipe): string {
  switch (recipe.compat.saves) {
    case 'native-fs':
      return 'plays + saves';
    case 'snapshot':
      return 'plays + keeps its place';
    default:
      return 'plays';
  }
}

/** An IA metadata field: usually a string, sometimes a one-element array. */
function metaString(meta: ArchiveItemMetadata, key: string): string | undefined {
  const value = meta.metadata[key];
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== 'string') return undefined;
  const text = first.trim();
  return text === '' ? undefined : text;
}

/** The four-digit year out of whatever date the item carries. */
function yearFromMeta(meta: ArchiveItemMetadata): string | undefined {
  const year = metaString(meta, 'year');
  if (year !== undefined && /\d{4}/.test(year)) return year.match(/\d{4}/)?.[0];
  const date = metaString(meta, 'date');
  return date?.match(/\d{4}/)?.[0];
}

/** Sentence case after a colon: "✓ Tested here: plays and keeps its place". */
function soften(summary: string): string {
  return summary === '' ? summary : summary.charAt(0).toLowerCase() + summary.slice(1);
}

/** Screen 04: the group a recipe belongs to. C5 and up were played *and* restarted here. */
function shortlistGroup(recipe: Recipe): 'tested' | 'try' {
  const level = Number(recipe.compat.level.slice(1));
  return level >= 5 ? 'tested' : 'try';
}

/**
 * Four slots, shared by every cover on this screen — shortlist cards, result rows and the
 * detail panel. A grid that asked for thirty pictures in one frame would crowd the relay
 * (and an install in flight), so at most four covers load at once: a card claims a slot,
 * paints, gives it back, and whoever is waiting wakes up to claim it. The relays let cover
 * pictures past the per-client download cap (server/archive-relay.mjs) and let the browser
 * cache them for a week, so a second visit paints from the cache. Nothing is queued by a
 * card that has gone away, so a slot cannot leak.
 */
const COVER_SLOTS = 4;
const coverSlot = (() => {
  let busy = 0;
  const sleepers = new Set<() => void>();
  return {
    /** Claim a slot; false means all of them are held. */
    claim(): boolean {
      if (busy >= COVER_SLOTS) return false;
      busy += 1;
      return true;
    },
    /** Give one back and wake everyone who is waiting for it. */
    release(): void {
      busy = Math.max(0, busy - 1);
      for (const wake of [...sleepers]) wake();
    },
    /** Register a cover as waiting; the returned function unregisters it. */
    watch(wake: () => void): () => void {
      sleepers.add(wake);
      return () => sleepers.delete(wake);
    },
  };
})();

/**
 * An Archive.org item's own tile (`__ia_thumb.jpg`) through the same-origin relay — covers
 * are same-origin only, because the app is cross-origin isolated (README "Things to watch").
 * It is a convenience before the install, so it must never spoil the card: no identifier, a
 * refused or offline relay call, or an item without a tile all fall back to the same letter
 * placeholder the child's shelf uses.
 */
function ItemCover({
  identifier,
  title,
  testId,
  className,
}: {
  identifier: string | undefined;
  title: string;
  testId: string;
  className: string;
}): ReactNode {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  /** The current claim on the slot, if this cover holds one. `keep` answers the question
   * the cleanup cannot: was the effect re-run for the same tile (React StrictMode re-runs
   * effects once, on purpose, without unmounting anything)? */
  const hold = useRef<{ tile: string; keep: boolean; giveBack: () => void } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (identifier === undefined) return undefined; // the cover is a letter from the start
    const live = hold.current;
    if (live !== null && live.tile === identifier) {
      live.keep = true; // still ours from the run before: one request, one slot
      return undefined;
    }
    if (live !== null) live.giveBack();

    let cancelled = false;
    let unwatch = (): void => undefined;

    const attempt = (): void => {
      if (cancelled || hold.current !== null) return;
      if (!coverSlot.claim()) return;
      const entry: { tile: string; keep: boolean; giveBack: () => void } = {
        tile: identifier,
        keep: true,
        giveBack: () => undefined,
      };
      entry.giveBack = (): void => {
        if (hold.current !== entry) return;
        hold.current = null;
        unwatch();
        coverSlot.release();
      };
      hold.current = entry;
      setUrl(thumbnailRelayUrl(identifier));
    };
    unwatch = coverSlot.watch(attempt);
    attempt();

    return () => {
      cancelled = true;
      unwatch();
      const entry = hold.current;
      if (entry === null || entry.tile !== identifier) return;
      entry.keep = false;
      // A StrictMode re-run sets `keep` back before this timer can fire; a real unmount
      // lets it, and the slot moves on to the next cover.
      setTimeout(() => {
        if (!entry.keep) entry.giveBack();
      }, 0);
    };
  }, [identifier, title]);

  /** Painted, refused or gone: hand the slot back, once. */
  const finish = (): void => hold.current?.giveBack();

  // A cache hit can finish before React attaches `onLoad`, and an image that is never
  // shown (a lazy load behind the fold) never fires either — without this the slot would
  // sit on one cover and starve the ones behind it.
  useEffect(() => {
    if (url === null) return undefined;
    const timer = setTimeout(() => {
      const img = imgRef.current;
      if (img === null || !img.complete) return;
      finish();
      if (img.naturalWidth === 0) setFailed(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [url, failed]);

  const letter = (title.trim().slice(0, 1) || '?').toUpperCase();
  if (identifier === undefined || url === null || failed) {
    return (
      <span className={`${className} add__cover--empty`} data-testid={testId} aria-hidden="true">
        {letter}
      </span>
    );
  }
  return (
    <img
      ref={imgRef}
      className={className}
      data-testid={testId}
      src={url}
      alt=""
      width={112}
      height={84}
      onLoad={finish}
      onError={() => {
        finish();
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

/** A curated recipe that ships this exact Archive item, if one exists. */
function curatedRecipeFor(identifier: string): Recipe | undefined {
  return recipes.find(
    (recipe) =>
      recipe.sources.some((source) => source.identifier === identifier) || recipe.coverFrom === identifier,
  );
}

const BADGE_GREEN = 'add__chip-badge add__chip-badge--green';
const BADGE_BLUE = 'add__chip-badge add__chip-badge--blue';
const BADGE_SAND = 'add__chip-badge add__chip-badge--sand';

/**
 * Badge for a search row: what do we know about installing this, before we open it?
 *
 * The rule the parent report of 2026-12-10 asks for: the row must never promise what the detail
 * panel then refuses. Two things the search index does tell us decide it — whether a curated
 * recipe ships this item, and IA's `access-restricted-item` flag (lib/archive.ts). Everything
 * else is a hint, so it is worded as one: "Might install", and the detail panel decides.
 */
export function hitBadge(hit: ArchiveSearchHit): { label: string; className: string } {
  // Restricted first: the detail panel refuses these even when we have a recipe for them, so a
  // green "Tested here" on such a row would be the same lie the report is about.
  if (hit.accessRestricted === true) {
    return { label: "Can't download", className: BADGE_SAND };
  }
  const curated = curatedRecipeFor(hit.identifier);
  if (curated !== undefined) {
    // The same verdict as the Shortlist card: only C5 and up were played and restarted here.
    return shortlistGroup(curated) === 'tested'
      ? { label: 'Tested here', className: BADGE_GREEN }
      : { label: 'Worth a try', className: BADGE_SAND };
  }
  if ((hit.emulator ?? '').toLowerCase() === 'dosbox') {
    // `emulator: dosbox` says Archive runs it in DOSBox; it does not say the files are there
    // (withdrawn items answer with an empty manifest) or that we can reach them.
    return { label: 'Might install', className: BADGE_BLUE };
  }
  // The index rarely says enough to promise anything, so the badge points at the panel
  // that does say why (docs/adr/0031-try-any-item.md).
  const early = classifyHit(hit);
  const tone = early.tone === 'green' ? BADGE_GREEN : early.tone === 'blue' ? BADGE_BLUE : BADGE_SAND;
  return { label: early.label, className: tone };
}

/** Best guess at a platform for a search row, from the item's own naming habits. */
function hitPlatform(hit: ArchiveSearchHit): string | null {
  const id = hit.identifier.toLowerCase();
  if (/(^|[-_])msdos|(^|[-_])dos[-_]|ibmpc/.test(id)) return 'DOS';
  if (/win(dows)?[-_]?(3\.?1|95|98|32)?[-_]?(win)?$|[-_]win([-_]|$)|_win\b/.test(id)) return 'Windows';
  if ((hit.title ?? '').toLowerCase().includes('windows 3.1')) return 'Windows 3.1';
  if ((hit.title ?? '').toLowerCase().includes('windows 9')) return 'Windows';
  return null;
}

/**
 * Is the detail panel rendered *beside* the result list (wide) rather than under it (narrow)?
 * The split wraps on its own, so this is measured: side by side ⇔ the panel starts to the right
 * of the list. jsdom gives every box all zeros, which reads as "beside" — the safe answer there,
 * since it means "no scroll needed", and the real scroll is proven in a browser instead.
 */
function panelBesideResults(panel: HTMLElement, results: HTMLElement): boolean {
  return panel.getBoundingClientRect().left >= results.getBoundingClientRect().right - 1;
}

interface Detail {
  identifier: string;
  title: string;
  meta: ArchiveItemMetadata;
  /** What we install: the curated recipe when one ships this item, else Archive's hints. */
  recipe: Recipe | null;
  curated: Recipe | null;
  /** The search row's own strings, so the header can agree with it. */
  creator?: string;
  publisher?: string;
  year?: string;
  /** What this item is and how we know (docs/adr/0031-try-any-item.md). */
  klass: ItemClass;
  /** The disc/archive peek behind that verdict, when one was possible. */
  peek: ItemPeek | null;
}

/**
 * Classify an item, peeking into its biggest file only when the metadata alone cannot decide
 * it. A curated recipe or an explicit Archive hint needs no peek; an item that says nothing
 * gets one, because the executable format is the only cheap physical evidence there is.
 */
async function classifyArchiveItem(
  identifier: string,
  meta: ArchiveItemMetadata,
  curated: Recipe | null,
  hit: ArchiveSearchHit | null,
): Promise<{ klass: ItemClass; peek: ItemPeek | null }> {
  const first = classifyItem({ identifier, meta, curated, hit });
  if (first.kind !== 'unknown' || curated !== null) return { klass: first, peek: null };
  const file = peekCandidateFile(meta.files);
  if (file === null) return { klass: first, peek: null };
  // A failed peek is an answer too: the classifier then says it could not read the file.
  const peek = await peekItem(file.name, relayRangeReader(identifier, file)).catch(() => null);
  return { klass: classifyItem({ identifier, meta, curated, hit, peek }), peek };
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

  // ---------- shortlist (screen 04) ----------

  const renderCardActions = (recipe: Recipe): ReactNode => {
    const row = games?.find((game) => game.id === recipe.id);
    if (row === undefined) {
      return (
        <button
          type="button"
          className="add__cta"
          data-testid={`add-recommended-install-${recipe.id}`}
          disabled={installingId !== null}
          onClick={() => void install(recipe)}
        >
          {installingId === recipe.id ? 'Starting…' : `Install · ${formatSize(totalRecipeSize(recipe))}`}
        </button>
      );
    }
    if (row.status === 'ready') {
      return (
        <span className="add__card-done">
          <span className="add__card-installed">✓ Installed</span>{' '}
          <Link className="add__link" to="/admin/library">
            Open in Library
          </Link>
        </span>
      );
    }
    return (
      <Link className="add__link" to={`/admin/install/${row.id}`}>
        Installing…
      </Link>
    );
  };

  const renderShortlistCard = (recipe: Recipe, group: 'tested' | 'try'): ReactNode => (
    <article className="add__card" data-testid={`add-recommended-${recipe.id}`} key={recipe.id}>
      <ItemCover
        className="add__card-cover"
        identifier={recipe.coverFrom}
        title={recipe.title}
        testId={`add-recommended-cover-${recipe.id}`}
      />
      <div className="add__card-body">
        <h2 className="add__card-title">{recipe.title}</h2>
        <p className="add__card-meta">{metaLine(publisherFromEdition(recipe), recipe.year, platformLabel(recipe.platform))}</p>
        {group === 'tested' ? (
          <span className="add__badge add__badge--green">{`✓ Tested: ${testedShort(recipe)}`}</span>
        ) : (
          <span className="add__badge add__badge--amber">Worth a try</span>
        )}
        <p className="add__card-summary">{recipe.compat.summary}</p>
      </div>
      <div className="add__card-actions">{renderCardActions(recipe)}</div>
    </article>
  );

  const renderGroup = (
    id: string,
    heading: string,
    note: string,
    group: 'tested' | 'try',
    list: Recipe[],
  ): ReactNode =>
    list.length === 0 ? null : (
      <section className="add__group" data-testid={`add-shortlist-${id}`}>
        <h2 className="add__group-title">{heading}</h2>
        <p className="add__group-note">{note}</p>
        <div className="add__cards">{list.map((recipe) => renderShortlistCard(recipe, group))}</div>
      </section>
    );

  const renderRecommended = (): ReactNode => {
    if (games === undefined) return <p className="admin__lede">Loading…</p>;
    const listed = recipes.filter((recipe) => recipe.testOnly !== true);
    if (listed.length === 0) {
      return (
        <div className="admin__empty" data-testid="add-recommended-empty">
          <p className="admin__lede">No games on the shortlist yet.</p>
        </div>
      );
    }
    return (
      <>
        {installError !== null ? <p className="admin__error">{installError}</p> : null}
        {renderGroup(
          'tested',
          'Tested here',
          'Plays, and saving was checked here.',
          'tested',
          listed.filter((recipe) => shortlistGroup(recipe) === 'tested'),
        )}
        {renderGroup(
          'try',
          'Worth a try',
          'Starts here, but less tested. It might need a grown-up.',
          'try',
          listed.filter((recipe) => shortlistGroup(recipe) === 'try'),
        )}
      </>
    );
  };

  // ---------- Archive.org (screen 02) ----------

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hits, setHits] = useState<ArchiveSearchHit[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [showFiles, setShowFiles] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const [lastQuery, setLastQuery] = useState('');
  /** True while the panel sits *beside* the results, which is the only case stickiness helps. */
  const [panelPinned, setPanelPinned] = useState(false);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const detailRef = useRef<HTMLElement | null>(null);
  const detailTitleRef = useRef<HTMLHeadingElement | null>(null);

  /**
   * The split wraps on its own — both columns are `flex: 1 1 …` — so "is the panel beside the
   * list right now" gets measured rather than guessed from a media query we would have to keep
   * in step with the flex bases. Sticky and scroll-into-view are the two answers to that.
   */
  const measureSplit = useCallback((): void => {
    const panel = detailRef.current;
    const results = resultsRef.current;
    if (panel === null || results === null) {
      // A pasted link shows the panel alone at the top of the page; nothing to pin it against.
      setPanelPinned(false);
      return;
    }
    setPanelPinned(panelBesideResults(panel, results));
  }, []);

  // Whenever an item opens while a result list is on screen — which is a pick from that list, or
  // its Retry button, and nothing else — the panel comes to the parent.
  useLayoutEffect(() => {
    measureSplit();
    const panel = detailRef.current;
    const results = resultsRef.current;
    if (detail === null || panel === null || results === null) return;
    if (!panelBesideResults(panel, results)) {
      // One column: the panel is stacked under the list, so bring it up. Reduced motion asks for
      // a jump instead of an animation; the sticky panel beside the list needs no scroll at all.
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
      panel.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    }
    // Keyboard and screen-reader users land on the heading instead of on nothing; preventScroll
    // keeps scrolling to the single decision above, so focus never moves the page by surprise.
    detailTitleRef.current?.focus({ preventScroll: true });
  }, [detail, measureSplit]);

  useEffect(() => {
    window.addEventListener('resize', measureSplit);
    return () => window.removeEventListener('resize', measureSplit);
  }, [measureSplit]);

  /**
   * Open one item's detail. `seed` is the search row it came from (its title and creator
   * are already on screen); a pasted link has none, so the header is built from the item.
   */
  const openItem = async (identifier: string, seed?: ArchiveSearchHit): Promise<void> => {
    setSelected(identifier);
    setDetail(null);
    setDetailError(null);
    setShowFiles(false);
    setDescriptionOpen(false);
    setDetailLoading(true);
    try {
      const meta = await getItemMetadata(identifier);
      const curated = curatedRecipeFor(identifier) ?? null;
      const rawTitle = meta.metadata.title ?? seed?.title ?? identifier;
      const metaYear = yearFromMeta(meta) ?? seed?.year;
      const creator = seed?.creator ?? metaString(meta, 'creator');
      const publisher = metaString(meta, 'publisher');
      const { klass, peek } = await classifyArchiveItem(identifier, meta, curated, seed ?? null);
      // A Windows 3.1 item's own Emularity hint starts `d:\runapp …`, a batch that lives in
      // Archive's guest and not in ours — installing that recipe is the black canvas recorded at
      // the top of fromArchive.ts. Those items get the form instead, which builds the shape this
      // app has actually booted (ADR 0020), and nothing else.
      const recipe =
        curated ?? (klass.kind === 'try-win31-cd' ? null : await recipeFromArchiveItem(identifier, meta));
      setDetail({
        identifier,
        title: typeof rawTitle === 'string' ? rawTitle : identifier,
        meta,
        recipe,
        curated,
        creator,
        publisher,
        year: metaYear,
        klass,
        peek,
      });
    } catch {
      setDetailError(NETWORK_ERROR);
    } finally {
      setDetailLoading(false);
    }
  };

  const openDetail = async (hit: ArchiveSearchHit): Promise<void> => {
    await openItem(hit.identifier, hit);
  };

  const runSearch = async (rawQuery: string): Promise<void> => {
    const q = rawQuery.trim();
    if (q === '' || searching) return;
    // A pasted link is not a search: open that item and say nothing about "found".
    const linked = parseArchiveLink(q);
    if (linked !== null) {
      setHits(null);
      setLastQuery('');
      setSearchError(null);
      await openItem(linked);
      return;
    }
    setLastQuery(q);
    setSearching(true);
    setSearchError(null);
    setDetail(null);
    setDetailError(null);
    setSelected(null);
    setShowFiles(false);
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
          const emulator = typeof probed.metadata.emulator === 'string' ? probed.metadata.emulator : undefined;
          const creator = typeof probed.metadata.creator === 'string' ? probed.metadata.creator : undefined;
          if (!probed.empty && isSoftware && !found.some((hit) => hit.identifier === probed.identifier)) {
            found.unshift({
              identifier: probed.identifier,
              title: probed.metadata.title ?? probed.identifier,
              year: typeof probed.metadata.year === 'string' ? probed.metadata.year : undefined,
              mediatype: probedType,
              downloads: 0,
              creator,
              itemSize: probed.files.reduce((sum, file) => sum + file.size, 0),
              emulator,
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

  /** "191 MB · 3 files" — what the download will cost, straight off the manifest. */
  const downloadLine = (meta: ArchiveItemMetadata): string =>
    meta.empty
      ? 'No files on this item'
      : `${formatSize(meta.files.reduce((sum, file) => sum + file.size, 0))} · ${meta.files.length} ${
          meta.files.length === 1 ? 'file' : 'files'
        }`;

  /** "Windows 3.1 in DOSBox" — what will actually run it here. */
  const runsOnLine = (detail: Detail): string => {
    if (detail.recipe !== null) {
      const runtime = detail.recipe.runtime === 'scummvm' ? 'ScummVM' : 'DOSBox';
      return `${platformLabel(detail.recipe.platform)} in ${runtime}`;
    }
    // The classifier knows more than the two metadata fields did: it has read the disc.
    if (detail.klass.kind === 'needs-win95') return 'Windows 95 or later (not supported here)';
    if (detail.klass.kind === 'mac') return 'Macintosh';
    if (detail.klass.kind === 'try-win31-cd') return 'Windows 3.1 in DOSBox-X';
    if (detail.klass.kind === 'try-dos') return 'DOS in DOSBox';
    const platform = metaString(detail.meta, 'platform');
    const emulator = metaString(detail.meta, 'emulator');
    const words = metaLine(platform ?? null, emulator !== undefined ? `in ${emulator}` : null);
    return words === '' ? 'Not sure yet' : words;
  };

  /** The dead ends keep the `add-not-ready` id the tests and the e2e spec look for. */
  const DEAD_ENDS: ItemKind[] = ['needs-win95', 'mac', 'restricted', 'no-files', 'unknown'];

/**
 * The dead-end sentence, spelled out of the class label: "This one can't be installed
 * automatically yet: needs Windows 95 or later." — the old flat line, with the because attached.
 * The evidence list under it carries the rest.
 */
function deadEndLine(klass: ItemClass): string {
  if (klass.kind === 'restricted') {
    return "This item is access-restricted on Archive.org (stream only), so it can't be installed from here. Archive's own page may still play it in their player.";
  }
  if (klass.kind === 'no-files') return `${NOT_READY_LINE}: ${KIND_TEXT['no-files'].label.toLowerCase()}.`;
  const short = klass.label.split(' \u2014 ')[0];
  return `${NOT_READY_LINE}: ${short.charAt(0).toLowerCase()}${short.slice(1)}.`;
}

  const renderDetail = (detail: Detail): ReactNode => {
    const publisher = detail.publisher ?? null;
    const rawDescription = metaString(detail.meta, 'description') ?? '';
    const description = rawDescription === '' ? '' : stripHtml(rawDescription, descriptionOpen ? 4000 : 260);
    const installable = detail.recipe !== null && !detail.meta.accessRestricted && !detail.meta.empty;
    const sizeText = detail.recipe === null ? '' : formatSize(totalRecipeSize(detail.recipe));
    // "Tested here" always quotes the curated recipe's own summary, never the classifier's.
    const tested = detail.curated ?? (detail.klass.kind === 'curated' ? detail.recipe : null);
    return (
      <aside
        className={`add__detail${panelPinned ? ' add__detail--pinned' : ''}`}
        key={detail.identifier}
        ref={detailRef}
        aria-label="Selected game"
        data-testid={`add-detail-${detail.identifier}`}
      >
        <ItemCover
          className="add__detail-cover"
          identifier={detail.identifier}
          title={detail.title}
          testId={`add-detail-cover-${detail.identifier}`}
        />
        <h2 className="add__detail-title" ref={detailTitleRef} tabIndex={-1} data-testid="add-detail-title">{detail.title}</h2>
        <p className="add__detail-meta">{metaLine(publisher, detail.creator, detail.year, runsOnLine(detail))}</p>
        {description === '' ? null : (
          <p className="add__detail-about">
            {description}{' '}
            {description.length >= 260 && !descriptionOpen ? (
              <button type="button" className="add__link add__more" onClick={() => setDescriptionOpen(true)}>
                More
              </button>
            ) : null}
          </p>
        )}
        <dl className="add__facts">
          <dt>Publisher</dt>
          <dd>{publisher ?? detail.creator ?? 'Not recorded'}</dd>
          <dt>Year</dt>
          <dd>{detail.year ?? 'Not recorded'}</dd>
          <dt>Runs on</dt>
          <dd>{runsOnLine(detail)}</dd>
          <dt>Download</dt>
          <dd>{downloadLine(detail.meta)}</dd>
          <dt>Archive item</dt>
          <dd>
            <a className="add__link" href={`https://archive.org/details/${detail.identifier}`} target="_blank" rel="noopener noreferrer">
              {detail.identifier} ↗
            </a>
          </dd>
        </dl>
        {detail.klass.kind === 'curated' && tested !== null ? (
          shortlistGroup(tested) === 'tested' ? (
            <p className="add__status add__status--blue" data-testid="add-detail-verdict">{`✓ Tested here: ${soften(tested.compat.summary)}`}</p>
          ) : (
            // Below C5 the card says "Worth a try"; the detail must not promise more than the card.
            <p className="add__status add__status--sand" data-testid="add-detail-verdict">{`Worth a try: ${soften(tested.compat.summary)}`}</p>
          )
        ) : DEAD_ENDS.includes(detail.klass.kind) ? (
          <p className="add__status add__status--sand" data-testid="add-not-ready">
            {deadEndLine(detail.klass)}
          </p>
        ) : (
          <p className="add__status add__status--blue" data-testid={`add-class-${detail.identifier}`}>
            {detail.klass.label}
          </p>
        )}
        {/* Every verdict says how it was reached — docs/adr/0031-try-any-item.md. */}
        <ul className="add__why" data-testid="add-why">
          {detail.klass.evidence.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {/* Dead ends get their sentence too — it is the one that names the missing runtime. */}
        {detail.klass.kind !== 'curated' && detail.klass.kind !== 'restricted' ? (
          <p className="add__promise" data-testid="add-promise">
            {detail.klass.promise}
          </p>
        ) : null}
        {installable && detail.curated === null ? (
          <p className="add__hint" data-testid="add-hint-route">
            Ready to install (Archive runs it in DOSBox)
          </p>
        ) : null}
        <div className="add__detail-actions">
          {installable ? (
            <button
              type="button"
              className="add__cta"
              data-testid={`add-install-${detail.identifier}`}
              disabled={installingId !== null}
              onClick={() => void install(detail.recipe as Recipe)}
            >
              {installingId === (detail.recipe as Recipe).id ? 'Starting…' : `Install · ${sizeText}`}
            </button>
          ) : null}
          <button
            type="button"
            className="add__ghost"
            aria-expanded={showFiles}
            onClick={() => setShowFiles((open) => !open)}
          >
            {showFiles ? 'Hide files' : 'Show files'}
          </button>
        </div>
        {showFiles ? (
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
        ) : null}
        {detail.klass.templates.length > 0 && !DEAD_ENDS.includes(detail.klass.kind) ? (
          <TryItPanel
            identifier={detail.identifier}
            meta={detail.meta}
            klass={detail.klass}
            peek={detail.peek}
            title={detail.title}
            year={detail.year === undefined ? null : Number.isNaN(Number(detail.year)) ? null : Number(detail.year)}
            busy={installingId !== null}
            onInstall={(recipe) => void install(recipe)}
          />
        ) : null}
        {installable ? <p className="add__shelf-note">{SHELF_NOTE}</p> : null}
      </aside>
    );
  };

  const renderSearch = (): ReactNode => (
    <>
      <div className="add__search">
        <label className="add__label" htmlFor="add-search-input">
          Search Archive.org, or paste a link to a game
        </label>
        <div className="add__search-row">
          <input
            id="add-search-input"
            type="text"
            className="add__input"
            data-testid="add-search-input"
            placeholder="magic school bus"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void runSearch(query);
            }}
          />
          <button
            type="button"
            className="add__cta"
            data-testid="add-search-submit"
            disabled={searching || query.trim() === ''}
            onClick={() => void runSearch(query)}
          >
            {searching ? 'Searching…' : 'Search'}
          </button>
        </div>
        <p className="add__hint">{LINK_HINT}</p>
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
      <div className="add__split">
        {hits !== null && hits.length > 0 ? (
          <div className="add__results-col" ref={resultsRef}>
            <p className="add__found" data-testid="add-search-results-count">
              {hits.length} {hits.length === 1 ? 'game' : 'games'} found · software only
            </p>
            <ul className="add__results" data-testid="add-search-results">
              {hits.map((hit) => (
                <li key={hit.identifier}>
                  <button
                    type="button"
                    className={`add__result${selected === hit.identifier ? ' add__result--selected' : ''}`}
                    data-testid={`add-search-result-${hit.identifier}`}
                    onClick={() => void openDetail(hit)}
                  >
                    <span className="add__result-cover">
                      <ItemCover
                        className="add__result-img"
                        identifier={hit.identifier}
                        title={hit.title}
                        testId={`add-result-cover-${hit.identifier}`}
                      />
                    </span>
                    <span className="add__result-body">
                      <span className="add__result-title">{hit.title}</span>
                      <span className="add__result-meta">
                        {metaLine(hit.year, hit.creator ?? hit.publisher, hitPlatform(hit))}
                      </span>
                      <span className="add__result-chips">
                        <span className={hitBadge(hit).className}>{hitBadge(hit).label}</span>
                        {hit.itemSize > 0 ? <span className="add__chip-size">{formatSize(hit.itemSize)}</span> : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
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
                else if (selected !== null) void openItem(selected);
              }}
            >
              Retry
            </button>
          </p>
        ) : null}
        {detail !== null ? renderDetail(detail) : null}
      </div>
    </>
  );

  // ---------- from this computer (screen 05) ----------

  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [localName, setLocalName] = useState('');
  const [localStart, setLocalStart] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | File[] | null): void => {
    const picked = Array.from(list ?? []);
    if (picked.length > 0) setLocalFiles(picked);
  };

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
    <div className="add__local">
      <div
        className={`add__drop${dragging ? ' add__drop--over' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles(event.dataTransfer.files);
        }}
      >
        <svg
          className="add__drop-icon"
          width="40"
          height="40"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 16V4M7 9l5-5 5 5" />
          <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
        </svg>
        <p className="add__drop-title">Drop a game file here</p>
        <p className="add__hint">zip, iso, cue + bin or img · it stays on this computer</p>
        <input
          ref={fileInput}
          id="add-local-file"
          type="file"
          className="add__file-input"
          accept=".zip,.iso,.cue,.bin,.img"
          multiple
          data-testid="add-local-file"
          onChange={(event) => addFiles(event.target.files)}
        />
        <button type="button" className="add__ghost" onClick={() => fileInput.current?.click()}>
          Choose file…
        </button>
        {localFiles.length > 0 ? (
          <p className="add__hint" data-testid="add-local-files">
            {localFiles.map((file) => `${file.name} (${formatSize(file.size)})`).join(', ')}
          </p>
        ) : null}
      </div>
      <div className="add__field">
        <label className="add__label" htmlFor="add-local-name">
          Name on the kids&apos; shelf
        </label>
        <input
          id="add-local-name"
          type="text"
          className="add__input"
          data-testid="add-local-name"
          value={localName}
          onChange={(event) => setLocalName(event.target.value)}
          placeholder="Math Blaster"
        />
      </div>
      <div className="add__field">
        <label className="add__label" htmlFor="add-local-start">
          Program to start <span className="add__label-quiet">(DOS)</span>
        </label>
        <input
          id="add-local-start"
          type="text"
          className="add__input add__input--mono"
          data-testid="add-local-start"
          value={localStart}
          onChange={(event) => setLocalStart(event.target.value)}
          placeholder="GAME.EXE"
        />
        <span className="add__hint">
          What DOSBox runs after it opens the file as drive C:. Leave it empty to land at the C:\&gt; prompt.
        </span>
      </div>
      <p className="add__note">Games added by hand haven&apos;t been tested here. If one doesn&apos;t start, Diagnostics shows why.</p>
      {installError !== null ? <p className="admin__error">{installError}</p> : null}
      <button
        type="button"
        className="add__cta"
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
    <section className="admin__section add" data-testid="admin-add">
      <h1 className="admin__h1">Add games</h1>
      <p className="admin__lede">Games we&apos;ve tested here, anything on Archive.org, or a file from this computer.</p>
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
