/**
 * Acquisition: download one file into OPFS, resumably and with verification.
 *
 * Contract (docs/ARCHITECTURE.md, docs/adr/0003-acquisition.md):
 *   - bytes always land in `<opfsPath>.part` first, and only after size + sha1/md5 have been
 *     verified is the file renamed to `opfsPath`. A half-written file is never mistaken for
 *     an installed one;
 *   - an interrupted download keeps its `.part` plus a sidecar `<opfsPath>.part.json`
 *     ({url, etag, bytes}); the next call resumes with `Range: bytes=<bytes>-` and
 *     `If-Range: <etag>`. A 200 answer instead of 206 means the validator went stale (or the
 *     server ignores ranges) and we restart from zero — RFC 7233 §3.2;
 *   - hashing is incremental, so we never hold a 300 MB disk image in memory. On resume the
 *     existing `.part` is re-hashed first, which is O(size) once and cheaper than redownloading;
 *   - `signal` pauses cleanly: data written so far is committed, the sidecar updated, and the
 *     error you get back has `name === 'AbortError'`.
 *
 * Archive.org hides CORS on `/download/`, so `url` is normally a same-origin relay URL from
 * src/lib/archive.ts `relayUrl()`; `importLocalFile()` covers the manual path where the parent
 * dropped a folder on the machine.
 *
 * APIs relied on (read 2026-12-06):
 *   https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable
 *   https://developer.mozilla.org/en-US/docs/Web/API/FileSystemWritableFileStream/seek
 *   https://github.com/Daninet/hash-wasm (createSHA1 / createMD5 incremental digests)
 *   https://datatracker.ietf.org/doc/html/rfc7233#section-3.2 (If-Range / 416)
 */

import { createMD5, createSHA1, type IHasher } from 'hash-wasm';
import * as opfs from './opfs';

export class VerifyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerifyError';
  }
}

export class DownloadError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'DownloadError';
    this.status = status;
  }
}

export interface DownloadOptions {
  /** Same-origin relay URL (src/lib/archive.ts relayUrl()) or any GET-able URL. */
  url: string;
  /** Final OPFS path, e.g. `games/busytown/src/Busytown.zip`. */
  opfsPath: string;
  expectedSize?: number;
  sha1?: string;
  md5?: string;
  onProgress?(done: number, total: number | null): void;
  signal?: AbortSignal;
  /** Injectable for tests; defaults to `fetch`. */
  fetchImpl?: typeof fetch;
}

export interface DownloadResult {
  bytes: number;
  sha1: string;
  md5?: string;
}

interface Sidecar {
  url: string;
  etag?: string;
  bytes: number;
  updatedAt: number;
}

const PROGRESS_INTERVAL_MS = 250; // 4 updates per second
const HASH_CHUNK_BYTES = 1024 * 1024;
const partPathOf = (opfsPath: string) => `${opfsPath}.part`;
const sidecarPathOf = (opfsPath: string) => `${opfsPath}.part.json`;

// ---------------------------------------------------------------------------
// append-only writer over either backend
// ---------------------------------------------------------------------------

interface Appender {
  write(chunk: Uint8Array): Promise<void>;
  /** Commit what was written (also the pause path — a partial file stays valid). */
  close(): Promise<void>;
}

