/**
 * The copy on screens 06 (Saves & backups), 07 (Storage) and 08 (Diagnostics),
 * asserted word for word. design/handoff/README.md is the spec: these strings are
 * quoted from it (or from the matching canvas file), so a rewording has to be a
 * deliberate edit here too, not a silent drift in the component.
 *
 * jsdom gives us fake-indexeddb + the memory OPFS backend (tests/unit/setup.ts);
 * only the storage *estimates* and the persist prompt are faked here, because
 * jsdom has neither.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import Storage, { STORAGE_INFO_LINES } from '../../src/admin/Storage';
import Saves from '../../src/admin/Saves';
import Diagnostics from '../../src/admin/Diagnostics';
import { clearAllTables, db } from '../../src/lib/db';
import { addSave } from '../../src/lib/saves';
import { logEvent } from '../../src/lib/log';
import * as opfs from '../../src/lib/opfs';
import type { GameRecord } from '../../src/lib/types';

const estimate = vi.hoisted(() => vi.fn());
const requestPersist = vi.hoisted(() => vi.fn());

vi.mock('../../src/lib/opfs', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/opfs')>('../../src/lib/opfs');
  const mocked = {
    ...actual,
    estimate: estimate as typeof actual.estimate,
    requestPersist: requestPersist as typeof actual.requestPersist,
  };
  return mocked;
});

const installer = vi.hoisted(() => ({ startInstall: vi.fn() }));
vi.mock('../../src/lib/installer', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/installer')>('../../src/lib/installer');
  return { ...actual, startInstall: installer.startInstall };
});

const OWN_SAVES = 'The game’s own saves';

function game(overrides: Partial<GameRecord> & { id: string }): GameRecord {
  return {
    recipeId: `recipe-${overrides.id}`,
    title: overrides.id,
    runtime: 'jsdos',
    status: 'ready',
    approved: true,
    sizeBytes: 5 * 1024 * 1024,
    installedAt: 1_000,
    launch: {},
    ...overrides,
  };
}

function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/storage" element={<Storage />} />
        <Route path="/admin/saves" element={<Saves />} />
        <Route path="/admin/diagnostics" element={<Diagnostics />} />
        <Route path="/admin/install/:gameId" element={<div data-testid="admin-install" />} />
        <Route path="*" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** What a fresh page will read from the (faked) storage manager. */
function answered(persisted: boolean | undefined): void {
  estimate.mockResolvedValue({
    usage: 3 * 1024 * 1024 * 1024,
    quota: 10 * 1024 * 1024 * 1024,
    ...(persisted === undefined ? {} : { persisted }),
  });
  requestPersist.mockResolvedValue(false);
}

/** Wait for a card that fills itself in after mount to say `text`. */
async function says(container: HTMLElement, text: string): Promise<void> {
  await waitFor(() => expect(container.textContent).toContain(text));
}

async function restoreButtons(card: HTMLElement, count: number): Promise<HTMLButtonElement[]> {
  let buttons: HTMLButtonElement[] = [];
  await waitFor(() => {
    buttons = Array.from(card.querySelectorAll('button[data-testid^="saves-restore-"]'));
    expect(buttons).toHaveLength(count);
  });
  return buttons;
}

beforeEach(async () => {
  cleanup();
  vi.clearAllMocks();
  await clearAllTables();
  opfs.__resetMemoryOpfs();
  answered(false);
});

