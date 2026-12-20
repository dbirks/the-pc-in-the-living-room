/**
 * The two halves of the 2026-12-10 parent report that are testable in jsdom:
 *  - `hitBadge()` must never promise what the detail panel then refuses, and must say
 *    "Can't download" for a hit the search index already marks access-restricted;
 *  - `searchArchive()` must actually ask Archive for `access-restricted-item`, and map the
 *    string "true" / the boolean true / the absent field to true / true / unknown;
 *  - clicking a row must leave the keyboard on the panel's own heading.
 * The installer and the curated recipes are mocked the way add.test.tsx mocks them, so nothing
 * here depends on the other worker's in-flight edits to the install pipeline.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { Recipe } from '../../src/catalog/types';
import type { ArchiveItemMetadata, ArchiveSearchHit } from '../../src/lib/archive';
import AddGames, { hitBadge } from '../../src/admin/AddGames';

// The module under test is `src/lib/archive.ts` — and this file mocks that module's network
// functions for AddGames, so the real ones come in through importActual.
const realArchive = await vi.importActual<typeof import('../../src/lib/archive')>('../../src/lib/archive');

const mockRecipes = vi.hoisted(() => [] as Recipe[]);
const archive = vi.hoisted(() => ({
  searchArchive: vi.fn(),
  getItemMetadata: vi.fn(),
  parentSearchQuery: vi.fn((input: string, broad = false) =>
    broad ? `(${input}) AND mediatype:(software)` : `title:(${input}) AND mediatype:(software)`,
  ),
  thumbnailRelayUrl: vi.fn((identifier: string) => `/api/archive/download/${identifier}/__ia_thumb.jpg`),
}));

vi.mock('../../src/catalog/recipes', () => ({
  recipes: mockRecipes,
  getRecipe: (id: string) => mockRecipes.find((r) => r.id === id),
}));
vi.mock('../../src/lib/archive', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/archive')>('../../src/lib/archive');
  return { ...actual, ...archive };
});
vi.mock('../../src/lib/installer', () => ({
  startInstall: vi.fn(async (recipe: Recipe) => recipe.id),
  pauseInstall: vi.fn(),
  resumeInstall: vi.fn(),
  cancelInstall: vi.fn(),
}));

const SAND = 'add__chip-badge--sand';
const BLUE = 'add__chip-badge--blue';
const GREEN = 'add__chip-badge--green';

function hit(overrides: Partial<ArchiveSearchHit> = {}): ArchiveSearchHit {
  return {
    identifier: 'msdos_Puzzle_Bobble_1994',
    title: 'Puzzle Bobble',
    mediatype: 'software',
    downloads: 100,
    itemSize: 406_572,
    emulator: 'dosbox',
    ...overrides,
  };
}

describe('hitBadge (the row badge must agree with the detail panel)', () => {
  it('reads “Can’t download” for a restricted item even when Archive hints DOSBox', () => {
    const badge = hitBadge(hit({ accessRestricted: true, emulator: 'dosbox' }));
    expect(badge.label).toBe("Can't download");
    expect(badge.className).toContain(SAND);
    expect(badge.className).not.toContain(BLUE);
  });

  it('does not say “Tested here” on a restricted curated row, because the panel refuses it', () => {
    mockRecipes.push({
      id: 'puttmoon',
      title: 'Putt-Putt Goes to the Moon',
      sources: [{ identifier: 'PUTTMOON-DOS', name: 'PUTTMOON.zip', size: 1, role: 'game' }],
      compat: { level: 'C5', saves: 'native', summary: 'Plays and keeps its place.' },
    } as unknown as Recipe);
    const badge = hitBadge(hit({ identifier: 'PUTTMOON-DOS', accessRestricted: true }));
    expect(badge.label).toBe("Can't download");
    const free = hitBadge(hit({ identifier: 'PUTTMOON-DOS', accessRestricted: false }));
    expect(free.label).toBe('Tested here');
    expect(free.className).toContain(GREEN);
    mockRecipes.length = 0;
  });

  it('says “Worth a try”, not “Tested here”, for a curated recipe below C5 (the Shortlist card agrees)', () => {
    mockRecipes.push({
      id: 'puzzle-bobble-2x',
      title: 'Puzzle Bobble 2X',
      sources: [{ identifier: 'PuzzleBobble2Win9X', name: 'pb2.bin', size: 1, role: 'cd' }],
      compat: { level: 'C3', saves: 'none', summary: 'Bubble-popping puzzles on Windows 95.' },
    } as unknown as Recipe);
    const badge = hitBadge(hit({ identifier: 'PuzzleBobble2Win9X', accessRestricted: false }));
    expect(badge.label).toBe('Worth a try');
    expect(badge.className).not.toContain(GREEN);
    mockRecipes.length = 0;
  });

  it('promises only “Might install” on the bare dosbox hint, and nothing else', () => {
    const badge = hitBadge(hit({ accessRestricted: false }));
    expect(badge.label).toBe('Might install');
    expect(badge.className).toContain(BLUE);
  });

  it('treats a missing access-restricted-item field as unknown, not as free', () => {
    // `undefined` is the index not answering; the wording still must not promise.
    expect(hitBadge(hit()).label).toBe('Might install');
    expect(hitBadge(hit({ emulator: undefined })).label).toBe('Open to see why');
    expect(hitBadge(hit({ emulator: 'ruffle-swf' })).className).toContain(SAND);
  });
});

describe('searchArchive search fields', () => {
  const docs = [
    { identifier: 'msdos_Puzzle_Bobble_1994', title: 'Puzzle Bobble', 'access-restricted-item': 'true' },
    { identifier: 'msdos_Richard_Scarrys_Busytown_1993', title: 'Busytown' },
    { identifier: 'flag_is_a_boolean', 'access-restricted-item': true },
    { identifier: 'flag_is_false', 'access-restricted-item': 'false' },
  ];

  function fakeFetch(capture: { url?: string }) {
    return (async (url: string) => {
      capture.url = String(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ response: { docs } }),
      };
    }) as unknown as typeof fetch;
  }

  it('asks for access-restricted-item and maps true/"true"/absent/false', async () => {
    const capture: { url?: string } = {};
    const hits = await realArchive.searchArchive('title:(puzzle bobble)', { fetchImpl: fakeFetch(capture) });
    const url = new URL(capture.url ?? 'https://localhost/');
    expect(url.searchParams.getAll('fl[]')).toContain('access-restricted-item');
    expect(hits[0]?.accessRestricted).toBe(true); // the string "true", as the index sends it
    expect(hits[1]?.accessRestricted).toBeUndefined(); // absent field is unknown, not free
    expect(hits[2]?.accessRestricted).toBe(true); // a boolean, in case it ever arrives that way
    expect(hits[3]?.accessRestricted).toBe(false);
  });
});

// ---------- the panel follows the pick ----------

const META: ArchiveItemMetadata = {
  identifier: 'msdos_Puzzle_Bobble_1994',
  files: [{ name: 'Puzzle_Bobble_1994.zip', size: 406_572 }],
  metadata: { title: 'Puzzle Bobble', emulator: 'dosbox' },
  empty: false,
  accessRestricted: true,
};

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  mockRecipes.length = 0;
  archive.searchArchive.mockResolvedValue([hit({ accessRestricted: true })]);
  archive.getItemMetadata.mockResolvedValue(META);
});

function renderAdd(): void {
  render(
    <MemoryRouter initialEntries={['/admin/add']}>
      <Routes>
        <Route path="/admin/add" element={<AddGames />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('AddGames / picking a restricted row', () => {
  it('the row and the panel tell the same story, and the keyboard lands on the panel', async () => {
    renderAdd();
    fireEvent.click(await screen.findByTestId('add-tab-search'));
    fireEvent.change(screen.getByTestId('add-search-input'), { target: { value: 'puzzle bobble' } });
    fireEvent.click(screen.getByTestId('add-search-submit'));
    const row = await screen.findByTestId('add-search-result-msdos_Puzzle_Bobble_1994');
    // No "Installs automatically" anywhere on the row. That was the report.
    expect(row.textContent).toMatch(/Can't download/);
    expect(row.textContent).not.toMatch(/Installs automatically/);
    fireEvent.click(row);
    const panel = await screen.findByTestId('add-detail-msdos_Puzzle_Bobble_1994');
    await waitFor(() => expect(panel.textContent).toMatch(/access-restricted on Archive\.org/));
    // Focus is on the panel's own heading, never left on the row nor moved to the page top.
    await waitFor(() => expect(document.activeElement?.getAttribute('data-testid')).toBe('add-detail-title'));
    expect(document.activeElement?.textContent).toBe('Puzzle Bobble');
  });
});
