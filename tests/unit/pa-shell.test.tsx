/**
 * The parent-area frame: side menu, install tray, lock screen (screen 10) and
 * first-run setup (screen 11). These assert the copy and the wiring of
 * src/admin/{AdminLayout,Login,Setup}.tsx against design/handoff/README.md —
 * change them together with the screens, never to make a run green.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ReactElement } from 'react';
import AdminLayout from '../../src/admin/AdminLayout';
import Login from '../../src/admin/Login';
import Setup from '../../src/admin/Setup';
import { clearAllTables, db } from '../../src/lib/db';
import { lock, setPassword, unlock } from '../../src/lib/auth';
import type { InstallRecord } from '../../src/lib/types';

const PASSWORD = 'iguana';

const LINKS = [
  ['library', 'Library'],
  ['add', 'Add games'],
  ['saves', 'Saves & backups'],
  ['storage', 'Storage'],
  ['diagnostics', 'Diagnostics'],
  ['settings', 'Settings'],
] as const;

/** Render one standalone screen (it navigates, so it needs a router). */
function withRoutes(path: string, element: ReactElement): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/setup" element={element} />
        <Route path="/admin/login" element={element} />
        <Route path="/admin/library" element={<div data-testid="admin-library" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Render the frame at `path` with a stub body so only the menu is under test. */
function renderLayout(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route path="library" element={<div data-testid="page-body" />} />
          <Route path="add" element={<div data-testid="page-body" />} />
          <Route path="saves" element={<div data-testid="page-body" />} />
          <Route path="storage" element={<div data-testid="page-body" />} />
          <Route path="diagnostics" element={<div data-testid="page-body" />} />
          <Route path="settings" element={<div data-testid="page-body" />} />
          <Route path="install/:gameId" element={<div data-testid="page-body" />} />
        </Route>
        <Route path="/admin/login" element={<Login />} />
        <Route path="/" element={<div data-testid="child-home" />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function installingRow(gameId: string, state: InstallRecord['state'], done: number, total: number): Promise<void> {
  await db.games.add({
    id: gameId,
    recipeId: `recipe-${gameId}`,
    title: `The ${gameId} game`,
    runtime: 'jsdos',
    status: 'installing',
    approved: false,
    sizeBytes: total,
    installedAt: 1_000,
    launch: {},
  });
  await db.installs.add({
    gameId,
    state,
    files: [{ name: 'game.zip', url: `/api/archive/download/${gameId}/game.zip`, size: total, bytesDone: done, done: false }],
    updatedAt: 1_000,
  });
}

beforeEach(async () => {
  cleanup();
  lock();
  await clearAllTables();
  sessionStorage.clear();
  await setPassword(PASSWORD);
  await unlock(PASSWORD);
});

describe('the side menu', () => {
  it('carries the brand: star, "Living Room PC", "Grown-ups"', async () => {
    renderLayout('/admin/library');
    const nav = await screen.findByRole('navigation', { name: 'Grown-up area' });
    expect(nav.textContent).toContain('Living Room PC');
    expect(nav.textContent).toContain('Grown-ups');
    expect(nav.textContent).not.toContain('Retro Learning');
    expect(nav.querySelector('svg')).toBeTruthy(); // the brand star
  });

  it('has the six links, each with its own stroke icon, and marks the current page', async () => {
    renderLayout('/admin/storage');
    for (const [section, label] of LINKS) {
      const link = (await screen.findByTestId(`admin-nav-${section}`)) as HTMLElement;
      expect(link.textContent).toContain(label);
      expect(link.querySelector('svg')).toBeTruthy();
      expect(link.getAttribute('href')).toBe(`/admin/${section}`);
    }
    expect(screen.getByTestId('admin-nav-storage').getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('admin-nav-library').getAttribute('aria-current')).toBeNull();
  });

  it('ends with Lock and "← Back to kids\' games"', async () => {
    renderLayout('/admin/library');
    const lockButton = await screen.findByTestId('admin-lock');
    expect(lockButton.tagName).toBe('BUTTON');
    fireEvent.click(lockButton);
    await waitFor(() => expect(screen.getByTestId('child-home')).toBeTruthy());
  });
});

describe('the install tray', () => {
  it('shows one card per unfinished install, with its state and percent, linking to the install page', async () => {
    await installingRow('msb3', 'downloading', 41, 100);
    await installingRow('busytown', 'error', 3, 10);
    renderLayout('/admin/library');
    const card = await screen.findByTestId('install-tray-msb3');
    expect(card.textContent).toContain('Installing');
    expect(card.textContent).toContain('The msb3 game');
    expect(card.textContent).toContain('Downloading · 41%');
    expect(card.getAttribute('href')).toBe('/admin/install/msb3');
    const broken = screen.getByTestId('install-tray-busytown');
    expect(broken.textContent).toContain('Needs a look');
  });

  it('uses the handoff words for the other states', async () => {
    await installingRow('ver', 'verifying', 1, 100);
    await installingRow('bld', 'building', 55, 100);
    await installingRow('pst', 'paused', 20, 100);
    renderLayout('/admin/library');
    expect((await screen.findByTestId('install-tray-ver')).textContent).toContain('Checking files · 1%');
    expect(screen.getByTestId('install-tray-bld').textContent).toContain('Setting up · 55%');
    expect(screen.getByTestId('install-tray-pst').textContent).toContain('Paused · 20%');
  });

  it('says nothing about a finished install, and nothing at all when none is running', async () => {
    await installingRow('done1', 'downloading', 50, 100);
    renderLayout('/admin/library');
    expect(await screen.findByTestId('install-tray-done1')).toBeTruthy();
    await db.installs.update('done1', { state: 'done' });
    await waitFor(() => expect(screen.queryByTestId('install-tray')).toBeNull());
  });

  it('hides the card on that game\'s own install page, and nowhere else', async () => {
    await installingRow('msb3', 'downloading', 41, 100);
    await installingRow('other', 'building', 10, 100);
    renderLayout('/admin/install/msb3');
    await waitFor(() => expect(screen.getByTestId('page-body')).toBeTruthy());
    expect(await screen.findByTestId('install-tray-other')).toBeTruthy();
    expect(screen.queryByTestId('install-tray-msb3')).toBeNull();
  });
});

describe('screen 10, the lock screen', () => {
  it('is one card: padlock, "Grown-ups only", the password, a flat Unlock, then Back to games', async () => {
    lock();
    withRoutes('/admin/login', <Login />);
    expect(await screen.findByTestId('admin-login')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Grown-ups only' })).toBeTruthy();
    expect(document.querySelector('.login__padlock')).toBeTruthy();
    expect(screen.getByTestId('login-password')).toBeTruthy();
    expect(screen.getByTestId('login-submit').textContent).toBe('Unlock');
    expect(screen.getByTestId('login-back').textContent).toBe('Back to games');
    expect(screen.getByTestId('login-home')).toBeTruthy();
  });

  it('still shakes on a wrong password and says the same calm line', async () => {
    lock();
    withRoutes('/admin/login', <Login />);
    fireEvent.change(await screen.findByTestId('login-password'), { target: { value: 'gecko' } });
    fireEvent.click(screen.getByTestId('login-submit'));
    expect((await screen.findByTestId('login-error')).textContent).toBe("That's not it. Try again.");
    expect(document.querySelector('.admin__shake')).toBeTruthy();
  });
});

describe('screen 11, first-run setup', () => {
  it('step 1 welcomes and tells the truth about the machine', async () => {
    await clearAllTables();
    withRoutes('/setup', <Setup />);
    const card = await screen.findByTestId('setup-screen');
    expect(card.textContent).toContain('Step 1 of 2');
    expect(card.textContent).toContain("Welcome! Let's set up your game library.");
    expect(card.textContent).toContain('A few things to know before you start:');
    for (const point of [
      'Everything stays on this computer',
      'Games download from Archive.org',
      'They play without internet',
      'Kids only see their shelf',
    ]) {
      expect(card.textContent).toContain(point);
    }
    expect(screen.getByTestId('setup-start').textContent).toBe('Start');
    expect(card.textContent).not.toContain('OPFS');
  });

  it('step 2 explains the password, then sets it in one action', async () => {
    await clearAllTables();
    withRoutes('/setup', <Setup />);
    fireEvent.click(await screen.findByTestId('setup-start'));
    const card = screen.getByTestId('setup-screen');
    expect(card.textContent).toContain('Step 2 of 2');
    expect(card.textContent).toContain('Create a grown-up password');
    expect(card.textContent).toContain('Once more');
    expect(card.textContent).toContain('At least 4 characters.');
    expect(card.textContent).toContain(
      "It keeps kids out of the grown-up area. It isn't an account: it never leaves this computer, and only a scrambled copy is saved, in this browser.",
    );
    expect(card.textContent).toContain('Forgot it later?');
    expect(card.textContent).toContain(
      "There's no reset email. Clearing this site's data in the browser starts over, but that also removes the games and saves, so pick something you'll remember.",
    );
    expect(screen.getByTestId('setup-submit').textContent).toBe('Set password and add games');

    fireEvent.change(screen.getByTestId('setup-password'), { target: { value: PASSWORD } });
    fireEvent.change(screen.getByTestId('setup-password2'), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByTestId('setup-submit'));
    await waitFor(async () => expect((await db.settings.get('auth'))?.value).toBeTruthy());
  });
});
