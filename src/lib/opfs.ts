/**
 * OPFS (Origin Private File System) helpers.
 *
 * Paths are '/'-separated and relative to the OPFS root (a leading slash is
 * tolerated and ignored). Segments named '..' are rejected, as are segments
 * containing a NUL or a backslash and Windows drive segments (`C:`) — nothing
 * can escape the root through a path we build.
 *
 * Two backends implement the same API:
 *   'opfs'   — navigator.storage.getDirectory() (real browser storage).
 *              Writes go through FileSystemFileHandle.createWritable(), which
 *              is Baseline-since-2025 (Chrome 86 / Firefox 111 / Safari 26).
 *   'memory' — an in-process tree of Blobs, used automatically when OPFS is not
 *              available (jsdom unit tests, insecure contexts) and forced by
 *              tests via __setOpfsBackend('memory'). Data does not survive a
 *              reload; estimate() reports a fabricated 1 GiB quota.
 *
 * Errors are DOMException-flavoured so callers can switch on `err.name`:
 *   NotFoundError            — path (or its parent directory) is not there
 *   TypeMismatchError        — the name exists but holds the other kind of entry
 *   InvalidModificationError — remove() of a non-empty directory without {recursive}
 *   plain Error              — unsafe path (traversal, drive letter, NUL, backslash)
 *
 * fileUrl() hands out object URLs; callers must URL.revokeObjectURL() them.
 *
 * API docs relied on:
 *   https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
 *   https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable
 *   https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/FileSystemHandle
 */

export type OpfsBackendName = 'memory' | 'opfs';

export type WriteData = Blob | ArrayBuffer | ReadableStream<Uint8Array>;

/**
 * What `estimate()` reports. Browsers differ: Chrome adds `usageDetails` but no
 * `persisted` (use `navigator.storage.persisted()` for that), so both extras are
 * optional here. The memory backend reports `persisted: false`.
 */
export type StorageUsage = StorageEstimate & {
  usageDetails?: Record<string, number>;
  persisted?: boolean;
};

export interface DirEntry {
  name: string;
  kind: 'file' | 'directory';
  /** Byte size, present for files when the backend knows it. */
  size?: number;
}

/** A directory handle with the same operations as the module-level helpers. */
export interface DirHandle {
  /** Normalised relative path of this directory ('' is the root). */
  readonly path: string;
  getDir(path: string, create?: boolean): Promise<DirHandle>;
  writeFile(path: string, data: WriteData): Promise<void>;
  readFile(path: string): Promise<File>;
  exists(path: string): Promise<boolean>;
  listDir(path: string): Promise<DirEntry[]>;
  dirSize(path: string): Promise<number>;
  fileUrl(path: string): Promise<string>;
  remove(path: string, opts?: { recursive?: boolean }): Promise<void>;
}

/** Minimal directory abstraction both backends implement. */
interface DirLike {
  getDirectory(name: string, create: boolean): Promise<DirLike | null>;
  getFile(name: string): Promise<File | null>;
  putFile(name: string, data: WriteData): Promise<void>;
  entries(): Promise<DirEntry[]>;
  remove(name: string, recursive: boolean): Promise<void>;
}

interface Backend {
  name: OpfsBackendName;
  root(): Promise<DirLike>;
  estimate(): Promise<StorageUsage>;
  requestPersist(): Promise<boolean>;
}

/** Error thrown for missing files/directories (callers can test `.name`). */
function notFound(what: string, path: string): Error {
  const err = new Error(`${what} not found: ${path}`);
  err.name = 'NotFoundError';
  return err;
}

function typeMismatch(kind: 'file' | 'directory', path: string): Error {
  const err = new Error(`${path} exists but is not a ${kind}`);
  err.name = 'TypeMismatchError';
  return err;
}

/** True for the DOMException browsers raise when a name holds the other kind of entry. */
function isTypeMismatch(err: unknown): boolean {
  return (err as { name?: string })?.name === 'TypeMismatchError';
}

/** Browsers refuse to removeEntry() a non-empty directory without {recursive}. */
function isNotEmptyError(err: unknown): boolean {
  return (err as { name?: string })?.name === 'InvalidModificationError';
}

function notEmpty(name: string): Error {
  const err = new Error(`Directory not empty: ${name} (pass {recursive: true})`);
  err.name = 'InvalidModificationError';
  return err;
}

/** Split + sanitise a relative path into safe segments. */
export function splitPath(path: string): string[] {
  if (typeof path !== 'string') throw new TypeError(`Path must be a string, got ${typeof path}`);
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue; // tolerates leading/duplicate slashes
    if (segment === '..') throw new Error(`Path traversal is not allowed: ${path}`);
    if (segment.includes('\0') || segment.includes('\\')) {
      throw new Error(`Invalid path segment ${JSON.stringify(segment)} in ${JSON.stringify(path)}`);
    }
    if (/^[a-zA-Z]:$/.test(segment)) {
      throw new Error(`Drive-relative path is not allowed: ${path}`);
    }
    out.push(segment);
  }
  return out;
}

