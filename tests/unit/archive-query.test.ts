import { describe, expect, it } from 'vitest';
import { parentSearchQuery } from '../../src/lib/archive';

describe('parentSearchQuery', () => {
  it('turns plain words into a software-only title search', () => {
    expect(parentSearchQuery('  Busytown ')).toBe('title:(Busytown) AND mediatype:(software)');
    expect(parentSearchQuery('putt putt moon')).toBe('title:(putt putt moon) AND mediatype:(software)');
  });

  it('has a broad (any field) fallback that is still software only', () => {
    expect(parentSearchQuery('busytown', true)).toBe('(busytown) AND mediatype:(software)');
  });

  it('passes search syntax through untouched', () => {
    for (const raw of [
      'msdos_MICEMEN_shareware AND "Mice Men"',
      'title:"putt putt"',
      'creator:(Humongous)',
      'busytown OR scarry',
    ]) {
      expect(parentSearchQuery(raw)).toBe(raw);
    }
  });

  it('leaves an empty box empty', () => {
    expect(parentSearchQuery('   ')).toBe('');
  });
});
