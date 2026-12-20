/**
 * Windows 95 on js-dos' DOSBox-X (docs/adr/0033-win95-prepared-drive.md).
 *
 * A Windows 95 recipe has no `.jsdos` bundle. Its build leaves two disk images in
 * OPFS and the play session boots them with nothing kept afterwards:
 *
 *   c.img  the Windows drive, *prepared once at install*: Archive.org's
 *          win95_in_dosbox image, booted in a hidden emulator, the game's own Setup
 *          walked by the recipe's `prepare` script, the display and sound fixed,
 *          shut down, and the drive read back out of the emulator's memory.
 *   d.img  the game's disc as a second IDE **hard disk** (MBR + FAT16), because
 *          this wasm DOSBox-X gives a Windows guest no CD device (ADR 0032). The
 *          recipe may patch bytes on the way (a CD-only check) and add small files
 *          (the registry line that starts the game when Windows starts).
 *
 * Every byte of Windows and of the game is fetched at install on the grown-up's own
 * machine; nothing of either is in this repository.
 */
import type { Recipe } from '../catalog/types';
import { readFile, remove, writeFile } from '../lib/opfs';
import { WIN95_SB_IRQ } from './win95-sound';
import type { LaunchConfig } from '../lib/types';
import { bytesSource, type ByteSource } from './iso9660';
import {
  fat16DiskChunks,
  fat16ReadDir,
  listIso,
  openIsoFile,
  planFat16Disk,
  type BytePatch,
  type IsoEntry,
} from './fat16';
import { JsdosBuildError, localDataOffset, readZipIndex, zipEntryChunks } from './jsdos-builder';
import { compactFat32 } from './fat32compact';
import { WIN95_POINTER_KEYS } from './win95-pointer';
import { loadJsDos, type CommandInterfaceLike, type DosPropsLike } from './jsdos';
import { logEvent } from '../lib/log';

/**
 * What the install-time guest is doing, for the grown-up's Diagnostics and for a
 * debugging harness (`window.__lrpcWin95Prepare`): a build that runs for ten minutes
 * in an emulator nobody can see must at least say where it is.
 */
interface PrepareWatch {
  ci: CommandInterfaceLike | null;
  step: number;
  of: number;
  op: string;
  phase: 'starting' | 'running' | 'reading' | 'done' | 'failed';
  error?: string;
}
declare global {
  interface Window {
    __lrpcWin95Prepare?: PrepareWatch;
  }
}

import type { Win95PrepareStep } from '../catalog/win95Steps';

export type { Win95PrepareStep };

export interface Win95BuildSpec {
  /** Source (role 'os') that holds the Windows drive, and the member inside it. */
  os: string;
  osEntry: string;
  /** Source (role 'cd'): the disc as an ISO. */
  cd: string;
  /** Volume label of the FAT16 disc (the disc's own, which a media check reads). */
  label: string;
  patches?: BytePatch[];
  /** Small files the app adds to the disc, text, e.g. `LRPC/RUN.REG`. */
  extraFiles?: { path: string; text: string }[];
  /** Install-time guest script. */
  prepare: Win95PrepareStep[];
  /** Files that must exist on the prepared C: afterwards (`WINDOWS/SYSTEM/WING32.DLL`). */
  expectOnC?: string[];
}

/** Which Windows a recipe boots: build.win95 or build.win98 (docs/adr/0040). */
export type Win9x = 'win95' | 'win98';

export const WIN9X_NAME: Record<Win9x, string> = { win95: 'Windows 95', win98: 'Windows 98' };

/**
 * Free space left on the compacted Windows 98 drive for the game's Setup (and DirectX).
 * Every megabyte of it is held in memory while the game runs.
 */
export const WIN98_HEADROOM_BYTES = 192 * 1024 * 1024;

/** The geometry DOSBox-X is told: Windows 95's fixed drive, or the compacted Windows 98 one. */
export interface Win9xDrive {
  system: Win9x;
  /** Cylinders of 255 heads x 63 sectors (Windows 98 only). */
  cylinders?: number;
}

export const C_IMAGE = 'c.img';
export const D_IMAGE = 'd.img';

