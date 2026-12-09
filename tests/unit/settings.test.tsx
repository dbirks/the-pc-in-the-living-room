/**
 * Parent Settings page (screen 09, design/handoff/README.md): the voice card is
 * gone — read-aloud was removed from the whole app (handoff note 7). The
 * password card walks the verify → set → re-unlock path (pbkdf2 in node
 * webcrypto, so the happy path gets a generous timeout), and Lock closes the
 * session and returns to the child shelf.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import Settings from '../../src/admin/Settings';
import { clearAllTables, getSetting, setSetting } from '../../src/lib/db';
import { isUnlocked, lock, setPassword, unlock } from '../../src/lib/auth';

const OLD = 'triceratops';
const NEW = 'stegosaurus';

beforeEach(async () => {
  cleanup();
  lock();
  await clearAllTables();
  sessionStorage.clear();
});

function renderSettings(): void {
  render(
    <MemoryRouter initialEntries={['/admin/settings']}>
      <Routes>
        <Route path="/admin/settings" element={<Settings />} />
        <Route path="/" element={<div data-testid="child-home" />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function typeInto(testId: string, value: string): Promise<void> {
  fireEvent.change(screen.getByTestId(testId), { target: { value } });
}

describe('Settings: screen 09 has no voice card', () => {
  it('shows only the password and lock cards', async () => {
    renderSettings();
    await screen.findByTestId('admin-settings');
    expect(screen.getByTestId('settings-card-password')).toBeTruthy();
    expect(screen.getByTestId('settings-card-lock')).toBeTruthy();
    expect(screen.queryByTestId('settings-card-speech')).toBeNull();
    expect(screen.queryByTestId('settings-speech')).toBeNull();
    expect(screen.queryByText(/Read screens aloud/i)).toBeNull();
    // stored settings['speech'] rows are left alone, never written by the page
    await setSetting('speech', false);
    expect(await getSetting<boolean>('speech')).toBe(false);
  });
});

describe('Settings: password', () => {
  beforeEach(async () => {
    await setPassword(OLD);
    await unlock(OLD);
  });

  it('changes the password and keeps the session unlocked', async () => {
    renderSettings();
    await screen.findByTestId('admin-settings');
    await typeInto('settings-pw-current', OLD);
    await typeInto('settings-pw-new', NEW);
    await typeInto('settings-pw-new2', NEW);
    fireEvent.click(screen.getByTestId('settings-pw-submit'));
    await waitFor(() => expect(screen.getByTestId('settings-pw-result').textContent).toBe('Password changed.'), {
      timeout: 20_000,
    });
    expect(isUnlocked()).toBe(true);
    const { verifyPassword } = await import('../../src/lib/auth');
    expect(await verifyPassword(NEW)).toBe(true);
    expect(await verifyPassword(OLD)).toBe(false);
  });

  it('rejects a wrong current password', async () => {
    renderSettings();
    await screen.findByTestId('admin-settings');
    await typeInto('settings-pw-current', 'velociraptor');
    await typeInto('settings-pw-new', NEW);
    await typeInto('settings-pw-new2', NEW);
    fireEvent.click(screen.getByTestId('settings-pw-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('settings-pw-result').textContent).toBe("That isn't the current password."),
    );
  });

  it('rejects new passwords that do not match, even against a good current one', async () => {
    renderSettings();
    await screen.findByTestId('admin-settings');
    await typeInto('settings-pw-current', OLD);
    await typeInto('settings-pw-new', NEW);
    await typeInto('settings-pw-new2', 'brachiosaur');
    fireEvent.click(screen.getByTestId('settings-pw-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('settings-pw-result').textContent).toBe("The new passwords don't match."),
    );
  });

  it('rejects a new password shorter than MIN_PASSWORD_LENGTH', async () => {
    renderSettings();
    await screen.findByTestId('admin-settings');
    await typeInto('settings-pw-current', OLD);
    await typeInto('settings-pw-new', 'abc');
    await typeInto('settings-pw-new2', 'abc');
    fireEvent.click(screen.getByTestId('settings-pw-submit'));
    await waitFor(() => expect(screen.getByTestId('settings-pw-result').textContent).toBe('Use at least 4 characters.'));
  });
});

describe('Settings: lock', () => {
  it('locks the session and navigates to the child shelf', async () => {
    await setPassword(OLD);
    await unlock(OLD);
    renderSettings();
    fireEvent.click(await screen.findByTestId('settings-lock'));
    await waitFor(() => expect(screen.getByTestId('child-home')).toBeTruthy());
    expect(isUnlocked()).toBe(false);
  });
});
