/**
 * AddGames + InstallProgress. Installer pipeline functions, archive.ts and the curated
 * recipes are mocked (the real installer/archive workers are mid-edit elsewhere); the
 * install row's `unverified` flag is read through the real helper. The database is
 * fake-indexeddb, so liveQuery works exactly as in the browser.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { Recipe } from '../../src/catalog/types';
import type { ArchiveItemMetadata, ArchiveSearchHit } from '../../src/lib/archive';
import type { GameRecord, InstallFileRecord, InstallRecord } from '../../src/lib/types';
import { clearAllTables, db } from '../../src/lib/db';
import AddGames, { publisherFromEdition } from '../../src/admin/AddGames';
import InstallProgress from '../../src/admin/InstallProgress';

const mockRecipes = vi.hoisted(() => [] as unknown[]);
const archive = vi.hoisted(() => ({
  searchArchive: vi.fn(),
  getItemMetadata: vi.fn(),
  // Pure query builder: same rule as the real one, so the call assertion stays meaningful.
  parentSearchQuery: vi.fn((input: string, broad = false) =>
    broad ? `(${input}) AND mediatype:(software)` : `title:(${input}) AND mediatype:(software)`,
  ),
  // The Recommended card asks for the tile URL; mirror the real shape so the
  // assertion is about the card using it, not about archive.ts.
  thumbnailRelayUrl: vi.fn((identifier: string) => `/api/archive/download/${identifier}/__ia_thumb.jpg`),
}));
const installer = vi.hoisted(() => ({
  startInstall: vi.fn(),
  pauseInstall: vi.fn(),
  resumeInstall: vi.fn(),
  cancelInstall: vi.fn(),
}));

vi.mock('../../src/catalog/recipes', () => ({
  recipes: mockRecipes,
  getRecipe: (id: string) => (mockRecipes as Recipe[]).find((r) => r.id === id),
}));
// The network functions are fakes; the pure helpers (parseArchiveLink and friends) are
// the real ones, because the Search tab calls them and the link-paste path is what they are.
vi.mock('../../src/lib/archive', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/archive')>('../../src/lib/archive');
  return { ...actual, ...archive };
});
// The install row's `unverified` flags are read through the real helper; only the
// pipeline functions are fakes here (installer.ts is exercised by its own tests).
vi.mock('../../src/lib/installer', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/installer')>('../../src/lib/installer');
  return { ...actual, ...installer };
});

function curatedRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: 'msb3',
    title: 'The Magic School Bus Explores the Solar System',
    edition: 'Broderbund 1994, DOS CD-ROM',
    year: 1994,
    platform: 'DOS',
    runtime: 'jsdos',
    sources: [{ identifier: 'MSB3', name: 'msb3.zip', size: 600 * 1024 * 1024, role: 'game' }],
    build: { mounts: [{ drive: 'C', source: 'msb3.zip' }], start: 'PLAY.EXE' },
    coverFrom: 'MSB3',
    compat: { level: 'C5', saves: 'native-fs', summary: 'Plays; saving verified' },
    ...overrides,
  };
}

const BUSY_META: ArchiveItemMetadata = {
  identifier: 'msdos_Richard_Scarrys_Busytown_1993',
  files: [
    { name: 'Richard_Scarrys_Busytown_1993.zip', size: 1_500_000, md5: 'a', sha1: 'b' },
    { name: '__ia_thumb.jpg', size: 40_000 },
  ],
  metadata: {
    title: "Richard Scarry's Busytown (1993)",
    description: '<p>An adventure in <b>Busytown</b>.</p>',
    emulator: 'dosbox',
    emulator_ext: 'zip',
    emulator_start: 'Busytown/IAFIX.BAT',
  },
  empty: false,
  accessRestricted: false,
};

const HIT: ArchiveSearchHit = {
  identifier: 'msdos_Richard_Scarrys_Busytown_1993',
  title: "Richard Scarry's Busytown",
  year: '1993',
  mediatype: 'software',
  downloads: 5_000,
  creator: 'Novotrade',
  publisher: 'Paramount Interactive',
  itemSize: 371_500_000,
  emulator: 'dosbox',
};

function game(overrides: Partial<GameRecord> & { id: string }): GameRecord {
  return {
    recipeId: overrides.id,
    title: overrides.id,
    runtime: 'jsdos',
    status: 'ready',
    approved: false,
    sizeBytes: 5 * 1024 * 1024,
    installedAt: 1_000,
    launch: {},
    ...overrides,
  };
}

function install(overrides: Partial<InstallRecord> & { gameId: string }): InstallRecord {
  return { state: 'downloading', files: [], updatedAt: Date.now(), ...overrides };
}

/**
 * A completed file row the way src/lib/installer.ts writes it for a source with no
 * published checksum: our own sha1 plus the `unverified` flag (NotedInstallFileRecord).
 */