/**
 * The DOSBox-X conf every Windows 95 session uses. Measured in spikes/win95-hdd:
 * drive number 2 with the base image's geometry, the disc as drive number 3
 * (auto geometry from its MBR), `boot -l c` lower-case. The Sound Blaster is on
 * IRQ 7, where the base image's Windows detected it (win95-sound.ts), and the
 * relative PS/2 mouse moves two guest pixels per mickey.
 */
export function win95DosboxConf(cName = C_IMAGE, dName: string | null = D_IMAGE, memMb = 64): string {
  return win9xDosboxConf({ system: 'win95' }, cName, dName, memMb);
}

/**
 * Windows 98 differs in three lines, all measured in spikes/win98-dosboxx (2026-12-20): its drive
 * is the compacted FAT32 image with 255 heads, it gets 128 MB, and its Sound Blaster is the
 * plain SB16 the image's Windows was installed with (a Vibra would be new hardware to it).
 */
export function win9xDosboxConf(drive: Win9xDrive, cName = C_IMAGE, dName: string | null = D_IMAGE, memMb?: number): string {
  const win98 = drive.system === 'win98';
  if (win98 && (drive.cylinders === undefined || drive.cylinders < 1)) throw new JsdosBuildError('a Windows 98 drive needs its cylinder count');
  const mem = memMb ?? (win98 ? 128 : 64);
  const geometry = win98 ? `512,63,255,${drive.cylinders}` : '512,63,16,255';
  return `[sdl]
autolock=false
mouse_emulation=standard
fullscreen=false
output=surface

[dosbox]
title=Living Room PC
memsize=${mem}

[video]
vmemsize=8
vesa modelist width limit=0
vesa modelist height limit=0

[dos]
ver=7.1
hard drive data rate limit=0
floppy drive data rate limit=0
xms=true
ems=true
umb=true
keyboardlayout=auto

[cpu]
cputype=pentium_mmx
core=auto
cycles=max
cycleup=10
cycledown=20
integration device=false

[sblaster]
sbtype=${win98 ? 'sb16' : 'sb16vibra'}
irq=${WIN95_SB_IRQ}
dma=1
hdma=5
sbbase=220

[fdc, primary]
int13fakev86io=true

[ide, primary]
enable=true
int13fakeio=true
int13fakev86io=true

[ide, secondary]
enable=true
int13fakeio=true
int13fakev86io=true

[render]
scaler=none
frameskip=0
aspect=false

[mixer]
nosound=false
rate=22050
blocksize=1024
prebuffer=20

[autoexec]
echo off
imgmount 2 ${cName} -t hdd -fs none -size ${geometry}
${dName === null ? '' : `imgmount 3 ${dName} -t hdd -fs none\n`}boot -l c
`;
}

/** The launch config a built Windows 95 game is started with (src/runtime/jsdos.ts `disksOf`). */
export function win95Launch(gameId: string, drive: Win9xDrive = { system: 'win95' }): LaunchConfig {
  return {
    backend: 'dosboxX',
    dosboxConf: win9xDosboxConf(drive),
    disks: {
      files: [
        { name: C_IMAGE, path: `games/${gameId}/${C_IMAGE}` },
        { name: D_IMAGE, path: `games/${gameId}/${D_IMAGE}` },
      ],
    },
    ...WIN95_POINTER_KEYS,
    noSaves: true,
  };
}

export function readWin95Spec(recipe: Recipe): Win95BuildSpec | null {
  return readWin9xSpec(recipe)?.spec ?? null;
}

/** The recipe's Windows 95 or Windows 98 build, whichever it has. */
export function readWin9xSpec(recipe: Recipe): { system: Win9x; spec: Win95BuildSpec } | null {
  const system: Win9x | null = recipe.build['win98'] !== undefined ? 'win98' : recipe.build['win95'] !== undefined ? 'win95' : null;
  if (system === null) return null;
  const raw = recipe.build[system];
  if (raw === null || typeof raw !== 'object') return null;
  const spec = raw as Partial<Win95BuildSpec>;
  if (typeof spec.os !== 'string' || typeof spec.osEntry !== 'string' || typeof spec.cd !== 'string'
    || typeof spec.label !== 'string' || !Array.isArray(spec.prepare)) {
    throw new JsdosBuildError(`build.${system} needs os, osEntry, cd, label and prepare`);
  }
  return { system, spec: spec as Win95BuildSpec };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

type ProgressFn = (fraction: number, label: string) => void;

function fileByteSource(file: File): ByteSource {
  return {
    size: file.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
    },
  };
}

