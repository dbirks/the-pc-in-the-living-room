/**
 * Recipe contract: everything needed to install one exact game edition with no
 * manual steps. Recipes are data (src/catalog/recipes.ts) plus a runtime-specific
 * Builder (src/runtime/<kind>-builder.ts) that turns downloaded source files into a
 * runnable bundle in OPFS. See docs/ARCHITECTURE.md "Install pipeline".
 */
import type { GameRuntime, LaunchConfig } from '../lib/types';

/** C0–C7 evidence levels from docs/retro-learning/README.md (cumulative). */
export type CompatLevel = 'C0' | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7';

/** How (and whether) progress survives a restart, as verified. */
export type SaveSupport =
  | 'native-fs' // the game's own save files, persisted via the runtime filesystem
  | 'snapshot' // whole-machine snapshot (exact resume)
  | 'none'
  | 'unknown';

export interface SourceFile {
  /** Archive.org item, fetched through the same-origin relay. */
  identifier?: string;
  /** Or a relay path for non-Archive sources, e.g. /api/scummvm-demo/scumm/he/x.zip */
  relayPath?: string;
  /** File name inside the item (may contain '/'). */
  name: string;
  size: number;
  sha1?: string;
  md5?: string;
  /** What the builder does with it. */
  role: 'game' | 'os' | 'cd' | 'extra';
}

export interface Recipe {
  id: string; // stable, also used as gameId for curated installs
  title: string; // child-facing name, short
  edition: string; // exact edition, parent-facing
  year: number | null;
  platform: 'DOS' | 'Win3.1' | 'Win95' | 'Win98';
  runtime: GameRuntime;
  sources: SourceFile[];
  /** Runtime-specific build input; the builder validates it. */
  build: Record<string, unknown>;
  /** Archive item whose __ia_thumb.jpg becomes the tile picture. */
  coverFrom?: string;
  /**
   * A pipeline check, not a game (design/handoff note 1): hidden from Add games, listed
   * under Diagnostics > Test games, and installed off the kids' shelf.
   */
  testOnly?: boolean;
  /**
   * The part of the guest screen worth showing, in guest pixels measured from a real
   * frame (design/handoff note 11). The play screen can scale and crop to it.
   */
  zoomTo?: { x: number; y: number; width: number; height: number; screenWidth: number; screenHeight: number };
  compat: {
    level: CompatLevel;
    saves: SaveSupport;
    /** One honest line for parents, e.g. "Plays; saving not tested yet". */
    summary: string;
  };
}

/** Turns verified source files in OPFS (games/<id>/src/) into a runnable bundle. */
export interface Builder {
  kind: GameRuntime;
  build(
    gameId: string,
    recipe: Recipe,
    onProgress?: (fraction: number, label: string) => void,
  ): Promise<{ launch: LaunchConfig; sizeBytes: number }>;
}
