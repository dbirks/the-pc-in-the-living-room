/**
 * Runtime registry (docs/ARCHITECTURE.md, "Runtime interface").
 *
 * Adapters register themselves as a side effect of being imported
 * (`src/runtime/jsdos.ts` calls `registerRuntime({ kind: 'jsdos', … })`), so the
 * app shell must import the adapter modules it wants available. This module
 * deliberately holds no emulator code.
 */
import type { Runtime } from './types';

const registry = new Map<string, Runtime>();

/** Register (or replace) the runtime for its `kind`. */
export function registerRuntime(runtime: Runtime): void {
  registry.set(runtime.kind, runtime);
}

/** The registered runtime of that kind, or undefined when none is loaded. */
export function getRuntime(kind: string): Runtime | undefined {
  return registry.get(kind);
}

/** Kinds currently registered (diagnostics). */
export function listRuntimeKinds(): string[] {
  return [...registry.keys()];
}

/** Forget every registration (unit tests only). */
export function clearRuntimes(): void {
  registry.clear();
}

export type {
  LaunchScriptOutcome,
  RunningGame,
  RunningLaunchScript,
  Runtime,
  StartOptions,
} from './types';