describe('Storage (screen 07)', () => {
  it('says what the page is about in plain words', async () => {
    renderAt('/admin/storage');
    expect(screen.getByRole('heading', { level: 1, name: 'Storage' })).toBeTruthy();
    expect(screen.getByText('Games are kept inside this browser, on this computer only.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Keep games safe on this computer' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Each game' })).toBeTruthy();
  });

  it('never says the browser word for it: no persist, OPFS or quota on the page', async () => {
    renderAt('/admin/storage');
    await screen.findByTestId('storage-request-persist');
    const text = (document.querySelector('[data-testid="admin-storage"]')?.textContent ?? '').toLowerCase();
    for (const jargon of ['persist', 'opfs', 'origin', 'quota', 'runtime', 'api']) {
      expect(text).not.toContain(jargon);
    }
  });

  it('explains the promise through a real button that opens and closes', async () => {
    renderAt('/admin/storage');
    const info = await screen.findByTestId('storage-info');
    expect(info.tagName).toBe('BUTTON');
    expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByTestId('storage-info-bubble').hasAttribute('hidden')).toBe(true);

    fireEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    const bubble = screen.getByTestId('storage-info-bubble');
    expect(bubble.hasAttribute('hidden')).toBe(false);
    // Both sentences, exactly as the handoff writes them.
    expect(bubble.textContent).toBe(
      'Browsers clean out website data on their own when the disk runs low. Games are big, so they’d be first to go.' +
        'Turning this on asks the browser to never do that here. The games and saves then stay until you remove them yourself. It doesn’t use any extra space.',
    );
    expect(STORAGE_INFO_LINES).toHaveLength(2);

    // Escape closes it and the button keeps focus.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(info.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(info);

    // An outside click closes it too.
    fireEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('true');
    fireEvent.pointerDown(document.body);
    expect(info.getAttribute('aria-expanded')).toBe('false');

    // The button itself is the way in and out, for a mouse that will not hover.
    fireEvent.click(info);
    fireEvent.click(info);
    expect(info.getAttribute('aria-expanded')).toBe('false');
  });

  it('asks for the games in the amber state, and reports a refusal in words', async () => {
    renderAt('/admin/storage');
    const button = await screen.findByTestId('storage-request-persist');
    expect(screen.getByTestId('storage-persisted').textContent).toBe(
      'Not protected yet. The browser may clear the games if the disk fills up.',
    );
    expect(button.textContent).toBe('Protect the games');

    requestPersist.mockResolvedValue(false);
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByTestId('storage-persisted').textContent).toBe(
        'The browser said no this time. It usually says yes once the app is installed, or used often.',
      ),
    );
    await says(screen.getByTestId('admin-storage'), 'Protect the games');
  });

  it('drops the button once the browser has promised', async () => {
    answered(true);
    renderAt('/admin/storage');
    await waitFor(() =>
      expect(screen.getByTestId('storage-persisted').textContent).toBe(
        'Protected. The browser won’t clear the games on its own.',
      ),
    );
    expect(screen.queryByTestId('storage-request-persist')).toBeNull();
    expect(requestPersist).not.toHaveBeenCalled();
  });

  it('lists each game with the bytes it really takes on the disk', async () => {
    await db.games.put(game({ id: 'busytown', title: 'Richard Scarry’s Busytown', sizeBytes: 400 * 1024 * 1024 }));
    await opfs.writeFile('games/busytown/C/game.000', new Blob(['x'.repeat(2048)]));
    renderAt('/admin/storage');
    const row = await screen.findByTestId('storage-row-busytown');
    await says(row, '2 KB'); // what is on disk, not what we were told
    expect(row.textContent).toContain('Richard Scarry’s Busytown');
    expect(row.textContent).toContain('ready to play');
  });
});

describe('Saves & backups (screen 06)', () => {
  it('leads with the three-save promise and the one file', async () => {
    renderAt('/admin/saves');
    expect(screen.getByRole('heading', { level: 1, name: 'Saves & backups' })).toBeTruthy();
    expect(
      screen.getByText('We keep the last three save points of each game, so a bad “Keep going” can be rolled back.'),
    ).toBeTruthy();
    expect(screen.getByText('Back up every save to a file')).toBeTruthy();
    expect(screen.getByText('Keep it somewhere safe, or move the saves to another computer.')).toBeTruthy();
    expect(screen.getByTestId('saves-export').textContent).toBe('Download backup');
    expect(screen.getByTestId('saves-restore-file').textContent).toBe('Restore from a file…');
    // the picker is still a real file input, just not a raw one on the page
    expect(screen.getByTestId('saves-import').getAttribute('type')).toBe('file');
  });

  it('names each kind in the parent’s words and offers to roll back', async () => {
    await db.games.put(game({ id: 'moon', title: 'Putt-Putt Goes to the Moon' }));
    await addSave('moon', 'native', new Blob([]));
    await addSave('moon', 'snapshot', new Blob(['second second']));
    await addSave('moon', 'snapshot', new Blob(['first']));
    // Backdate the oldest (the game's own save) so its row has to read as another
    // day, not a clock time. The newest is the current one.
    const rows = await db.saves.where('gameId').equals('moon').toArray();
    const oldest = rows.reduce((a, b) => (a.createdAt < b.createdAt ? a : b));
    expect(oldest.kind).toBe('native');
    await db.saves.update(oldest.id as number, { createdAt: Date.now() - 3 * 86_400_000 });

    renderAt('/admin/saves');
    const card = await screen.findByTestId('saves-game-moon');
    expect(card.textContent).toContain('Putt-Putt Goes to the Moon');
    expect(card.textContent).toContain('Delete saves');
    await says(card, 'Where they left off');
    await says(card, OWN_SAVES);
    expect(card.textContent).toContain('· current');
    expect(card.textContent).toContain('Go back to this');
    await says(card, 'Today, ');

    // The newest row is the current one, so its button is out of reach; so is the
    // game's own save, which holds no bytes to go back to.
    const buttons = await restoreButtons(card, 3);
    expect(buttons.filter((button) => button.disabled)).toHaveLength(2);
  });

  it('says there is nothing to back up instead of showing an empty table', async () => {
    await db.games.put(game({ id: 'busytown', title: 'Richard Scarry’s Busytown' }));
    renderAt('/admin/saves');
    const card = await screen.findByTestId('saves-game-busytown');
    await says(card, 'This game has no saves of its own. Nothing to back up.');
  });
});

