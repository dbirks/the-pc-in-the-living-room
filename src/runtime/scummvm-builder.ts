/**
 * ScummVM Builder — turns the verified source files of a recipe into the
 * directory layout the port's HTTP filesystem reads, at
 * `games/<gameId>/bundle/game/**`, plus one `index.json` per directory.
 *
 * Why this shape: docs/adr/0004-scummvm.md verified that the Emscripten port
 * reads game data through `backends/fs/emscripten/http-fs.cpp`, which resolves a
 * directory by fetching `<dir>/index.json` (`{"file.ext": bytes, "dir": {}}`,
 * optional `"baseUrl"`) and then fetches every listed file whole — so the sizes
 * in that manifest must be exact. docs/adr/0008-scummvm-integration.md records
 * the product decisions on top of it (what writes the manifests, how the game
 * directory is reached through `/opfs/`, why the recipe carries the game id).
 *
 * Streaming: `fflate`'s `Unzip` parses local headers as bytes arrive and hands
 * over one decompressed file at a time; the next chunk is only read after this
 * one's files have been written to OPFS, so an 11 MB `PUTTMOON.TLK` costs 11 MB
 * of memory and never the whole archive plus its uncompressed form.
 *
 * Integrity: extraction is *not* checksummed here (fflate's streaming reader
 * neither verifies nor exposes the entries' CRC32). It does not need to be: the
 * installer verified the archive's sha1 against the recipe while streaming it
 * into OPFS (src/lib/acquire.ts), and inflation of intact bytes is
 * deterministic. A damaged archive therefore fails the download step, not this
 * one — with one exception we do guard: an entry claiming a huge size.
 *
 * Recipe build input (`recipe.build`):
 *
 *   target     required, the ScummVM game id: it becomes the ini domain, the
 *              direct-launch positional and the save-file prefix (`puttmoon`)
 *   subdir     optional: the folder *inside the zip* that holds the data
 *              (`PUTTMOON.zip` keeps its files under `PUTTMOON/`)
 *   engine     optional, defaults to `scumm`
 *   platform   optional, defaults to `dos`
 *   language   optional, defaults to `en`
 *   sources    optional: which downloaded files to unpack (default: every
 *              source whose role is `game`); several archives merge into one
 *              game directory (floppy + CD of the same title)
 *   extraArgs  optional: extra ScummVM command-line arguments
 *
 * APIs read 2026-12-07:
 *   node_modules/fflate/lib/index.d.ts — `Unzip`, `UnzipFile.ondata/start/terminate`
 *   https://raw.githubusercontent.com/scummvm/scummvm/master/backends/fs/emscripten/http-fs.cpp — index.json + baseUrl
 *   https://raw.githubusercontent.com/scummvm/scummvm/master/dists/emscripten/build-make_http_index.py — the reference manifest writer
 */
import { Unzip, UnzipInflate, type UnzipFile } from 'fflate';
import type { Builder, Recipe } from '../catalog/types';
import { dirSize, readFile, remove, writeFile } from '../lib/opfs';
import type { LaunchConfig } from '../lib/types';

/** Directory below `games/<gameId>/` that becomes the ScummVM game directory. */
export const GAME_DIR = 'bundle/game';
/** OPFS-relative path of the game directory for a game. */
export function gameDirPath(gameId: string): string {
  return `games/${gameId}/${GAME_DIR}`;
}

/** An entry that claims to be larger than this is not written (a zip can lie). */
const MAX_ENTRY_BYTES = 512 * 1024 * 1024;
/** Chunk size when a Blob has no stream() (jsdom) — 1 MB at a time. */
const READ_CHUNK = 1024 * 1024;

/**
 * lib/opfs.ts accepts Blob | ArrayBuffer | ReadableStream; handing it a
 * Uint8Array would depend on `instanceof ArrayBuffer` across realms (jsdom's
 * ArrayBuffer is not Node's), so everything goes through a Blob, which the
 * library checks structurally.
 */
export function blobOf(bytes: Uint8Array): Blob {
  // Every array this module builds is freshly allocated, so its buffer is a
  // plain ArrayBuffer (never a SharedArrayBuffer) and can be a BlobPart.
  return new Blob([bytes as Uint8Array<ArrayBuffer>]);
}

export interface ScummvmBuildSpec {
  target: string;
  subdir?: string;
  engine: string;
  platform: string;
  language: string;
  sources?: string[];
  extraArgs?: string[];
}

