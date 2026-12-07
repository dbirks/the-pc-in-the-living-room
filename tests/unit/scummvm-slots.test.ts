/**
 * Which engine slot "Keep going" continues (docs/adr/0010-scummvm-autoresume.md).
 *
 * The names here are the ones measured on the retail Putt-Putt Goes to the Moon
 * (`puttmoon-puttmoon.sg4`, `puttmoon-puttmoon.sg0`, `timestamps`,
 * `puttmoon-temp.sgs` — docs/screenshots/putt-putt-moon/23) plus the canonical
 * name `Engine::loadGameState(slot)` opens (`puttmoon.s04`), which the host page
 * writes as a copy so `-x 4` finds the panel's save at all.
 */
import { describe, expect, it } from 'vitest';
import {
  SAVE_ARCHIVE_MAGIC,
  newestScummvmSlot,
  packScummvmSaves,
  scummvmSlotOf,
  unpackScummvmSaves,
} from '../../src/runtime/scummvm';
import type { ScummvmSaveFile } from '../../src/runtime/scummvm';

function file(name: string, size: number, mtime: number): ScummvmSaveFile {
  return { name, bytes: new ArrayBuffer(size), size, mtime };
}

describe('scummvmSlotOf', () => {
  it('reads the slot out of the names Humongous panels write', () => {
    expect(scummvmSlotOf('puttmoon-puttmoon.sg4')).toBe(4);
    expect(scummvmSlotOf('puttmoon-puttmoon.sg0')).toBe(0);
    expect(scummvmSlotOf('PUTTMOON-PUTTMOON.SG12')).toBe(12);
  });

  it('reads the slot out of the canonical name the engine loads at start-up', () => {
    expect(scummvmSlotOf('puttmoon.s04')).toBe(4);
    expect(scummvmSlotOf('puttmoon.c10')).toBe(10); // the engine's temporary state, slot 10
  });

  it('rejects everything that is not a slot of this game', () => {
    expect(scummvmSlotOf('timestamps', 'puttmoon')).toBeNull();
    expect(scummvmSlotOf('puttmoon-temp.sgs', 'puttmoon')).toBeNull(); // the panel's scratch file
    expect(scummvmSlotOf('puttmoon.s04.bak', 'puttmoon')).toBeNull();
    expect(scummvmSlotOf('puttmoon.sc', 'puttmoon')).toBeNull();
    expect(scummvmSlotOf('puttmoon.s999', 'puttmoon')).toBeNull(); // only 0..99 exist
    expect(scummvmSlotOf('fatty.sg3', 'puttmoon')).toBeNull(); // another game's slot
    expect(scummvmSlotOf('puttmoon-puttmoon.sg4', 'PUTTMOON')).toBe(4); // target case does not matter
  });
});

describe('newestScummvmSlot', () => {
  it('takes the most recently written slot, not the highest one', () => {
    expect(
      newestScummvmSlot([
        file('puttmoon-puttmoon.sg4', 24_132, 1_700_000_100_000),
        file('puttmoon-puttmoon.sg7', 24_140, 1_700_000_000_000), // higher slot, older save
        file('timestamps', 128, 1_700_000_300_000),
      ]),
    ).toBe(4);
  });

  it('ignores a slot that is only a stub, however new it is', () => {
    expect(
      newestScummvmSlot([
        file('puttmoon-puttmoon.sg4', 24_132, 1_700_000_000_000),
        file('puttmoon-puttmoon.sg0', 36, 1_700_000_900_000), // the 36 B marker the panel leaves
      ]),
    ).toBe(4);
  });

  it('picks the canonical alias when it is the newest file', () => {
    expect(
      newestScummvmSlot([
        file('puttmoon-puttmoon.sg4', 24_132, 1_700_000_000_000),
        file('puttmoon.s06', 24_100, 1_700_000_500_000),
      ]),
    ).toBe(6);
  });

  it('falls back to the biggest, then the highest slot, when mtimes tie', () => {
    const same = 1_700_000_000_000;
    expect(newestScummvmSlot([file('puttmoon-puttmoon.sg2', 12_000, same), file('puttmoon-puttmoon.sg4', 24_000, same)])).toBe(4);
    expect(newestScummvmSlot([file('puttmoon-puttmoon.sg2', 24_000, same), file('puttmoon-puttmoon.sg4', 24_000, same)])).toBe(4);
  });

  it('answers null when the child never saved', () => {
    expect(newestScummvmSlot([file('timestamps', 128, 1), file('puttmoon-temp.sgs', 512, 2)], 'puttmoon')).toBeNull();
    expect(newestScummvmSlot([], 'puttmoon')).toBeNull();
  });
});

describe('the save archive carries the slot', () => {
  it('round-trips target, files, slot and the files\u2019 write times', async () => {
    const files = [file('puttmoon-puttmoon.sg4', 24_132, 1_700_000_000_000), file('timestamps', 128, 1_700_000_000_000)];
    const blob = packScummvmSaves('puttmoon', files);
    expect(blob.size).toBeGreaterThan(files[0]!.bytes.byteLength);
    const unpacked = unpackScummvmSaves(await blob.arrayBuffer());
    expect(unpacked.target).toBe('puttmoon');
    expect(unpacked.slot).toBe(4);
    expect(unpacked.files.map((entry) => entry.name)).toEqual(['puttmoon-puttmoon.sg4', 'timestamps']);
    // The mtime has to survive: IDBFS stamps everything we seed with "now", and
    // "newest slot" is the only thing that decides where Keep going continues.
    expect(unpacked.files[0]?.mtime).toBe(1_700_000_000_000);
  });

  it('stores no slot when there is none, and reads an old archive as slot-less', async () => {
    const blob = packScummvmSaves('puttmoon', [file('timestamps', 128, 1)]);
    const buffer = await blob.arrayBuffer();
    expect(unpackScummvmSaves(buffer).slot).toBeNull();
    // An archive from before ADR 0010: same header, no "slot" key at all.
    const json = new TextDecoder().decode(new Uint8Array(buffer, SAVE_ARCHIVE_MAGIC.length + 4, 200));
    expect(json).not.toContain('"slot"');
  });

  it('a slot written by hand wins over the newest file', async () => {
    const files = [
      file('puttmoon-puttmoon.sg4', 24_132, 1_700_000_000_000),
      file('puttmoon-puttmoon.sg9', 24_132, 1_700_000_900_000),
    ];
    const unpacked = unpackScummvmSaves(await packScummvmSaves('puttmoon', files, 4).arrayBuffer());
    expect(unpacked.slot).toBe(4);
  });

  it('ignores a slot that is not a slot', async () => {
    const packed = await packScummvmSaves('puttmoon', [], 200).arrayBuffer();
    expect(unpackScummvmSaves(packed).slot).toBeNull();
  });
});
