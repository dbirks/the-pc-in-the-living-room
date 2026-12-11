/**
 * The peek (src/catalog/peek.ts): the four things it goes looking for, against files it had to
 * find by itself. The zip is real (455 bytes, written by Python's `zipfile` with ZIP_STORED, not
 * by our own code), the ISOs are written by this repo's own ISO 9660 writer (src/runtime/
 * iso9660.ts) and then re-read, and the raw one is the same image framed into MODE1/2352 sectors
 * the way a retail CD dump arrives.
 *
 * The live half of this — `DKMMMAHB.iso` answered in 12 requests / ~30 kB and named
 * `DKCODE/DIRECTX/DXSETUP.EXE` — is recorded in docs/adr/0031-try-any-item.md rather than as a
 * test, because a test that needs Archive.org is not a test.
 */
import { describe, expect, it } from 'vitest';
import { bytesSource, writeIso9660, type IsoFileInput } from '../../src/runtime/iso9660';
import {
  classifyExecutableHead,
  memoryReader,
  peekCandidateFile,
  peekItem,
  rawSectorReader,
  relayRangeReader,
  zipMemberNames,
} from '../../src/catalog/peek';

/** Python `zipfile`, ZIP_STORED, three members; base64 so the test carries it inline. */
const REAL_ZIP =
  'UEsDBBQAAAAAAJOoil1JWc6RPgAAAD4AAAANAAAAR0FNRS9HQU1FLkVYRU1aAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUEsDBBQAAAAAAJOoil0DGYc4EQAAABEAAAAOAAAAR0FNRS9TRVRVUC5CQVRA' +
  'ZWNobyBvZmYNCkdBTUUNClBLAwQUAAAAAACTqIpdrVUKGSAAAAAgAAAAFAAAAEdBTUUvREFUQS9MRVZFTDEuREFUAAAAAAAAAAAA' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAABQSwECFAMUAAAAAACTqIpdSVnOkT4AAAA+AAAADQAAAAAAAAAAAAAAgAEAAAAAR0FNRS9H' +
  'QU1FLkVYRVBLAQIUAxQAAAAAAJOoil0DGYc4EQAAABEAAAAOAAAAAAAAAAAAAACAAWkAAABHQU1FL1NFVFVQLkJBVFBLAQIUAxQA' +
  'AAAAAJOoil2tVQoZIAAAACAAAAAUAAAAAAAAAAAAAACAAaYAAABHQU1FL0RBVEEvTEVWRUwxLkRBVFBLBQYAAAAAAwADALkAAAD4' +
  'AAAAAAA=';

function zipBytes(): Uint8Array {
  return Uint8Array.from(atob(REAL_ZIP), (char) => char.charCodeAt(0));
}

/** A DOS MZ header whose `e_lfanew` points at a signature, with an optional header behind it. */
function exeHead(signature: 'PE' | 'NE' | 'MZ', subsystemVersion: number | null): Uint8Array {
  const head = new Uint8Array(1024);
  head[0] = 0x4d;
  head[1] = 0x5a;
  const view = new DataView(head.buffer);
  if (signature === 'MZ') {
    view.setUint32(0x3c, 0x100, true); // points past the read window: a flat DOS program
    return head;
  }
  const at = signature === 'PE' ? 0x80 : 0x40;
  view.setUint32(0x3c, at, true);
  const text = new TextEncoder().encode(signature === 'PE' ? 'PE\0\0' : 'NE\x05\x00');
  head.set(text, at);
  if (signature === 'PE') {
    view.setUint16(at + 4, 0x14c, true); // i386
    view.setUint16(at + 24, 0x10b, true); // PE32
    if (subsystemVersion !== null) {
      view.setUint16(at + 24 + 48, subsystemVersion, true); // MajorSubsystemVersion
      view.setUint16(at + 24 + 68, 2, true); // Subsystem: GUI
    }
  }
  return head;
}