function streamOf(chunks: AsyncIterable<Uint8Array>, step?: (n: number) => void): ReadableStream<Uint8Array> {
  const it = chunks[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await it.next();
      if (next.done) {
        controller.close();
        return;
      }
      step?.(next.value.length);
      controller.enqueue(next.value);
    },
    async cancel() {
      await it.return?.();
    },
  });
}

/** Raw CD dumps the disc builder can read: sector stride and where the 2048 user bytes start. */
const DISC_SHAPES: readonly { stride: number; dataOffset: number }[] = [
  { stride: 2048, dataOffset: 0 }, // plain ISO
  { stride: 2352, dataOffset: 16 }, // MODE1/2352 .bin
  { stride: 2352, dataOffset: 24 }, // MODE2/2352 form 1 .bin
  { stride: 2336, dataOffset: 8 }, // MODE2/2336
];

/** The disc as plain 2048-byte sectors, whatever dump it came as. */
export async function discSource(raw: ByteSource): Promise<ByteSource> {
  for (const { stride, dataOffset } of DISC_SHAPES) {
    const at = 16 * stride + dataOffset;
    if (at + 6 > raw.size) continue;
    const head = await raw.read(at, 6);
    if (head[0] !== 1 || String.fromCharCode(...head.subarray(1, 6)) !== 'CD001') continue;
    if (stride === 2048) return raw;
    const sectors = Math.floor(raw.size / stride);
    return {
      size: sectors * 2048,
      async read(offset: number, length: number): Promise<Uint8Array> {
        const end = Math.min(offset + length, sectors * 2048);
        if (end <= offset) return new Uint8Array(0);
        const first = Math.floor(offset / 2048);
        const last = Math.floor((end - 1) / 2048);
        const physical = await raw.read(first * stride, (last - first + 1) * stride);
        const out = new Uint8Array(end - offset);
        for (let lba = first; lba <= last; lba += 1) {
          const from = Math.max(offset, lba * 2048);
          const to = Math.min(end, (lba + 1) * 2048);
          const src = (lba - first) * stride + dataOffset + (from - lba * 2048);
          out.set(physical.subarray(src, src + (to - from)), from - offset);
        }
        return out;
      },
    };
  }
  throw new JsdosBuildError('the disc image holds no ISO 9660 volume at any known sector shape (2048, 2352, 2336)');
}

async function sourceFile(gameId: string, name: string): Promise<File> {
  try {
    return await readFile(`games/${gameId}/src/${name}`);
  } catch (err) {
    throw new JsdosBuildError(`source file ${name} is missing (${String(err)})`);
  }
}

