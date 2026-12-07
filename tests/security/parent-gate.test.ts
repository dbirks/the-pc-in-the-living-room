/**
 * SEC-GATE: the parental gate (src/lib/auth.ts + src/admin/AdminLayout.tsx).
 *
 * The project's own position (auth.ts header, docs/retro-learning/03) is that this
 * gate keeps a 7-year-old out of admin and is NOT a security boundary: anyone with
 * devtools can read the hash and the OPFS. These tests therefore check two things:
 * (a) that the crypto defaults are not *worse* than the documented promise, and
 * (b) that the gate is actually enforced on every admin route — including a
 * deep link and an expired session, which is where "advisory" and "broken" differ.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { MemoryRouter, Navigate, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import AdminLayout from '../../src/admin/AdminLayout';
import { clearAllTables, db } from '../../src/lib/db';
import * as opfs from '../../src/lib/opfs';
import {
  ITERATIONS,
  MIN_PASSWORD_LENGTH,
  UNLOCK_KEY,
  UNLOCK_MS,
  __setNow,
  isUnlocked,
  lock,
  setPassword,
  unlock,
  unlockedForMs,
  verifyPassword,
} from '../../src/lib/auth';
import type { AuthSecret } from '../../src/lib/types';

const CLOCK = 1_700_000_000_000;
let clock = CLOCK;

/** The real guard, deep-linked at /admin/library with an <Outlet/> child behind it. */
function renderAdminDeepLink(): void {
  render(
    h(
      MemoryRouter,
      { initialEntries: ['/admin/library'] },
      h(
        Routes,
        null,
        h(Route, { path: '/admin/login', element: h(Navigate, { to: '/login-hit' }) }),
        h(Route, { path: '/login-hit', element: h('div', { 'data-testid': 'login-screen' }) }),
        h(Route, { path: '/admin', element: h(AdminLayout), children: [h(Route, { index: true, element: h('div', { 'data-testid': 'admin-body' }) })] }),
        h(Route, { path: '/admin/library', element: h(AdminLayout), children: [h(Route, { index: true, element: h('div', { 'data-testid': 'admin-body' }) })] }),
      ),
    ),
  );
}

async function authRow(): Promise<AuthSecret> {
  const row = (await db.settings.get('auth')) as { value: AuthSecret };
  return row.value;
}

/** A stored secret written the way an older build would have written it. */
async function derive(password: string, iterations: number): Promise<AuthSecret> {
  const salt = new Uint8Array(16);
  globalThis.crypto.getRandomValues(salt);
  const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations },
    key,
    256,
  );
  const hash = new Uint8Array(bits);
  let binary = '';
  for (const b of salt) binary += String.fromCharCode(b);
  let hashText = '';
  for (const b of hash) hashText += String.fromCharCode(b);
  return { saltB64: btoa(binary), hashB64: btoa(hashText), iterations };
}

beforeEach(async () => {
  cleanup();
  clock = CLOCK;
  __setNow(() => clock);
  opfs.__setOpfsBackend('memory');
  opfs.__resetMemoryOpfs();
  await clearAllTables();
  sessionStorage.clear();
});

afterEach(() => {
  __setNow(null);
});