/** Recipe we cannot build; the installer shows the message to the parent. */
export class ScummvmBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScummvmBuildError';
  }
}

/** Validate the `build` object of a recipe (it arrives as `Record<string, unknown>`). */
export function parseScummvmBuild(build: Record<string, unknown>): ScummvmBuildSpec {
  const target = build['target'];
  if (typeof target !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(target)) {
    throw new ScummvmBuildError(
      `scummvm recipe needs the ScummVM game id as build.target (letters, digits, dot, dash, underscore), got ${JSON.stringify(target)}`,
    );
  }
  const text = (key: string, fallback: string): string => {
    const value = build[key];
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value !== 'string') throw new ScummvmBuildError(`scummvm build.${key} must be a string`);
    return value;
  };
  const spec: ScummvmBuildSpec = {
    target,
    engine: text('engine', 'scumm'),
    platform: text('platform', 'dos'),
    language: text('language', 'en'),
  };

  const subdir = build['subdir'];
  if (subdir !== undefined && subdir !== null && subdir !== '') {
    if (typeof subdir !== 'string') throw new ScummvmBuildError('scummvm build.subdir must be a string');
    const clean = normalizeEntryPath(subdir);
    if (clean === null) throw new ScummvmBuildError(`scummvm build.subdir is not a safe path: ${subdir}`);
    spec.subdir = clean;
  }

  const sources = build['sources'];
  if (sources !== undefined) {
    if (!Array.isArray(sources) || sources.length === 0 || !sources.every((name) => typeof name === 'string')) {
      throw new ScummvmBuildError('scummvm build.sources must be a non-empty array of file names');
    }
    spec.sources = sources as string[];
  }

  const extraArgs = build['extraArgs'];
  if (extraArgs !== undefined) {
    if (!Array.isArray(extraArgs) || !extraArgs.every((arg) => typeof arg === 'string')) {
      throw new ScummvmBuildError('scummvm build.extraArgs must be an array of strings');
    }
    // The command line reaches ScummVM through the host page's URL fragment,
    // which the build splits on spaces, so an argument may not contain one.
    const bad = (extraArgs as string[]).find((arg) => arg === '' || /\s/.test(arg));
    if (bad !== undefined) {
      throw new ScummvmBuildError(`scummvm build.extraArgs holds an empty or spaced argument (${JSON.stringify(bad)})`);
    }
    spec.extraArgs = extraArgs as string[];
  }
  return spec;
}

/**
 * An archive entry name → a safe relative path, or null when it tries to escape
 * (absolute, `..`, drive-qualified, NUL). Exported for the unit tests.
 */
export function normalizeEntryPath(name: string): string | null {
  const unified = name.replace(/\\/g, '/');
  if (unified.startsWith('/') || unified.includes('\0')) return null;
  const parts = unified.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0) return null;
  if (parts.some((part) => part === '..' || /^[A-Za-z]:$/.test(part) || part.includes(':'))) return null;
  return parts.join('/');
}

/** Junk that Finder or a zip tool leaves behind. */
function isJunk(path: string): boolean {
  return path
    .split('/')
    .some((part) => part.startsWith('__MACOSX') || part.startsWith('.') || part.toLowerCase() === 'thumbs.db');
}

/** Strip `subdir/` (case-insensitively); null when the entry is not below it. */
function underSubdir(path: string, subdir: string | undefined): string | null {
  if (subdir === undefined) return path;
  const needle = subdir.toLowerCase();
  const lower = path.toLowerCase();
  if (!lower.startsWith(`${needle}/`)) return null; // also drops the folder entry itself
  return path.slice(needle.length + 1);
}

/**
 * The archive as a stream of chunks: `Blob.stream()` where the engine has it,
 * otherwise `slice()` + `arrayBuffer()` in 1 MB pieces (jsdom implements the
 * second and not the first, and a slice never holds the whole archive either).
 */
function fileChunks(file: File): ReadableStream<Uint8Array> {
  if (typeof file.stream === 'function') return file.stream() as ReadableStream<Uint8Array>;
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (offset >= file.size) {
        controller.close();
        return;
      }
      const end = Math.min(offset + READ_CHUNK, file.size);
      const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      offset = end;
      controller.enqueue(bytes);
    },
  });
}

