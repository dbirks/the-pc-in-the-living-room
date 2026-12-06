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

  it('toggles approval through the database', async () => {
    await db.games.add(game({ id: 'msb3', title: 'Magic School Bus' }));
    renderAt('/admin/library', <div />);
    const first = (await screen.findByTestId('library-approve-msb3')) as HTMLInputElement;
    expect(first.checked).toBe(false);
    fireEvent.click(first);
    await waitFor(async () => expect((await db.games.get('msb3'))?.approved).toBe(true));
    // liveQuery re-renders the row, so look the box up again before flipping back
    const again = (await screen.findByTestId('library-approve-msb3')) as HTMLInputElement;
    expect(again.checked).toBe(true);
    fireEvent.click(again);
    await waitFor(async () => expect((await db.games.get('msb3'))?.approved).toBe(false));
  });

  it('will not let a parent show a game that is not ready', async () => {
    await db.games.add(game({ id: 'busy', title: 'Busy Town', status: 'installing' }));
    renderAt('/admin/library', <div />);
    await screen.findByTestId('library-row-busy');
    const box = (await screen.findByTestId('library-approve-busy')) as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
    expect(screen.getByText('Installing')).toBeTruthy();
  });

  it('removes a confirmed game, its rows and its files', async () => {
    await opfs.writeFile('games/dk/bundle/game.jsdos', new Blob(['x']));
    await db.games.add(game({ id: 'dk', title: 'DK' }));
    await db.saves.add({ gameId: 'dk', createdAt: 1000, kind: 'fs', opfsPath: 'saves/dk/1000.bin' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-remove-dk'));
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
    fireEvent.click(await screen.findByTestId('library-remove-half'));
    await waitFor(async () => expect(await db.games.get('half')).toBeUndefined());
    expect(alert).not.toHaveBeenCalled();
    confirm.mockRestore();
    alert.mockRestore();
  });

  it('leaves the game alone when the parent cancels', async () => {
    await db.games.add(game({ id: 'dk', title: 'DK' }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt('/admin/library', <div />);
    fireEvent.click(await screen.findByTestId('library-remove-dk'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await db.games.get('dk')).toBeTruthy();
    confirm.mockRestore();
  });
});
