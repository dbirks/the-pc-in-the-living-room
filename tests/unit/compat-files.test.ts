import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recipes } from '../../src/catalog/recipes';

const COMPAT_DIR = join(process.cwd(), 'research', 'compatibility');
const COMPAT_FILES = readdirSync(COMPAT_DIR)
  .filter((file) => file.endsWith('.json'))
  .sort();

// These keys occur in every current compatibility file. nextStep and blocker are
// optional: some research records do not have them.
const COMMON_KEYS = [
  'edition',
  'evidence',
  'gameId',
  'install',
  'knownIssues',
  'level',
  'references',
  'runtime',
  'saves',
  'sources',
  'title',
] as const;

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readCompat(file: string): JsonObject {
  const value: unknown = JSON.parse(readFileSync(join(COMPAT_DIR, file), 'utf8'));
  if (!isObject(value)) throw new Error(`${file}: expected a JSON object`);
  return value;
}

describe('research/compatibility JSON files', () => {
  for (const file of COMPAT_FILES) {
    describe(file, () => {
      it('has the shared keys and required field types', () => {
        const data = readCompat(file);

        for (const key of COMMON_KEYS) {
          expect(data, `${file}: missing ${key}`).toHaveProperty(key);
        }
        expect(data.gameId, `${file}: gameId`).toBeTypeOf('string');
        expect(data.title, `${file}: title`).toBeTypeOf('string');

        const knownIssues = data.knownIssues;
        expect(Array.isArray(knownIssues), `${file}: knownIssues`).toBe(true);
        if (Array.isArray(knownIssues)) {
          knownIssues.forEach((issue, index) => {
            expect(issue, `${file}: knownIssues[${index}]`).toBeTypeOf('string');
          });
        }

        expect(Array.isArray(data.sources), `${file}: sources`).toBe(true);
        // nextStep is not universal, but when a record provides it, it must be text.
        if (Object.hasOwn(data, 'nextStep')) {
          expect(data.nextStep, `${file}: nextStep`).toBeTypeOf('string');
        }
      });

      it('has a C0-C5 level and dated evidence objects', () => {
        const data = readCompat(file);
        expect(data.level, `${file}: level`).toMatch(/^C[0-5]$/);

        const evidence = data.evidence;
        expect(Array.isArray(evidence), `${file}: evidence`).toBe(true);
        if (!Array.isArray(evidence)) return;

        evidence.forEach((entry, index) => {
          const at = `${file}: evidence[${index}]`;
          expect(isObject(entry), at).toBe(true);
          if (!isObject(entry)) return;

          expect(entry.date, `${at}.date`).toBeTypeOf('string');
          if (typeof entry.date === 'string') {
            expect(entry.date, `${at}.date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          }
          expect(entry.what, `${at}.what`).toBeTypeOf('string');
        });
      });
    });
  }
});

describe('curated recipe compatibility levels', () => {
  it('matches the compatibility file for every recipe that has one', () => {
    const byGameId = new Map<string, { file: string; level: unknown }>();
    const byFileName = new Map<string, { file: string; level: unknown }>();

    for (const file of COMPAT_FILES) {
      const data = readCompat(file);
      const match = { file, level: data.level };
      if (typeof data.gameId === 'string') byGameId.set(data.gameId, match);
      byFileName.set(file.replace(/\.json$/, ''), match);
    }

    const checked: string[] = [];
    const mismatches: string[] = [];
    for (const recipe of recipes) {
      // Recipe ids are gameIds; the filename fallback also covers a record whose
      // gameId is an Archive identifier rather than the curated recipe id.
      const match = byGameId.get(recipe.id) ?? byFileName.get(recipe.id);
      if (!match) continue;
      checked.push(recipe.id);
      if (recipe.compat.level !== match.level) {
        mismatches.push(`${recipe.id}: recipe ${recipe.compat.level}, ${match.file} ${String(match.level)}`);
      }
    }

    expect(checked.length, 'recipes matched to compatibility files').toBeGreaterThan(0);
    expect(mismatches).toEqual([]);
  });
});