/** Builds a Windows 95 game: base C:, disc D:, then the prepared C:. */
export async function buildWin95(
  gameId: string,
  _recipe: Recipe,
  spec: Win95BuildSpec,
  onProgress?: ProgressFn,
  system: Win9x = 'win95',
): Promise<{ launch: LaunchConfig; sizeBytes: number }> {
  const dir = `games/${gameId}`;
  const name = WIN9X_NAME[system];
  // 1. The Windows drive, straight out of its zip. Windows 98's 4.3 GB drive is compacted to
  //    its used clusters on the way and stays in memory; Windows 95's 132 MB one goes to OPFS.
  onProgress?.(0.01, `unpacking ${name}`);
  const osZip = await sourceFile(gameId, spec.os);
  const entry = (await readZipIndex(osZip)).find((e) => e.name.toLowerCase() === spec.osEntry.toLowerCase());
  if (entry === undefined) throw new JsdosBuildError(`${spec.os} holds no ${spec.osEntry}`);
  const offset = await localDataOffset(osZip, entry);
  let drive: Win9xDrive = { system };
  let compacted: Uint8Array | null = null;
  if (system === 'win98') {
    const result = await compactFat32(zipEntryChunks(osZip, entry, offset), {
      headroomBytes: WIN98_HEADROOM_BYTES,
      totalBytes: entry.uncompressedSize,
      onProgress: (read) => onProgress?.(0.01 + 0.07 * Math.min(1, read / entry.uncompressedSize), `unpacking ${name}`),
    });
    compacted = result.image;
    drive = { system, cylinders: result.cylinders };
  } else {
    await writeFile(`${dir}/base-c.img`, streamOf(zipEntryChunks(osZip, entry, offset)));
  }

  // 2. The disc as a FAT16 hard disk.
  onProgress?.(0.08, 'building the disc for Windows');
  const iso = await sourceFile(gameId, spec.cd);
  const isoSource = await discSource(fileByteSource(iso));
  const listing = await listIso(isoSource);
  const encoder = new TextEncoder();
  const input = {
    // An empty label means the disc's own (Try it); a media check compares it.
    label: (spec.label || listing.volumeId || 'DISC').slice(0, 11).toUpperCase(),
    entries: listing.entries,
    open: (e: IsoEntry) => openIsoFile(isoSource, e),
    patches: spec.patches,
    extraFiles: (spec.extraFiles ?? []).map((f) => ({ path: f.path, bytes: encoder.encode(f.text.replace(/\r?\n/g, '\r\n')) })),
  };
  const plan = planFat16Disk(input);
  let written = 0;
  await writeFile(`${dir}/${D_IMAGE}`, streamOf(fat16DiskChunks(input, plan), (n) => {
    written += n;
    onProgress?.(0.08 + 0.32 * (written / plan.totalBytes), 'building the disc for Windows');
  }));

  // 3. Run the game's Setup inside Windows, once, and keep the drive it leaves.
  onProgress?.(0.4, `setting up the game inside ${name} (several minutes)`);
  const base = compacted ?? new Uint8Array(await (await readFile(`${dir}/base-c.img`)).arrayBuffer());
  const disc = new Uint8Array(await (await readFile(`${dir}/${D_IMAGE}`)).arrayBuffer());
  const prepared = await prepareWin95Drive(base, disc, spec.prepare, (f, label) => onProgress?.(0.4 + 0.55 * f, label), drive);
  if (spec.expectOnC !== undefined) await expectFiles(prepared, spec.expectOnC);
  await writeFile(`${dir}/${C_IMAGE}`, new Blob([prepared as unknown as ArrayBuffer]));

  // 4. The downloads are no longer needed: both drives hold everything.
  await remove(`${dir}/base-c.img`).catch(() => undefined);
  for (const name of [spec.os, spec.cd]) await remove(`${dir}/src/${name}`).catch(() => undefined);
  onProgress?.(1, 'ready');
  return { launch: win95Launch(gameId, drive), sizeBytes: prepared.byteLength + plan.totalBytes };
}

/** The prepared drive must hold what the game's Setup installs, or the install failed. */
export async function expectFiles(drive: Uint8Array, paths: string[]): Promise<void> {
  const source = bytesSource(drive);
  for (const path of paths) {
    const parts = path.split('/');
    const name = parts.pop()!.toUpperCase();
    const listing = await fat16ReadDir(source, parts.join('/')).catch(() => []);
    const found = listing.some((e) => e.name.toUpperCase() === name || e.shortName.toUpperCase() === name);
    if (!found) {
      throw new JsdosBuildError(`the game's setup inside Windows 95 did not finish: ${path} is not on C:`);
    }
  }
}

// ---------------------------------------------------------------------------
// The install-time guest script
// ---------------------------------------------------------------------------

const KBD: Record<string, number> = {
  ESC: 256, ENTER: 257, TAB: 258, BACKSPACE: 259, INSERT: 260, DEL: 261,
  HOME: 268, END: 269, PGUP: 266, PGDN: 267, UP: 265, DOWN: 264, LEFT: 263,
  RIGHT: 262, F1: 290, F2: 291, F3: 292, F4: 293, F5: 294, F6: 295, F7: 296,
  F8: 297, F9: 298, F10: 299, F11: 300, F12: 301,
  SHIFT: 340, CTRL: 341, ALT: 342, SPACE: 32,
};
const PUNCT: Record<string, number> = { ' ': 32, '.': 46, ',': 44, '-': 45, '=': 61, ';': 59, "'": 39, '/': 47, '\\': 92, '[': 91, ']': 93, '`': 96 };
/** Shifted characters: Shift held, the unshifted key's code pressed (ADR 0025's wire). */
const SHIFTED: Record<string, number> = { ':': 59, '"': 39, '<': 44, '>': 46, '+': 61, '_': 45, '?': 47, '|': 92, '{': 91, '}': 93, '~': 96, '!': 49, '@': 50, '#': 51, '$': 52, '%': 53, '^': 54, '&': 55, '*': 56, '(': 57, ')': 48 };

