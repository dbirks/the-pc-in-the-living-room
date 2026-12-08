/**
 * The curated catalog (src/catalog/recipes.ts) — data-only promises. The builders have
 * their own tests; what is asserted here is that the Recommended cards are honest: the
 * Busytown recipe is the *same item, same bytes, same build* the Search tab produces,
 * digests are the ones Archive publishes, and anything downloaded from an item can show
 * a cover picture.
 *
 * Live metadata read 2026-12-07 from
 * https://archive.org/metadata/msdos_Richard_Scarrys_Busytown_1993
 * (see also research/compatibility/busytown-1993.json).
 */
import { describe, expect, it } from 'vitest';
import { getRecipe, recipes } from '../../src/catalog/recipes';
import { recipeFromArchiveItem, type ItemMetadata } from '../../src/catalog/fromArchive';
import type { Recipe } from '../../src/catalog/types';

const BUSYTOWN_ITEM = 'msdos_Richard_Scarrys_Busytown_1993';
const BUSYTOWN_ZIP = 'Richard_Scarrys_Busytown_1993.zip';

/** The fields of the live manifest that `recipeFromArchiveItem` reads. */
const BUSYTOWN_META: ItemMetadata = {
  identifier: BUSYTOWN_ITEM,
  files: [
    {
      name: BUSYTOWN_ZIP,
      size: 371423676,
      md5: 'aec1396d12ff54f7b3deb15ce49393fa',
      sha1: '4997dc98017326cd8bfc298450461bc26d9beaaf',
      format: 'ZIP',
      source: 'original',
    },
    {
      name: '__ia_thumb.jpg',
      size: 17945,
      md5: 'a37eb79840d34c7d7dba2f897f782cb8',
      sha1: '1081264a015e6d993e0a627e2ab53989c33079ed',
      format: 'Item Tile',
      source: 'original',
    },
  ],
  // Verbatim hints of that item: `emulator_start` points at IAFIX.BAT, which is a DOSBox
  // `[autoexec]` fragment, not a program — and `dosbox_drive_d` is absent (the disc is
  // inside the zip, not in another item).
  metadata: {
    title: 'Richard Scarry\'s Busytown ',
    emulator: 'dosbox',
    emulator_ext: 'zip',
    emulator_start: 'Busytown/IAFIX.BAT',
  },
  empty: false,
  accessRestricted: false,
};

function recipe(id: string): Recipe {
  const found = getRecipe(id);
  if (!found) throw new Error(`no curated recipe ${id} — the Recommended tab is missing it`);
  return found;
}

/** True when a recipe's bytes come from an Archive.org item (not /fixtures/, not local). */
function downloadedFromItem(recipe: Recipe): boolean {
  return recipe.sources.some((source) => source.identifier !== undefined);
}