function joinPath(...parts: string[]): string {
  return parts.filter((p) => p !== '' && p !== '.').join('/');
}

function dirAndBase(path: string): { dir: string; base: string } {
  const parts = splitPath(path);
  if (parts.length === 0) throw new Error(`Path must name a file: ${JSON.stringify(path)}`);
  const base = parts[parts.length - 1];
  return { dir: parts.slice(0, -1).join('/'), base };
}

async function resolveDir(backend: Backend, path: string, create: boolean): Promise<DirLike> {
  let dir = await backend.root();
  for (const segment of splitPath(path)) {
    const child = await dir.getDirectory(segment, create);
    if (child === null) throw notFound('Directory', joinPath(path));
    dir = child;
  }
  return dir;
}

class Dir implements DirHandle {
  constructor(
    private readonly backend: Backend,
    readonly path: string,
  ) {}

  async getDir(path: string, create = true): Promise<DirHandle> {
    const joined = joinPath(this.path, path);
    await resolveDir(this.backend, joined, create);
    return new Dir(this.backend, joined);
  }

  async writeFile(path: string, data: WriteData): Promise<void> {
    const { dir, base } = dirAndBase(path);
    const parent = await resolveDir(this.backend, joinPath(this.path, dir), true);
    await parent.putFile(base, data);
  }

  async readFile(path: string): Promise<File> {
    const { dir, base } = dirAndBase(path);
    const parent = await resolveDir(this.backend, joinPath(this.path, dir), false);
    const file = await parent.getFile(base);
    if (file === null) {
      if ((await parent.getDirectory(base, false)) !== null) {
        throw typeMismatch('file', joinPath(this.path, path));
      }
      throw notFound('File', joinPath(this.path, path));
    }
    return file;
  }

  async exists(path: string): Promise<boolean> {
    try {
      const segments = splitPath(path);
      if (segments.length === 0) return true; // the root always exists
      const base = segments[segments.length - 1];
      const parent = await resolveDir(this.backend, joinPath(this.path, segments.slice(0, -1).join('/')), false);
      if (await parent.getFile(base)) return true;
      return (await parent.getDirectory(base, false)) !== null;
    } catch (err) {
      if ((err as Error).name === 'NotFoundError') return false;
      throw err;
    }
  }

  async listDir(path: string): Promise<DirEntry[]> {
    const dir = await resolveDir(this.backend, joinPath(this.path, path), false);
    const entries = await dir.entries();
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  }

  async dirSize(path: string): Promise<number> {
    const dir = await resolveDir(this.backend, joinPath(this.path, path), false);
    return sizeOfDir(dir);
  }

  async fileUrl(path: string): Promise<string> {
    return objectUrlFor(await this.readFile(path));
  }

  async remove(path: string, opts: { recursive?: boolean } = {}): Promise<void> {
    const segments = splitPath(path);
    if (segments.length === 0) throw new Error('Refusing to remove the OPFS root');
    const parent = await resolveDir(this.backend, joinPath(this.path, segments.slice(0, -1).join('/')), false);
    await parent.remove(segments[segments.length - 1], opts.recursive === true);
  }
}

async function sizeOfDir(dir: DirLike): Promise<number> {
  let total = 0;
  for (const entry of await dir.entries()) {
    if (entry.kind === 'file') {
      total += entry.size ?? (await dir.getFile(entry.name))?.size ?? 0;
    } else {
      const child = await dir.getDirectory(entry.name, false);
      if (child) total += await sizeOfDir(child);
    }
  }
  return total;
}

/** Duck-typed: jsdom's Blob has no stream() and realms differ, so `instanceof` is not enough. */
function isBlob(data: WriteData): data is Blob {
  const maybe = data as Blob;
  return (
    typeof maybe === 'object' &&
    maybe !== null &&
    typeof maybe.arrayBuffer === 'function' &&
    typeof maybe.size === 'number' &&
    typeof maybe.type === 'string'
  );
}

function isReadableStream(data: WriteData): data is ReadableStream<Uint8Array> {
  return typeof (data as ReadableStream<Uint8Array>)?.getReader === 'function';
}

/** Object URL for a file; throws a clear error where object URLs don't exist (jsdom). */
async function objectUrlFor(file: File): Promise<string> {
  if (typeof URL !== 'function' || typeof URL.createObjectURL !== 'function') {
    throw new Error('URL.createObjectURL is unavailable in this environment');
  }
  return URL.createObjectURL(file);
}