function parentDirOf(path: string): string {
  const trimmed = path.replace(/^\/+/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash === -1 ? '' : trimmed.slice(0, slash);
}
function baseNameOf(path: string): string {
  const trimmed = path.replace(/^\/+/, '');
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

async function nativeParentDir(path: string): Promise<FileSystemDirectoryHandle | null> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  if (!storage || typeof storage.getDirectory !== 'function') return null;
  let dir = await storage.getDirectory();
  for (const segment of parentDirOf(path).split('/')) {
    if (segment === '' || segment === '.' || segment === '..') continue;
    dir = await dir.getDirectoryHandle(segment, { create: true });
  }
  return dir;
}

/**
 * Open `<path>` for appending. Uses `createWritable({keepExistingData:true})` + `seek()`
 * when real OPFS is available (opfs.ts only exposes whole-file writes); with the memory
 * backend — tests, insecure contexts — chunks are buffered and flushed as one Blob.
 */
async function openAppender(path: string, existingBytes: number): Promise<Appender> {
  await opfs.getDir(parentDirOf(path), true);
  const dir = await nativeParentDir(path);
  if (dir) {
    const handle = await dir.getFileHandle(baseNameOf(path), { create: true });
    if (typeof handle.createWritable !== 'function') {
      throw new DownloadError('FileSystemFileHandle.createWritable() is unavailable in this browser');
    }
    const writable = await handle.createWritable({ keepExistingData: existingBytes > 0 });
    if (existingBytes > 0) await writable.seek(existingBytes);
    return {
      async write(chunk) {
        await writable.write(chunk as unknown as BufferSource);
      },
      async close() {
        await writable.close();
      },
    };
  }
  // memory backend: keep the prefix, append in RAM, flush on close
  const buffered: Uint8Array[] = [];
  return {
    async write(chunk) {
      buffered.push(chunk);
    },
    async close() {
      if (buffered.length === 0) return;
      const previous = existingBytes > 0 ? await opfs.readFile(path).catch(() => null) : null;
      const parts: BlobPart[] = previous ? [previous] : [];
      for (const chunk of buffered) parts.push(chunk as unknown as BlobPart);
      buffered.length = 0;
      await opfs.writeFile(path, new Blob(parts as BlobPart[]));
    },
  };
}

/** Remove a path if present, without caring why the removal failed. */
async function removeIfExists(path: string): Promise<void> {
  try {
    await opfs.remove(path);
  } catch {
    /* nothing there */
  }
}

/**
 * SHA-1 of a file already in OPFS, streamed in 1 MB chunks (SEC-INST-HASH: the install
 * pipeline re-hashes a committed file instead of trusting its byte count).
 */
export async function sha1OfFile(file: File): Promise<string> {
  const hasher = await createSHA1();
  await hashFile(hasher, file);
  return hasher.digest('hex');
}

async function statSize(path: string): Promise<number> {
  try {
    return (await opfs.readFile(path)).size;
  } catch (err) {
    if ((err as Error).name === 'NotFoundError') return -1;
    throw err;
  }
}

async function readSidecar(opfsPath: string): Promise<Sidecar | null> {
  try {
    const file = await opfs.readFile(sidecarPathOf(opfsPath));
    const parsed = JSON.parse(await file.text()) as Partial<Sidecar>;
    if (typeof parsed.bytes !== 'number' || typeof parsed.url !== 'string') return null;
    return {
      url: parsed.url,
      etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
      bytes: parsed.bytes,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

async function writeSidecar(opfsPath: string, sidecar: Sidecar): Promise<void> {
  await opfs.writeFile(sidecarPathOf(opfsPath), new Blob([JSON.stringify(sidecar)], { type: 'application/json' }));
}

/** Feed a whole file into an already-created hasher, in bounded slices. */
async function hashFile(hasher: IHasher, file: File, onDigest?: (bytes: number) => void): Promise<void> {
  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const chunk = value as Uint8Array;
        await hasher.update(chunk);
        onDigest?.(chunk.byteLength);
      }
    }
    reader.releaseLock();
    return;
  }
  for (let offset = 0; offset < file.size; offset += HASH_CHUNK_BYTES) {
    const slice = await file.slice(offset, Math.min(offset + HASH_CHUNK_BYTES, file.size)).arrayBuffer();
    await hasher.update(new Uint8Array(slice));
    onDigest?.(slice.byteLength);
  }
}

/** Move `.part` onto the final path (native rename when the browser offers it). */
async function commitPart(opfsPath: string): Promise<void> {
  const part = partPathOf(opfsPath);
  const dir = await nativeParentDir(opfsPath);
  let moved = false;
  if (dir) {
    const handle = await dir.getFileHandle(baseNameOf(part), { create: false });
    const move = (handle as FileSystemFileHandle & { move?: (name: string) => Promise<void> }).move;
    if (typeof move === 'function') {
      try {
        await move.call(handle, baseNameOf(opfsPath));
        moved = true;
      } catch {
        moved = false; // fall through to copy+delete
      }
    }
  }
  if (!moved) {
    const file = await opfs.readFile(part);
    await opfs.writeFile(opfsPath, file);
    await removeIfExists(part);
  }
  await removeIfExists(sidecarPathOf(opfsPath));
}

function parseTotal(headers: Headers, status: number, start: number, expectedSize?: number): number | null {
  if (status === 206) {
    const match = /\/(\d+)\s*$/.exec(headers.get('content-range') ?? '');
    if (match) return Number(match[1]);
  }
  const length = headers.get('content-length');
  if (length !== null && /^\d+$/.test(length)) return start + Number(length);
  if (expectedSize !== undefined) return expectedSize;
  return null;
}

function header(headers: Headers, name: string): string | undefined {
  const value = headers.get(name);
  return value === null ? undefined : value;
}

// ---------------------------------------------------------------------------
// public API
// ---------------------------------------------------------------------------

/**
 * Download `url` into OPFS at `opfsPath`, resuming an existing `.part` when there is one.
 * Resolves with the byte count and the computed sha1; rejects with `VerifyError` when the
 * digest or size does not match (the `.part` is deleted in that case).
 */
export async function downloadToOpfs(options: DownloadOptions): Promise<DownloadResult> {
  const { url, opfsPath, expectedSize, onProgress, signal } = options;
  if (typeof opfsPath !== 'string' || opfsPath.length === 0) throw new TypeError('opfsPath is required');
  const fetchImpl = options.fetchImpl ?? fetch;
  const part = partPathOf(opfsPath);

  if (signal?.aborted) throw abortError();

  const existingSize = await statSize(part);
  let start = existingSize > 0 ? existingSize : 0;
  const sidecar = start > 0 ? await readSidecar(opfsPath) : null;
  if (start > 0 && (sidecar === null || sidecar.url !== url)) {
    // A .part from a different URL (or with no sidecar) is not ours to resume.
    await removeIfExists(part);
    await removeIfExists(sidecarPathOf(opfsPath));
    start = 0;
  }

  const headers: Record<string, string> = { accept: '*/*' };
  if (start > 0) {
    headers.range = `bytes=${start}-`;
    if (sidecar?.etag) headers['if-range'] = sidecar.etag;
  }

  const response = await fetchImpl(url, { headers, signal });
  if (!response.ok && response.status !== 416) {
    throw new DownloadError(`download failed: HTTP ${response.status} for ${url}`, response.status);
  }

  const sha1Hasher = await createSHA1();
  const md5Hasher = options.md5 ? await createMD5() : null;
  let done = start;
  let total = parseTotal(response.headers, response.status, start, expectedSize);

  if (response.status === 416) {
    // The whole file is already on disk; fall through to verification.
    total = total ?? start;
  } else if (response.status === 200 && start > 0) {
    // Stale validator or a server that ignores ranges: restart from zero.
    await removeIfExists(part);
    await removeIfExists(sidecarPathOf(opfsPath));
    start = 0;
    done = 0;
    total = parseTotal(response.headers, 200, 0, expectedSize);
  } else if (response.status === 206 && start > 0) {
    await rehashPart(sha1Hasher, part, md5Hasher);
  } else if (response.status === 200) {
    done = 0;
  }

  if (response.status !== 416 && response.body === null) {
    throw new DownloadError(`empty response body for ${url}`, response.status);
  }

  let lastProgressAt = 0;
  const report = (force = false) => {
    const now = Date.now();
    if (!onProgress) return;
    if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = now;
    onProgress(done, total);
  };

  let aborted = false;
  if (response.status !== 416 && response.body) {
    const appender = await openAppender(part, start);
    const reader = response.body.getReader();
    const onAbort = () => {
      aborted = true;
      void reader.cancel().catch(() => undefined);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    let streamError: unknown = null;
    try {
      for (;;) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        if (!value) continue;
        const chunk = value as Uint8Array;
        await appender.write(chunk);
        await sha1Hasher.update(chunk);
        if (md5Hasher) await md5Hasher.update(chunk);
        done += chunk.byteLength;
        report();
      }
    } catch (err) {
      if (!aborted) streamError = err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      try {
        // Commit what we have: on an abort this is the pause point, not garbage.
        await appender.close();
      } catch (err) {
        if (streamError === null && !aborted) streamError = err;
      }
    }
    // Remember where we got to, with the validator, so the next call can resume.
    await writeSidecar(opfsPath, {
      url,
      etag: header(response.headers, 'etag') ?? sidecar?.etag,
      bytes: done,
      updatedAt: Date.now(),
    });
    if (streamError !== null) throw streamError;
  } else {
    await rehashPart(sha1Hasher, part, md5Hasher);
  }

  report(true);
  if (aborted || signal?.aborted) throw abortError();

  const finalSize = await statSize(part);
  const bytes = finalSize >= 0 ? finalSize : done;
  if (expectedSize !== undefined && bytes !== expectedSize) {
    await removeIfExists(part);
    await removeIfExists(sidecarPathOf(opfsPath));
    throw new VerifyError(`size mismatch for ${opfsPath}: expected ${expectedSize}, got ${bytes}`);
  }
  if (total !== null && bytes !== total && total !== 0) {
    await removeIfExists(part);
    await removeIfExists(sidecarPathOf(opfsPath));
    throw new VerifyError(`truncated download for ${opfsPath}: ${bytes} of ${total} bytes`);
  }

  const digest = await sha1Hasher.digest('hex');
  if (options.sha1 && digest !== options.sha1.toLowerCase()) {
    await removeIfExists(part);
    await removeIfExists(sidecarPathOf(opfsPath));
    throw new VerifyError(`sha1 mismatch for ${opfsPath}: expected ${options.sha1.toLowerCase()}, got ${digest}`);
  }
  let md5: string | undefined;
  if (md5Hasher) {
    md5 = await md5Hasher.digest('hex');
    if (options.md5 && md5 !== options.md5.toLowerCase()) {
      await removeIfExists(part);
      await removeIfExists(sidecarPathOf(opfsPath));
      throw new VerifyError(`md5 mismatch for ${opfsPath}: expected ${options.md5.toLowerCase()}, got ${md5}`);
    }
  }

  await commitPart(opfsPath);
  return { bytes, sha1: digest, md5 };
}

/** Hash an existing `.part` into the fresh hashers before resuming. */
async function rehashPart(hasher: IHasher, part: string, md5Hasher: IHasher | null): Promise<void> {
  const file = await opfs.readFile(part);
  await hashFile(hasher, file);
  if (md5Hasher) await hashFile(md5Hasher, file);
}

/** Hash a local File, verify it, and store it at `opfsPath` (parent-driven import path). */
export async function importLocalFile(
  file: File,
  opfsPath: string,
  options: { sha1?: string; md5?: string; onProgress?(done: number, total: number | null): void } = {},
): Promise<DownloadResult> {
  const hasher = await createSHA1();
  const md5Hasher = options.md5 ? await createMD5() : null;
  let hashed = 0;
  let lastProgressAt = 0;
  const tick = (bytes: number) => {
    hashed += bytes;
    const now = Date.now();
    if (!options.onProgress || now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = now;
    options.onProgress(hashed, file.size);
  };
  await hashFile(hasher, file, tick);
  if (md5Hasher) await hashFile(md5Hasher, file);
  const sha1 = await hasher.digest('hex');
  if (options.sha1 && sha1 !== options.sha1.toLowerCase()) {
    throw new VerifyError(`sha1 mismatch for ${file.name}: expected ${options.sha1.toLowerCase()}, got ${sha1}`);
  }
  let md5: string | undefined;
  if (md5Hasher) {
    md5 = await md5Hasher.digest('hex');
    if (options.md5 && md5 !== options.md5.toLowerCase()) {
      throw new VerifyError(`md5 mismatch for ${file.name}: expected ${options.md5.toLowerCase()}, got ${md5}`);
    }
  }
  await opfs.writeFile(opfsPath, file);
  options.onProgress?.(file.size, file.size);
  return { bytes: file.size, sha1, md5 };
}

function abortError(): Error {
  const err = new Error('download aborted');
  err.name = 'AbortError';
  return err;
}