function flagged(name: string): InstallFileRecord {
  return {
    name,
    url: `/api/archive/download/x/${name}`,
    size: 100,
    bytesDone: 100,
    done: true,
    sha1: '0'.repeat(40),
    unverified: true,
  } as InstallFileRecord;
}

/** Routes that mirror src/routes.tsx, with stubs to catch navigation. */
function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/add" element={<AddGames />} />
        <Route path="/admin/install/:gameId" element={<InstallProgress />} />
        <Route path="/admin/library" element={<div data-testid="stub-library" />} />
        <Route path="/play/:gameId" element={<div data-testid="stub-play" />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function switchToTab(tab: 'recommended' | 'search' | 'local'): Promise<void> {
  fireEvent.click(await screen.findByTestId(`add-tab-${tab}`));
}

beforeEach(async () => {
  cleanup();
  vi.clearAllMocks();
  mockRecipes.length = 0;
  await clearAllTables();
  installer.startInstall.mockImplementation(async (recipe: Recipe) => recipe.id);
  installer.pauseInstall.mockResolvedValue(undefined);
  installer.resumeInstall.mockResolvedValue(undefined);
  installer.cancelInstall.mockResolvedValue(undefined);
  archive.searchArchive.mockResolvedValue([HIT]);
  archive.getItemMetadata.mockResolvedValue(BUSY_META);
});

describe('AddGames / Recommended', () => {
  it('shows the three tabs and an honest empty state', async () => {
    renderAt('/admin/add');
    for (const tab of ['recommended', 'search', 'local'] as const) {
      expect(screen.getByTestId(`add-tab-${tab}`)).toBeTruthy();
    }
    // Screen 04 renames the curated tab; the test ids stay `add-tab-recommended`.
    expect(screen.getByTestId('add-tab-recommended').textContent).toBe('Shortlist');
    expect(screen.getByTestId('add-tab-search').textContent).toBe('Archive.org');
    expect(await screen.findByText('No games on the shortlist yet.')).toBeTruthy();
  });

  it('puts C5+ recipes under “Tested here” and everything else under “Worth a try”', async () => {
    mockRecipes.push(curatedRecipe());
    mockRecipes.push(
      curatedRecipe({ id: 'dk', title: 'DK: Great Race', compat: { level: 'C2', saves: 'unknown', summary: 'Boot only' } }),
    );
    // A pipeline check is not a game: it belongs to Diagnostics, never to the shortlist.
    mockRecipes.push(curatedRecipe({ id: 'dos-counter', title: 'Counter Test', testOnly: true }));
    renderAt('/admin/add');
    const tested = await screen.findByTestId('add-shortlist-tested');
    const tryIt = screen.getByTestId('add-shortlist-try');
    expect(tested.textContent).toMatch(/^Tested herePlays, and saving was checked here\./);
    expect(tryIt.textContent).toMatch(/^Worth a tryStarts here, but less tested\. It might need a grown-up\./);
    expect(tested.querySelector('[data-testid="add-recommended-msb3"]')).not.toBeNull();
    expect(tryIt.querySelector('[data-testid="add-recommended-dk"]')).not.toBeNull();
    expect(screen.queryByTestId('add-recommended-dos-counter')).toBeNull();
  });

  it('renders a card per recipe with badge, size and an Install that navigates', async () => {
    mockRecipes.push(curatedRecipe());
    mockRecipes.push(curatedRecipe({ id: 'dk', title: 'DK: Great Race', compat: { level: 'C2', saves: 'unknown', summary: 'Boot only' } }));
    renderAt('/admin/add');
    const card = await screen.findByTestId('add-recommended-msb3');
    expect(card.textContent).toMatch(/✓ Tested: plays \+ saves/);
    expect(card.textContent).toMatch(/1994 · DOS/);
    expect(card.textContent).toMatch(/Install · 600 MB/);
    // C2 is not “tested”: the amber badge carries the group, the summary carries the truth.
    expect((await screen.findByTestId('add-recommended-dk')).textContent).toMatch(/Worth a try/);
    fireEvent.click(screen.getByTestId('add-recommended-install-msb3'));
    await waitFor(() => expect(installer.startInstall).toHaveBeenCalledTimes(1));
    expect(installer.startInstall.mock.calls[0]?.[0]).toMatchObject({ id: 'msb3' });
    await waitFor(() => expect(screen.getByTestId('admin-install')).toBeTruthy());
  });

  it('loads at most four card covers at a time through the relay, and falls back when it cannot load', async () => {
    mockRecipes.push(curatedRecipe({ id: 'a', title: 'Alpha Game' }));
    for (const id of ['c', 'd', 'e']) mockRecipes.push(curatedRecipe({ id, title: `Game ${id}` }));
    mockRecipes.push(curatedRecipe({ id: 'b', title: 'Beta Game' }));
    mockRecipes.push(curatedRecipe({ id: 'nofrom', title: 'No Cover Recipe', coverFrom: undefined }));
    renderAt('/admin/add');

    // Four covers load at once; the fifth waits its turn (letter meanwhile).
    await waitFor(() =>
      expect((screen.getByTestId('add-recommended-cover-a') as HTMLElement).tagName).toBe('IMG'),
    );
    for (const id of ['c', 'd', 'e']) {
      await waitFor(() => expect((screen.getByTestId(`add-recommended-cover-${id}`) as HTMLElement).tagName).toBe('IMG'));
    }
    const first = screen.getByTestId('add-recommended-cover-a') as HTMLImageElement;
    expect(first.tagName).toBe('IMG');
    expect(first.getAttribute('src')).toBe('/api/archive/download/MSB3/__ia_thumb.jpg');
    expect(archive.thumbnailRelayUrl).toHaveBeenCalledWith('MSB3');
    expect(screen.getByTestId('add-recommended-cover-b').tagName).toBe('SPAN');
    // A recipe that names no item (our own fixture, a ScummVM demo) is always a letter.
    expect(screen.getByTestId('add-recommended-cover-nofrom').tagName).toBe('SPAN');

    // A refused or missing tile (offline box, withdrawn item) leaves the letter, not a
    // broken image — and the slot moves on to the next card.
    fireEvent.error(first);
    await waitFor(() =>
      expect((screen.getByTestId('add-recommended-cover-a') as HTMLElement).tagName).toBe('SPAN'),
    );
    await waitFor(() =>
      expect((screen.getByTestId('add-recommended-cover-b') as HTMLElement).tagName).toBe('IMG'),
    );
    expect(screen.getByTestId('add-recommended-cover-a').textContent).toBe('A');
    expect(screen.queryByTestId('add-recommended-msb3')).toBeNull(); // ids follow the recipe
  });

  it('shows Installed / Installing… instead of a button when a row exists', async () => {
    mockRecipes.push(curatedRecipe({ id: 'busy' }));
    await db.games.add(game({ id: 'busy', status: 'installing' }));
    renderAt('/admin/add');
    expect((await screen.findByTestId('add-recommended-busy')).textContent).toMatch(/Installing…/);
    expect(screen.queryByTestId('add-recommended-install-busy')).toBeNull();
    await db.games.update('busy', { status: 'ready' });
    await waitFor(() => expect(screen.getByTestId('add-recommended-busy').textContent).toMatch(/Installed/));
  });
});

describe('publisherFromEdition (the shortlist card’s “Publisher · year · platform” line)', () => {
  /** The real edition lines in src/catalog/recipes.ts, so this fails if one is rewritten. */
  const editions: Array<[string, string, number, string | null]> = [
    ['putt', 'Putt-Putt Goes to the Moon (DOS, Humongous Entertainment 1993, Archive.org PUTTMOON-DOS)', 1993, 'Humongous Entertainment'],
    ['busy', "Richard Scarry's Busytown v1.3 (Novotrade / Paramount Interactive 1993, DOS CD-ROM) — Archive.org msdos_Richard_Scarrys_Busytown_1993", 1993, 'Novotrade / Paramount Interactive'],
    ['solar', 'The Magic School Bus Explores the Solar System (Scholastic / Microsoft Mean Street, 1994) — Windows 3.1 CD-ROM via Archive.org MSBSOLAR (data ISO)', 1994, 'Scholastic / Microsoft Mean Street'],
    ['ocean', 'The Magic School Bus Explores the Ocean (Scholastic / Music Pen, 1995) — Windows 3.1 CD-ROM, data track via Archive.org TheMagicSchoolBusExploresTheOcean (v1.01)', 1995, 'Scholastic / Music Pen'],
    ['dk', 'The Ultimate Human Body v1.0 (Dorling Kindersley Multimedia, 1994), Windows 3.1 edition, via Archive.org DKMMTUHB', 1994, 'Dorling Kindersley Multimedia'],
    ['mb46', 'Math Blaster Ages 4-6 (Mindscape 1996, Windows 3.1 CD-ROM) — retail disc via Archive.org math-blaster-ages-4-6', 1996, 'Mindscape'],
    // The 2001 sits outside the parentheses, so nothing is claimed rather than guessed.
    ['mb69', 'Math Blaster Ages 6-9 — the 2001 Davidson re-master of Mega Math Blaster (1996), Windows 3.1 edition, via Archive.org Math_Blaster_Age6-9_-_Windows95_Eng', 2001, null],
    ['local', 'From this computer (game.zip)', 1993, null],
  ];
  for (const [id, edition, year, want] of editions) {
    it(`${id} → ${want ?? 'no publisher'}`, () => {
      expect(publisherFromEdition(curatedRecipe({ id, edition, year }))).toBe(want);
    });
  }
});

describe('AddGames / Search Archive.org', () => {
  it('searches and lists results with a badge and a size chip', async () => {
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'busytown' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    const row = await screen.findByTestId('add-search-result-msdos_Richard_Scarrys_Busytown_1993');
    expect(archive.searchArchive.mock.calls[0]?.[0]).toContain('busytown');
    // Screen 02: “year · creator · platform”, not the raw mediatype.
    expect(row.textContent).toMatch(/1993 · Novotrade · DOS/);
    // 2026-12-10 report: the row may not promise what the detail panel refuses, so the bare
    // dosbox hint reads “Might install”. See tests/unit/add-badge.test.tsx.
    expect(row.textContent).toMatch(/Might install/);
    expect(row.textContent).toMatch(/354 MB/);
    expect(screen.getByTestId('add-search-results-count').textContent).toBe('1 game found · software only');
  });

  it('opens a pasted link straight away, with no search at all', async () => {
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), {
      target: { value: 'https://archive.org/details/msdos_Richard_Scarrys_Busytown_1993' },
    });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    const detail = await screen.findByTestId('add-detail-msdos_Richard_Scarrys_Busytown_1993');
    expect(detail.textContent).toMatch(/Richard Scarry's Busytown/);
    expect(archive.searchArchive).not.toHaveBeenCalled();
    expect(archive.getItemMetadata).toHaveBeenCalledWith('msdos_Richard_Scarrys_Busytown_1993');
    // No results list, and nothing about “found”. The line under the box is a promise kept.
    expect(screen.queryByTestId('add-search-results')).toBeNull();
    expect(screen.queryByTestId('add-search-results-count')).toBeNull();
  });

  it('opens a detail panel that offers Install for emulated items', async () => {
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'busytown' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    fireEvent.click(await screen.findByTestId('add-search-result-msdos_Richard_Scarrys_Busytown_1993'));
    const detail = await screen.findByTestId('add-detail-msdos_Richard_Scarrys_Busytown_1993');
    expect(detail.textContent).toMatch(/An adventure in Busytown/); // HTML stripped
    expect(detail.textContent).toMatch(/Ready to install \(Archive runs it in DOSBox\)/);
    // Screen 02: the facts are on the card, the file list sits behind “Show files”.
    expect(detail.textContent).toMatch(/Download/);
    expect(detail.textContent).toMatch(/1\.5 MB · 2 files/);
    // The file *table* still sits behind "Show files"; the Try-it dropdown naming the same
    // file is new and deliberate (docs/adr/0031-try-any-item.md: the parent picks the file).
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show files' }));
    expect(detail.textContent).toMatch(/Richard_Scarrys_Busytown_1993\.zip/);
    expect(detail.textContent).toMatch(/It goes on the kids' shelf as soon as it's installed\./);
    expect(screen.getByTestId('add-install-msdos_Richard_Scarrys_Busytown_1993').textContent).toMatch(
      /^Install · 1\.4 MB$/,
    );
    fireEvent.click(screen.getByTestId('add-install-msdos_Richard_Scarrys_Busytown_1993'));
    await waitFor(() => expect(installer.startInstall).toHaveBeenCalledTimes(1));
    expect(installer.startInstall.mock.calls[0]?.[0]).toMatchObject({ id: 'ia-msdos-richard-scarrys-busytown-1993' });
    await waitFor(() => expect(screen.getByTestId('admin-install')).toBeTruthy());
  });

  it('explains items without emulation hints', async () => {
    archive.getItemMetadata.mockResolvedValue({ ...BUSY_META, metadata: { title: 'Whatever' } });
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'whatever' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    fireEvent.click(await screen.findByTestId('add-search-result-msdos_Richard_Scarrys_Busytown_1993'));
    // An item with no hints is no longer a dead end: it says what it knows and offers a DOS
    // try (docs/adr/0031-try-any-item.md). The reason line is the promise of this screen.
    expect(screen.queryByTestId('add-not-ready')).toBeNull();
    const detail = await screen.findByTestId('add-detail-msdos_Richard_Scarrys_Busytown_1993');
    expect(detail.textContent).toMatch(/no hint/);
    expect(detail.textContent).toMatch(/DOS — try it/);
    expect((screen.getByTestId('add-tryit-install-msdos_Richard_Scarrys_Busytown_1993') as HTMLButtonElement).disabled).toBe(true);
  });

  it('reports an unreachable Archive.org with a Retry', async () => {
    archive.searchArchive.mockRejectedValueOnce(new Error('offline'));
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'busytown' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    const error = await screen.findByTestId('add-search-error');
    expect(error.textContent).toMatch(/Couldn't reach Archive\.org/);
    expect(error.textContent).toMatch(/Retry/);
  });
});

describe('AddGames / From this computer', () => {
  it('accepts game images and passes the File to the installer', async () => {
    renderAt('/admin/add');
    await switchToTab('local');
    const input = (await screen.findByTestId('add-local-file')) as HTMLInputElement;
    expect(input.accept).toBe('.zip,.iso,.cue,.bin,.img');
    expect(screen.getByTestId('add-local-install').getAttribute('disabled')).not.toBeNull();
    const file = new File(['abc'], 'game.zip', { type: 'application/zip' });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(screen.getByTestId('add-local-name'), { target: { value: 'Math Blaster' } });
    fireEvent.change(screen.getByTestId('add-local-start'), { target: { value: 'GAME.EXE' } });
    fireEvent.click(screen.getByTestId('add-local-install'));
    await waitFor(() => expect(installer.startInstall).toHaveBeenCalledTimes(1));
    const [recipe, opts] = installer.startInstall.mock.calls[0] as [Recipe, { localFiles?: Map<string, File> }];
    expect(recipe).toMatchObject({ id: 'local-math-blaster', platform: 'DOS', runtime: 'jsdos' });
    expect(recipe.build).toEqual({ mounts: [{ drive: 'C', source: 'game.zip' }], start: 'GAME.EXE' });
    expect(opts.localFiles?.get('game.zip')).toBe(file);
    await waitFor(() => expect(screen.getByTestId('admin-install')).toBeTruthy());
  });
});

describe('InstallProgress', () => {
  it('renders a downloading install with files, steps and Pause', async () => {
    await db.games.add(game({ id: 'busy', title: "Richard Scarry's Busytown", status: 'installing' }));
    await db.installs.add(
      install({
        gameId: 'busy',
        state: 'downloading',
        files: [
          { name: 'Richard_Scarrys_Busytown_1993.zip', url: '/api/archive/download/x/y.zip', size: 10_000_000, bytesDone: 2_500_000, done: false },
          { name: '__ia_thumb.jpg', url: '/api/archive/download/x/t.jpg', size: 40_000, bytesDone: 0, done: false },
        ],
      }),
    );
    renderAt('/admin/install/busy');
    await waitFor(() => expect(screen.getByTestId('install-state').textContent).toBe('downloading'));
    expect(screen.getByTestId('admin-install').textContent).toMatch(/Busytown/);
    expect(screen.getByTestId('install-files').textContent).toMatch(/2\.4 MB \/ 9\.5 MB/);
    expect(screen.getByTestId('install-files').textContent).toMatch(/__ia_thumb\.jpg/);
    expect(screen.getByTestId('install-steps').textContent).toMatch(/Download/);
    fireEvent.click(screen.getByTestId('install-pause'));
    await waitFor(() => expect(installer.pauseInstall).toHaveBeenCalledWith('busy'));
    // Nothing was flagged on this row, so the screen says nothing about checksums.
    expect(screen.queryByTestId('install-unverified')).toBeNull();
  });

  it('says how many files had no published checksum (SEC-INST-HASH)', async () => {
    await db.games.add(game({ id: 'busy', status: 'ready' }));
    await db.installs.add(
      install({
        gameId: 'busy',
        state: 'done',
        files: [
          flagged('local-game.zip'),
          flagged('another.zip'),
          { name: 'published.zip', url: '/api/archive/download/x/published.zip', size: 100, bytesDone: 100, done: true },
        ],
      }),
    );
    renderAt('/admin/install/busy');
    const line = await screen.findByTestId('install-unverified');
    expect(line.textContent).toBe('2 file(s) had no published checksum — downloaded size was checked');
  });

  it('flags an unverified file even after a Pause, where there is no Done card', async () => {
    await db.games.add(game({ id: 'busy', status: 'installing' }));
    await db.installs.add(
      install({
        gameId: 'busy',
        state: 'paused',
        files: [flagged('half.zip'), { name: 'b.zip', url: '/api/archive/download/x/b.zip', size: 10, bytesDone: 0, done: false }],
      }),
    );
    renderAt('/admin/install/busy');
    await waitFor(() => expect(screen.getByTestId('install-state').textContent).toBe('paused'));
    expect(screen.getByTestId('install-unverified').textContent).toMatch(
      /1 file\(s\) had no published checksum/,
    );
  });

  it('cancels after a confirmation and returns to Add games', async () => {
    await db.games.add(game({ id: 'busy', status: 'installing' }));
    await db.installs.add(install({ gameId: 'busy' }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderAt('/admin/install/busy');
    fireEvent.click(await screen.findByTestId('install-cancel'));
    await waitFor(() => expect(installer.cancelInstall).toHaveBeenCalledWith('busy'));
    await waitFor(() => expect(screen.getByTestId('admin-add')).toBeTruthy());
    confirm.mockRestore();
  });

  it('shows Try again on an error state', async () => {
    await db.games.add(game({ id: 'busy', status: 'broken' }));
    await db.installs.add(install({ gameId: 'busy', state: 'error', error: 'sha1 mismatch' }));
    renderAt('/admin/install/busy');
    await waitFor(() => expect(screen.getByTestId('install-error').textContent).toMatch(/sha1 mismatch/));
    fireEvent.click(screen.getByTestId('install-resume'));
    await waitFor(() => expect(installer.resumeInstall).toHaveBeenCalledWith('busy'));
  });

  it('celebrates done, toggles approval through the db, and links out', async () => {
    await db.games.add(game({ id: 'busy', status: 'ready' }));
    await db.installs.add(
      install({
        gameId: 'busy',
        state: 'done',
        files: [{ name: 'g.zip', url: '/x', size: 100, bytesDone: 100, done: true }],
      }),
    );
    renderAt('/admin/install/busy');
    expect(await screen.findByTestId('install-done')).toBeTruthy();
    expect(screen.getByTestId('admin-install').textContent).toMatch(/Ready!/);
    // Note 8/9: the shelf switch keeps the same test id and the same code path, but
    // its label now says what pressing it does, and it is a role=switch (e2e helpers
    // read it with isChecked()). This row was seeded unapproved, so the card says so.
    const approve = screen.getByTestId('install-approved');
    expect(approve.getAttribute('aria-checked')).toBe('false');
    expect(approve.textContent).toBe('Put it on the kids’ shelf');
    expect(screen.getByTestId('install-shelf-line').textContent).toBe('busy is not on the kids’ shelf.');
    fireEvent.click(approve);
    await waitFor(async () => expect((await db.games.get('busy'))?.approved).toBe(true));
    // The db write lands before React re-renders from the live query: wait for the screen too.
    await waitFor(() => expect(screen.getByTestId('install-approved').getAttribute('aria-checked')).toBe('true'));
    expect(screen.getByTestId('install-approved').textContent).toBe('Take it off the shelf');
    expect(screen.getByTestId('install-shelf-line').textContent).toBe('busy is on the kids’ shelf.');
    // …and pressing the same switch again takes it back off the shelf.
    fireEvent.click(screen.getByTestId('install-approved'));
    await waitFor(async () => expect((await db.games.get('busy'))?.approved).toBe(false));
    fireEvent.click(screen.getByTestId('test-play-link'));
    await waitFor(() => expect(screen.getByTestId('stub-play')).toBeTruthy());
  });
});
