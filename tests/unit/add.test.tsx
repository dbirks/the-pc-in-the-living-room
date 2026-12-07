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
import AddGames from '../../src/admin/AddGames';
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
vi.mock('../../src/lib/archive', () => archive);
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
    expect(await screen.findByText('No recommended games yet.')).toBeTruthy();
  });

  it('renders a card per recipe with badge, size and an Install that navigates', async () => {
    mockRecipes.push(curatedRecipe());
    mockRecipes.push(curatedRecipe({ id: 'dk', title: 'DK: Great Race', compat: { level: 'C2', saves: 'unknown', summary: 'Boot only' } }));
    renderAt('/admin/add');
    const card = await screen.findByTestId('add-recommended-msb3');
    expect(card.textContent).toMatch(/Tested: plays \+ saves/);
    expect(card.textContent).toMatch(/1994 · DOS/);
    expect(card.textContent).toMatch(/600 MB/);
    expect((await screen.findByTestId('add-recommended-dk')).textContent).toMatch(/Not tested yet/);
    fireEvent.click(screen.getByTestId('add-recommended-install-msb3'));
    await waitFor(() => expect(installer.startInstall).toHaveBeenCalledTimes(1));
    expect(installer.startInstall.mock.calls[0]?.[0]).toMatchObject({ id: 'msb3' });
    await waitFor(() => expect(screen.getByTestId('admin-install')).toBeTruthy());
  });

  it('loads one card cover at a time through the relay, and falls back when it cannot load', async () => {
    mockRecipes.push(curatedRecipe({ id: 'a', title: 'Alpha Game' }));
    mockRecipes.push(curatedRecipe({ id: 'b', title: 'Beta Game' }));
    mockRecipes.push(curatedRecipe({ id: 'nofrom', title: 'No Cover Recipe', coverFrom: undefined }));
    renderAt('/admin/add');

    // The relay gives this client two streams and an install may hold one, so only the
    // first card asks for its tile; the others wait their turn (letter meanwhile).
    await waitFor(() =>
      expect((screen.getByTestId('add-recommended-cover-a') as HTMLElement).tagName).toBe('IMG'),
    );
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

describe('AddGames / Search Archive.org', () => {
  it('searches and lists results', async () => {
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'busytown' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    const row = await screen.findByTestId('add-search-result-msdos_Richard_Scarrys_Busytown_1993');
    expect(archive.searchArchive.mock.calls[0]?.[0]).toContain('busytown');
    expect(row.textContent).toMatch(/1993/);
    expect(row.textContent).toMatch(/software/);
  });

  it('opens a detail panel that offers Install for emulated items', async () => {
    renderAt('/admin/add');
    await switchToTab('search');
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'busytown' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    fireEvent.click(await screen.findByTestId('add-search-result-msdos_Richard_Scarrys_Busytown_1993'));
    const detail = await screen.findByTestId('add-detail-msdos_Richard_Scarrys_Busytown_1993');
    expect(detail.textContent).toMatch(/An adventure in Busytown/); // HTML stripped
    expect(detail.textContent).toMatch(/Richard_Scarrys_Busytown_1993\.zip/);
    expect(detail.textContent).toMatch(/Ready to install \(Archive runs it in DOSBox\)/);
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
    expect((await screen.findByTestId('add-not-ready')).textContent).toMatch(
      /can't be installed automatically yet/,
    );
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
    // Row 28: the little checkbox is a button now — same test id, same code path,
    // and it says "on the kids' shelf" once it has been pressed.
    const approve = screen.getByTestId('install-approved');
    expect(approve.getAttribute('aria-checked')).toBe('false');
    expect(approve.textContent).toBe('Show to kids');
    fireEvent.click(approve);
    await waitFor(async () => expect((await db.games.get('busy'))?.approved).toBe(true));
    // The db write lands before React re-renders from the live query: wait for the screen too.
    await waitFor(() => expect(screen.getByTestId('install-approved').getAttribute('aria-checked')).toBe('true'));
    const on = screen.getByTestId('install-approved');
    expect(on.textContent).toContain('the kids');
    // …and the small Hide button takes it back off the shelf through the same path.
    fireEvent.click(screen.getByTestId('install-approved-hide'));
    await waitFor(async () => expect((await db.games.get('busy'))?.approved).toBe(false));
    fireEvent.click(screen.getByTestId('test-play-link'));
    await waitFor(() => expect(screen.getByTestId('stub-play')).toBeTruthy());
  });
});
