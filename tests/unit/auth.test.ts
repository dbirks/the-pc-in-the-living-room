import { beforeEach, describe, expect, it } from 'vitest';
import {
  ITERATIONS,
  MIN_PASSWORD_LENGTH,
  UNLOCK_KEY,
  UNLOCK_MS,
  __setNow,
  isSetUp,
  isUnlocked,
  lock,
  setPassword,
  touch,
  unlock,
  verifyPassword,
} from '../../src/lib/auth';
import { clearAllTables, db, getSetting } from '../../src/lib/db';
import type { AuthSecret } from '../../src/lib/types';

const PASSWORD = 'dinosaur';

async function secret(): Promise<AuthSecret> {
  const stored = await getSetting<AuthSecret>('auth');
  if (!stored) throw new Error('no auth record stored');
  return stored;
}

beforeEach(async () => {
  lock();
  __setNow(null);
  await clearAllTables();
});

describe('setPassword', () => {
  it('stores a salted PBKDF2 hash and marks setup done', async () => {
    expect(await isSetUp()).toBe(false);
    await setPassword(PASSWORD);
    expect(await isSetUp()).toBe(true);
    const stored = await secret();
    expect(stored.iterations).toBe(ITERATIONS);
    expect(ITERATIONS).toBe(600_000); // OWASP floor for PBKDF2-SHA256 (SEC-GATE-ITER)
    expect(MIN_PASSWORD_LENGTH).toBe(4);
    expect(atob(stored.saltB64)).toHaveLength(16); // random 16-byte salt
    expect(atob(stored.hashB64)).toHaveLength(32); // SHA-256 output
    // nothing that looks like the password is stored anywhere
    const dumped = JSON.stringify([
      await db.settings.toArray(),
      await db.games.toArray(),
      await db.saves.toArray(),
      await db.logs.toArray(),
      globalThis.sessionStorage.getItem(UNLOCK_KEY),
    ]);
    expect(dumped).not.toContain(PASSWORD);
  });

  it('rejects short passwords and leaves no state behind', async () => {
    await expect(setPassword('abc')).rejects.toThrow(/at least 4 characters/);
    expect(await isSetUp()).toBe(false);
    expect(await db.settings.count()).toBe(0);
  });

  it('uses a fresh salt each time, so the same password hashes differently', async () => {
    await setPassword(PASSWORD);
    const first = await secret();
    await setPassword(PASSWORD);
    const second = await secret();
    expect(second.saltB64).not.toBe(first.saltB64);
    expect(second.hashB64).not.toBe(first.hashB64);
    expect(await verifyPassword(PASSWORD)).toBe(true);
  });
});

describe('verifyPassword', () => {
  it('accepts the right password and rejects wrong ones', async () => {
    await setPassword(PASSWORD);
    expect(await verifyPassword(PASSWORD)).toBe(true);
    expect(await verifyPassword('Dinosaur')).toBe(false);
    expect(await verifyPassword('dinosa')).toBe(false);
    expect(await verifyPassword('')).toBe(false);
  });

  it('is false (not an error) when no password is set or the record is corrupt', async () => {
    expect(await verifyPassword(PASSWORD)).toBe(false);
    await db.settings.put({ key: 'auth', value: { saltB64: 'not base64!', hashB64: '@@@', iterations: 1 } });
    expect(await verifyPassword(PASSWORD)).toBe(false);
  });
});

describe('unlock window', () => {
  it('unlocks for 15 minutes on a correct password only', async () => {
    await setPassword(PASSWORD);
    lock();
    expect(await unlock('wrong')).toBe(false);
    expect(isUnlocked()).toBe(false);
    expect(await unlock(PASSWORD)).toBe(true);
    expect(isUnlocked()).toBe(true);
  });

  it('expires after UNLOCK_MS and can be extended by touch()', async () => {
    let clock = 1_700_000_000_000;
    __setNow(() => clock);
    await setPassword(PASSWORD);
    expect(await unlock(PASSWORD)).toBe(true);

    clock += UNLOCK_MS - 1;
    expect(isUnlocked()).toBe(true);
    touch();
    expect(UNLOCK_MS).toBe(15 * 60 * 1000);

    clock += UNLOCK_MS - 1; // still inside the extended window
    expect(isUnlocked()).toBe(true);

    clock += 2; // past the extended deadline
    expect(isUnlocked()).toBe(false);
    expect(await unlock(PASSWORD)).toBe(true);
    clock += UNLOCK_MS; // exactly at the deadline: expired
    expect(isUnlocked()).toBe(false);
    __setNow(null);
  });

  it('lock() ends the session immediately and touch() is inert while locked', async () => {
    await setPassword(PASSWORD);
    await unlock(PASSWORD);
    expect(isUnlocked()).toBe(true);
    lock();
    expect(isUnlocked()).toBe(false);
    touch();
    expect(isUnlocked()).toBe(false);
    expect(globalThis.sessionStorage.getItem(UNLOCK_KEY)).toBeNull();
  });
});
