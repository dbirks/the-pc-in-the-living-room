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
  /**
   * Open the *game's own* load screen, for runtimes whose title owns its save
   * slots (ScummVM/Humongous: press `L` — docs/adr/0010). Optional: js-dos and
   * v86 have nothing to open, and the child's "My saved game" button only
   * appears when this is really there.
   */
  openLoadScreen?(): void;
}

export interface Runtime {
  kind: string;
  start(o: StartOptions): Promise<RunningGame>;
}
