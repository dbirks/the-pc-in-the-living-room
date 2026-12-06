/**
 * Parent Settings page: the voice switch persists through the speech module
 * into settings['speech'], the password card walks the verify → set → re-unlock
 * path (pbkdf2 in node webcrypto, so the happy path gets a generous timeout),
 * and Lock closes the session and returns to the child shelf.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import Settings from '../../src/admin/Settings';
import { clearAllTables, db, getSetting, setSetting } from '../../src/lib/db';
import { isUnlocked, lock, setPassword, unlock } from '../../src/lib/auth';
import { __resetSpeechForTests } from '../../src/ui/speech';

const OLD = 'triceratops';
const NEW = 'stegosaurus';

beforeEach(async () => {
  cleanup();
  lock();
  await clearAllTables();
  sessionStorage.clear();
  __resetSpeechForTests();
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

describe('Settings: child voice', () => {
  it('reflects the default (on) and persists an off toggle to the database', async () => {
    renderSettings();
    const box = (await screen.findByTestId('settings-speech')) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(box.checked).toBe(false);
    await waitFor(async () => expect(await db.settings.get('speech')).toBeDefined());
    expect(await getSetting<boolean>('speech')).toBe(false);
  });

  it('reads a stored "off" back from the database on mount', async () => {
    await setSetting('speech', false);
    __resetSpeechForTests();
    renderSettings();
    const box = (await screen.findByTestId('settings-speech')) as HTMLInputElement;
    await waitFor(() => expect(box.checked).toBe(false));
  });

  it('disables Test voice while the switch is off and re-enables it', async () => {
    renderSettings();
    const box = (await screen.findByTestId('settings-speech')) as HTMLInputElement;
    const testButton = screen.getByTestId('settings-speech-test') as HTMLButtonElement;
    expect(testButton.disabled).toBe(false);
    fireEvent.click(box);
    expect(testButton.disabled).toBe(true);
    fireEvent.click(box);
    expect(testButton.disabled).toBe(false);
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
