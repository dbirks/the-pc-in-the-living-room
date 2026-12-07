/**
 * Parental gate: a password that keeps a 7-year-old out of admin, not a
 * security boundary. Anyone controlling the browser or devtools can read this
 * database — that is accepted (docs/retro-learning/03-architecture-implementation.md
 * "Routes and behavior"). Never store the plain password: we keep a random
 * 16-byte salt and a PBKDF2-SHA256 hash in settings['auth'].
 *
 * The unlock window is session scoped (sessionStorage), so closing the tab or
 * PWA locks admin again.
 *
 * API docs relied on:
 *   https://developer.mozilla.org/en-US/docs/Web/API/Crypto/subtle
 *   https://developer.mozilla.org/en-US/docs/Web/API/PBKDF2
 */
import { getSetting, setSetting } from './db';
import type { AuthSecret } from './types';

/**
 * PBKDF2-SHA256 round count: the OWASP Password Storage Cheat Sheet floor for
 * PBKDF2-HMAC-SHA256 (600 000, checked 2026-12-07 — SEC-GATE-ITER). The row stores
 * its own `iterations`, so raising this constant is not a breaking change: an older
 * hash still verifies, and `unlock()` re-derives it at the new count right after a
 * correct password (about a second, on the parent's own gesture).
 * ~400 ms on a modern laptop, ~1.5 s on a slow Pi.
 */
export const ITERATIONS = 600_000;
/** How long a correct password keeps admin open. */
export const UNLOCK_MS = 15 * 60 * 1000;
/** Shortest acceptable password. */
export const MIN_PASSWORD_LENGTH = 4;
/** sessionStorage key holding the unlock deadline. */
export const UNLOCK_KEY = 'unlockedUntil';

const SALT_BYTES = 16;
const HASH_BYTES = 32;

let nowOverride: (() => number) | null = null;

/** Test hook: replace the clock (pass null to restore Date.now). */
export function __setNow(fn: (() => number) | null): void {
  nowOverride = fn;
}

function now(): number {
  return nowOverride === null ? Date.now() : nowOverride();
}

function subtle(): SubtleCrypto {
  const cryptoObj: Crypto | undefined = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('crypto.subtle is unavailable; a secure context (https or localhost) is required');
  }
  return cryptoObj.subtle;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const cryptoObj: Crypto | undefined = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) throw new Error('crypto.getRandomValues is unavailable');
  cryptoObj.getRandomValues(bytes);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Compare equal-length byte strings without leaking the first difference through timing. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i += 1) {
    diff |= (a[i % a.length] ?? 0) ^ (b[i % b.length] ?? 0);
  }
  return diff === 0;
}

async function deriveHash(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations },
    key,
    HASH_BYTES * 8,
  );
  return new Uint8Array(bits);
}

interface SessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** sessionStorage when present, an in-memory map otherwise (SSR / privacy mode). */
const memorySession = new Map<string, string>();
function session(): SessionStore {
  try {
    const store = globalThis.sessionStorage;
    if (store) {
      // Touch it once: Safari in private mode throws on access.
      store.getItem(UNLOCK_KEY);
      return store;
    }
  } catch {
    /* fall through to the memory map */
  }
  return {
    getItem: (key) => memorySession.get(key) ?? null,
    setItem: (key, value) => void memorySession.set(key, value),
    removeItem: (key) => void memorySession.delete(key),
  };
}

/** True once a password has been chosen (first-run redirect uses this). */
export async function isSetUp(): Promise<boolean> {
  return (await getSetting<boolean>('setupDone')) === true;
}

/** Choose (or change) the parent password and mark setup complete. */
export async function setPassword(password: string): Promise<void> {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  const salt = randomBytes(SALT_BYTES);
  const hash = await deriveHash(password, salt, ITERATIONS);
  const secret: AuthSecret = {
    saltB64: toBase64(salt),
    hashB64: toBase64(hash),
    iterations: ITERATIONS,
  };
  await setSetting('auth', secret);
  await setSetting('setupDone', true);
  lock(); // changing the password re-locks; the caller unlocks explicitly
}

/** Check a candidate password against the stored hash. */
export async function verifyPassword(password: string): Promise<boolean> {
  const secret = await getSetting<AuthSecret>('auth');
  if (!secret || typeof secret.saltB64 !== 'string' || typeof secret.hashB64 !== 'string') return false;
  const iterations = typeof secret.iterations === 'number' && secret.iterations > 0 ? secret.iterations : ITERATIONS;
  let actual: Uint8Array;
  try {
    actual = await deriveHash(password, fromBase64(secret.saltB64), iterations);
  } catch {
    return false; // malformed salt/base64: treat as "wrong password"
  }
  return constantTimeEqual(actual, fromBase64(secret.hashB64));
}

/** Verify and open the admin window for UNLOCK_MS. */
export async function unlock(password: string): Promise<boolean> {
  if (!(await verifyPassword(password))) return false;
  await upgradeIterations(password);
  session().setItem(UNLOCK_KEY, String(now() + UNLOCK_MS));
  return true;
}

/**
 * The password is correct, so we may re-hash it: a row written under an older (lower)
 * round count is rewritten at `ITERATIONS` with a fresh salt (SEC-GATE-ITER). Best-effort
 * — a failure here must not turn a correct password into a locked admin screen.
 */
async function upgradeIterations(password: string): Promise<void> {
  let secret: AuthSecret | undefined;
  try {
    secret = await getSetting<AuthSecret>('auth');
  } catch {
    return;
  }
  if (!secret || typeof secret.hashB64 !== 'string') return;
  const stored = typeof secret.iterations === 'number' && secret.iterations > 0 ? secret.iterations : 0;
  if (stored >= ITERATIONS) return;
  try {
    const salt = randomBytes(SALT_BYTES);
    const hash = await deriveHash(password, salt, ITERATIONS);
    await setSetting('auth', { saltB64: toBase64(salt), hashB64: toBase64(hash), iterations: ITERATIONS });
  } catch {
    /* still unlocked with the old hash; the next unlock tries again */
  }
}

/** True while the admin window is open. */
export function isUnlocked(): boolean {
  const raw = Number(session().getItem(UNLOCK_KEY));
  return Number.isFinite(raw) && raw > now();
}

/** Close the admin window immediately. */
export function lock(): void {
  session().removeItem(UNLOCK_KEY);
}

/** Extend an already-unlocked session; no-op while locked. */
export function touch(): void {
  if (!isUnlocked()) return;
  session().setItem(UNLOCK_KEY, String(now() + UNLOCK_MS));
}

/** Milliseconds left in the unlock window (0 when locked/expired). */
export function unlockedForMs(): number {
  const raw = Number(session().getItem(UNLOCK_KEY));
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, raw - now());
}