async function isoBytes(files: IsoFileInput[], volumeId = 'TESTDISC'): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await writeIso9660({ volumeId, files, created: new Date(Date.UTC(1994, 5, 1)) }, (chunk) => {
    chunks.push(chunk);
  });
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Frame a 2048-byte image into MODE1/2352 sectors: 12 sync, 4 header, 2048 data, 276 ECC. */
function frameRaw2352(image: Uint8Array): Uint8Array {
  const sectors = Math.floor(image.length / 2048);
  const out = new Uint8Array(sectors * 2352);
  for (let sector = 0; sector < sectors; sector += 1) {
    const at = sector * 2352;
    out[at] = 0x00;
    out.fill(0xff, at + 1, at + 13);
    out[at + 16] = 1; // mode 1
    out[at + 17] = 0;
    out.set(image.subarray(sector * 2048, sector * 2048 + 2048), at + 24);
  }
  return out;
}

const dataFile = (path: string, bytes: Uint8Array): IsoFileInput => ({
  path,
  size: bytes.length,
  open: async function* () {
    yield bytes;
  },
});

describe('zipMemberNames', () => {
  it('lists every member of a real zip, with its directories', () => {
    const zip = zipBytes();
    expect(zip.length).toBe(455);
    expect(zipMemberNames(zip)).toEqual(['GAME/GAME.EXE', 'GAME/SETUP.BAT', 'GAME/DATA/LEVEL1.DAT']);
  });

  it('returns nothing for bytes with no central directory', () => {
    expect(zipMemberNames(new Uint8Array(64))).toEqual([]);
  });
});

describe('classifyExecutableHead', () => {
  it('sees a flat DOS program', () => {
    expect(classifyExecutableHead(exeHead('MZ', null))).toEqual({ kind: 'dos' });
  });
  it('sees 16-bit Windows', () => {
    expect(classifyExecutableHead(exeHead('NE', null))).toEqual({ kind: 'win16' });
  });
  it('sees 32-bit Windows and the Windows it asks for', () => {
    expect(classifyExecutableHead(exeHead('PE', 4))).toEqual({ kind: 'win32', subsystemVersion: 4, machine: 0x14c });
    expect(classifyExecutableHead(exeHead('PE', 3))).toEqual({ kind: 'win32', subsystemVersion: 3, machine: 0x14c });
  });
  it('says unknown for something that is not an MZ at all', () => {
    expect(classifyExecutableHead(new Uint8Array([0x00, 0x01, 0x02]))).toEqual({ kind: 'unknown' });
  });
});

describe('relayRangeReader', () => {
  it('asks the relay for exactly one byte range and bounds it by the manifest size', async () => {
    const calls: { url: string; range: string | null }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(url), range: headers.get('range') });
      return new Response(new Uint8Array(7));
    }) as unknown as typeof fetch;
    const reader = relayRangeReader('DKMMMAHB', { name: 'DKMMMAHB.iso', size: 624304128 }, { fetchImpl });
    await reader.read(32768, 2048);
    expect(calls[0]?.url).toBe('/api/archive/download/DKMMMAHB/DKMMMAHB.iso');
    expect(calls[0]?.range).toBe('bytes=32768-34815');
    // A read past the end is cut to the file, not asked for.
    await reader.read(624304120, 4096);
    expect(calls[1]?.range).toBe('bytes=624304120-624304127');
  });
});

describe('rawSectorReader', () => {
  it('de-interleaves a MODE1/2352 dump back into logical sectors', async () => {
    const image = new Uint8Array(4096);
    for (let at = 0; at < image.length; at += 1) image[at] = at % 251;
    const raw = frameRaw2352(image);
    const reader = rawSectorReader(memoryReader(raw), 2352, 24);
    expect(reader.size).toBe(4096);
    expect(Array.from(await reader.read(2048, 2048))).toEqual(Array.from(image.subarray(2048, 4096)));
    expect(Array.from(await reader.read(10, 8))).toEqual(Array.from(image.subarray(10, 18)));
  });
});