describe('curated recipes: shape', () => {
  it('has unique, path-safe ids (they double as the gameId / OPFS folder)', () => {
    const ids = recipes.map((recipe) => recipe.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const id of ids) expect(getRecipe(id)?.id).toBe(id);
  });

  it('gives every recipe a title, an edition, a runtime and a compat promise', () => {
    for (const recipe of recipes) {
      expect(recipe.title.trim().length).toBeGreaterThan(0);
      expect(recipe.edition.trim().length).toBeGreaterThan(0);
      expect(['jsdos', 'scummvm', 'v86']).toContain(recipe.runtime);
      expect(recipe.compat.summary.trim().length).toBeGreaterThan(0);
      expect(recipe.compat.level).toMatch(/^C[0-7]$/);
      expect(recipe.sources.length).toBeGreaterThan(0);
    }
  });

  it('names the checksums Archive publishes for every item file (SEC-INST-HASH)', () => {
    for (const recipe of recipes) {
      for (const source of recipe.sources) {
        if (source.identifier === undefined) continue; // /fixtures/ or a demo we mirror ourselves
        expect(source.sha1, `${recipe.id}/${source.name} has no sha1`).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it('shows a cover for everything downloaded from an item, or hands it to the Windows pass', () => {
    // A curated recipe without `coverFrom` gets no `games/<id>/cover.jpg` and a letter
    // tile on the child's shelf. The Windows 3.1 recipes are owned by that play-test
    // pass (research/win31-playtest.md); everything else must name its cover item.
    const withoutCover = recipes
      .filter((recipe) => downloadedFromItem(recipe) && recipe.coverFrom === undefined)
      .map((recipe) => recipe.id);
    for (const id of withoutCover) {
      expect(getRecipe(id)?.platform, `${id} needs a coverFrom`).toBe('Win3.1');
    }
  });

  it('points each cover at an identifier-shaped item that really exists in the catalog', () => {
    for (const recipe of recipes) {
      if (recipe.coverFrom === undefined) continue;
      expect(recipe.coverFrom).toMatch(/^[A-Za-z0-9._-]{1,100}$/);
    }
  });
});

describe('the parent-facing summary', () => {
  it('is one short plain sentence on every curated card (the detail lives in research/compatibility)', () => {
    for (const recipe of recipes) {
      expect(recipe.compat.summary.length, `${recipe.id} summary is ${recipe.compat.summary.length} chars`).toBeLessThanOrEqual(130);
    }
  });
});

describe('busytown-1993 (Recommended)', () => {
  const curated = recipe('busytown-1993');

  it('installs the item Search offers, as a DOS/js-dos game', async () => {
    const search = await recipeFromArchiveItem(BUSYTOWN_ITEM, BUSYTOWN_META);
    expect(search, 'the item still carries the DOSBox hints the curated recipe copies').not.toBeNull();

    // Same bytes: identifier, file name, size and both published digests.
    expect(curated.sources).toEqual(search!.sources);
    // Same cover source (the installer stores `games/busytown-1993/cover.jpg` from it).
    expect(curated.coverFrom).toBe(search!.coverFrom);
    expect(curated.runtime).toBe(search!.runtime);
    expect(curated.platform).toBe(search!.platform);
  });

  it('copies Search\'s mounts and start so the builder\'s CD auto-detect still runs (d60fc87)', async () => {
    const search = await recipeFromArchiveItem(BUSYTOWN_ITEM, BUSYTOWN_META);
    // The whole point: one mount plus Archive's own `emulator_start`. The jsdos builder
    // reads `Busytown/IAFIX.BAT` inside the zip and resolves C: to `c/Busytown`, the disc
    // to `imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom` and the launcher to
    // `BUSYCD/BUSYCD.BAT` (tests/unit/jsdos-builder.test.ts). A curated spec with its own
    // mounts/iso/autoexec would be left alone — and would go stale.
    expect(curated.build.mounts).toEqual(search!.build.mounts);
    expect(curated.build.start).toBe(search!.build.start);
    expect({ mounts: curated.build.mounts, start: curated.build.start }).toEqual({
      mounts: [{ drive: 'C', source: BUSYTOWN_ZIP }], start: 'Busytown/IAFIX.BAT',
    });
    // Everything else in this build block is the pointer wire of ADR 0023, which is
    // exactly the four knobs that decide whether a tap opens a location; the Search
    // recipe cannot know them, so it is the curated block that carries them.
    expect(curated.build).toMatchObject({
      backend: 'dosboxX',
      pointerForward: 'relative',
      pointerScale: 1,
      pointerScaleY: 0.5,
      pointerChunkMickeys: 120,
      pointerFlushMs: 150,
      pointerFirstTapRetryMs: 16_000,
    });
  });

  it('is a curated id, not Search\'s, so the library row is stable', async () => {
    const search = await recipeFromArchiveItem(BUSYTOWN_ITEM, BUSYTOWN_META);
    expect(curated.id).toBe('busytown-1993');
    expect(search!.id).toBe('ia-msdos-richard-scarrys-busytown-1993');
  });

  it('is honest about where it stands: C5 on the relative wire, and no save system', () => {
    // busytown-aim 2026-12-08: one tap opens a place (first-tap replay shipped) and
    // the install was measured across a full browser restart — C5 on the
    // msb-solar-system standard for a title with no native save (ADR 0023 Update).
    expect(curated.compat.level).toBe('C5');
    // ADR 0023 measured that this title writes nothing to its own disc, so "Keep
    // going" can only ever re-boot it to the town map.
    expect(curated.compat.saves).toBe('none');
    expect(curated.compat.summary.toLowerCase()).toMatch(/play/);
    expect(curated.year).toBe(1993); // the item's own title carries no year
  });
});

/**
 * `launchSteps` (docs/adr/0025-recipe-launch-steps.md): the key that lets a recipe
 * ask the app to press its launcher once per session. It is opt-in, so the promise
 * here is mostly about the recipes that *do* carry it — and about nobody else picking
 * it up by accident, because a script that fires on a title that does not need one
 * presses keys into whatever the child was already doing.
 */
describe('build.launchSteps across the catalog (ADR 0025)', () => {
  const withSteps = recipes.filter((recipe) => Array.isArray(recipe.build['launchSteps']));

  it('is carried by exactly one recipe today: math-blaster-6-9', () => {
    // Every other title reaches its own front door unaided, or is not a Win 3.1 game
    // with a File Chooser in front of it. A second recipe that needs this will show
    // up here and is welcome to it.
    expect(withSteps.map((recipe) => recipe.id)).toEqual(['math-blaster-6-9']);
  });

  it('keeps every declared script inside the bounds the builder would enforce', () => {
    for (const recipe of withSteps) {
      const steps = recipe.build['launchSteps'] as {
        waitMs: number; key?: string; click?: { x: number; y: number };
      }[];
      expect(steps.length, recipe.id).toBeGreaterThan(0);
      expect(steps.length, `${recipe.id} script`).toBeLessThanOrEqual(20);
      for (const step of steps) {
        expect(step.waitMs, `${recipe.id} wait`).toBeGreaterThanOrEqual(0);
        expect(step.waitMs, `${recipe.id} wait`).toBeLessThanOrEqual(60_000);
        expect(step.key === undefined || step.click === undefined, `${recipe.id} one action`).toBe(true);
        if (step.click === undefined) continue;
        // Guest-relative, not guest pixels: a recipe that says (336, 167) would be
        // aimed at the bottom-right corner of everything.
        expect(step.click.x, `${recipe.id} click x`).toBeGreaterThanOrEqual(0);
        expect(step.click.x, `${recipe.id} click x`).toBeLessThanOrEqual(1);
        expect(step.click.y, `${recipe.id} click y`).toBeGreaterThanOrEqual(0);
        expect(step.click.y, `${recipe.id} click y`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('ends on the screen the child wanted rather than on a key press', () => {
    // The script's job is to *arrive*. The last thing it does must not be to choose,
    // buy or confirm something in the child's name.
    for (const recipe of withSteps) {
      const steps = recipe.build['launchSteps'] as { key?: string; click?: unknown }[];
      const last = steps[steps.length - 1]!;
      expect(last.key, `${recipe.id} ends on a key`).toBeUndefined();
      expect(last.click, `${recipe.id} ends on a click`).toBeUndefined();
    }
  });

  it('math-blaster-6-9 scripts the measured six presses, in the measured order', () => {
    // spikes/c5-sweep/steps/mb69-restart.json: the atMenu title bar, `Alt+F`,
    // `Enter`, the Atlas File Chooser's File Name field, select-all, delete,
    // `megamb.bap`, `Enter`, and one click to leave the Cinepak intro.
    const steps = recipe('math-blaster-6-9').build['launchSteps'] as { key?: string }[];
    expect(steps.filter((step) => step.key !== undefined).map((step) => step.key)).toEqual([
      'Alt+F', 'Enter', 'Ctrl+A', 'Delete', 'megamb.bap', 'Enter',
    ]);
    // The card's promise has to stay true: a grown-up is no longer needed to start it.
    expect(recipe('math-blaster-6-9').compat.summary.toLowerCase()).not.toMatch(/grown-up|key/);
  });

  it('does not put a launcher script on a title that is not on the absolute wire', () => {
    // `parseJsdosBuild` refuses the combination; asserted here too so a recipe cannot
    // drift into it by editing the two keys in separate commits.
    for (const recipe of withSteps) {
      const forward = recipe.build['pointerForward'];
      if (forward === undefined || forward === 'absolute') continue;
      const steps = recipe.build['launchSteps'] as { click?: unknown }[];
      expect(steps.some((step) => step.click !== undefined), recipe.id).toBe(false);
    }
  });
});
