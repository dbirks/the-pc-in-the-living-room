// Stub: the installer worker replaces this with the real implementation (see docs/ARCHITECTURE.md "Install pipeline").
import type { Recipe, Builder } from '../catalog/types';
import type { GameRuntime } from './types';

const builders = new Map<GameRuntime, Builder>();
export function registerBuilder(b: Builder): void { builders.set(b.kind, b); }
export function getBuilder(kind: GameRuntime): Builder | undefined { return builders.get(kind); }
export interface StartInstallOptions { localFiles?: Map<string, File> }
export async function startInstall(recipe: Recipe, opts: StartInstallOptions = {}): Promise<string> { void opts; throw new Error(`installer not implemented: ${recipe.id}`); }
export async function pauseInstall(gameId: string): Promise<void> { void gameId; }
export async function resumeInstall(gameId: string): Promise<void> { void gameId; }
export async function cancelInstall(gameId: string): Promise<void> { void gameId; }
export async function resumeInterruptedInstalls(): Promise<void> {}