/** js-dos key codes for one key spec: a name, a chord or one character. */
export function keyCodes(spec: string): number[] {
  if (spec.length > 1 && spec.includes('+')) {
    return spec.toUpperCase().split('+').map((k) => KBD[k] ?? k.charCodeAt(0));
  }
  const named = KBD[spec.toUpperCase()];
  if (spec.length > 1 && named !== undefined) return [named];
  const shifted = SHIFTED[spec];
  if (shifted !== undefined) return [KBD.SHIFT, shifted];
  const punct = PUNCT[spec];
  if (punct !== undefined) return [punct];
  const code = spec.toUpperCase().charCodeAt(0);
  return /[A-Z]/.test(spec) ? [KBD.SHIFT, code] : [code];
}

const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A cheap fingerprint of the guest picture, for "has it changed / held still". */
function fingerprint(image: ImageData): string {
  const { data, width, height } = image;
  let h1 = 0;
  let h2 = 0;
  for (let y = 2; y < height; y += 6) {
    for (let x = 1; x < width; x += 7) {
      const i = (y * width + x) * 4;
      const v = (data[i] << 16) ^ (data[i + 1] << 8) ^ data[i + 2];
      h1 = (Math.imul(h1, 31) + v) | 0;
      h2 = (h2 + v * ((x + y) | 1)) | 0;
    }
  }
  return `${width}x${height}:${h1}:${h2}`;
}

/** Windows 95's desktop: a teal field above the grey taskbar. */
export function looksLikeDesktop(image: ImageData): boolean {
  const { data: p, width: w, height: h } = image;
  if (w < 600 || h < 440) return false;
  let grey = 0;
  let strip = 0;
  for (let y = h - 26; y < h; y += 2) {
    for (let x = 80; x < w - 80; x += 6) {
      const i = (y * w + x) * 4;
      strip += 1;
      if (p[i] > 150 && p[i + 1] > 150 && p[i + 2] > 150 && Math.abs(p[i] - p[i + 1]) < 24 && Math.abs(p[i + 1] - p[i + 2]) < 24) grey += 1;
    }
  }
  let teal = 0;
  let mid = 0;
  for (let y = 40; y < h - 40; y += 9) {
    for (let x = 100; x < w - 40; x += 13) {
      const i = (y * w + x) * 4;
      mid += 1;
      if (p[i] < 90 && p[i + 1] > 90 && p[i + 1] < 200 && p[i + 2] > 90 && p[i + 2] < 200) teal += 1;
    }
  }
  return grey / Math.max(1, strip) > 0.5 && teal / Math.max(1, mid) > 0.4;
}

export interface GuestDriver {
  key(spec: string): Promise<void>;
  type(text: string): Promise<void>;
  click(x: number, y: number, double?: boolean): Promise<void>;
  settle(o?: { minMs?: number; quietMs?: number; maxMs?: number }): Promise<void>;
  waitFor(test: (image: ImageData) => boolean, timeoutMs: number): Promise<boolean>;
}

