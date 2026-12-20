/**
 * Parent screens. jsdom gives us fake-indexeddb + WebCrypto through
 * tests/unit/setup.ts; OPFS falls back to lib/opfs.ts's memory backend, so file
 * removal here is real removal from that backend.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import Setup from '../../src/admin/Setup';
import Login from '../../src/admin/Login';
import AdminLayout from '../../src/admin/AdminLayout';
import Library from '../../src/admin/Library';
import { clearAllTables, db, isSetUp } from '../../src/lib/db';
import { UNLOCK_KEY, isUnlocked, lock, setPassword, unlock } from '../../src/lib/auth';
import * as opfs from '../../src/lib/opfs';
import type { GameRecord } from '../../src/lib/types';

const mockRecipes = vi.hoisted(
  () =>
    [] as Array<{
      id: string;
      year: number | null;
      platform: string;
      zoomTo?: { x: number; y: number; width: number; height: number; screenWidth: number; screenHeight: number };
    }>,
);
// Library reads platform/year/zoomTo off the recipe, so the test supplies its own
// two recipes rather than depending on which curated entries exist today.
vi.mock('../../src/catalog/recipes', () => ({
  recipes: mockRecipes,
  getRecipe: (id: string) => mockRecipes.find((recipe) => recipe.id === id),
}));

const PASSWORD = 'triceratops';

function game(overrides: Partial<GameRecord> & { id: string }): GameRecord {
  return {
    recipeId: `recipe-${overrides.id}`,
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

/** Render at `path` with the admin routes a screen can redirect to. */
function renderAt(path: string, screen_: ReactElement, state?: unknown): void {
  render(
    <MemoryRouter initialEntries={[state === undefined ? path : { pathname: path, state }]}>
      <Routes>
        <Route path="/setup" element={<Setup />} />
        <Route path="/admin/login" element={<Login />} />
        <Route path="/admin/add" element={<div data-testid="admin-add" />} />
        <Route path="/admin/storage" element={<div data-testid="admin-storage" />} />
        <Route path="/admin/saves" element={<div data-testid="admin-saves" />} />
        <Route path="/admin/library" element={<Library />} />
        <Route path="/" element={<div data-testid="child-home" />} />
        <Route path="*" element={screen_} />
      </Routes>
    </MemoryRouter>,
  );
}

async function unlockWithPassword(): Promise<void> {
  await setPassword(PASSWORD);
  await unlock(PASSWORD);
}

