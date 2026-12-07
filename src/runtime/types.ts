/**
 * Runtime interface — copied verbatim from docs/ARCHITECTURE.md ("Runtime
 * interface"). That document is the contract between the child screens and the
 * runtime adapters (src/runtime/jsdos.ts, src/runtime/scummvm.ts, written by
 * another worker); change both together.
 */
import type { GameRecord, SaveRecord } from '../lib/types';

export interface StartOptions {
  /** element the runtime renders into (fills it, 4:3 letterbox is CSS) */
  container: HTMLElement;
  /** from db.games */
  game: GameRecord;
  /** save to restore, if "Keep going" */
  restore?: SaveRecord;
  onProgress?(fraction: number): void;
  /** fatal runtime error → child Trouble screen + db.logs */
  onTrouble?(err: Error): void;
}

export interface RunningGame {
  pause(): void;
  resume(): void;
  /** persist state (fs changes or snapshot); null if unsupported */
  save(): Promise<SaveRecord | null>;
  screenshot(): Promise<Blob | null>;
  /** release audio, pointer lock, workers; idempotent */
  stop(): Promise<void>;
  /**
   * Give the game the keyboard. Optional: not every runtime can take focus
   * (ScummVM keeps it in its own frame). PlayScreen calls it when the game
   * starts, when the pause overlay closes, and when the window regains focus,
   * so a child's first arrow key works without clicking the picture first.
   */
  focus?(): void;
}

export interface Runtime {
  kind: string;
  start(o: StartOptions): Promise<RunningGame>;
}
