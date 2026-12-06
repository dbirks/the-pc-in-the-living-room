/**
 * Vitest setup: run unit tests in jsdom with the browser APIs our data layer
 * needs. Everything here is a polyfill for a gap in jsdom, applied only when the
 * global is missing, so the tests exercise the same code paths as the browser.
 *
 * Gaps found by probing jsdom 31: no crypto.subtle, no URL.createObjectURL, no
 * OPFS (lib/opfs.ts therefore falls back to its memory backend automatically).
 * structuredClone and ReadableStream survive from Node via vitest's jsdom global
 * population, but ReadableStream is guarded here too for other environments.
 */
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { ReadableStream as NodeReadableStream } from 'node:stream/web';

function define(name: string, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

// WebCrypto (PBKDF2 in lib/auth.ts). jsdom's Crypto has getRandomValues only.
if (typeof globalThis.crypto?.subtle !== 'object') define('crypto', webcrypto);

if (typeof globalThis.ReadableStream !== 'function') define('ReadableStream', NodeReadableStream);

// Object URLs: jsdom implements neither createObjectURL nor blob: URLs, so we
// hand out opaque `blob:unit-test/<n>` identifiers and keep the blob in a map.
// Tests only assert that a URL string comes back; nothing fetches it.
if (typeof URL.createObjectURL !== 'function') {
  const registry = new Map<string, Blob>();
  let counter = 0;
  Object.defineProperty(URL, 'createObjectURL', {
    value: (blob: Blob) => {
      counter += 1;
      const url = `blob:unit-test/${counter}`;
      registry.set(url, blob);
      return url;
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: (url: string) => void registry.delete(url),
    configurable: true,
    writable: true,
  });
  define('__unitTestObjectUrl', (url: string) => registry.get(url));
}
