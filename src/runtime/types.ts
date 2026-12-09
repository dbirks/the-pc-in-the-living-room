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
  /**
   * The game ended by itself — the guest program quit, the emulator session came
   * down (docs/adr/0029-game-ended.md). The child was looking at a running game
   * and now there is none: the screen answers with the same "Stop playing?" card
   * the round Home button opens, never with a DOS prompt or a black stage. Not an
   * error: the parent's log records it as info and the next "Keep going" starts
   * the title from its own beginning, which is where a game that quit has left
   * the child anyway.
   */
  onGameEnded?(): void;
}

/** Where a session's launcher script got to when it stopped (docs/adr/0025). */
export interface LaunchScriptOutcome {
  /** steps carried out in full */
  ran: number;
  /** steps in the script */
  of: number;
  /**
   * Why it ended: `null` = the whole script ran; `'stopped'` = the session went
   * away (the round Home button, an unmount); `'halted'` = the guest froze or
   * was paused; `'never-painted'` = the first frame never came, so the script
   * never started.
   */
  aborted: 'child-input' | 'halted' | 'stopped' | 'never-painted' | null;
}

/**
 * The launcher script a session is pressing for the child, when its recipe
 * carries `build.launchSteps` (docs/adr/0025-recipe-launch-steps.md and the
 * cover update in that file). Optional on {@link RunningGame}: a game with no
 * script — the great majority — never grows one, and PlayScreen only ever shows
 * its loading cover for a session that has this.
 *
 * The script does not start when `start()` resolves; it starts at the first
 * painted frame, which on Math Blaster 6-9 is two minutes later (the copy-install
 * runs between them). The watch therefore exists from `start()` onwards, sits at
 * `ran: 0` through that gap, and the cover stays up the whole time.
 */
export interface RunningLaunchScript {
  /** steps in the script, so a progress bar can count them */
  readonly of: number;
  /** steps carried out in full so far */
  ran(): number;
  /** resolves once the script ends, however it ends; never rejects */
  readonly done: Promise<LaunchScriptOutcome>;
  /** called on every step; returns the unsubscribe */
  onStep(listener: (ran: number, of: number) => void): () => void;
  /**
   * Tell the script whether the picture is covered. It starts out **covered** —
   * the script only exists because the app is pressing a launcher on the child's
   * behalf, and while it does the child belongs behind a loading screen — so a
   * key or a tap reaches neither the guest nor the script. `setCovered(false)` is
   * how the screen gives ADR 0025's original rule back the moment the cover comes
   * down: uncovered, any real input *is* the child taking over, and it cancels.
   */
  setCovered(covered: boolean): void;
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
  /**
   * The launcher script this session is playing for the child, or nothing when
   * the game declares none ({@link RunningLaunchScript}, docs/adr/0025).
   */
  launchScript?: RunningLaunchScript;
}

export interface Runtime {
  kind: string;
  start(o: StartOptions): Promise<RunningGame>;
}