/**
 * Unpack one source archive, calling `onFile` for every extracted file (in
 * archive order, awaited before the next chunk is read) and `onBytes` with the
 * compressed byte count seen so far. Returns the number of files extracted.
 */
export async function unpackArchive(
  file: File,
  spec: ScummvmBuildSpec,
  onFile: (path: string, bytes: Uint8Array) => void | Promise<void>,
  onBytes: (compressedDone: number) => void,
): Promise<number> {
  let queue: Promise<void> = Promise.resolve();
  let failure: unknown = null;
  let files = 0;
  let done = 0;

  const unzipper = new Unzip((entry: UnzipFile) => {
    if (failure !== null) return;
    if (entry.compression !== 0 && entry.compression !== 8) {
      failure = new ScummvmBuildError(
        `${file.name}: ${entry.name} uses unsupported compression method ${entry.compression} (only store and deflate)`,
      );
      entry.terminate();
      return;
    }
    if (entry.name.endsWith('/')) return; // directory entry: implied by the file paths
    const raw = normalizeEntryPath(entry.name);
    if (raw === null || raw === '' || isJunk(raw)) return;
    const relativePath = underSubdir(raw, spec.subdir);
    if (relativePath === null || relativePath === '') return;

    const chunks: Uint8Array[] = [];
    // fflate's streaming handler signature is (err, data, final).
    entry.ondata = (err, data, final) => {
      if (failure !== null) return;
      if (err) {
        failure = new ScummvmBuildError(`${file.name}: ${entry.name}: ${err.message}`);
        return;
      }
      if (data.length > 0) chunks.push(data);
      if (!final) return;
      const size = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      if (size > MAX_ENTRY_BYTES) {
        failure = new ScummvmBuildError(`${file.name}: ${entry.name} claims ${size} bytes, which is too large`);
        return;
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      chunks.length = 0;
      files += 1;
      const path = relativePath;
      // Writes run one at a time, so decompression never runs ahead of OPFS.
      queue = queue.then(async () => {
        try {
          await onFile(path, bytes);
        } catch (err) {
          failure ??= err;
        }
      });
    };
    // fflate only fills the stream once it is started (that is how a caller can
    // skip a file without decompressing it).
    entry.start();
  });
  // Stored entries are built in; deflate entries need this decoder.
  unzipper.register(UnzipInflate);

  const reader = fileChunks(file).getReader();
  try {
    for (;;) {
      const { done: finished, value } = await reader.read();
      if (finished) break;
      if (value === undefined) continue;
      unzipper.push(value, false);
      done += value.byteLength;
      onBytes(done);
      if (failure !== null) throw failure;
      // Give the pending write a turn so memory stays at ~one file.
      await queue;
      queue = Promise.resolve();
    }
    unzipper.push(new Uint8Array(0), true);
  } catch (err) {
    throw failure ?? err;
  } finally {
    reader.releaseLock();
  }

  await queue;
  if (failure !== null) throw failure;
  if (files === 0) {
    throw new ScummvmBuildError(
      spec.subdir === undefined
        ? `${file.name} holds no files we can use`
        : `${file.name} holds no files under ${spec.subdir}/ (check the recipe's build.subdir)`,
    );
  }
  return files;
}

/**
 * The `index.json` for one directory: files carry their byte size, subdirs an
 * empty object, sorted by name. Same output as upstream's
 * dists/emscripten/build-make_http_index.py, which the spike used
 * (docs/adr/0004-scummvm.md). Exported for the unit tests.
 */
export function httpIndex(children: ReadonlyMap<string, number | true>): Record<string, number | Record<string, never>> {
  const out: Record<string, number | Record<string, never>> = {};
  for (const [name, value] of [...children.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    out[name] = value === true ? {} : value;
  }
  return out;
}

/** Collect `a/b/c.txt` into per-directory child maps so every manifest can be written. */
class Tree {
  private readonly dirs = new Map<string, Map<string, number | true>>();
  private fileBytes = 0;

  add(path: string, size: number): void {
    const parts = path.split('/');
    let parent = '';
    for (let i = 0; i < parts.length - 1; i += 1) {
      const name = parts[i]!;
      this.dirOf(parent).set(name, true);
      parent = parent === '' ? name : `${parent}/${name}`;
    }
    this.dirOf(parent).set(parts[parts.length - 1]!, size);
    this.fileBytes += size;
  }

  get bytes(): number {
    return this.fileBytes;
  }

  private dirOf(dir: string): Map<string, number | true> {
    let map = this.dirs.get(dir);
    if (map === undefined) {
      map = new Map();
      this.dirs.set(dir, map);
    }
    return map;
  }

  /** Deepest first, so a parent's manifest can be written after its children exist. */
  directories(): string[] {
    return [...this.dirs.keys()].sort(
      (a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b),
    );
  }

  manifest(dir: string): Record<string, number | Record<string, never>> {
    return httpIndex(this.dirs.get(dir) ?? new Map());
  }
}

type ProgressFn = (fraction: number, label: string) => void;

async function build(
  gameId: string,
  recipe: Recipe,
  onProgress?: ProgressFn,
): Promise<{ launch: LaunchConfig; sizeBytes: number }> {
  const spec = parseScummvmBuild(recipe.build);
  const wanted =
    spec.sources ?? recipe.sources.filter((source) => source.role === 'game').map((source) => source.name);
  if (wanted.length === 0) throw new ScummvmBuildError(`the scummvm recipe ${recipe.id} has no game files`);
  const sizeOf = (name: string): number => recipe.sources.find((source) => source.name === name)?.size ?? 0;
  const totalBytes = wanted.reduce((sum, name) => sum + sizeOf(name), 0);

  const root = gameDirPath(gameId);
  // Start from a clean directory: a rebuilt game must not leave old files (or
  // stale index.json entries pointing at them) behind.
  try {
    await remove(root, { recursive: true });
  } catch (err) {
    if ((err as Error).name !== 'NotFoundError') throw err;
  }

  const tree = new Tree();
  const written = new Set<string>();
  let doneBytes = 0;
  let archiveIndex = 0;

  for (const name of wanted) {
    archiveIndex += 1;
    const label = `unpacking ${name} (${archiveIndex} of ${wanted.length})`;
    let file: File;
    try {
      file = await readFile(`games/${gameId}/src/${name}`);
    } catch (err) {
      throw new ScummvmBuildError(`source file ${name} is missing (${String(err)})`);
    }
    const base = doneBytes;
    const report = (compressed: number): void => {
      const fraction = totalBytes > 0 ? (base + compressed) / totalBytes : 1;
      onProgress?.(Math.min(0.9, fraction * 0.9), label);
    };
    await unpackArchive(
      file,
      spec,
      (path, bytes) => {
        const key = path.toLowerCase();
        if (written.has(key)) return; // a case-only duplicate makes the manifest ambiguous
        written.add(key);
        tree.add(path, bytes.byteLength);
        return writeFile(`${root}/${path}`, blobOf(bytes));
      },
      report,
    );
    doneBytes = base + sizeOf(name);
  }

  if (written.size === 0) throw new ScummvmBuildError(`${recipe.id}: nothing was unpacked`);

  onProgress?.(0.95, 'writing index.json');
  let manifestBytes = 0;
  for (const dir of tree.directories()) {
    const manifest = JSON.stringify(tree.manifest(dir));
    const path = `${root}${dir === '' ? '' : `/${dir}`}/index.json`;
    const encoded = new TextEncoder().encode(manifest);
    await writeFile(path, blobOf(encoded));
    manifestBytes += encoded.length;
  }

  // Trust the filesystem over our own arithmetic (OPFS may round).
  let sizeBytes = tree.bytes + manifestBytes;
  try {
    sizeBytes = await dirSize(root);
  } catch {
    /* memory backend without a directory listing: keep the computed size */
  }

  onProgress?.(1, 'ready');
  const launch: LaunchConfig = {
    gameDir: root,
    target: spec.target,
    engine: spec.engine,
    platform: spec.platform,
    language: spec.language,
    files: written.size,
  };
  if (spec.extraArgs !== undefined) launch['extraArgs'] = spec.extraArgs;
  return { launch, sizeBytes };
}

export const scummvmBuilder: Builder = {
  kind: 'scummvm',
  build,
};

/** Can this browser run the ScummVM wasm build at all? (Shelf + diagnostics.) */
export function scummvmSupportedHere(): boolean {
  if (typeof WebAssembly !== 'object') return false;
  if (typeof navigator === 'undefined' || !navigator.storage) return false;
  return typeof navigator.storage.getDirectory === 'function';
}
