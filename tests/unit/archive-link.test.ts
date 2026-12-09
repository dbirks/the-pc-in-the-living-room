/**
 * The pasted-link parser in src/lib/archive.ts (design/handoff/README.md screen 02,
 * note 4): a parent copies the address out of Archive's own window, and the Add games
 * search box has to recognise it without a search. Pure function, so no fetch is stubbed.
 */
import { describe, expect, it } from 'vitest';
import { isArchiveIdentifier, parseArchiveLink } from '../../src/lib/archive';

const ID = 'msdos_Richard_Scarrys_Busytown_1993';

describe('parseArchiveLink', () => {
  it('reads a /details/ link, with and without scheme and www.', () => {
    expect(parseArchiveLink(`https://archive.org/details/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`http://www.archive.org/details/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`archive.org/details/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`WWW.ARCHIVE.ORG/details/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`HTTPS://Archive.org/DETAILS/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`  https://archive.org/details/${ID}/  `)).toBe(ID);
  });

  it('reads a /download/… file link and an /embed/ link as the same item', () => {
    expect(parseArchiveLink(`https://archive.org/download/${ID}/Richard_Scarrys_Busytown_1993.zip`)).toBe(ID);
    expect(parseArchiveLink(`archive.org/download/${ID}/sub/dir/file.img?fake%3D1`)).toBe(ID);
    expect(parseArchiveLink(`https://archive.org/embed/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`https://archive.org/embed/${ID}/index.html#x`)).toBe(ID);
  });

  it('follows a wayback copy back to the item it archived', () => {
    expect(parseArchiveLink(`https://web.archive.org/web/20190801000000/https://archive.org/details/${ID}`)).toBe(ID);
    expect(parseArchiveLink(`web.archive.org/web/latest/http://archive.org/details/${ID}`)).toBe(ID);
  });

  it('returns null for anything that is not an Archive.org item link', () => {
    for (const input of [
      '',
      '   ',
      'busytown', // plain words stay a search
      'magic school bus',
      'details/busytown', // no host
      'https://example.org/details/busytown',
      'https://archive.org/search?query=busytown', // a search page, not an item
      'https://archive.org/about',
      'https://archive.org/details/',
      `https://archive.org/details/${'a'.repeat(101)}`, // longer than the identifier rule allows
      'https://archive.org/details/bad~name',
      'https://archive.org/details/..%2F..', // encoded traversal: the relay would refuse it anyway
      'https://notarchive.org/details/busytown',
      'https://archive.org.evil.example/details/busytown',
    ]) {
      expect(parseArchiveLink(input)).toBeNull();
    }
  });

  it('agrees with the identifier rule that /metadata/ and the relay check with', () => {
    for (const input of [`https://archive.org/details/${ID}`, 'archive.org/download/HUMANBODY_WIN/x.zip']) {
      const parsed = parseArchiveLink(input);
      expect(parsed).not.toBeNull();
      expect(isArchiveIdentifier(parsed as string)).toBe(true);
    }
    // What the parser rejects, the rule rejects too.
    expect(isArchiveIdentifier('bad~name')).toBe(false);
    expect(parseArchiveLink('https://archive.org/details/bad name')).toBeNull();
  });
});
