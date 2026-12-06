import type { Recipe } from './types';

/** Curated recipes for the target games. Filled in as each is verified (see research/compatibility/). */
export const recipes: Recipe[] = [];

export function getRecipe(id: string): Recipe | undefined {
  return recipes.find((r) => r.id === id);
}