// ---------------------------------------------------------------------------
// memory backend
// ---------------------------------------------------------------------------

interface MemDir {
  kind: 'dir';
  children: Map<string, MemNode>;
}
interface MemFile {
  kind: 'file';
  blob: Blob;
}
type MemNode = MemDir | MemFile;

const MEMORY_QUOTA_BYTES = 1024 * 1024 * 1024;

let memoryRoot: MemDir = { kind: 'dir', children: new Map() };

function memDirLike(node: MemDir): DirLike {
  return {
    async getDirectory(name: string, create: boolean): Promise<DirLike | null> {
      const child = node.children.get(name);
      if (child === undefined) {
        if (!create) return null;
        const created: MemDir = { kind: 'dir', children: new Map() };
        node.children.set(name, created);
        return memDirLike(created);
      }
      if (child.kind !== 'dir') {
        if (!create) return null;
        throw typeMismatch('directory', name);
      }
      return memDirLike(child);
    },
    async getFile(name: string): Promise<File | null> {
      const child = node.children.get(name);
      if (child === undefined || child.kind !== 'file') return null;
      return new File([child.blob], name, { type: child.blob.type });
    },
    async putFile(name: string, data: WriteData): Promise<void> {
      node.children.set(name, { kind: 'file', blob: await toBlob(data) });
    },
    async entries(): Promise<DirEntry[]> {
      const out: DirEntry[] = [];
      for (const [name, child] of node.children) {
        out.push(child.kind === 'file' ? { name, kind: 'file', size: child.blob.size } : { name, kind: 'directory' });
      }
      return out;
    },
    async remove(name: string, recursive: boolean): Promise<void> {
      const child = node.children.get(name);
      if (child === undefined) throw notFound('Entry', name);
      if (child.kind === 'dir' && !recursive && child.children.size > 0) {
        throw notEmpty(name);
      }
      node.children.delete(name);
    },
  };
}

async function toBlob(data: WriteData): Promise<Blob> {
  if (isBlob(data)) return data;
  if (data instanceof ArrayBuffer) return new Blob([data]);
  if (isReadableStream(data)) {
    const chunks = await collectStream(data);
    return new Blob(chunks);
  }
  throw new TypeError('writeFile expects a Blob, ArrayBuffer or ReadableStream<Uint8Array>');
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<BlobPart[]> {
  const chunks: BlobPart[] = [];
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value !== undefined) chunks.push(value as unknown as BlobPart);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

function memoryBytes(node: MemNode = memoryRoot): number {
  if (node.kind === 'file') return node.blob.size;
  let total = 0;
  for (const child of node.children.values()) total += memoryBytes(child);
  return total;
}

const memoryBackend: Backend = {
  name: 'memory',
  async root() {
    return memDirLike(memoryRoot);
  },
  async estimate() {
    return { usage: memoryBytes(), quota: MEMORY_QUOTA_BYTES, persisted: false };
  },
  async requestPersist() {
    return false;
  },
};

/** Wipe the in-memory fallback tree (test helper). */
export function __resetMemoryOpfs(): void {
  memoryRoot = { kind: 'dir', children: new Map() };
}

// ---------------------------------------------------------------------------
// opfs backend
// ---------------------------------------------------------------------------

/** TS's DOM lib omits the iterator members browsers actually have on directory handles. */
type DirectoryCursor = AsyncIterableIterator<[string, FileSystemFileHandle | FileSystemDirectoryHandle]>;
type IterableDirectoryHandle = { entries(): DirectoryCursor };

function isNotFoundError(err: unknown): boolean {
  const name = (err as { name?: string })?.name;
  return name === 'NotFoundError' || name === 'FileNotFoundError';
}

function nativeDirLike(handle: FileSystemDirectoryHandle): DirLike {
  return {
    async getDirectory(name: string, create: boolean): Promise<DirLike | null> {
      try {
        return nativeDirLike(await handle.getDirectoryHandle(name, { create }));
      } catch (err) {
        if (isNotFoundError(err)) return null;
        if (isTypeMismatch(err) && !create) return null;
        throw err;
      }
    },
    async getFile(name: string): Promise<File | null> {
      try {
        const fileHandle = await handle.getFileHandle(name, { create: false });
        return await fileHandle.getFile();
      } catch (err) {
        if (isNotFoundError(err) || isTypeMismatch(err)) return null;
        throw err;
      }
    },
    async putFile(name: string, data: WriteData): Promise<void> {
      const fileHandle = await handle.getFileHandle(name, { create: true });
      await writeToNative(fileHandle, data);
    },
    async entries(): Promise<DirEntry[]> {
      const out: DirEntry[] = [];
      const cursor = handle as unknown as IterableDirectoryHandle;
      for await (const [name, child] of cursor.entries()) {
        if (child.kind === 'file') {
          const file = await (child as FileSystemFileHandle).getFile();
          out.push({ name, kind: 'file', size: file.size });
        } else {
          out.push({ name, kind: 'directory' });
        }
      }
      return out;
    },
    async remove(name: string, recursive: boolean): Promise<void> {
      try {
        await handle.removeEntry(name, { recursive });
      } catch (err) {
        if (isNotFoundError(err)) throw notFound('Entry', name);
        if (isNotEmptyError(err) && !recursive) throw notEmpty(name);
        throw err;
      }
    },
  };
}

/**
 * Write `data` to a native file handle. Streams are pumped chunk-by-chunk so a
 * 300 MB disk image never lands fully in memory.
 */
async function writeToNative(handle: FileSystemFileHandle, data: WriteData): Promise<void> {
  if (typeof handle.createWritable !== 'function') {
    throw new Error(
      'FileSystemFileHandle.createWritable() is unavailable; OPFS writes need Chrome 86+, Firefox 111+ or Safari 16.4+',
    );
  }
  const writable = await handle.createWritable();
  try {
    if (isBlob(data)) {
      await writable.write(data);
    } else if (data instanceof ArrayBuffer) {
      await writable.write(data);
    } else if (isReadableStream(data)) {
      const reader = data.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value !== undefined) await writable.write(value as BlobPart as BufferSource);
        }
      } finally {
        reader.releaseLock();
      }
    } else {
      throw new TypeError('writeFile expects a Blob, ArrayBuffer or ReadableStream<Uint8Array>');
    }
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => undefined);
    throw err;
  }
}