async function typeInto(testId: string, value: string): Promise<void> {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

async function clickEnabled(testId: string): Promise<HTMLElement> {
  const button = screen.getByTestId(testId);
  await waitFor(() => expect(button.getAttribute('disabled')).toBeNull());
  fireEvent.click(button);
  return button;
}

beforeEach(async () => {
  cleanup();
  lock();
  mockRecipes.length = 0;
  mockRecipes.push(
    {
      id: 'msb3',
      year: 1994,
      platform: 'Win3.1',
      zoomTo: { x: 40, y: 30, width: 540, height: 410, screenWidth: 640, screenHeight: 480 },
    },
    { id: 'dk', year: 1996, platform: 'DOS' },
  );
  await clearAllTables();
  await opfs.remove('games', { recursive: true }).catch(() => undefined);
  sessionStorage.clear();
});

describe('Setup', () => {
  it('sends a parent who already has a password to the library', async () => {
    await unlockWithPassword();
    renderAt('/setup', <Setup />);
    await waitFor(() => expect(screen.getByTestId('admin-library')).toBeTruthy());
  });

  it('welcomes a first-time parent with one big Start', async () => {
    renderAt('/setup', <Setup />);
    expect(await screen.findByTestId('setup-screen')).toBeTruthy();
    expect(screen.getByTestId('setup-start')).toBeTruthy();
    expect(await isSetUp()).toBe(false);
  });

  it('refuses a too-short password without touching the database', async () => {
    renderAt('/setup', <Setup />);
    fireEvent.click(await screen.findByTestId('setup-start'));
    await typeInto('setup-password', 'abc');
    await typeInto('setup-password2', 'abc');
    fireEvent.click(screen.getByTestId('setup-submit'));
    expect(screen.getByTestId('setup-error').textContent).toMatch(/4 characters/);
    expect(await isSetUp()).toBe(false);
  });

  it('refuses two passwords that differ', async () => {
    renderAt('/setup', <Setup />);
    fireEvent.click(await screen.findByTestId('setup-start'));
    await typeInto('setup-password', PASSWORD);
    await typeInto('setup-password2', 'stegosaurus');
    fireEvent.click(screen.getByTestId('setup-submit'));
    expect(screen.getByTestId('setup-error').textContent).toMatch(/not the same/);
    expect(await isSetUp()).toBe(false);
  });

  it('stores the password, unlocks, and lands on Add games', async () => {
    renderAt('/setup', <Setup />);
    fireEvent.click(await screen.findByTestId('setup-start'));
    await typeInto('setup-password', PASSWORD);
    await typeInto('setup-password2', PASSWORD);
    fireEvent.click(screen.getByTestId('setup-submit'));
    await waitFor(() => expect(screen.getByTestId('admin-add')).toBeTruthy(), { timeout: 10_000 });
    expect(await isSetUp()).toBe(true);
    expect(isUnlocked()).toBe(true);
  });
});

describe('Login', () => {
  it('sends a browser with no password to setup', async () => {
    renderAt('/admin/login', <Login />);
    await waitFor(() => expect(screen.getByTestId('setup-screen')).toBeTruthy());
  });

  it('shakes off a wrong password and stays locked', async () => {
    await setPassword(PASSWORD);
    renderAt('/admin/login', <Login />);
    await typeInto('login-password', 'velociraptor');
    await clickEnabled('login-submit');
    expect((await screen.findByTestId('login-error')).textContent).toMatch(/That's not it/);
    expect(document.querySelector('.admin__shake')).toBeTruthy();
    expect((screen.getByTestId('login-password') as HTMLInputElement).value).toBe('');
    expect(isUnlocked()).toBe(false);
  });

  it('unlocks and returns to the page the guard came from', async () => {
    await setPassword(PASSWORD);
    renderAt('/admin/login', <Login />, { from: '/admin/storage' });
    await typeInto('login-password', PASSWORD);
    await clickEnabled('login-submit');
    await waitFor(() => expect(screen.getByTestId('admin-storage')).toBeTruthy(), { timeout: 10_000 });
    expect(isUnlocked()).toBe(true);
  });
});

describe('AdminLayout', () => {
  beforeEach(async () => {
    await setPassword(PASSWORD);
  });

  function renderLayout(): void {
    render(
      <MemoryRouter initialEntries={['/admin/saves']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="saves" element={<div data-testid="admin-saves" />} />
          </Route>
          <Route path="/admin/login" element={<Login />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('redirects a locked session to the login screen', async () => {
    lock();
    renderLayout();
    await waitFor(() => expect(screen.getByTestId('admin-login')).toBeTruthy());
    expect(screen.queryByTestId('admin-screen')).toBeNull();
  });

  it('redirects once the unlock window has passed', async () => {
    await unlock(PASSWORD);
    // Backdate the session instead of faking timers: same state, no timer games.
    sessionStorage.setItem(UNLOCK_KEY, String(Date.now() - 1_000));
    renderLayout();
    await waitFor(() => expect(screen.getByTestId('admin-login')).toBeTruthy());
  });

  it('shows the nav, and Lock closes the session and returns to the kids', async () => {
    await unlock(PASSWORD);
    render(
      <MemoryRouter initialEntries={['/admin/library']}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="library" element={<Library />} />
          </Route>
          <Route path="/" element={<div data-testid="child-home" />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('admin-screen')).toBeTruthy();
    for (const section of ['library', 'add', 'saves', 'storage', 'diagnostics']) {
      expect(screen.getByTestId(`admin-nav-${section}`)).toBeTruthy();
    }
    fireEvent.click(screen.getByTestId('admin-lock'));
    await waitFor(() => expect(screen.getByTestId('child-home')).toBeTruthy());
    expect(isUnlocked()).toBe(false);
  });
});

describe('Library', () => {
  beforeEach(async () => {
    await unlockWithPassword();
  });

  it('says so when there are no games, and offers Add games', async () => {
    renderAt('/admin/library', <div />);
    expect(await screen.findByTestId('library-empty')).toBeTruthy();
    expect(screen.getByTestId('admin-library').textContent).toMatch(/No games yet/);
  });

  it('counts the games and the ones on the shelf in the header', async () => {
    await db.games.add(game({ id: 'msb3', recipeId: 'msb3', title: 'Magic School Bus', approved: true }));
    await db.games.add(game({ id: 'dk', recipeId: 'dk', title: 'DK', approved: false }));
    renderAt('/admin/library', <div />);
    await screen.findByTestId('library-row-dk');
    expect(screen.getByTestId('admin-library').textContent).toMatch(/2 games · 1 on the kids’ shelf/);
    // Platform and year come from the recipe (design/handoff screen 01).
    expect(screen.getByTestId('library-row-msb3').textContent).toMatch(/Windows 3\.1 · 1994/);
  });

  it('toggles approval through the database with a fixed label', async () => {
    await db.games.add(game({ id: 'msb3', recipeId: 'msb3', title: 'Magic School Bus' }));
    renderAt('/admin/library', <div />);
    const first = await screen.findByTestId('library-approve-msb3');
    // note 8: one role=switch, and its label never changes with its state.
    expect(first.getAttribute('role')).toBe('switch');
    expect(first.getAttribute('aria-checked')).toBe('false');
    expect(first.textContent).toBe('On the kids’ shelf');
    fireEvent.click(first);
    await waitFor(async () => expect((await db.games.get('msb3'))?.approved).toBe(true));
    // liveQuery re-renders the card, so look the switch up again before flipping back
    const again = await screen.findByTestId('library-approve-msb3');
    expect(again.getAttribute('aria-checked')).toBe('true');
    expect(again.textContent).toBe('On the kids’ shelf');
    fireEvent.click(again);
    await waitFor(async () => expect((await db.games.get('msb3'))?.approved).toBe(false));
  });

  it('gives an installing game a bar and no shelf switch', async () => {
    await db.games.add(game({ id: 'busy', title: 'Busy Town', status: 'installing' }));
    await db.installs.add({
      gameId: 'busy',
      state: 'downloading',
      files: [{ name: 'a.zip', url: '/api/archive/download/x/a.zip', size: 1000, bytesDone: 410, done: false }],
      updatedAt: Date.now(),
    });
    renderAt('/admin/library', <div />);
    const card = await screen.findByTestId('library-row-busy');
    expect(card.textContent).toMatch(/Installing · 41%/);
    expect(screen.queryByTestId('library-approve-busy')).toBeNull();
    expect(card.querySelector('a[href="/admin/install/busy"]')).toBeTruthy();
  });

  it('points a broken game at Diagnostics and still offers removal', async () => {
    await db.games.add(game({ id: 'half', title: 'Half Installed', status: 'broken' }));
    renderAt('/admin/library', <div />);
    const card = await screen.findByTestId('library-row-half');
    expect(card.textContent).toMatch(/Needs attention · See what happened/);
    expect(card.querySelector('a[href="/admin/diagnostics"]')).toBeTruthy();
    expect(screen.queryByTestId('library-approve-half')).toBeNull();
    expect(await screen.findByTestId('library-menu-half')).toBeTruthy();
  });

  it('opens the ⋯ menu, Escape closes it, and only a recipe with zoomTo offers zoom', async () => {
    await db.games.add(game({ id: 'msb3', recipeId: 'msb3', title: 'Magic School Bus' }));
    await db.games.add(game({ id: 'dk', title: 'DK' }));
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-menu-msb3'));
    const menu = screen.getByRole('menu');
    expect(screen.getByTestId('library-menu-msb3').getAttribute('aria-expanded')).toBe('true');
    expect(menu.textContent).toMatch(/Zoom in on the game/);
    expect(menu.textContent).toMatch(/Remove from this computer/);
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.click(screen.getByTestId('library-menu-dk'));
    expect(screen.queryByTestId('library-zoom-dk')).toBeNull();
    expect(screen.getByTestId('library-remove-dk')).toBeTruthy();
  });

  it('toggles "Zoom in on the game" on the game row', async () => {
    await db.games.add(game({ id: 'msb3', recipeId: 'msb3', title: 'Magic School Bus' }));
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-menu-msb3'));
    const zoom = screen.getByTestId('library-zoom-msb3');
    // Zoom is ON by default (the row is untouched: `zoom` undefined, ADR 0027
    // R2-2), so the item reads checked — the old `game.zoom === true` showed
    // "off" while the game zoomed, and the first click wrote the same state
    // back (docs/adr/0034-zoom-on-picture-cue.md).
    expect(zoom.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(zoom);
    await waitFor(async () => expect((await db.games.get('msb3'))?.zoom).toBe(false));
    expect((await screen.findByTestId('library-menu-msb3')).getAttribute('aria-expanded')).toBe('false');
    // …and the next opening reads unchecked, and the click after that turns it on.
    fireEvent.click(await screen.findByTestId('library-menu-msb3'));
    const again = screen.getByTestId('library-zoom-msb3');
    expect(again.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(again);
    await waitFor(async () => expect((await db.games.get('msb3'))?.zoom).toBe(true));
  });

  it('removes a confirmed game, its rows and its files', async () => {
    await opfs.writeFile('games/dk/bundle/game.jsdos', new Blob(['x']));
    await db.games.add(game({ id: 'dk', title: 'DK' }));
    await db.saves.add({ gameId: 'dk', createdAt: 1000, kind: 'fs', opfsPath: 'saves/dk/1000.bin' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-menu-dk'));
    fireEvent.click(screen.getByTestId('library-remove-dk'));
    await waitFor(async () => expect(await db.games.get('dk')).toBeUndefined());
    expect(await opfs.exists('games/dk/bundle/game.jsdos')).toBe(false);
    expect(await db.saves.where('gameId').equals('dk').count()).toBe(0);
    confirm.mockRestore();
  });

  it('removes a game that never got its files on disk', async () => {
    await db.games.add(game({ id: 'half', title: 'Half Installed' }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-menu-half'));
    fireEvent.click(screen.getByTestId('library-remove-half'));
    await waitFor(async () => expect(await db.games.get('half')).toBeUndefined());
    expect(alert).not.toHaveBeenCalled();
    confirm.mockRestore();
    alert.mockRestore();
  });

  it('leaves the game alone when the parent cancels', async () => {
    await db.games.add(game({ id: 'dk', title: 'DK' }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-menu-dk'));
    fireEvent.click(screen.getByTestId('library-remove-dk'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await db.games.get('dk')).toBeTruthy();
    confirm.mockRestore();
  });
});
