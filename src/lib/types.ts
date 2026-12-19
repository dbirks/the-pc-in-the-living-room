/**
 * Record shapes for the IndexedDB database. These mirror docs/ARCHITECTURE.md
 * ("Data") — that document is the contract; change both together.
 */
import type { Recipe } from '../catalog/types';

/** Runtimes we can launch a game with. */
export type GameRuntime = 'jsdos' | 'scummvm' | 'v86';

/** Lifecycle of a game row; only `ready` + `approved` games show on the shelf. */
export type GameStatus = 'installing' | 'ready' | 'broken';

/** Lifecycle of an install job (one row per game being installed). */
export type InstallState =
  | 'downloading'
  | 'verifying'
  | 'building'
  | 'done'
  | 'error'
  | 'paused';

/**
 * `fs` = a js-dos changes ZIP we copied; `snapshot` = an emulator state image;
 * `native` = a marker only: the progress lives in js-dos' own OPFS copy because the
 * changes ZIP was too large to duplicate (its payload is empty, it is never replayed
 * and never exported). It exists so the child still gets "Keep going".
 */
export type SaveKind = 'fs' | 'snapshot' | 'native';

export type LogLevel = 'info' | 'warn' | 'error';

/**
 * Placeholder for the runtime-specific launch settings resolved from a recipe
 * (e.g. `{ jsdosBundle: 'games/x/bundle/game.jsdos', autoexec: 'PLAY.EXE' }`).
 * The real shape is defined by catalog/types.ts + the runtime adapters; the db
 * only ever stores it opaquely.
 */
export type LaunchConfig = Record<string, unknown>;

/** Row of `settings` (`'&key'`). */
export interface SettingRecord<T = unknown> {
  key: string;
  value: T;
}

/** Shape of `settings.value` for key `'auth'` (see lib/auth.ts). */
export interface AuthSecret {
  /** Base64 of 16 random bytes. */
  saltB64: string;
  /** Base64 of the PBKDF2-SHA256 derived hash. */
  hashB64: string;
  /** PBKDF2 round count used for this hash. */
  iterations: number;
}

/** Row of `games` (`'&id, status, approved, lastPlayedAt'`). */
export interface GameRecord {
  id: string;
  recipeId: string;
  title: string;
  runtime: GameRuntime;
  status: GameStatus;
  approved: boolean;
  /** OPFS path of the tile picture, e.g. `games/msb3/cover.jpg`. */
  coverPath?: string;
  /**
   * Scale and crop the picture to `recipe.zoomTo` on the play screen (design/handoff
   * note 11: MSB Solar System's classroom sits inside a starry border). Parent choice,
   * toggled from Library › ⋯ › Zoom in on the game; off when absent.
   */
  zoom?: boolean;
  sizeBytes: number;
  installedAt: number;
  lastPlayedAt?: number;
  launch: LaunchConfig;
}

/** One file of an install job. */
export interface InstallFileRecord {
  name: string;
  url: string;
  size: number;
  /** Source validator when Archive.org gave us one. */
  sha1?: string;
  bytesDone: number;
  done: boolean;
}

/** Row of `installs` (`'&gameId, state'`). */
export interface InstallRecord {
  gameId: string;
  state: InstallState;
  files: InstallFileRecord[];
  error?: string;
  updatedAt: number;
  /**
   * The recipe this job runs, kept as plain JSON so an install survives a page
   * reload (the in-memory recipe object is gone by then). Written by
   * lib/installer.ts; a row without one can only be cancelled.
   */
  recipe?: Recipe;
  /**
   * What the builder says it is doing while `state` is `building` — "setting up inside
   * Windows 95: step 12 of 40" (docs/adr/0033). A long build is otherwise one silent line.
   */
  buildLabel?: string;
}

/** Row of `saves` (`'++id, gameId, createdAt'`). */
export interface SaveRecord {
  /** Auto-incremented primary key; absent before insert. */
  id?: number;
  gameId: string;
  /** Millisecond epoch of the generation; also the file name stem. */
  createdAt: number;
  kind: SaveKind;
  /** OPFS path of the save payload, e.g. `saves/msb3/1733123456789.bin`. */
  opfsPath: string;
  /** OPFS path of the `.png` thumbnail, when we have one. */
  thumbPath?: string;
  label?: string;
}

/** Row of `logs` (`'++id, at, gameId'`). */
export interface LogRecord {
  /** Auto-incremented primary key; absent before insert. */
  id?: number;
  at: number;
  level: LogLevel;
  gameId?: string;
  message: string;
  /** Structured extras (must be structured-cloneable). */
  detail?: unknown;
}