/** Keys, pointer and patience for a running guest. Shared with the e2e harness. */
export function guestDriver(ci: CommandInterfaceLike): GuestDriver {
  const send = (code: number, down: boolean): void => ci.sendKeyEvent?.(code, down);
  const key = async (spec: string): Promise<void> => {
    const codes = keyCodes(spec);
    for (const c of codes) send(c, true);
    await pause(80);
    for (const c of [...codes].reverse()) send(c, false);
    await pause(60);
  };
  const shot = async (): Promise<ImageData | null> => {
    try {
      return await ci.screenshot();
    } catch {
      return null;
    }
  };
  return {
    key,
    async type(text) {
      for (const ch of text) {
        await key(ch);
        await pause(50);
      }
    },
    async click(x, y, double = false) {
      // Home into the top-left corner (the guest clamps there), then walk:
      // one mickey is two guest pixels at this guest's mouse speed.
      for (let i = 0; i < 6; i += 1) {
        ci.sendMouseRelativeMotion?.(-400, -400);
        await pause(60);
      }
      let mx = 0;
      let my = 0;
      const tx = Math.round(x / 2);
      const ty = Math.round(y / 2);
      for (let i = 0; i < 40 && (mx !== tx || my !== ty); i += 1) {
        const dx = Math.max(-120, Math.min(120, tx - mx));
        const dy = Math.max(-120, Math.min(120, ty - my));
        ci.sendMouseRelativeMotion?.(dx, dy);
        mx += dx;
        my += dy;
        await pause(45);
      }
      await pause(120);
      for (let n = 0; n < (double ? 2 : 1); n += 1) {
        ci.sendMouseButton?.(0, true);
        await pause(130);
        ci.sendMouseButton?.(0, false);
        await pause(110);
      }
    },
    async settle({ minMs = 1500, quietMs = 2500, maxMs = 60_000 } = {}) {
      const started = Date.now();
      await pause(minMs);
      let last = '';
      let since = Date.now();
      while (Date.now() - started < maxMs) {
        const image = await shot();
        if (image === null) {
          // No picture is not a still picture: a blind stretch must not count as quiet.
          last = '';
          since = Date.now();
          await pause(500);
          continue;
        }
        const print = fingerprint(image);
        if (print !== last) {
          last = print;
          since = Date.now();
        } else if (Date.now() - since >= quietMs) {
          return;
        }
        await pause(500);
      }
    },
    async waitFor(test, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const image = await shot();
        if (image !== null && test(image)) return true;
        await pause(1000);
      }
      return false;
    },
  };
}

/** Walk one script against a running guest. */
export async function runPrepareSteps(
  driver: GuestDriver,
  steps: Win95PrepareStep[],
  onStep?: (index: number) => void,
): Promise<void> {
  for (const [index, step] of steps.entries()) {
    onStep?.(index);
    const next = steps[index + 1];
    const settles = next?.op === 'settle' || next?.op === 'wait';
    switch (step.op) {
      case 'desktop': {
        const ok = await driver.waitFor(looksLikeDesktop, step.timeoutMs ?? 240_000);
        if (!ok) throw new JsdosBuildError('Windows did not reach its desktop');
        await driver.settle({ minMs: 1000, quietMs: 3000, maxMs: 30_000 });
        break;
      }
      case 'run':
        await driver.key('CTRL+ESC');
        await pause(1200);
        await driver.key('r');
        await pause(1500);
        await driver.type(step.text);
        await driver.key('ENTER');
        // A program can take seconds to show its window while only an hourglass moves, and
        // a short quiet spell then reads as "settled": measured 2026-12-19, Display Properties
        // opened after the next keys had already gone to the desktop (and opened Recycle Bin).
        if (!settles) await driver.settle({ minMs: 4000, quietMs: 4000 });
        break;
      case 'keys':
        for (const k of step.keys) {
          await driver.key(k);
          await pause(300);
        }
        if (!settles) await driver.settle();
        break;
      case 'type':
        await driver.type(step.text);
        break;
      case 'click':
        await driver.click(step.x, step.y, step.double);
        if (!settles) await driver.settle();
        break;
      case 'settle':
        await driver.settle(step);
        break;
      case 'wait':
        await pause(step.ms);
        break;
      case 'repeat': {
        const deadline = Date.now() + (step.maxMs ?? 600_000);
        let before: string | null = null;
        await driver.waitFor((image) => {
          before = fingerprint(image);
          return true;
        }, 30_000);
        let changed = false;
        while (!changed && Date.now() < deadline) {
          for (const k of step.keys) await driver.key(k);
          await pause(step.everyMs ?? 5000);
          await driver.waitFor((image) => {
            changed = before !== null && fingerprint(image) !== before;
            return true;
          }, 30_000);
        }
        await driver.settle({ minMs: 1500, quietMs: 3000, maxMs: 120_000 });
        break;
      }
      case 'shutdown':
        await driver.key('CTRL+ESC');
        await pause(1200);
        await driver.key('u');
        await pause(2500);
        await driver.key('ENTER');
        // Windows is down when the desktop is gone for good (black, or the text-mode
        // "safe to turn off" screen); then give the disk cache a moment.
        await driver.waitFor((image) => !looksLikeDesktop(image) && image.height <= 400, 90_000);
        await pause(4000);
        break;
    }
  }
}