describe('parent gate: password hashing defaults', () => {
  it('stores a fresh random salt per password, never the password itself', async () => {
    await setPassword('triceratops');
    const first = await authRow();
    await setPassword('triceratops'); // same password, new salt
    const second = await authRow();

    expect(first.saltB64).not.toBe(second.saltB64);
    expect(first.hashB64).not.toBe(second.hashB64); // salted, so identical passwords differ
    expect(first.saltB64).not.toContain('triceratops');
    expect(first.iterations).toBe(ITERATIONS);
    expect(await verifyPassword('triceratops')).toBe(true);
    expect(await verifyPassword('Triceratops')).toBe(false);
    const raw = JSON.stringify(await Promise.all([db.settings.toArray()]));
    expect(raw).not.toContain('triceratops');
  });

  it('SEC-GATE-ITER (med, FIXED): PBKDF2-SHA256 is at the OWASP floor, and an old row is re-hashed on unlock', async () => {
    // OWASP Password Storage Cheat Sheet (checked 2026-12): 600 000 rounds for
    // PBKDF2-HMAC-SHA256. The shipped constant now meets it, and a row written under a
    // lower count is upgraded the next time the parent types the right password.
    expect(ITERATIONS).toBeGreaterThanOrEqual(600_000);

    const legacy = await derive('triceratops', 1000);
    await db.settings.put({ key: 'auth', value: legacy });
    await db.settings.put({ key: 'setupDone', value: true });

    expect(await unlock('triceratops')).toBe(true);
    const after = await authRow();
    expect(after.iterations).toBe(ITERATIONS);
    expect(after.saltB64).not.toBe(legacy.saltB64); // fresh salt with the new count
    expect(await verifyPassword('triceratops')).toBe(true);
    expect(await verifyPassword('Triceratops')).toBe(false);
  });

  it('SEC-GATE-LEN (low, characterisation): the minimum password length is 4 characters', async () => {
    // A 4-character gate is ~10^4 candidates; whoever has the IndexedDB dump can
    // grind them offline in seconds anyway, so this is a UX/consistency note
    // rather than a break — but the docs call it "a password", and the same docs
    // promise it keeps a 7-year-old out. Propose 6 + a strength hint, or a
    // 4-digit PIN wording that sets the parent's expectation honestly.
    expect(MIN_PASSWORD_LENGTH).toBe(4);
    await expect(setPassword('abc')).rejects.toThrow(/at least 4/);
  });
});

describe('parent gate: the unlock window', () => {
  it('SEC-GATE-TOKEN (low, characterisation): the window is an unsigned sessionStorage number', async () => {
    // By design (client-side gate) — recorded here so the review is honest about
    // what the gate protects against: a curious child with devtools (or a saved
    // bookmarklet) sets one number and is in. Everything the gate protects is
    // already readable from the same browser, so this stays "accepted risk",
    // but the *back-button / deep-link* checks below must keep working.
    sessionStorage.setItem(UNLOCK_KEY, String(Date.now() + 10 * 60 * 60 * 1000));
    expect(isUnlocked()).toBe(true);
    lock();
    expect(isUnlocked()).toBe(false);
  });

  it('isUnlocked() goes false the moment the window expires', async () => {
    await setPassword('triceratops');
    expect(await unlock('triceratops')).toBe(true);
    expect(unlockedForMs()).toBe(UNLOCK_MS);
    clock += UNLOCK_MS - 1;
    expect(isUnlocked()).toBe(true);
    clock += 1;
    expect(isUnlocked()).toBe(false);
    expect(unlockedForMs()).toBe(0);
    expect(await unlock('wrong')).toBe(false);
  });

  it('deep-linking /admin/library while locked never renders admin', async () => {
    await setPassword('triceratops');
    renderAdminDeepLink();
    await waitFor(() => expect(screen.queryByTestId('admin-body')).toBeNull());
    expect(await screen.findByTestId('login-screen')).toBeTruthy();
  });

  it('a stale unlock deadline in sessionStorage does not open admin either', async () => {
    await setPassword('triceratops');
    await unlock('triceratops');
    clock += UNLOCK_MS + 1000; // the parent walked away
    renderAdminDeepLink();
    await waitFor(() => expect(screen.queryByTestId('admin-body')).toBeNull());
    expect(await screen.findByTestId('login-screen')).toBeTruthy();
  });

  it('SEC-GATE-30S (low, FIXED): an already-open admin screen closes on the first gesture or route change after expiry', async () => {
    await setPassword('triceratops');
    await unlock('triceratops');
    renderAdminDeepLink();
    await screen.findByTestId('admin-body'); // unlocked: admin is on screen
    clock += UNLOCK_MS + 1000; // expiry happens while the screen is open
    expect(isUnlocked()).toBe(false); // the library check says locked …
    // …and the fix is that *any* interaction, route change or visibility flip
    // re-runs it — the parent's open library page, with its Archive search box and
    // its delete buttons, is not handed to the child who picks up the tablet.
    act(() => {
      window.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    await waitFor(() => expect(screen.queryByTestId('admin-body')).toBeNull());
    expect(await screen.findByTestId('login-screen')).toBeTruthy();
  });

  it('SEC-GATE-30S (low, FIXED): becoming visible again re-checks the window too', async () => {
    await setPassword('triceratops');
    await unlock('triceratops');
    renderAdminDeepLink();
    await screen.findByTestId('admin-body');
    clock += UNLOCK_MS + 1000;
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(screen.queryByTestId('admin-body')).toBeNull());
    expect(await screen.findByTestId('login-screen')).toBeTruthy();
  });
});