describe('peekItem', () => {
  it('reads a zip through the tail range only, and names its programs', async () => {
    const peek = await peekItem('game.zip', memoryReader(zipBytes()));
    expect(peek.ok).toBe(true);
    expect(peek.kind).toBe('zip');
    expect(peek.members).toEqual(['GAME/GAME.EXE', 'GAME/SETUP.BAT', 'GAME/DATA/LEVEL1.DAT']);
    expect(peek.exes).toEqual([]); // a compressed member's header is not readable
    expect(peek.requests).toBe(1); // exactly one range: the tail
    expect(peek.bytes).toBeLessThan(1000);
  });

  it('reads an ISO 9660 image written by this repo, its volume label included', async () => {
    const image = await isoBytes([
      dataFile('SETUP.EXE', exeHead('NE', null)),
      dataFile('DK/MAHB.EXE', exeHead('PE', 4)),
      dataFile('DK/NOTES.TXT', new Uint8Array(64)),
    ]);
    const peek = await peekItem('disc.iso', memoryReader(image));
    expect(peek.ok).toBe(true);
    expect(peek.kind).toBe('iso');
    expect(peek.volumeId).toBe('TESTDISC');
    expect(peek.members).toEqual(['DK/', 'DK/MAHB.EXE', 'DK/NOTES.TXT', 'SETUP.EXE']);
    // Order is directory order: DK/ sorts before SETUP.EXE.
    expect(peek.exes).toEqual([
      { path: 'DK/MAHB.EXE', size: 1024, kind: 'win32', subsystemVersion: 4, machine: 0x14c },
      { path: 'SETUP.EXE', size: 1024, kind: 'win16' },
    ]);
    expect(peek.bytes).toBeLessThan(64 * 1024);
  });

  it('finds the same disc inside a raw 2352 track dump', async () => {
    const image = await isoBytes([dataFile('SETUP.EXE', exeHead('NE', null))]);
    const raw = frameRaw2352(image);
    const peek = await peekItem('disc.bin', memoryReader(raw));
    expect(peek.ok).toBe(true);
    expect(peek.volumeId).toBe('TESTDISC');
    expect(peek.members).toEqual(['SETUP.EXE']);
    expect(peek.exes[0]?.kind).toBe('win16');
  });

  it('reports a cue sheet as pointing at its bin, without reading the bin', async () => {
    const cue = new TextEncoder().encode(
      'FILE "puzzle-bobble-2x-win.bin" BINARY\r\n  TRACK 01 MODE1/2352\r\n    INDEX 01 00:00:00\r\n',
    );
    const peek = await peekItem('disc.cue', memoryReader(cue));
    expect(peek.ok).toBe(true);
    expect(peek.note).toMatch(/\.bin beside it/);
    expect(peek.requests).toBe(1);
  });

  it('gives a note instead of an exception for a file that is neither', async () => {
    const peek = await peekItem('random.bin', memoryReader(new Uint8Array(4096)));
    expect(peek.ok).toBe(false);
    expect(peek.kind).toBe('none');
    expect(peek.note).toMatch(/not an ISO 9660 disc/);
  });

  it('stops inside its byte budget when the server answers nonsense', async () => {
    const reader: import('../../src/catalog/peek').RangeReader = {
      size: 10_000_000,
      read: async () => {
        throw new Error('HTTP 503');
      },
    };
    const peek = await peekItem('disc.iso', reader);
    expect(peek.ok).toBe(false);
    expect(peek.note).toMatch(/HTTP 503/);
  });

  it('never peeks a generated file and prefers the disc to its own cue sheet', () => {
    expect(
      peekCandidateFile([
        { name: 'disc.cue', size: 883 },
        { name: 'disc.bin', size: 417_155_424 },
        { name: '__ia_thumb.jpg', size: 34_000 },
        { name: 'cover.jpg', size: 9_000_000 },
      ])?.name,
    ).toBe('disc.bin');
    expect(peekCandidateFile([{ name: '__ia_thumb.jpg', size: 34_000 }])).toBeNull();
  });
});

describe('the bytesSource the writer already trusts', () => {
  it('is what these tests read back through (guards the import, not the logic)', async () => {
    const source = bytesSource(zipBytes());
    expect(source.size).toBe(455);
    expect((await source.read(0, 4))[1]).toBe(0x4b);
  });
});