/**
 * Boot the base drive and the disc in a hidden emulator, walk the script, and
 * return the drive as the guest left it.
 */
export async function prepareWin95Drive(
  base: Uint8Array,
  disc: Uint8Array,
  steps: Win95PrepareStep[],
  onProgress?: (fraction: number, label: string) => void,
  drive: Win9xDrive = { system: 'win95' },
): Promise<Uint8Array> {
  const name = WIN9X_NAME[drive.system];
  const Dos = await loadJsDos();
  const host = document.createElement('div');
  // Off screen but laid out: js-dos sizes its canvas from its parent.
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:640px;height:480px;overflow:hidden';
  host.dataset.runtime = 'win95-prepare';
  document.body.appendChild(host);
  let props: DosPropsLike | null = null;
  const watch: PrepareWatch = { ci: null, step: 0, of: steps.length, op: '', phase: 'starting' };
  window.__lrpcWin95Prepare = watch;
  const startedAt = Date.now();
  void logEvent('info', `${name}: setting the game up inside a hidden Windows`, { detail: `${steps.length} steps` });
  try {
    const ci = await new Promise<CommandInterfaceLike>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new JsdosBuildError(`${name} did not start within 5 minutes`)), 300_000);
      props = Dos(host, {
        dosboxConf: win9xDosboxConf(drive),
        initFs: [{ path: C_IMAGE, contents: base }, { path: D_IMAGE, contents: disc }],
        pathPrefix: '/vendor/js-dos/emulators/',
        pathSuffix: '',
        backend: 'dosboxX',
        backendLocked: true,
        workerThread: true,
        renderBackend: 'canvas',
        autoStart: true,
        kiosk: true,
        volume: 0,
        onEvent: (name: string, arg: unknown) => {
          if (name === 'ci-ready') {
            window.clearTimeout(timer);
            resolve(arg as CommandInterfaceLike);
          }
        },
      }) as DosPropsLike;
    });
    watch.ci = ci;
    watch.phase = 'running';
    const driver = guestDriver(ci);
    await runPrepareSteps(driver, steps, (i) => {
      watch.step = i + 1;
      watch.op = steps[i]?.op ?? '';
      onProgress?.(i / steps.length, `setting up inside ${name}: step ${i + 1} of ${steps.length}`);
    });
    if (ci.fsReadFile === undefined) throw new JsdosBuildError('this js-dos cannot read the guest drive back');
    watch.phase = 'reading';
    const image = await ci.fsReadFile(C_IMAGE);
    watch.phase = 'done';
    void logEvent('info', `${name}: the game is set up`, { detail: `${Math.round((Date.now() - startedAt) / 1000)} s` });
    if (image.byteLength !== base.byteLength) {
      throw new JsdosBuildError(`the prepared drive came back as ${image.byteLength} bytes, not ${base.byteLength}`);
    }
    return image;
  } catch (err) {
    watch.phase = 'failed';
    watch.error = err instanceof Error ? err.message : String(err);
    void logEvent('error', `${name}: setting the game up failed`, {
      detail: `step ${watch.step} of ${watch.of} (${watch.op}) after ${Math.round((Date.now() - startedAt) / 1000)} s: ${watch.error}`,
    });
    throw err;
  } finally {
    // A guest that has shut itself down leaves js-dos' stop() waiting forever (measured:
    // the install sat at "step 35 of 35" for minutes after the drive was read). Give it the
    // same ten seconds the play runtime does, then let the host go regardless.
    const stopping = (props as DosPropsLike | null)?.stop().catch(() => undefined);
    await Promise.race([stopping, pause(10_000)]);
    host.remove();
  }
}