describe('Diagnostics (screen 08)', () => {
  beforeEach(() => {
    // jsdom has no storage manager at all; Diagnostics asks it directly, so give
    // it one that answers the same way a browser does.
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        getDirectory: async () => ({}),
        persisted: async () => false,
        persist: async () => false,
      },
    });
  });
  it('puts the report in the header and asks the plain question first', async () => {
    renderAt('/admin/diagnostics');
    expect(screen.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeTruthy();
    expect(
      screen.getByText('Kids never see this. If a game misbehaves, copy the report and send it to us.'),
    ).toBeTruthy();
    expect(screen.getByTestId('diagnostics-copy').textContent).toBe('Copy report');
    expect(screen.getByRole('heading', { level: 2, name: 'Can this computer run the games?' })).toBeTruthy();

    const engines = screen.getByTestId('diagnostics-check-engines');
    const files = screen.getByTestId('diagnostics-check-files');
    const protectedGames = screen.getByTestId('diagnostics-check-protected');
    await says(engines, 'cross-origin isolated'); // the check has been answered
    expect(engines.textContent).toContain('Game engines can start');
    expect(files.textContent).toContain('Game files can be stored');
    expect(files.textContent).toContain('private file storage (OPFS)');
    expect(protectedGames.textContent).toContain('Games protected from clean-up');
    // The third check is the one the parent can go and fix, so it points the way.
    await says(protectedGames, 'not yet · see Storage');
    expect(protectedGames.querySelector('a')?.getAttribute('href')).toBe('/admin/storage');
  });

  it('signs the version line Living Room PC', async () => {
    renderAt('/admin/diagnostics');
    const line = await screen.findByTestId('diagnostics-version');
    await waitFor(() => expect(line.textContent).toMatch(/^Living Room PC \d+\.\d+\.\d+ · \w/));
    expect(line.textContent).not.toContain('Retro Learning');
  });

  it('lists the test games and nothing else, with the Add games test ids', async () => {
    renderAt('/admin/diagnostics');
    const card = await screen.findByTestId('diagnostics-tests');
    expect(card.textContent).toContain('Test games');
    expect(card.textContent).toContain(
      'Tiny games that check the two game engines work here. They never go on the kids’ shelf.',
    );

    for (const [id, title, engine] of [
      ['dos-counter', 'Counter Test', 'DOSBox check'],
      ['putt-putt-moon-demo', 'Putt-Putt Moon (demo)', 'ScummVM check'],
    ] as const) {
      const row = screen.getByTestId(`add-recommended-${id}`);
      expect(row.textContent).toContain(title);
      expect(row.textContent).toContain(engine);
      expect(screen.getByTestId(`add-recommended-install-${id}`).textContent).toBe('Install');
    }

    // a real game is not a test game
    expect(card.textContent).not.toContain('Putt-Putt Goes to the Moon');
    expect(screen.getAllByTestId(/^add-recommended-/)).toHaveLength(4); // two rows + two buttons
  });

  it('turns a ready test game into a Test play button that starts the game', async () => {
    await db.games.put(game({ id: 'dos-counter', title: 'Counter Test', approved: false }));
    renderAt('/admin/diagnostics');
    const button = await screen.findByTestId('add-recommended-install-dos-counter');
    await waitFor(() => expect(button.textContent).toBe('▶ Test play'));
    fireEvent.click(button);
    await screen.findByTestId('elsewhere');
    expect(installer.startInstall).not.toHaveBeenCalled();
  });

  it('installs a test game from this screen through the normal pipeline', async () => {
    installer.startInstall.mockResolvedValue('dos-counter');
    renderAt('/admin/diagnostics');
    const button = await screen.findByTestId('add-recommended-install-dos-counter');
    fireEvent.click(button);
    expect(await screen.findByTestId('admin-install')).toBeTruthy();
    expect(installer.startInstall).toHaveBeenCalledTimes(1);
  });

  it('shows the log with the two filters and never a raw level name', async () => {
    await logEvent('info', 'Install finished', { detail: { files: 3 } });
    await logEvent('warn', 'Persistent storage was not granted');
    await logEvent('error', 'Emulator stopped while booting; showed the Trouble card');
    renderAt('/admin/diagnostics');

    expect(screen.getByRole('heading', { level: 2, name: 'What happened lately' })).toBeTruthy();
    expect(screen.getByTestId('diagnostics-filter-all').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('diagnostics-filter-problems').getAttribute('aria-pressed')).toBe('false');

    const log = await screen.findByTestId('diagnostics-logs');
    await says(log, 'Install finished');
    expect(log.textContent).toContain('Persistent storage was not granted');
    expect(log.textContent).toContain('Emulator stopped while booting; showed the Trouble card');
    const pills = await screen.findAllByText(/^(Info|Heads-up|Problem)$/);
    expect(pills.map((pill) => pill.textContent).sort()).toEqual(['Heads-up', 'Info', 'Problem']);

    fireEvent.click(screen.getByTestId('diagnostics-filter-problems'));
    await waitFor(() => expect(log.textContent).not.toContain('Install finished'));
    expect(log.textContent).toContain('Persistent storage was not granted');
    expect(log.textContent).toContain('Emulator stopped while booting; showed the Trouble card');
  });

  it('says so when there is nothing logged yet', async () => {
    renderAt('/admin/diagnostics');
    expect((await screen.findByTestId('diagnostics-no-logs')).textContent).toBe('Nothing logged yet.');
  });
});