function opfsBackend(): Backend {
  return {
    name: 'opfs',
    async root() {
      const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
      if (!storage || typeof storage.getDirectory !== 'function') {
        throw new Error('OPFS is unavailable (navigator.storage.getDirectory missing)');
      }
      return nativeDirLike(await storage.getDirectory());
    },
    async estimate() {
      const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
      if (!storage || typeof storage.estimate !== 'function') return { quota: 0, usage: 0 };
      return storage.estimate();
    },
    async requestPersist() {
      const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
      if (!storage || typeof storage.persist !== 'function') return false;
      return storage.persist();
    },
  };
}

// ---------------------------------------------------------------------------
// backend selection + public API
// ---------------------------------------------------------------------------

function opfsAvailable(): boolean {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  return typeof storage?.getDirectory === 'function';
}

let forced: OpfsBackendName | null = null;

/** Backend actually in use right now ('opfs' when the browser offers OPFS). */
export function __getOpfsBackend(): OpfsBackendName {
  return forced ?? (opfsAvailable() ? 'opfs' : 'memory');
}

/** Force a backend (tests); pass 'opfs' to demand real OPFS and fail loudly if absent. */
export function __setOpfsBackend(name: OpfsBackendName | null): void {
  forced = name;
}

function backend(): Backend {
  return __getOpfsBackend() === 'opfs' ? opfsBackend() : memoryBackend;
}

export async function getDir(path = '', create = true): Promise<DirHandle> {
  const active = backend();
  const normalized = splitPath(path).join('/');
  await resolveDir(active, normalized, create);
  return new Dir(active, normalized);
}

export async function writeFile(path: string, data: WriteData): Promise<void> {
  await (await getDir(dirOf(path), true)).writeFile(basenameOf(path), data);
}

export async function readFile(path: string): Promise<File> {
  return (await getDir(dirOf(path), false)).readFile(basenameOf(path));
}

export async function exists(path: string): Promise<boolean> {
  try {
    return await (await getDir(dirOf(path), false)).exists(basenameOf(path));
  } catch (err) {
    if ((err as Error).name === 'NotFoundError') return false;
    throw err;
  }
}

export async function listDir(path: string): Promise<DirEntry[]> {
  return (await getDir(path, false)).listDir('');
}

export async function dirSize(path: string): Promise<number> {
  return (await getDir(path, false)).dirSize('');
}

export async function fileUrl(path: string): Promise<string> {
  return (await getDir(dirOf(path), false)).fileUrl(basenameOf(path));
}

export async function remove(path: string, opts: { recursive?: boolean } = {}): Promise<void> {
  await (await getDir(dirOf(path), false)).remove(basenameOf(path), opts);
}

export async function estimate(): Promise<StorageUsage> {
  return backend().estimate();
}

export async function requestPersist(): Promise<boolean> {
  return backend().requestPersist();
}

function dirOf(path: string): string {
  return dirAndBase(path).dir;
}

function basenameOf(path: string): string {
  return dirAndBase(path).base;
}
