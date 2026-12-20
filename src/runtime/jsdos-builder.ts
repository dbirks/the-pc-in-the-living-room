/**
 * jsdos Builder — turns the verified source files of a recipe into one js-dos v8
 * bundle (`.jsdos` = a ZIP) at `games/<gameId>/bundle/game.jsdos`.
 *
 * The reasoning, the measurements and the alternatives are in
 * docs/adr/0007-jsdos-integration.md. Short version:
 *
 *  * one bundle per game, because js-dos only persists filesystem changes for a
 *    bundle loaded by **URL** — `DosProps.save()` is a no-op for the
 *    `dosboxConf` + `initFs` path (docs/adr/0001-runtime-jsdos.md);
 *  * each source archive is placed under a folder named after its drive (`c/`,
 *    `d/`) and the generated `.jsdos/dosbox.conf` mounts them with
 *    `mount c c` / `mount d d`, the js-dos equivalent of Emularity's
 *    `DosBoxLoader.mountZip(drive, zip)` (loader.js `build_dosbox_arguments`);
 *  * source ZIPs are **transplanted**: the stored/deflated bytes of every entry
 *    are copied verbatim and only the headers are rewritten (name gets the drive
 *    prefix). A 354 MB game therefore needs one 2 MB slice at a time instead of
 *    354 MB of RAM plus a second compression pass;
 *  * the bundle is streamed straight into OPFS (`createWritable` under the
 *    hood), so neither the sources nor the result are ever held whole.
 *
 * The `[autoexec]` block mirrors Emularity's `startExe` semantics: an optional
 * leading drive (`d:\runapp SETUP.exe`), `cd <folder of the start file>`, then
 * the program with its arguments.
 *
 * APIs relied on (read 2026-12-07):
 *   https://js-dos.com/jsdos-bundle.html — bundle layout (.jsdos/dosbox.conf, .jsdos/jsdos.json)
 *   node_modules/js-dos/dist/emulators/types/dos/bundle/dos-bundle.d.ts — the same two paths
 *   https://github.com/db48x/emularity/blob/master/loader.js — DosBoxLoader.mountZip / startExe /
 *     build_dosbox_arguments (mount, then drive, then cd, then run)
 *   https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT — local/central headers,
 *     data descriptors, zip64 extra field 0x0001
 */
import { Inflate, inflateSync } from 'fflate';
import { Inflate64 } from './inflate64';
import {
  fileSource,
  iso9660Chunks,
  measureIso9660,
  probeRawIso,
  rawIsoToIsoChunks,
  type ByteSource,
  type IsoFileInput,
  type IsoImageInput,
  type RawIsoShape,
} from './iso9660';
import { listIso, openIsoFile, type IsoEntry } from './fat16';
import { rawIsoByteSource } from './disc-copy';
import type { Builder, DiscCopy, Recipe } from '../catalog/types';
import { readFile, remove, writeFile } from '../lib/opfs';
import type { LaunchConfig } from '../lib/types';

/** Path of the built bundle below `games/<gameId>/`. */
export const BUNDLE_FILE = 'bundle/game.jsdos';
/** Our service worker serves OPFS below this prefix (see src/sw.ts). */
export const BUNDLE_URL_PREFIX = '/opfs/';

const MB = 1024 * 1024;
/** ZIP bytes are copied in pieces of at most this many bytes. */
const COPY_CHUNK = 2 * MB;
/**
 * A `build.files` source may not exceed this. The field exists to put a
 * kilobyte-scale app-served driver into the guest tree, not to smuggle a disc
 * in through the back door; the cap is the repo's fixture rule's own number.
 */
export const RECIPE_FILE_CAP = 1 * MB;
/** Central directories bigger than this are not our kind of archive. */
const MAX_CENTRAL_DIRECTORY = 64 * MB;

// ---------------------------------------------------------------------------
// recipe build spec
// ---------------------------------------------------------------------------

export interface JsdosMount {
  /** Drive letter to mount, `C` … `Z`. */
  drive: string;
  /** Downloaded source file below `games/<gameId>/src/`. */
  source: string;
  /** DOSBox mount type; `hdd` (a folder) is the default. */
  type?: 'hdd' | 'cdrom' | 'floppy';
  /**
   * Bundle-relative folder to mount *as* this drive, e.g. `c/Busytown`. The
   * default is the drive's own folder (`c`), which is what a flat zip gives;
   * Archive DOS zips usually wrap the game in one folder, and the game's own
   * scripts then expect to be at the root of C:.
   */
  path?: string;
  /**
   * Bundle-relative CD image (`c/Busytown/CD/GAME.CUE`), mounted with
   * `imgmount … -t cdrom` instead of a folder mount. Sierra-era CD games read
   * their data off this drive, so without it they never get past the title.
   */
  iso?: string;
  /**
   * Store a plain-file (non-zip) source under this 8.3-safe name instead of the
   * download's own file name: `Math Blaster - Ages 4-6 (USA).bin` → `MB46.BIN`.
   * The retail Archive.org CD dumps carry spaces and parentheses in their file
   * names, which the generated `imgmount` line would otherwise have to quote;
   * renaming lets the recipe reference the image by a DOS-safe path (`iso`).
   */
  as?: string;
  /**
   * Volume label: `-label MSBSOLAR` on a folder-mounted CD-ROM, and the Volume
   * Identifier written into the PVD of an `isoFrom` image. A `cdrom` folder
   * mount and an `isoFrom` mount are the only places it is valid — a downloaded
   * `iso`/cue image carries its own label and must not be re-labelled. MSB-era
   * titles that verify "their" disc compare it to the label the real CD-ROM
   * reports, so the bundle has to present the original one.
   */
  label?: string;
  /**
   * Build a clean ISO 9660 image from this mount's source at install time and
   * `imgmount <drive> <isoFrom>/DISC.IMG -t iso` it, instead of mounting a
   * folder (which MSCDEX answers "Mounted subdirectory: limited support") or
   * trusting a published image. A zip of disc files is written into a Level 1
   * volume by `src/runtime/iso9660.ts`; a raw MODE2/2352 track dump is
   * re-framed sector by sector, which keeps its own volume descriptor, path
   * tables and directory records byte for byte. The files are streamed: a
   * 250 MB disc costs chunks, not 250 MB of RAM.
   * See docs/adr/0017-generated-iso.md.
   */
  isoFrom?: string;
}

/**
 * One step of a `launchSteps` script (docs/adr/0025-recipe-launch-steps.md).
 * Exactly one of `key` / `click` may be present; a step with neither is a pure
 * wait, which is how a long boot is split across the ≤ 60 s bound.
 */
export interface JsdosLaunchStep {
  /** ms to let the guest run before this step's action. */
  waitMs: number;
  /** A key name (`Enter`), a chord (`Alt+F`, `Ctrl+A`) or plain text to type. */
  key?: string;
  /** A tap at guest-relative coordinates: 0..1 on both axes. */
  click?: { x: number; y: number };
}

export interface JsdosBuildSpec {
  mounts: JsdosMount[];
  /** What to run, Archive `emulator_start` style: `"Busytown/IAFIX.BAT"`, `"d:\\runapp SETUP.exe"`. */
  start?: string;
  /** `[cpu] cycles=` (default `auto`). */
  cycles?: string;
  /** `[dosbox] memsize=` in MB (default 16). */
  memsize?: number;
  /** js-dos backend to launch with. */
  backend?: 'dosbox' | 'dosboxX';
  /** `[sdl] autolock=` — true lets the game grab the mouse (default false: the Home button stays clickable). */
  autolock?: boolean;
  /**
   * `[sdl] mouse_emulation=` — a DOSBox-X only key (`dynamic`, `absolute`,
   * `integration`, `ps2`). A PS/2 guest such as Windows 3.1 cannot use absolute
   * pointing through its stock driver, and `integration` hands it **zero**
   * mickeys per event (docs/adr/0014-jsdos-mouse.md), so with `mouse.drv=mouse.drv`
   * the cursor never moves. It is exactly right for one thing: a guest fitted
   * with DOSBox-X's own integration driver (`dboxmpi.drv`, `files` +
   * `patches`, docs/adr/0020-win31-integration-driver.md), which reads the
   * absolute position off the emulated integration device — so `integration`
   * also makes the builder write `[cpu] integration device=true`, because the
   * mode without the device is a cursor that sits still. Left unset for DOS:
   * the default converts our absolute events into mickey deltas, which is the
   * only shape a PS/2 driver can consume.
   */
  mouseEmulation?: 'dynamic' | 'absolute' | 'integration' | 'ps2';
  /** `[sdl] sensitivity=` — 1 … 100, default 100. Scales mickeys per host pixel. */
  sensitivity?: number;
  /**
   * How the *runtime* should feed the pointer. `absolute` (the default) forwards
   * our own capture-phase handler; `jsdos` leaves the events to js-dos' mouse
   * plugin; `captured` asks for pointer lock + relative mickeys (a Windows guest),
   * which hides the child's cursor and needs Escape to get it back; `relative`
   * sends the mickey deltas ourselves — anchor-and-walk, no pointer lock — which
   * is what a Windows 3.1 guest needs and a child can live with
   * (docs/adr/0018-win31-relative-pointer.md).
   * Carried into the launch config; not a dosbox.conf key.
   */
  pointerForward?: 'absolute' | 'relative' | 'jsdos' | 'captured';
  /**
   * `pointerScale`: guest pixels one mickey moves the cursor, for
   * `pointerForward: 'relative'`. 1 is what the emulator's defaults give at
   * 640x480 (`X_MICKEY / mickeysPer8Pixels` = 8/8); a recipe overrides it with a
   * measured number, never a guess. Carried into the launch config.
   */
  pointerScale?: number;
  /** `pointerScaleY`: the vertical ratio, when it differs from the horizontal. */
  pointerScaleY?: number;
  /**
   * `pointerFlushMs`: ms to leave between a mickey anchor and the move that
   * follows it, for `pointerForward: 'relative'`. Carried into the launch config.
   */
  pointerFlushMs?: number;
  /**
   * `pointerFirstTapRetryMs`: replay the session's first tap once after this many
   * ms, for a guest that ignores input until its screen has settled (ADR 0023,
   * Busytown). Relative wire only. Carried into the launch config.
   */
  pointerFirstTapRetryMs?: number;
  /**
   * `pointerChunkMickeys`: largest mickey delta sent in one move, for
   * `pointerForward: 'relative'`. A PS/2 packet carries a signed byte, so past
   * ±127 the delta is lost (measured: one packet of 1000 moved the cursor 0.46
   * px/mickey instead of 2). Carried into the launch config.
   */
  pointerChunkMickeys?: number;
  /**
   * Turn Windows mouse acceleration off inside the guest: the three `Mouse…`
   * keys are written into the `[windows]` section of every `WIN.INI` in the
   * packed tree, *added* when the file has never heard of them (which is the
   * normal case: the stock Win 3.1 WIN.INI has none, so the driver's own
   * accelerated defaults apply). Default on for `pointerForward: 'relative'`.
   */
  win31MouseNoAccel?: boolean;
  /**
   * `launchSteps`: a short script the **runtime plays for the child** once per
   * session, after the first painted frame (docs/adr/0025-recipe-launch-steps.md).
   * It exists for one thing: a Windows title that boots into its own launcher and
   * will not show its player list until somebody walks it (Math Blaster 6–9:
   * `Alt+F`, `Enter`, the File Name field, `megamb.bap`, `Enter` — 6 keys and 6
   * clicks, measured 2026-12-08 by `spikes/c5-sweep` and re-measured for ADR 0025
   * by `spikes/mb69-launchsteps`). Each step is `{ waitMs, key?, click? }`: wait
   * `waitMs`, then press `key` (a named key, a modifier chord like `Alt+F`, or
   * plain text to type) or tap `click` at guest-relative 0..1 coordinates — the
   * same shape a child's own tap is given to DOSBox-X. Bounded on purpose:
   * `LAUNCH_STEPS_MAX` steps, `LAUNCH_STEP_WAIT_MAX_MS` per wait,
   * `LAUNCH_TEXT_MAX` typed characters.
   * Carried into the launch config; the abort lives in the runtime (any real
   * child input cancels it — their input wins).
   */
  launchSteps?: JsdosLaunchStep[];
  /** Extra `[autoexec]` lines, appended after the generated ones. */
  autoexec?: string[];
  /**
   * `exitOnEnd`: end the emulator session once the game's own command(s) are
   * done through, so a title that quits by itself (a child mashing Escape in
   * Word Rescue, a Windows app's own QUIT) is observable instead of leaving a DOS
   * prompt or a black stage on the child's screen — the app then shows its done
   * card (docs/adr/0029-game-ended.md). Default on for every spec that starts a
   * game. A recipe sets it false to keep the shell alive for a child on purpose
   * (math-blaster-6-9's `c/W31MB.BAT` ends in `command.com` to hand over the
   * keyboard for diagnosis), and then nothing is appended anywhere.
   * With the default, the end step is written in the two places a game can return
   * to: as the last line of the generated `[autoexec]`, and at the end of every
   * `.BAT` the recipe ships in `writes` — a batch called from `[autoexec]` without
   * `call` takes the shell's batch context with it (`research/win31-playtest.md` §1
   * measured the lines after it never running), and a batch that invokes one
   * nests the same way, so one `exit` per level unwinds to the emulator quitting.
   */
  exitOnEnd?: boolean;
  /**
   * Text files to (over)write in the packed tree, by bundle path
   * (`c/W31APP.BAT`). Used to ship our own launcher batch — `[autoexec]` can
   * not run `copy` (it aborts the rest of the block, research/win31-playtest.md
   * §1), so resetting the Windows INI files needs a batch file in the tree.
   * A write with the same name as a packed entry replaces it (case-insensitive).
   */
  writes?: { path: string; text: string }[];
  /**
   * Binary files to place into the packed tree verbatim, from a recipe *source*
   * by bundle path (`c/WINDOWS/DBOXMPI.DRV`). Where `writes` is for text we
   * author, this is for small app-served binaries — the same `/fixtures/`-
   * shaped mechanism carrying a vendor driver (docs/adr/0020-win31-integration-driver.md).
   * The bytes are packed into the bundle at install time (never fetched at play
   * time), and an entry replaces a packed entry of the same case-insensitive
   * name, like `writes` does. Kept small on purpose: a source named here must
   * be one this app serves itself, and the cap below is the fixture rule.
   * With `member` the source is a *zip* and only that one member (path inside
   * the archive, matched case-insensitively, `/` or `\`) is extracted and packed
   * at `path` — this is how a single Microsoft file (e.g. `MCICDA.DRV` from
   * `win31-bloat.zip`) reaches the guest without vendoring it into the repo.
   * The cap then applies to the extracted member, not to the archive: the zip
   * itself travels the normal verified-source pipeline.
   */
  files?: { source: string; path: string; member?: string }[];
  /**
   * Flat directories to copy from the raw disc of an `isoFrom` mount into the
   * bundle at install time. `from` is disc-relative (`MATH1/`); `to` is a bundle
   * directory below a drive (`c/MATH1/`). Nested directories are not copied.
   * This is for a raw track/plain ISO mount, not a ZIP rebuilt as an ISO.
   */
  copyFromDisc?: DiscCopy[];
  /**
   * Key/value patches applied to small text entries of a packed zip while it is
   * planned (bundle path, e.g. `c/INIBACK/SYSTEM.INI`): every line that assigns
   * `key` is rewritten to `key=value`, in place, so it stays inside its section.
   * With `section` given the patch is *section-aware*: only a line inside that
   * section is rewritten, and a key the section does not have is added to it
   * (never to wherever the first stray match lives — ADR 0019 measured that a
   * `SYSTEM.INI` has the same key in several sections). Without `section` the
   * old first-match-anywhere behaviour stands. This is how
   * `PagingFile=D:\WINDOWS\WIN386.SWP` moves off the CD drive and how
   * `[boot] mouse.drv=dboxmpi.drv` is set.
   */
  patches?: { path: string; set: { key: string; value: string; section?: string }[] }[];
}

/** Recipe or source we cannot build; the installer shows the message to the parent. */
export class JsdosBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsdosBuildError';
  }
}

/** Validate the `build` object of a recipe (it arrives as `Record<string, unknown>`). */
export function parseJsdosBuild(build: Record<string, unknown>): JsdosBuildSpec {
  const rawMounts = build['mounts'];
  if (!Array.isArray(rawMounts) || rawMounts.length === 0) {
    throw new JsdosBuildError('jsdos recipe has no mounts');
  }
  const mounts: JsdosMount[] = [];
  const seen = new Set<string>();
  for (const raw of rawMounts) {
    if (typeof raw !== 'object' || raw === null) throw new JsdosBuildError('jsdos mount is not an object');
    const entry = raw as Record<string, unknown>;
    const drive = typeof entry['drive'] === 'string' ? entry['drive'].toUpperCase() : '';
    if (!/^[A-Z]$/.test(drive)) throw new JsdosBuildError(`jsdos mount drive ${String(entry['drive'])} is not one letter`);
    if (seen.has(drive)) throw new JsdosBuildError(`jsdos mount drive ${drive} appears twice`);
    seen.add(drive);
    const source = entry['source'];
    if (typeof source !== 'string' || source.length === 0) {
      throw new JsdosBuildError(`jsdos mount ${drive} has no source file`);
    }
    const mount: JsdosMount = { drive, source };
    const type = entry['type'];
    if (type === 'hdd' || type === 'cdrom' || type === 'floppy') mount.type = type;
    else if (type !== undefined) throw new JsdosBuildError(`jsdos mount ${drive} has unknown type ${String(type)}`);
    for (const key of ['path', 'iso'] as const) {
      const value = entry[key];
      if (typeof value === 'string' && value.trim() !== '') {
        if (!SAFE_BUNDLE_PATH.test(value.trim())) throw new JsdosBuildError(`jsdos mount ${drive} ${key} is not a safe bundle path`);
        mount[key] = value.trim();
      } else if (value !== undefined) {
        throw new JsdosBuildError(`jsdos build.mounts[${drive}].${key} must be a string`);
      }
    }
    const as = entry['as'];
    if (typeof as === 'string' && SAFE_RENAME.test(as.trim())) {
      if (source.toLowerCase().endsWith('.zip')) {
        throw new JsdosBuildError(`jsdos mount ${drive} as only renames plain files, not the zip ${source}`);
      }
      mount.as = as.trim();
    } else if (as !== undefined) {
      throw new JsdosBuildError(`jsdos mount ${drive} as ${String(as)} is not an 8.3-safe file name`);
    }
    const isoFrom = entry['isoFrom'];
    if (typeof isoFrom === 'string' && isoFrom.trim() !== '') {
      const folder = isoFrom.trim().toLowerCase();
      if (!SAFE_BUNDLE_PATH.test(folder) || folder.includes('/')) {
        throw new JsdosBuildError(`jsdos mount ${drive} isoFrom must be one bundle folder, not ${String(isoFrom)}`);
      }
      if (mount.iso !== undefined) throw new JsdosBuildError(`jsdos mount ${drive} cannot have both iso and isoFrom`);
      if (source.toLowerCase().endsWith('.cue')) {
        throw new JsdosBuildError(`jsdos mount ${drive} isoFrom cannot rebuild the cue sheet ${source} (a cue/bin disc keeps its tracks: mount it with iso)`);
      }
      mount.isoFrom = folder;
    } else if (isoFrom !== undefined) {
      throw new JsdosBuildError(`jsdos mount ${drive} isoFrom must be a bundle folder`);
    }
    const label = entry['label'];
    if (typeof label === 'string' && SAFE_LABEL.test(label.trim())) {
      if (mount.iso !== undefined) {
        throw new JsdosBuildError(`jsdos mount ${drive} label is only for a folder-mounted cdrom or a generated image (a downloaded image carries its own)`);
      }
      mount.label = label.trim().toUpperCase();
    } else if (label !== undefined) {
      throw new JsdosBuildError(`jsdos mount ${drive} label ${String(label)} is not a valid volume label`);
    }
    mounts.push(mount);
  }

  const spec: JsdosBuildSpec = { mounts };
  const start = build['start'];
  if (typeof start === 'string' && start.trim() !== '') spec.start = start.trim();
  else if (start !== undefined && start !== null && typeof start !== 'string') {
    throw new JsdosBuildError('jsdos build.start must be a string');
  }
  const cycles = build['cycles'];
  if (typeof cycles === 'string' && cycles.trim() !== '') spec.cycles = cycles.trim();
  const memsize = build['memsize'];
  if (typeof memsize === 'number' && Number.isFinite(memsize) && memsize > 0) {
    spec.memsize = Math.min(64, Math.trunc(memsize));
  }
  const backend = build['backend'];
  if (backend === 'dosbox' || backend === 'dosboxX') spec.backend = backend;
  else if (backend !== undefined) throw new JsdosBuildError(`unknown jsdos backend ${String(backend)}`);
  if (typeof build['autolock'] === 'boolean') spec.autolock = build['autolock'];
  const mouseEmulation = build['mouseEmulation'];
  if (mouseEmulation === 'dynamic' || mouseEmulation === 'absolute'
    || mouseEmulation === 'integration' || mouseEmulation === 'ps2') {
    spec.mouseEmulation = mouseEmulation;
  } else if (mouseEmulation !== undefined) {
    throw new JsdosBuildError(`unknown jsdos mouseEmulation ${String(mouseEmulation)}`);
  }
  const sensitivity = build['sensitivity'];
  if (typeof sensitivity === 'number' && Number.isFinite(sensitivity) && sensitivity > 0) {
    spec.sensitivity = Math.min(100, Math.trunc(sensitivity));
  } else if (sensitivity !== undefined && typeof sensitivity !== 'number') {
    throw new JsdosBuildError('jsdos build.sensitivity must be a number');
  }
  const pointerForward = build['pointerForward'];
  if (pointerForward === 'absolute' || pointerForward === 'relative'
    || pointerForward === 'jsdos' || pointerForward === 'captured') {
    spec.pointerForward = pointerForward;
  } else if (pointerForward !== undefined) {
    throw new JsdosBuildError(`unknown jsdos pointerForward ${String(pointerForward)}`);
  }
  for (const key of ['pointerScale', 'pointerScaleY', 'pointerFlushMs', 'pointerChunkMickeys', 'pointerFirstTapRetryMs'] as const) {
    const value = build[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new JsdosBuildError(`jsdos build.${key} must be a positive number`);
    }
    if (key === 'pointerFlushMs') spec.pointerFlushMs = Math.min(2000, Math.trunc(value));
    else if (key === 'pointerFirstTapRetryMs') spec.pointerFirstTapRetryMs = Math.min(60_000, Math.trunc(value));
    else if (key === 'pointerScaleY') spec.pointerScaleY = value;
    else if (key === 'pointerChunkMickeys') spec.pointerChunkMickeys = Math.min(127, Math.trunc(value));
    else spec.pointerScale = value;
  }
  if (typeof build['win31MouseNoAccel'] === 'boolean') spec.win31MouseNoAccel = build['win31MouseNoAccel'];
  const launchSteps = build['launchSteps'];
  if (launchSteps !== undefined) spec.launchSteps = parseLaunchSteps(launchSteps);
  const autoexec = build['autoexec'];
  if (Array.isArray(autoexec) && autoexec.every((line) => typeof line === 'string')) {
    spec.autoexec = autoexec as string[];
  } else if (autoexec !== undefined) {
    throw new JsdosBuildError('jsdos build.autoexec must be an array of strings');
  }
  if (typeof build['exitOnEnd'] === 'boolean') spec.exitOnEnd = build['exitOnEnd'];
  else if (build['exitOnEnd'] !== undefined) {
    throw new JsdosBuildError('jsdos build.exitOnEnd must be a boolean');
  }
  const writes = build['writes'];
  if (Array.isArray(writes)) {
    spec.writes = writes.map((raw, index) => {
      if (typeof raw !== 'object' || raw === null) throw new JsdosBuildError(`jsdos build.writes[${index}] is not an object`);
      const write = raw as Record<string, unknown>;
      if (typeof write['path'] !== 'string' || !SAFE_BUNDLE_PATH.test(write['path'].trim()) || !write['path'].trim().includes('/')) {
        throw new JsdosBuildError(`jsdos build.writes[${index}].path must be a safe bundle path below a drive folder`);
      }
      if (typeof write['text'] !== 'string') throw new JsdosBuildError(`jsdos build.writes[${index}].text must be a string`);
      return { path: write['path'].trim(), text: write['text'] };
    });
  } else if (writes !== undefined) {
    throw new JsdosBuildError('jsdos build.writes must be an array');
  }
  const files = build['files'];
  if (Array.isArray(files)) {
    spec.files = files.map((raw, index) => {
      if (typeof raw !== 'object' || raw === null) throw new JsdosBuildError(`jsdos build.files[${index}] is not an object`);
      const one = raw as Record<string, unknown>;
      if (typeof one['source'] !== 'string' || one['source'].trim() === '') {
        throw new JsdosBuildError(`jsdos build.files[${index}].source must name a recipe source`);
      }
      if (typeof one['path'] !== 'string' || !SAFE_BUNDLE_PATH.test(one['path'].trim()) || !one['path'].trim().includes('/')) {
        throw new JsdosBuildError(`jsdos build.files[${index}].path must be a safe bundle path below a drive folder`);
      }
      if (one['member'] !== undefined && (typeof one['member'] !== 'string' || one['member'].trim() === '' || safeEntryPath(one['member']) === null)) {
        throw new JsdosBuildError(`jsdos build.files[${index}].member must be a safe, non-empty path inside the zip source`);
      }
      return {
        source: one['source'].trim(),
        path: one['path'].trim(),
        ...(one['member'] !== undefined ? { member: (one['member'] as string).trim() } : {}),
      };
    });
  } else if (files !== undefined) {
    throw new JsdosBuildError('jsdos build.files must be an array');
  }
  const copyFromDisc = build['copyFromDisc'];
  if (Array.isArray(copyFromDisc)) {
    spec.copyFromDisc = copyFromDisc.map((raw, index) => {
      if (typeof raw !== 'object' || raw === null) {
        throw new JsdosBuildError(`jsdos build.copyFromDisc[${index}] is not an object`);
      }
      const one = raw as Record<string, unknown>;
      if (typeof one['from'] !== 'string' || safeDirectoryPath(one['from'], false) === null) {
        throw new JsdosBuildError(`jsdos build.copyFromDisc[${index}].from must be a safe disc-relative directory`);
      }
      if (typeof one['to'] !== 'string' || safeDirectoryPath(one['to'], true) === null) {
        throw new JsdosBuildError(`jsdos build.copyFromDisc[${index}].to must be a safe bundle directory below a drive folder`);
      }
      return { from: one['from'].trim(), to: one['to'].trim() };
    });
  } else if (copyFromDisc !== undefined) {
    throw new JsdosBuildError('jsdos build.copyFromDisc must be an array');
  }
  const patches = build['patches'];
  if (Array.isArray(patches)) {
    spec.patches = patches.map((raw, index) => {
      if (typeof raw !== 'object' || raw === null) throw new JsdosBuildError(`jsdos build.patches[${index}] is not an object`);
      const patch = raw as Record<string, unknown>;
      if (typeof patch['path'] !== 'string' || !SAFE_BUNDLE_PATH.test(patch['path'].trim())) {
        throw new JsdosBuildError(`jsdos build.patches[${index}].path is not a safe bundle path`);
      }
      const set = patch['set'];
      if (!Array.isArray(set) || set.length === 0 || !set.every((kv) => typeof kv === 'object' && kv !== null
        && typeof (kv as Record<string, unknown>)['key'] === 'string' && typeof (kv as Record<string, unknown>)['value'] === 'string'
        && ((kv as Record<string, unknown>)['section'] === undefined || typeof (kv as Record<string, unknown>)['section'] === 'string'))) {
        throw new JsdosBuildError(`jsdos build.patches[${index}].set must be a non-empty array of {key, value, section?}`);
      }
      return { path: patch['path'].trim(), set: set as { key: string; value: string; section?: string }[] };
    });
  } else if (patches !== undefined) {
    throw new JsdosBuildError('jsdos build.patches must be an array');
  }
  if (spec.launchSteps?.some((step) => step.click !== undefined)
    && spec.pointerForward !== undefined && spec.pointerForward !== 'absolute') {
    throw new JsdosBuildError('jsdos build.launchSteps clicks need the absolute pointer wire (drop pointerForward)');
  }
  return spec;
}

// ---------------------------------------------------------------------------
// launchSteps: what a recipe may script the app to press (docs/adr/0025)
// ---------------------------------------------------------------------------

/** The largest `launchSteps` script a recipe may ship. */
export const LAUNCH_STEP_MAX = 20;
/** One wait inside a `launchSteps` script never runs longer than this. */
export const LAUNCH_STEP_WAIT_MAX_MS = 60_000;
/** The longest plain text a `launchSteps` step may type. */
export const LAUNCH_TEXT_MAX = 32;

/**
 * The DOSBox-X key codes js-dos expects on `sendKeyEvent`, for the modifier keys
 * a `launchSteps` chord may name. Read off the vendored player, not from memory:
 * `public/vendor/js-dos/js-dos.js` names them `KBD_leftshift/rightshift`,
 * `KBD_leftctrl/rightctrl`, `KBD_leftalt/rightalt` and the DOM-keyCode table
 * `va`/`_a` maps 16/17/18 to 340/341/342 — the *left* keys, which is what a
 * synthesized chord should hold. `KBD_leftalt` is 342 and `KBD_rightalt` 346 in
 * that same table.
 */
export const LAUNCH_MODIFIER_CODES: Record<string, number> = {
  SHIFT: 340,
  CTRL: 341,
  ALT: 342,
};

/**
 * The named keys a `launchSteps` step may press. Same source as
 * {@link LAUNCH_MODIFIER_CODES}: the `KBD_*` table in the vendored player
 * (`KBD_esc:256`, `KBD_enter:257`, `KBD_tab:258`, `KBD_backspace:259`,
 * `KBD_insert:260`, `KBD_delete:261`, `KBD_left:263`, `KBD_right:262`,
 * `KBD_down:264`, `KBD_up:265`, `KBD_home:268`, `KBD_end:269`,
 * `KBD_pageup:266`, `KBD_pagedown:267`, `KBD_f1:290 … KBD_f12:301`).
 */
export const LAUNCH_KEY_CODES: Record<string, number> = {
  ESC: 256,
  ESCAPE: 256,
  ENTER: 257,
  TAB: 258,
  BACKSPACE: 259,
  INSERT: 260,
  DELETE: 261,
  HOME: 268,
  END: 269,
  PAGEUP: 266,
  PAGEDOWN: 267,
  UP: 265,
  DOWN: 264,
  LEFT: 263,
  RIGHT: 262,
  F1: 290,
  F2: 291,
  F3: 292,
  F4: 293,
  F5: 294,
  F6: 295,
  F7: 296,
  F8: 297,
  F9: 298,
  F10: 299,
  F11: 300,
  F12: 301,
};

/**
 * Plain text a step may type, beyond letters, digits and space. The code of each
 * of these *is* its ASCII code in the vendored `KBD_*` table (`KBD_period:46`,
 * `KBD_comma:44`, `KBD_minus:45`, `KBD_equals:61`, `KBD_semicolon:59`,
 * `KBD_quote:39`, `KBD_slash:47`, `KBD_backslash:92`, `KBD_leftbracket:91`,
 * `KBD_rightbracket:93`, `KBD_grave:96`), which is why letters and digits need no
 * entry here at all. Note what is *not* here: `+`, because a `+` in a step means a
 * chord, and `:` `"` `(` `)`, because typing them would need a held Shift on a
 * punctuation key — a recipe that needs those is past what this key should do.
 */
export const LAUNCH_TEXT_CODES: Record<string, number> = {
  ' ': 32,
  '.': 46,
  ',': 44,
  '-': 45,
  '=': 61,
  ';': 59,
  '\'': 39,
  '/': 47,
  '\\': 92,
  '[': 91,
  ']': 93,
  '`': 96,
};

/**
 * The one press of one key: the codes to hold, modifier(s) first, released in
 * reverse. {@link launchStepKeys} returns a list of these — one for a key or a
 * chord, one per character for plain text.
 */
export type LaunchKeyPress = number[];

/** The code of a single character, with the Shift code in front when it needs one. */
function launchCharPress(char: string): LaunchKeyPress | null {
  // A letter or digit is its own uppercased ASCII code — the same trick the
  // vendored player's own DOM table uses (`va[65 … 90] = 65 … 90`): `KBD_a` is 65.
  if (/^[a-z0-9]$/.test(char)) return [char.toUpperCase().charCodeAt(0)];
  if (/^[A-Z]$/.test(char)) return [LAUNCH_MODIFIER_CODES.SHIFT!, char.charCodeAt(0)];
  const code = LAUNCH_TEXT_CODES[char];
  return code === undefined ? null : [code];
}

/**
 * Translate a step's `key` into the presses to send, or `null` when the step
 * names nothing this app can type. A `+` makes it a chord (`Alt+F`, `Ctrl+A`,
 * `Shift+Tab`); a whole word in {@link LAUNCH_KEY_CODES} is that key; anything
 * else is plain text typed one character at a time — which is how Math Blaster's
 * `megamb.bap` reaches the Atlas File Chooser.
 *
 * Two documented consequences of that order of interpretation: a recipe cannot
 * type a literal `+`, and text whose every character spells a key name types the
 * key (a recipe that needs to type the three letters `tab` writes them as part of
 * a longer string, not alone).
 */
export function launchStepKeys(spec: string): LaunchKeyPress[] | null {
  if (spec.length === 0 || spec.length > LAUNCH_TEXT_MAX) return null;
  if (spec.includes('+')) {
    const parts = spec.toUpperCase().split('+');
    const base = parts[parts.length - 1]!;
    const modifiers = parts.slice(0, -1);
    if (modifiers.length === 0) return null;
    const codes: number[] = [];
    for (const modifier of modifiers) {
      const code = LAUNCH_MODIFIER_CODES[modifier];
      if (code === undefined) return null;
      codes.push(code);
    }
    const named = LAUNCH_KEY_CODES[base];
    const single = /^[A-Za-z0-9]$/.test(base) ? base.toUpperCase().charCodeAt(0) : Number.NaN;
    const baseCode = named ?? (Number.isNaN(single) ? null : single);
    if (baseCode === null) return null;
    return [[...codes, baseCode]];
  }
  if (spec.length > 1) {
    const named = LAUNCH_KEY_CODES[spec.toUpperCase()];
    if (named !== undefined) return [[named]];
  }
  const presses: LaunchKeyPress[] = [];
  for (const char of spec) {
    const press = launchCharPress(char);
    if (press === null) return null;
    presses.push(press);
  }
  return presses;
}

/**
 * Validate `build.launchSteps` (docs/adr/0025-recipe-launch-steps.md). An array of
 * 1 … {@link LAUNCH_STEP_MAX} steps, each `{ waitMs, key?, click? }` with
 * `waitMs` a number in 0 … {@link LAUNCH_STEP_WAIT_MAX_MS}, at most one action,
 * a `key` {@link launchStepKeys} can type, or a `click` inside the picture
 * (guest-relative 0..1 on both axes). A step with no action is a pure wait — that
 * is how a two-minute boot is split across the bound.
 */
export function parseLaunchSteps(raw: unknown): JsdosLaunchStep[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > LAUNCH_STEP_MAX) {
    throw new JsdosBuildError(`jsdos build.launchSteps must be an array of 1…${LAUNCH_STEP_MAX} steps`);
  }
  return raw.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new JsdosBuildError(`jsdos build.launchSteps[${index}] is not an object`);
    }
    const step = entry as Record<string, unknown>;
    const waitMs = step['waitMs'];
    if (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0 || waitMs > LAUNCH_STEP_WAIT_MAX_MS) {
      throw new JsdosBuildError(
        `jsdos build.launchSteps[${index}].waitMs must be a number of 0…${LAUNCH_STEP_WAIT_MAX_MS} ms`,
      );
    }
    const key = step['key'];
    const click = step['click'];
    if (key !== undefined && click !== undefined) {
      throw new JsdosBuildError(`jsdos build.launchSteps[${index}] cannot press a key and click`);
    }
    if (key === undefined && click === undefined) return { waitMs };
    if (key !== undefined) {
      if (typeof key !== 'string' || key.length === 0 || key.length > LAUNCH_TEXT_MAX) {
        throw new JsdosBuildError(`jsdos build.launchSteps[${index}].key must be 1…${LAUNCH_TEXT_MAX} characters`);
      }
      if (launchStepKeys(key) === null) {
        throw new JsdosBuildError(`jsdos build.launchSteps[${index}].key ${key} is not a key or typeable text`);
      }
      return { waitMs, key };
    }
    if (typeof click !== 'object' || click === null) {
      throw new JsdosBuildError(`jsdos build.launchSteps[${index}].click must be {x, y} in 0..1`);
    }
    const point = click as Record<string, unknown>;
    const { x, y } = point as { x: unknown; y: unknown };
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
      || x < 0 || x > 1 || y < 0 || y > 1) {
      throw new JsdosBuildError(`jsdos build.launchSteps[${index}].click must be guest-relative 0..1`);
    }
    return { waitMs, click: { x, y } };
  });
}

// ---------------------------------------------------------------------------
// dosbox.conf
// ---------------------------------------------------------------------------

/**
 * `Busytown/IAFIX.BAT` → `['c:', 'cd Busytown', 'IAFIX.BAT']`
 * `d:\runapp SETUP.exe` → `['d:', 'runapp SETUP.exe']`
 * — the same split on `/` and `\` that Emularity does, keeping the last token as
 * the command line so arguments survive. Exported for the unit tests.
 */
export function startLines(start: string): string[] {
  const tokens = start.split(/[/\\]/).filter((token) => token !== '');
  if (tokens.length === 0) return [];
  const driveSwitch = /^[A-Za-z]:$/.test(tokens[0]) ? `${tokens.shift()!.charAt(0).toLowerCase()}:` : 'c:';
  const program = tokens.length > 0 ? tokens.pop()! : '';
  const folder = tokens.join('/');
  const out = [driveSwitch];
  if (folder !== '') out.push(`cd ${folder}`);
  if (program !== '') out.push(program);
  return out;
}

/**
 * The step that ends the DOSBox session (docs/adr/0029-game-ended.md): the `exit`
 * shell command, honoured by both backends — DOSBox's own shell and DOSBox-X, each
 * of which documents it as "Exit from the shell", and whose wasm glue turns it into
 * the `ws-exit` message js-dos delivers on `CommandInterface.events().onExit`.
 */
export const GAME_END_STEP = 'exit';

/**
 * The `[autoexec]` block Emularity would have passed as `-c` arguments, for our
 * `mount <drive> <folder>` layout. Paths containing blanks or shell metachars
 * are double-quoted: DOSBox-X splits a mount line's arguments like a command
 * line and honours `"…"` (wiki "Managing image files": *if there are any spaces
 * in the host path or filename, you need to enclose it with quotes*; the fork's
 * `StripWord`/`StripArg` in `src/misc/support.cpp` implement exactly that), so
 * Archive's `Math Blaster - Ages 4-6 (USA).bin` survives as one argument.
 * Exported for the unit tests.
 */
const SAFE_BUNDLE_PATH = /^[A-Za-z0-9][A-Za-z0-9 ._%+-]*(\/[A-Za-z0-9][A-Za-z0-9 ._%+-]*)*$/;

/** Validate a directory while allowing the recipe's optional trailing slash. */
function safeDirectoryPath(value: string, bundle: boolean): string | null {
  const path = value.trim().replace(/\/+$/, '');
  if (path === '' || !SAFE_BUNDLE_PATH.test(path)) return null;
  if (bundle && !/^[A-Za-z]\//.test(path)) return null;
  return path;
}

/** An 8.3-ish rename target for a packed file: no blanks, no quoting tricks. */
const SAFE_RENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/;

/** ISO 9660 volume label: up to 11 characters of A–Z, 0–9, space, `_` and `-`
 *  (ECMA-119 8.4 d-characters — `MB4_6` is a real disc's label). */
const SAFE_LABEL = /^[A-Z0-9][A-Z0-9 _-]{0,10}$/;

/** Quote a mount/imgmount path only when an unquoted split would break it. */
export function quoteMountArg(value: string): string {
  if (/[^A-Za-z0-9._:/\\+-]/.test(value)) {
    if (value.includes('"')) throw new JsdosBuildError(`cannot quote mount path ${value}`);
    return `"${value}"`;
  }
  return value;
}

export function autoexecLines(spec: JsdosBuildSpec): string[] {
  const lines = ['echo off'];
  for (const mount of spec.mounts) {
    const drive = mount.drive.toLowerCase();
    const type = mount.type === 'cdrom' ? ' -t cdrom' : mount.type === 'floppy' ? ' -t floppy' : '';
    const label = mount.label !== undefined
      ? ` -label ${mount.label.includes(' ') ? `"${mount.label}"` : mount.label}`
      : '';
    // A CD image inside the bundle is the only way to get the ISO 9660 layout
    // the game expects; a folder mount cannot stand in for it.
    if (mount.isoFrom !== undefined) {
      // The image this builder wrote itself (src/runtime/iso9660.ts): its own
      // PVD carries the label, so `-t iso` and no `-label`.
      lines.push(`imgmount ${drive} ${quoteMountArg(`${mount.isoFrom}/${ISO_IMAGE}`)} -t iso`);
      continue;
    }
    if (mount.iso !== undefined) {
      lines.push(`imgmount ${drive} ${quoteMountArg(mount.iso)}${mount.type === 'floppy' ? '' : ' -t cdrom'}${label}`);
      continue;
    }
    lines.push(`mount ${drive} ${quoteMountArg(mount.path ?? drive)}${type}${label}`);
  }
  if (spec.autoexec?.length) lines.push(...spec.autoexec);
  if (spec.start) lines.push(...startLines(spec.start));
  // The end step goes after the *last* command, wherever the recipe put it: a
  // title that runs Setup first, or one whose chain is `if exist` lines, is only
  // over when the final line is through, and `exit` before it would quit the game
  // the child is still waiting for (docs/adr/0029-game-ended.md).
  if (endsTheGame(spec)) lines.push(GAME_END_STEP);
  return lines;
}

/**
 * Does this spec run a game whose end is worth observing? A spec that only mounts
 * drives (no `start`, no recipe `[autoexec]` lines) has no game to end, and an
 * `exit` there would quit the emulator before the child saw anything.
 */
function endsTheGame(spec: JsdosBuildSpec): boolean {
  if (spec.exitOnEnd === false) return false;
  return spec.start !== undefined || (spec.autoexec?.length ?? 0) > 0;
}

/**
 * The text of one `writes` entry as it is packed: a launcher batch the recipe ships
 * gets the end step at *its* end too (docs/adr/0029-game-ended.md). The reason is
 * DOS's own batch rule: a batch invoked from `[autoexec]` without `call` takes the
 * shell's batch context with it, and `research/win31-playtest.md` §1 measured
 * exactly that aborting the rest of the block. So on a Windows 3.1 title — where
 * the last `[autoexec]` line is `c:\w31app <exe>` and the batch's last line is
 * `c:\windows\win <exe>` — the `exit` that is sure to run when the app quits is the
 * one at the end of the batch, not the one after it. Both are written; whichever
 * the shell reaches, the session ends and the child gets the done card.
 *
 * It is appended to every `.BAT`/`.CMD` we author, and never doubled: a batch that
 * already ends in `exit` (the Archive `IAFIX.BAT` hints do) is left alone. A batch
 * that hands over to `command.com` on purpose (math-blaster-6-9's `W31MB.BAT`, for
 * diagnosis) keeps that line: the appended `exit` then runs when the child leaves
 * the prompt, which is the same sentence in the child's language.
 */
export function writeTextWithGameEnd(path: string, text: string, spec: JsdosBuildSpec): string {
  if (!endsTheGame(spec) || /\.(bat|cmd)$/i.test(path) === false) return text;
  const last = text
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^@/, ''))
    .filter((line) => line !== '' && !/^rem\b/i.test(line))
    .pop();
  if (last !== undefined && /^exit\b/i.test(last)) return text;
  const break_ = /\r\n/.test(text) ? '\r\n' : '\n';
  return `${text.replace(/\r?\n$/, '')}${break_}${GAME_END_STEP}${break_}`;
}

/** Full `.jsdos/dosbox.conf` text. Exported for the unit tests. */
export function dosboxConf(spec: JsdosBuildSpec): string {
  const memsize = spec.memsize ?? 16;
  const cycles = spec.cycles ?? 'auto';
  // A captured pointer is the only way a Windows guest sees the mouse, and it is
  // also the mode where the child loses the cursor: `captured` turns autolock on,
  // because that is the conf key js-dos itself reads to enter pointer lock.
  const captured = spec.pointerForward === 'captured';
  const autolock = spec.autolock === true || captured;
  // The ratio the *runtime* multiplies our relative moves by; `sensitivity` is
  // DOSBox-X's own scaling of *captured* SDL motion, which is a different path
  // (docs/adr/0018-win31-relative-pointer.md), and it is 100 unless asked for.
  const sensitivity = Math.min(100, Math.max(1, Math.trunc(spec.sensitivity ?? 100)));
  return `[sdl]
autolock=${autolock ? 'true' : 'false'}
${spec.mouseEmulation === undefined ? '' : `mouse_emulation=${spec.mouseEmulation}
`}fullscreen=false
fulldouble=false
fullresolution=original
windowresolution=original
output=surface
sensitivity=${sensitivity}
waitonerror=true
priority=higher,normal
mapperfile=mapper-jsdos.map
usescancodes=true
vsync=false

[dosbox]
machine=svga_s3
memsize=${memsize}

[cpu]
core=auto
cputype=auto
cycles=${cycles}
cycleup=10
cycledown=20
${spec.mouseEmulation === 'integration' ? 'integration device=true\n' : ''}
[mixer]
nosound=false
rate=44100
blocksize=1024
prebuffer=20

[render]
frameskip=0
aspect=false
scaler=none

[sblaster]
sbtype=sb16
sbbase=220
irq=7
dma=1
hdma=5
sbmixer=true
oplmode=auto
oplemu=default
oplrate=44100

[gus]
gus=false

[joystick]
joysticktype=auto
timed=true
autofire=false
swap34=false
buttonwrap=false

[serial]
serial1=dummy
serial2=dummy
serial3=disabled
serial4=disabled

[dos]
xms=true
ems=true
umb=true
keyboardlayout=auto

[ipx]
ipx=true

[autoexec]
${autoexecLines(spec).join('\n')}
`;
}

/**
 * The bundle file name of the image a mount with `isoFrom` generates
 * (`d/DISC.IMG`): 8.3 so no mount line needs quoting, and inside the drive's own
 * folder so the extracted tree has the parent DOSBox insists on.
 */
export const ISO_IMAGE = 'DISC.IMG';

const README = 'Retro Learning bundle, generated by src/runtime/jsdos-builder.ts.\n';
const JSDOS_JSON = JSON.stringify({ version: '8' }, null, 2);

// ---------------------------------------------------------------------------
// CRC32
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = (c & 1) === 0 ? c >>> 1 : 0xedb88320 ^ (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

class Crc32 {
  private crc = 0xffffffff;
  update(bytes: Uint8Array): void {
    let { crc } = this;
    for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff] ^ (crc >>> 8);
    this.crc = crc >>> 0;
  }
  get value(): number {
    return (this.crc ^ 0xffffffff) >>> 0;
  }
}

function crcOf(bytes: Uint8Array): number {
  const crc = new Crc32();
  crc.update(bytes);
  return crc.value;
}

// ---------------------------------------------------------------------------
// ZIP reading — headers only
// ---------------------------------------------------------------------------

export interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
  isDirectory: boolean;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOCATOR = 0x07064b50;
const U32_MAX = 0xffffffff;

/** Read `length` bytes at `offset` without ever holding more than that. */
async function readSlice(file: File, offset: number, length: number): Promise<Uint8Array> {
  const end = Math.min(offset + length, file.size);
  if (end <= offset) return new Uint8Array(0);
  return new Uint8Array(await file.slice(offset, end).arrayBuffer());
}

/**
 * Parse a ZIP's central directory only: names, methods, CRCs, sizes and the
 * offset of the entry data (resolved through zip64 where needed). The archive
 * content is never loaded here.
 */
export async function readZipIndex(file: File): Promise<ZipEntry[]> {
  if (file.size < 22) throw new JsdosBuildError(`not a zip (too small): ${file.name}`);
  const tailLength = Math.min(file.size, 22 + 65535);
  const tail = await readSlice(file, file.size - tailLength, tailLength);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (view.getUint32(i, true) === SIG_EOCD) {
      const commentLength = view.getUint16(i + 20, true);
      if (i + 22 + commentLength <= tail.length) {
        eocd = i;
        break;
      }
    }
  }
  if (eocd < 0) throw new JsdosBuildError(`not a zip (no end-of-central-directory): ${file.name}`);

  let totalEntries = view.getUint16(eocd + 10, true);
  let centralSize = view.getUint32(eocd + 12, true);
  let centralOffset = view.getUint32(eocd + 16, true);

  if (totalEntries === 0xffff || centralOffset === U32_MAX || centralSize === U32_MAX) {
    const locator = eocd - 20;
    if (locator < 0 || view.getUint32(locator, true) !== SIG_EOCD64_LOCATOR) {
      throw new JsdosBuildError(`zip64 archive without an end-of-central-directory locator: ${file.name}`);
    }
    const record = await readSlice(file, Number(view.getBigUint64(locator + 8, true)), 56);
    const recordView = new DataView(record.buffer, record.byteOffset, record.byteLength);
    if (recordView.getUint32(0, true) !== SIG_EOCD64) {
      throw new JsdosBuildError(`broken zip64 record: ${file.name}`);
    }
    totalEntries = Number(recordView.getBigUint64(32, true));
    centralSize = Number(recordView.getBigUint64(40, true));
    centralOffset = Number(recordView.getBigUint64(48, true));
  }

  if (centralSize > MAX_CENTRAL_DIRECTORY) {
    throw new JsdosBuildError(`archive has an unreasonably large central directory: ${file.name}`);
  }
  const central = await readSlice(file, centralOffset, centralSize);
  const centralView = new DataView(central.buffer, central.byteOffset, central.byteLength);
  const entries: ZipEntry[] = [];
  let cursor = 0;
  while (cursor + 46 <= central.length && centralView.getUint32(cursor, true) === SIG_CENTRAL) {
    const flags = centralView.getUint16(cursor + 8, true);
    const method = centralView.getUint16(cursor + 10, true);
    const crc = centralView.getUint32(cursor + 16, true);
    let compressedSize = centralView.getUint32(cursor + 20, true);
    let uncompressedSize = centralView.getUint32(cursor + 24, true);
    const nameLength = centralView.getUint16(cursor + 28, true);
    const extraLength = centralView.getUint16(cursor + 30, true);
    const commentLength = centralView.getUint16(cursor + 32, true);
    let localOffset = centralView.getUint32(cursor + 42, true);
    const nameBytes = central.subarray(cursor + 46, cursor + 46 + nameLength);
    const extraView = new DataView(
      central.buffer,
      central.byteOffset + cursor + 46 + nameLength,
      Math.min(extraLength, central.length - cursor - 46 - nameLength),
    );

    if (uncompressedSize === U32_MAX || compressedSize === U32_MAX || localOffset === U32_MAX) {
      const wide = readZip64Extra(extraView, uncompressedSize, compressedSize, localOffset);
      uncompressedSize = wide.uncompressedSize;
      compressedSize = wide.compressedSize;
      localOffset = wide.localOffset;
    }

    const name = decodeEntryName(nameBytes, flags);
    entries.push({
      name,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
      isDirectory: name.endsWith('/'),
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (entries.length !== totalEntries) {
    throw new JsdosBuildError(`archive ${file.name}: read ${entries.length} of ${totalEntries} central entries`);
  }
  return entries;
}

/** zip64 extra field 0x0001: a field is present only when its original was 0xFFFFFFFF. */
function readZip64Extra(
  view: DataView,
  uncompressedSize: number,
  compressedSize: number,
  localOffset: number,
): { uncompressedSize: number; compressedSize: number; localOffset: number } {
  const out = { uncompressedSize, compressedSize, localOffset };
  let offset = 0;
  while (offset + 4 <= view.byteLength) {
    const headerId = view.getUint16(offset, true);
    const dataSize = view.getUint16(offset + 2, true);
    const body = offset + 4;
    if (headerId === 0x0001) {
      let field = body;
      const next = (): number | null => {
        if (field + 8 > body + dataSize || field + 8 > view.byteLength) return null;
        const value = Number(view.getBigUint64(field, true));
        field += 8;
        return value;
      };
      if (out.uncompressedSize === U32_MAX) {
        const value = next();
        if (value === null) break;
        out.uncompressedSize = value;
      }
      if (out.compressedSize === U32_MAX) {
        const value = next();
        if (value === null) break;
        out.compressedSize = value;
      }
      if (out.localOffset === U32_MAX) {
        const value = next();
        if (value === null) break;
        out.localOffset = value;
      }
      break;
    }
    offset = body + dataSize;
  }
  return out;
}

/** Entry names are CP437 unless bit 11 says UTF-8. */
function decodeEntryName(bytes: Uint8Array, flags: number): string {
  if (flags & 0x0800) return new TextDecoder('utf-8').decode(bytes);
  const cp437 = new Map<number, string>([
    [0x7f, ''], [0x80, 'Ç'], [0x81, 'ü'], [0x82, 'é'], [0x83, 'â'], [0x84, 'ä'], [0x85, 'à'],
    [0x86, 'å'], [0x87, 'ç'], [0x88, 'ê'], [0x89, 'ë'], [0x8a, 'è'], [0x8b, 'ï'], [0x8c, 'î'],
    [0x8d, 'ì'], [0x8e, 'Ä'], [0x8f, 'Å'], [0x90, 'É'], [0x91, 'æ'], [0x92, 'Æ'], [0x93, 'ô'],
    [0x94, 'ö'], [0x95, 'ò'], [0x96, 'û'], [0x97, 'ù'], [0x98, 'ÿ'], [0x99, 'Ö'], [0x9a, 'Ü'],
    [0x9b, '¢'], [0x9c, '£'], [0x9d, '¥'], [0x9e, '₣'], [0x9f, 'ƒ'], [0xa0, 'á'], [0xa1, 'í'],
    [0xa2, 'ó'], [0xa3, 'ú'], [0xa4, 'ñ'], [0xa5, 'Ñ'],
  ]);
  let out = '';
  for (const byte of bytes) out += cp437.get(byte) ?? String.fromCharCode(byte);
  return out;
}

/**
 * Read one small text entry of a zip (inflated into a scratch copy: the bundle
 * still gets the verbatim bytes). Null when the entry isn't a small text file.
 */
async function readZipHintText(file: File, entries: readonly ZipEntry[], name: string | null): Promise<string | null> {
  if (name === null || !file.name.toLowerCase().endsWith('.zip')) return null;
  const lowered = name.toLowerCase();
  const entry = entries.find((candidate) => !candidate.isDirectory && candidate.name.toLowerCase() === lowered);
  if (entry === undefined || entry.uncompressedSize > 64 * 1024 || entry.compressedSize > 64 * 1024) return null;
  const offset = await localDataOffset(file, entry);
  const body = await readSlice(file, offset, entry.compressedSize);
  if (body.length === 0) return null;
  if (entry.method === 0) return new TextDecoder('utf-8', { fatal: false }).decode(body);
  if (entry.method !== 8) return null;
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(inflateSync(body));
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// CD layouts that live *inside* a game zip (Archive.org's DOSBox items)
// ---------------------------------------------------------------------------

/**
 * Archive.org packs CD-ROM DOS games as one zip holding the game *and* the disc
 * image, plus a launcher hint. For `msdos_*` items `emulator_start` points at
 * that hint, and the hinted file (`Busytown/IAFIX.BAT`, read from the zip with
 * spikes/jsdos/busytown-zip-list.mjs on 2026-12-07) is not a batch file:
 *
 *   [autoexec]
 *   mount c .\Games\Busytown
 *   imgmount d .\Games\Busytown\CD\BUSYTOWN.CUE -t cdrom
 *   c:
 *   cd BUSYCD
 *   @cls
 *   @call BUSYCD.BAT
 *   exit
 *   ======= CD STUFF (REMOVE AFTER EDIT)      ← a file listing, appended
 *
 * Running that as a batch executes `[autoexec]` ("Bad command or file name"),
 * the mounts inside it address the *item* directory rather than our bundle, and
 * the child gets a black canvas — the failure ADR 0007 recorded. It is DOSBox
 * syntax, so we read it as such: it names the game's root folder, the disc to
 * `imgmount`, and the batch that really launches the game. Its paths are written
 * relative to one level above our zip, so every path is resolved by matching its
 * trailing segments against the tree we actually packed.
 *
 * 3,176 items in Archive's `softwarelibrary` carry an `emulator_start` ending in
 * `IAFIX.BAT` (advancedsearch, 2026-12-07), so this is a generic rule rather
 * than a per-game recipe.
 */
export interface ArchiveLayout {
  /** Bundle folder to root the game drive at (`c/Busytown`); absent = drive root. */
  root?: string;
  /** Bundle path of the CD image to `imgmount` (`c/Busytown/CD/BUSYTOWN.CUE`). */
  image?: string;
  /** Drive letter the hint uses for it — kept, the game's own batch names `D:`. */
  imageDrive?: string;
  /** What to run, relative to `root` (`BUSYCD/BUSYCD.BAT`). */
  start?: string;
  /** `[autoexec]` lines worth keeping verbatim (`mixer cdaudio 60`). */
  extra: string[];
}

/** A DOS path from the hint, as separate segments (the archive's case kept). */
function hintSegments(raw: string): string[] {
  return raw
    .replace(/["']/g, '')
    .split(/[\\/]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== '.' && part !== '..' && !/^[a-z]:$/i.test(part));
}

/**
 * The packed path whose components end with `segments`, dropping leading hint
 * segments (`Games`, the zip's own wrapper folder, …) until one matches. With
 * `wantFolder` the answer is the *folder* (a prefix of a real entry), else the
 * file itself.
 */
export function matchBundlePath(
  entries: readonly string[],
  segments: readonly string[],
  wantFolder: boolean,
): string | undefined {
  for (let skip = 0; skip < segments.length; skip += 1) {
    const tail = segments.slice(skip).join('/').toLowerCase();
    if (tail === '') continue;
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      if (wantFolder) {
        if (lower.startsWith(`${tail}/`)) return entry.slice(0, tail.length);
        const at = lower.indexOf(`/${tail}/`);
        if (at >= 0) return entry.slice(0, at + 1 + tail.length);
      } else if (lower === tail || lower.endsWith(`/${tail}`)) {
        return entry;
      }
    }
  }
  return undefined;
}

const HINT_MOUNT = /^mount\s+([a-z])\s+(?!-)(.+)$/i;
const HINT_IMGMOUNT = /^imgmount\s+([a-z])\s+(?!-)(.+)$/i;

/**
 * Parse a DOSBox `[autoexec]` hint against the bundle paths we packed (see
 * {@link ArchiveLayout}). Null for an ordinary batch file — no mount lines — so
 * such a recipe keeps its own `start`.
 */
export function archiveLayoutFromHint(text: string, entries: readonly string[]): ArchiveLayout | null {
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex((line) => line.trim().toLowerCase() === '[autoexec]');
  const body = header === -1 ? lines : lines.slice(header + 1);
  const out: ArchiveLayout = { extra: [] };
  const cdStack: string[] = [];
  let sawDirective = false;
  let program: string | undefined;
  let programDrive = 'c';
  for (const rawLine of body) {
    const line = rawLine.trim().replace(/^@+/, '');
    const lower = line.toLowerCase();
    if (line === '' || lower === '[autoexec]') continue;
    if (/^\[/.test(line) || /^=+/.test(line)) break; // another section, or the appended listing
    if (/^(rem|::|echo off|cls|pause|exit|lredir|loadfix|loadhigh)/.test(lower)) continue;
    // `c: & cd BUSYCD & call BUSYCD.BAT` is one line in these files.
    for (const part of line.split('&')) {
      const token = part.trim().replace(/^@+/, '');
      const t = token.toLowerCase();
      if (t === '') continue;
      const mount = HINT_MOUNT.exec(token);
      const imgmount = mount === null ? HINT_IMGMOUNT.exec(token) : null;
      if (mount !== null || imgmount !== null) {
        const hit = (mount ?? imgmount)!;
        const drive = hit[1]!.toLowerCase();
        const segments = hintSegments(hit[2]!.replace(/\s+-\w.*$/, ''));
        if (imgmount === null && segments.length === 0) continue; // `mount -u d`
        sawDirective = true;
        const found = matchBundlePath(entries, segments, imgmount === null);
        if (imgmount !== null) {
          if (found !== undefined) {
            out.image = found;
            out.imageDrive = drive;
          }
          continue;
        }
        programDrive = drive;
        if (found !== undefined) out.root = found;
        continue;
      }
      const cd = /^cd\s+(\S.*)$/.exec(token);
      if (cd !== null) {
        const dir = hintSegments(cd[1]!);
        if (dir.length === 0) cdStack.length = 0; // `cd \`
        else cdStack.push(...dir);
        continue;
      }
      if (/^[a-z]:$/.test(t)) {
        programDrive = t[0]!;
        continue;
      }
      if (/^(mixer|config|set)\s/.test(t)) {
        out.extra.push(token);
        continue;
      }
      if (program === undefined && /^(call\s+\S|\S+\.(bat|com|exe)(\s|$))/.test(t)) {
        program = /^call\s+/.test(t) ? token.slice(token.indexOf(' ') + 1).trim() : token;
      }
    }
  }
  if (!sawDirective) return null;
  if (program !== undefined) {
    const args = program.split(/\s+/);
    const file = args.shift()!;
    const folder = cdStack.filter(
      (dir) => out.root === undefined || !out.root.toLowerCase().endsWith(`/${dir.toLowerCase()}`),
    );
    out.start = [...folder, file, ...args].join('/');
    if (programDrive !== 'c') out.start = `${programDrive}:/${out.start}`;
  }
  return out;
}

/** A packed file: bundle-relative path plus the size we judge images by. */
export interface BundleEntry {
  name: string;
  size: number;
}

/** The `.cue` extensions we trust, in order; a bare `.bin` is not a disc. */
const CD_IMAGE_EXTENSIONS = ['cue', 'iso'] as const;

/**
 * The CD image inside a packed tree when there is no hint to read: the largest
 * `.cue`, else the largest `.iso`. A `.bin` alone is not trusted (DOS games use
 * that extension for data), and a `.cue` is what carries the CD-DA track layout
 * Busytown's music lives in.
 */
export function findCdImage(entries: readonly BundleEntry[]): string | undefined {
  for (const ext of CD_IMAGE_EXTENSIONS) {
    const hits = entries.filter((entry) => entry.name.toLowerCase().endsWith(`.${ext}`));
    if (hits.length === 0) continue;
    return hits.sort((a, b) => b.size - a.size || a.name.localeCompare(b.name))[0]?.name;
  }
  return undefined;
}

/** First free drive letter for a detected CD mount, `D` onwards. */
function freeDrive(spec: JsdosBuildSpec): string {
  for (const letter of 'DEFGH') {
    if (!spec.mounts.some((mount) => mount.drive === letter)) return letter;
  }
  return 'D';
}

/** The zip-relative path of the program a `start` string names, or null. */
function startEntryName(start: string): string | null {
  let tokens = start.split(/[/\\]/).filter((token) => token !== '');
  if (tokens.length > 0 && /^[A-Za-z]:$/.test(tokens[0]!)) tokens = tokens.slice(1);
  const last = tokens.at(-1);
  if (last === undefined) return null;
  const program = last.split(/\s+/)[0]!;
  if (!/\.(bat|cmd)$/i.test(program)) return null; // only a batch can be a mount hint
  tokens[tokens.length - 1] = program;
  return tokens.join('/');
}

/**
 * Give a single-mount spec the CD layout its own archive asks for, so a game
 * installed from Search boots with nothing for the parent to type:
 *
 *  * read the start batch; when it is a DOSBox `[autoexec]` hint, mount the game
 *    folder it names, `imgmount` the disc it names on the drive it names, and
 *    run the launcher it calls;
 *  * with no hint (or no disc in it), `imgmount` the largest `.cue`/`.iso` on a
 *    free drive and leave the recipe's own `start` alone.
 *
 * An extra disc the game ignores is harmless (an empty second CD drive); a disc
 * the game's own launcher addresses but we never mounted is a black screen.
 */
async function applyArchiveCd(
  spec: JsdosBuildSpec,
  mount: JsdosMount,
  file: File,
  entries: readonly ZipEntry[],
): Promise<void> {
  const drive = mount.drive.toLowerCase();
  const packed: BundleEntry[] = [];
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const path = safeEntryPath(entry.name);
    if (path === null) continue;
    packed.push({ name: `${drive}/${path}`, size: entry.uncompressedSize });
  }
  const names = packed.map((entry) => entry.name);
  const hint = spec.start === undefined ? null : await readZipHintText(file, entries, startEntryName(spec.start));
  const layout = hint === null ? null : archiveLayoutFromHint(hint, names);
  const image = layout?.image ?? findCdImage(packed);
  if (image === undefined) return;
  const hinted = layout?.imageDrive?.toUpperCase();
  const imageDrive = hinted !== undefined && !spec.mounts.some((m) => m.drive === hinted) ? hinted : freeDrive(spec);
  if (layout?.root !== undefined && layout.root.toLowerCase() !== drive) mount.path = layout.root;
  spec.mounts.push({ drive: imageDrive, source: mount.source, iso: image });
  if (layout?.start !== undefined) spec.start = layout.start;
  if (layout !== null && layout.extra.length > 0) spec.autoexec = [...(spec.autoexec ?? []), ...layout.extra];
}

/** Where an entry's data starts, according to its own local header. */
export async function localDataOffset(file: File, entry: ZipEntry): Promise<number> {
  const header = await readSlice(file, entry.localOffset, 30);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (header.length < 30 || view.getUint32(0, true) !== SIG_LOCAL) {
    throw new JsdosBuildError(`broken local header for ${entry.name}`);
  }
  return entry.localOffset + 30 + view.getUint16(26, true) + view.getUint16(28, true);
}

/** Reject paths that would escape the drive folder or confuse DOSBox. */
function safeEntryPath(name: string): string | null {
  const unified = name.replace(/\\/g, '/');
  if (unified.startsWith('/') || unified.includes('\0')) return null;
  const parts = unified.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0) return null;
  if (parts.some((part) => part === '..' || /^[A-Za-z]:$/.test(part) || part.includes(':'))) return null;
  return parts.join('/');
}

// ---------------------------------------------------------------------------
// streaming ZIP writer (store + verbatim deflate copy)
// ---------------------------------------------------------------------------

interface RawDiscSource {
  file: File;
  shape: RawIsoShape;
  sectors: number;
}

interface PendingEntry {
  name: string;
  /** Folder record (`wlibzip` does not create missing parents, see ADR 0007). */
  directory?: boolean;
  method: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  /** Bytes already in memory (generated config files). */
  data?: Uint8Array;
  /** Where to copy from instead. */
  copy?: { file: File; offset: number; size: number };
  /**
   * A clean ISO 9660 image written by `src/runtime/iso9660.ts`. `crc` and
   * `uncompressedSize` come from a measuring pass over the same sources, so the
   * local header can be complete before the data is streamed.
   */
  iso?: IsoImageInput;
  /** A raw track dump, re-framed to 2048-byte sectors as it is streamed. */
  raw?: { file: File; shape: RawIsoShape; sectors: number };
  /** A file from the logical ISO view of a raw `isoFrom` source. */
  discFile?: { source: ByteSource; entry: IsoEntry };
}

// 2024-01-01 00:00:00 — a fixed timestamp keeps rebuilt bundles byte-identical.
const DOS_TIME = 0;
const DOS_DATE = ((2024 - 1980) << 9) | (1 << 5) | 1;

function localHeader(entry: PendingEntry, nameBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(30 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, SIG_LOCAL, true);
  view.setUint16(4, 20, true); // version needed to extract
  view.setUint16(6, utf8Flag(entry.name), true); // general purpose (bit 3 cleared: sizes are known)
  view.setUint16(8, entry.method, true);
  view.setUint16(10, DOS_TIME, true);
  view.setUint16(12, DOS_DATE, true);
  view.setUint32(14, entry.crc >>> 0, true);
  view.setUint32(18, entry.compressedSize >>> 0, true);
  view.setUint32(22, entry.uncompressedSize >>> 0, true);
  view.setUint16(26, nameBytes.length, true);
  view.setUint16(28, 0, true); // no extra field
  out.set(nameBytes, 30);
  return out;
}

function centralRecord(entry: PendingEntry, nameBytes: Uint8Array, localOffset: number): Uint8Array {
  const out = new Uint8Array(46 + nameBytes.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, SIG_CENTRAL, true);
  view.setUint16(4, 20, true); // version made by (MS-DOS, 2.0)
  view.setUint16(6, 20, true); // version needed
  view.setUint16(8, utf8Flag(entry.name), true);
  view.setUint16(10, entry.method, true);
  view.setUint16(12, DOS_TIME, true);
  view.setUint16(14, DOS_DATE, true);
  view.setUint32(16, entry.crc >>> 0, true);
  view.setUint32(20, entry.compressedSize >>> 0, true);
  view.setUint32(24, entry.uncompressedSize >>> 0, true);
  view.setUint16(28, nameBytes.length, true);
  view.setUint16(30, 0, true); // extra
  view.setUint16(32, 0, true); // comment
  view.setUint16(34, 0, true); // disk number start
  view.setUint16(36, 0, true); // internal attributes
  view.setUint32(38, entry.directory ? 0x10 : 0, true); // external attributes (MS-DOS directory bit)
  view.setUint32(42, localOffset >>> 0, true);
  out.set(nameBytes, 46);
  return out;
}

/** Names are re-encoded as UTF-8, so flag bit 11 is set only when they need it. */
function utf8Flag(name: string): number {
  // Printable ASCII survives every codepage; anything else is written as UTF-8 and flagged.
  return /^[\x20-\x7e]*$/.test(name) ? 0 : 0x0800;
}

/**
 * The bundle as a stream: local headers and data as they are pulled, the
 * central directory at the end. Memory stays at one `COPY_CHUNK` per entry.
 */
async function* zipChunks(entries: readonly PendingEntry[]): AsyncGenerator<Uint8Array, void, void> {
  const written: Array<{ entry: PendingEntry; offset: number }> = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBytes = new TextEncoder().encode(entry.name);
    const header = localHeader(entry, nameBytes);
    written.push({ entry, offset });
    yield header;
    offset += header.length;

    if (entry.directory || entry.data !== undefined) {
      if (entry.data !== undefined) {
        yield entry.data;
        offset += entry.data.length;
      }
    } else if (entry.iso !== undefined || entry.raw !== undefined) {
      // A generated image: streamed into the bundle as it is built, one chunk at
      // a time, so neither this generator nor its caller ever holds the disc.
      const chunks = entry.iso
        ? iso9660Chunks(entry.iso)
        : rawIsoToIsoChunks(fileSource(entry.raw!.file), entry.raw!.shape, entry.raw!.sectors);
      for await (const chunk of chunks) {
        yield chunk;
        offset += chunk.length;
        if (offset >= U32_MAX) throw new JsdosBuildError('bundle would be larger than 4 GB; not supported');
      }
    } else if (entry.discFile !== undefined) {
      let copied = 0;
      for await (const chunk of openIsoFile(entry.discFile.source, entry.discFile.entry)) {
        yield chunk;
        copied += chunk.length;
        offset += chunk.length;
        if (offset >= U32_MAX) throw new JsdosBuildError('bundle would be larger than 4 GB; not supported');
      }
      if (copied !== entry.uncompressedSize) {
        throw new JsdosBuildError(`${entry.name}: disc file ended after ${copied} of ${entry.uncompressedSize} bytes`);
      }
    } else if (entry.copy) {
      let done = 0;
      while (done < entry.copy.size) {
        const chunk = await readSlice(
          entry.copy.file,
          entry.copy.offset + done,
          Math.min(COPY_CHUNK, entry.copy.size - done),
        );
        if (chunk.length === 0) throw new JsdosBuildError(`archive ended early while copying ${entry.name}`);
        yield chunk;
        done += chunk.length;
        offset += chunk.length;
        if (offset >= U32_MAX) throw new JsdosBuildError('bundle would be larger than 4 GB; not supported');
      }
    }
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const { entry, offset: localOffset } of written) {
    const record = centralRecord(entry, new TextEncoder().encode(entry.name), localOffset);
    yield record;
    centralSize += record.length;
    offset += record.length;
  }
  if (offset >= U32_MAX || centralStart >= U32_MAX) {
    throw new JsdosBuildError('bundle would be larger than 4 GB; not supported');
  }
  const eocd = new Uint8Array(22);
  const view = new DataView(eocd.buffer);
  view.setUint32(0, SIG_EOCD, true);
  view.setUint16(8, written.length, true); // entries on this disk
  view.setUint16(10, written.length, true); // entries in the archive
  view.setUint32(12, centralSize >>> 0, true);
  view.setUint32(16, centralStart >>> 0, true);
  yield eocd;
}

function streamFrom(iterator: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await iterator.return(undefined);
    },
  });
}

// ---------------------------------------------------------------------------
// the builder
// ---------------------------------------------------------------------------

/**
 * Records for every folder above `path` (including `root` itself), which the
 * bundle needs: `_zip_to_fs` in the dosbox worker logs *"unable to write file"*
 * and exits when a parent directory is missing, and DOSBox cannot mount a
 * folder that does not exist either.
 */
export function folderEntries(root: string, path: string, seen: Set<string>): PendingEntry[] {
  const out: PendingEntry[] = [];
  const add = (name: string): void => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ name: `${name}/`, directory: true, method: 0, crc: 0, compressedSize: 0, uncompressedSize: 0 });
  };
  add(root);
  let prefix = root;
  for (const part of path.split('/').slice(0, -1)) {
    prefix = `${prefix}/${part}`;
    add(prefix);
  }
  return out;
}

/**
 * Rewrite INI assignments, and put missing ones into a section.
 *
 * With a plain `{key, value}` the behaviour is the one ADR 0014's paging-file
 * patch relies on: the first line that assigns `key` is rewritten wherever it
 * stands, and a key the file never mentions is left alone. With `section` the
 * patch is section-aware (ADR 0019's warning: a Win `SYSTEM.INI` names the same
 * key under several headers, and first-match-anywhere wrote the description
 * line instead of the boot line): a line *inside that section* is rewritten,
 * and a key the section lacks is **added** at its end — which is also how the
 * mouse keys get into a stock `WIN.INI` that never carried `MouseSpeed`
 * (docs/adr/0018-win31-relative-pointer.md).
 */
export function applyIniPatches(
  text: string,
  set: readonly { key: string; value: string; section?: string }[],
): string {
  let out = text;
  for (const kv of set) {
    const keyPattern = `^[ \t]*${kv.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \t]*=.*$`;
    if (kv.section !== undefined) {
      // Section-aware (ADR 0019): a Win SYSTEM.INI carries the same key name in
      // several sections (`mouse.drv` in [boot] *and* [boot.description]), and
      // rewriting the first match anywhere lands the value under a header that
      // never reads it. Only touch a line inside the named section; if the
      // section has no such line, add one to that section.
      const body = iniSectionSlice(out, kv.section);
      if (body !== null) {
        const pattern = new RegExp(keyPattern, 'mi');
        if (pattern.test(body.text)) {
          const replaced = body.text.replace(pattern, (line) => `${kv.key}=${kv.value}${line.endsWith('\r') ? '\r' : ''}`);
          out = `${out.slice(0, body.start)}${replaced}${out.slice(body.end)}`;
          continue;
        }
      }
      out = addIniKey(out, kv.section, kv.key, kv.value);
      continue;
    }
    const pattern = new RegExp(keyPattern, 'mi');
    if (pattern.test(out)) {
      out = out.replace(pattern, (line) => `${kv.key}=${kv.value}${line.endsWith('\r') ? '\r' : ''}`);
    }
  }
  return out;
}

/** The text of `[section]`'s body with its offsets, or null when the file has no such section. */
function iniSectionSlice(text: string, section: string): { text: string; start: number; end: number } | null {
  const header = new RegExp(`^[ \t]*\\[${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][ \t]*\r?$`, 'mi');
  const found = header.exec(text);
  if (found === null) return null;
  const start = found.index + found[0].length;
  const next = text.slice(start).search(/^[ \t]*\[/m);
  const end = next < 0 ? text.length : start + next;
  return { text: text.slice(start, end), start, end };
}

/**
 * Add `key=value` at the end of `[section]`, creating the section when the file
 * has none. Keeps the text's own line endings, and never touches another section.
 */
function addIniKey(text: string, section: string, key: string, value: string): string {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const line = `${key}=${value}`;
  const header = new RegExp(`^[ \t]*\\[${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\][ \t]*\r?$`, 'mi');
  const found = header.exec(text);
  if (found === null) {
    return `${text.endsWith('\n') ? text : `${text}${eol}`}${eol}[${section}]${eol}${line}${eol}`;
  }
  const startOfBody = found.index + found[0].length;
  const next = text.slice(startOfBody).search(/^[ \t]*\[/m);
  if (next < 0) return `${text.endsWith('\n') ? text : `${text}${eol}`}${line}${eol}`;
  // End of the section's *text*: back up over the blank lines that precede the
  // next header, so the keys join the list instead of landing under a gap.
  let at = startOfBody + next;
  while (at > startOfBody && /^[\s]*$/.test(text.slice(text.lastIndexOf('\n', at - 2) + 1, at))) at = text.lastIndexOf('\n', at - 2) + 1;
  return `${text.slice(0, at)}${line}${eol}${text.slice(at)}`;
}

/**
 * Guest pixels one mickey moves the cursor of a Windows 3.1 guest, measured with
 * `spikes/win31-pointer/measure.mjs` (1.90 … 2.01 over walks of 60 to 480 guest
 * px, both axes) and documented in docs/adr/0018-win31-relative-pointer.md. The
 * runtime's copy of this number lives with the forwarder, as
 * `POINTER_DEFAULTS.scale`; the builder needs it only to write a launch config
 * that says what the guest was measured to do.
 */
export const POINTER_MEASURED_SCALE = 2;

/**
 * The `[windows]` assignments that stop the guest warping our mickey deltas
 * (Windows 3.1 Control Panel → Mouse: none of these, no thresholds, no doubling).
 */
export const WIN31_MOUSE_KEYS: readonly { key: string; value: string; section: string }[] = [
  { key: 'MouseSpeed', value: '0', section: 'windows' },
  { key: 'MouseThreshold1', value: '0', section: 'windows' },
  { key: 'MouseThreshold2', value: '0', section: 'windows' },
];

/** A bundle path we want the mouse keys in: a `WIN.INI` anywhere in the tree. */
function isWinIni(bundlePath: string): boolean {
  return /(^|\/)win\.ini$/i.test(bundlePath);
}

/** Read a small zip entry as text (for patches), or null when it is not patchable. */
async function readZipEntryText(file: File, entry: ZipEntry): Promise<string | null> {
  if (entry.uncompressedSize > 64 * 1024 || entry.compressedSize > 64 * 1024) return null;
  if (entry.method !== 0 && entry.method !== 8) return null;
  const offset = await localDataOffset(file, entry);
  const body = await readSlice(file, offset, entry.compressedSize);
  if (body.length === 0) return null;
  if (entry.method === 0) return new TextDecoder('utf-8', { fatal: false }).decode(body);
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(inflateSync(body));
  } catch {
    return null;
  }
}

/**
 * The uncompressed bytes of one zip entry, in pieces of at most `COPY_CHUNK`: a
 * stored entry is sliced straight out of the archive, a deflated (method 8) or
 * Deflate64 (method 9) one is inflated on the way through — fflate's streaming
 * `Inflate` resp. our `Inflate64` — so a 4.3 GB media file never exists whole in
 * memory on the way onto the disc.
 */
export async function* zipEntryChunks(
  file: File,
  entry: ZipEntry,
  offset: number,
  step?: (bytes: number) => void,
): AsyncGenerator<Uint8Array, void, void> {
  if (entry.method === 0) {
    let done = 0;
    while (done < entry.uncompressedSize) {
      const chunk = await readSlice(file, offset + done, Math.min(COPY_CHUNK, entry.uncompressedSize - done));
      if (chunk.length === 0) break;
      done += chunk.length;
      step?.(chunk.length);
      yield chunk;
    }
    if (done !== entry.uncompressedSize) {
      throw new JsdosBuildError(`${file.name}/${entry.name}: read ${done} of ${entry.uncompressedSize} stored bytes`);
    }
    return;
  }
  if (entry.method !== 8 && entry.method !== 9) {
    throw new JsdosBuildError(`${file.name}/${entry.name}: cannot uncompress method ${entry.method}`);
  }
  const pending: Uint8Array[] = [];
  let queued = 0;
  const onInflated = (chunk: Uint8Array): void => {
    pending.push(chunk);
    queued += chunk.length;
  };
  // Method 8 is Deflate (fflate); method 9 is Deflate64 (src/runtime/inflate64).
  const inflator: Inflate | Inflate64 = entry.method === 9
    ? new Inflate64(onInflated)
    : new Inflate(onInflated);
  let read = 0;
  let written = 0;
  while (read < entry.compressedSize) {
    const chunk = await readSlice(file, offset + read, Math.min(COPY_CHUNK, entry.compressedSize - read));
    if (chunk.length === 0) break;
    read += chunk.length;
    inflator.push(chunk, read >= entry.compressedSize);
    while (queued >= COPY_CHUNK && pending.length > 0) {
      const next = pending.shift()!;
      queued -= next.length;
      written += next.length;
      step?.(next.length);
      yield next;
    }
  }
  for (const rest of pending) {
    written += rest.length;
    step?.(rest.length);
    yield rest;
  }
  if (written !== entry.uncompressedSize) {
    throw new JsdosBuildError(`${file.name}/${entry.name}: inflated ${written} of ${entry.uncompressedSize} bytes`);
  }
}

/**
 * One mount, one clean CD image: `d/DISC.IMG`. A zip of disc files is written as
 * an ISO 9660 Level 1 volume; a raw track dump (Archive.org sells them as .bin)
 * is re-framed sector by sector, which keeps the volume descriptor and the
 * directory records the media check reads exactly as the disc has them. Two
 * passes over the sources — one to measure (size + CRC, the ZIP local header is
 * written before the data), one to stream — and no whole-file buffering.
 */
async function planIsoSource(
  file: File,
  folder: string,
  label: string,
  report: (done: number) => void,
  onRawDisc?: (raw: RawDiscSource) => void,
): Promise<PendingEntry[]> {
  const entries = folderEntries(folder, ISO_IMAGE, new Set<string>());
  const path = `${folder}/${ISO_IMAGE}`;
  if (!file.name.toLowerCase().endsWith('.zip')) {
    const source = fileSource(file);
    const shape = await probeRawIso(source);
    if (shape === null) {
      throw new JsdosBuildError(
        `${file.name} holds no ISO 9660 volume descriptor at any of the strides MODE1/2048, MODE2/2352, MODE1/2352 or MODE2/2336`,
      );
    }
    const sectors = Math.min(shape.volumeSectors, shape.sectors);
    onRawDisc?.({ file, shape, sectors });
    const crc = new Crc32();
    let done = 0;
    for await (const chunk of rawIsoToIsoChunks(source, shape, sectors)) {
      crc.update(chunk);
      done += chunk.length;
      report(done);
    }
    entries.push({
      name: path,
      method: 0,
      crc: crc.value,
      compressedSize: done,
      uncompressedSize: done,
      raw: { file, shape, sectors },
    });
    return entries;
  }

  const index = await readZipIndex(file);
  let done = 0;
  const step = (bytes: number): void => {
    done += bytes;
    report(done);
  };
  const files: IsoFileInput[] = [];
  for (const entry of index) {
    if (entry.isDirectory) continue;
    if (entry.flags & 0x0001) throw new JsdosBuildError(`encrypted entries are not supported (${entry.name})`);
    const entryPath = safeEntryPath(entry.name);
    if (entryPath === null) continue; // traversal / absolute / drive-relative: not on the disc
    const offset = await localDataOffset(file, entry);
    files.push({
      path: entryPath,
      size: entry.uncompressedSize,
      open: () => zipEntryChunks(file, entry, offset, step),
    });
  }
  if (files.length === 0) throw new JsdosBuildError(`${file.name} has no files that could go on a disc`);
  const input: IsoImageInput = { volumeId: label, files };
  const measured = await measureIso9660(input); // pass 1: the CRC and the size, nothing held
  if (measured.mangled.length > 0) {
    // A Level 1 volume cannot carry what the archive holds; say so loudly, since
    // the game will look for the name the *archive* had.
    console.warn(
      `iso9660: ${file.name} needed ${measured.mangled.length} name(s) rewritten for ISO 9660 Level 1, e.g. ${measured.mangled[0]!.from} -> ${measured.mangled[0]!.to}`,
    );
  }
  entries.push({
    name: path,
    method: 0,
    crc: measured.crc,
    compressedSize: measured.bytes,
    uncompressedSize: measured.bytes,
    iso: input,
  });
  return entries;
}

/** A source file (zip or plain) planned into the drive folder of its mount. */
async function planSource(
  file: File,
  drive: string,
  report: (done: number) => void,
  rename?: string,
  patches?: readonly { path: string; set: readonly { key: string; value: string; section?: string }[] }[],
  iso?: { folder: string; label: string },
  winIniMouseKeys?: boolean,
  onRawDisc?: (raw: RawDiscSource) => void,
): Promise<PendingEntry[]> {
  if (iso !== undefined) {
    return planIsoSource(file, iso.folder, iso.label, report, onRawDisc);
  }
  if (!file.name.toLowerCase().endsWith('.zip')) {
    // A plain file (an .exe, a .bin, an image) is stored as-is under the drive,
    // or under the recipe's 8.3-safe `as` name when it gives one.
    const crc = new Crc32();
    let done = 0;
    while (done < file.size) {
      const chunk = await readSlice(file, done, Math.min(COPY_CHUNK, file.size - done));
      if (chunk.length === 0) break;
      crc.update(chunk);
      done += chunk.length;
      report(done);
    }
    const path = rename ?? safeEntryPath(file.name);
    if (path === null) throw new JsdosBuildError(`refusing to mount ${file.name} (unsafe name)`);
    return [
      ...folderEntries(drive, path, new Set<string>()),
      {
        name: `${drive}/${path}`,
        method: 0,
        crc: crc.value,
        compressedSize: file.size,
        uncompressedSize: file.size,
        copy: { file, offset: 0, size: file.size },
      },
    ];
  }

  const entries = await readZipIndex(file);
  const folders = new Set<string>();
  const out: PendingEntry[] = folderEntries(drive, '', folders);
  const seen = new Set<string>();
  let done = 0;
  for (const entry of entries) {
    if (entry.flags & 0x0001) throw new JsdosBuildError(`encrypted entries are not supported (${entry.name})`);
    done += entry.compressedSize;
    report(done);
    if (entry.isDirectory) continue;
    const path = safeEntryPath(entry.name);
    if (path === null) continue; // traversal / absolute / drive-relative: skipped, not mounted
    const name = `${drive}/${path}`;
    const key = name.toLowerCase();
    if (seen.has(key)) continue; // a case-only duplicate would confuse DOSBox's local FS
    seen.add(key);
    out.push(...folderEntries(drive, path, folders));
    if (entry.method !== 0 && entry.method !== 8 && entry.method !== 9) {
      throw new JsdosBuildError(`unsupported compression method ${entry.method} in ${file.name}/${entry.name}`);
    }
    if (entry.compressedSize > U32_MAX || entry.uncompressedSize > U32_MAX) {
      throw new JsdosBuildError(`${file.name}/${entry.name} is larger than 4 GB`);
    }
    const patch = patches?.filter((candidate) => candidate.path.toLowerCase() === key);
    const mousePatch = winIniMouseKeys === true && isWinIni(name);
    if ((patch !== undefined && patch.length > 0) || mousePatch) {
      const text = await readZipEntryText(file, entry);
      if (text !== null) {
        const set: { key: string; value: string; section?: string }[] = patch?.flatMap((one) => [...one.set]) ?? [];
        // A recipe patch of the same key wins over our own default: a title that
        // wants Windows' acceleration back says so in `patches`.
        if (mousePatch && !set.some((kv) => kv.key.toLowerCase() === 'mousespeed')) set.push(...WIN31_MOUSE_KEYS);
        out.push(textEntry(name, applyIniPatches(text, set)));
        continue; // patched text replaces the verbatim copy
      }
    }
    out.push({
      name,
      // The stored/deflated stream is copied verbatim, so the method stays.
      method: entry.method,
      crc: entry.crc,
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      copy: { file, offset: await localDataOffset(file, entry), size: entry.compressedSize },
    });
  }
  if (out.length === 0) throw new JsdosBuildError(`${file.name} has no files we can mount`);
  return out;
}

interface PlannedDiscCopy {
  target: string;
  entry: IsoEntry;
}

/**
 * Resolve `copyFromDisc` against the one raw `isoFrom` source, then CRC each
 * selected file. The resulting entries re-open the same logical ISO view when
 * the ZIP is written, so a 39 MB install directory is streamed twice rather
 * than held in memory. Only direct children are selected: this is the DOS
 * `copy d:\\MATH1\\*.* c:\\MATH1\\` shape, not a recursive directory copy.
 */
async function planDiscCopies(
  copies: readonly DiscCopy[],
  discs: readonly RawDiscSource[],
  planned: PendingEntry[],
  report: (fraction: number) => void,
): Promise<void> {
  if (discs.length !== 1) {
    throw new JsdosBuildError(
      discs.length === 0
        ? 'build.copyFromDisc needs a raw (non-ZIP) isoFrom mount'
        : 'build.copyFromDisc needs exactly one raw isoFrom mount',
    );
  }
  const disc = discs[0]!;
  const source = rawIsoByteSource(disc.file, disc.shape, disc.sectors);
  let entries: IsoEntry[];
  try {
    entries = (await listIso(source)).entries;
  } catch (err) {
    throw new JsdosBuildError(`could not read ${disc.file.name} for build.copyFromDisc (${String(err)})`);
  }

  const dirs = new Set<string>();
  for (const entry of planned) {
    if (entry.directory) dirs.add(entry.name.slice(0, -1));
  }
  const seenTargets = new Set<string>();
  const plans: PlannedDiscCopy[] = [];
  for (let index = 0; index < copies.length; index += 1) {
    const one = copies[index]!;
    const from = one.from.replace(/\/+$/, '');
    const to = one.to.replace(/\/+$/, '');
    const sourceDirectory = entries.find(
      (entry) => entry.dir && entry.path.toLowerCase() === from.toLowerCase(),
    );
    if (sourceDirectory === undefined) {
      throw new JsdosBuildError(
        `build.copyFromDisc[${index}] source directory ${JSON.stringify(from)} was not found on ${disc.file.name}`,
      );
    }
    const prefix = `${from.toLowerCase()}/`;
    const children = entries.filter((entry) => {
      if (entry.dir || !entry.path.toLowerCase().startsWith(prefix)) return false;
      return !entry.path.slice(prefix.length).includes('/');
    });
    const parts = to.split('/');
    // A trailing slash makes folderEntries record the destination itself as
    // well as its parents, including for an empty source directory.
    planned.push(...folderEntries(parts[0]!, `${parts.slice(1).join('/')}/`, dirs));
    for (const entry of children) {
      const name = entry.path.slice(prefix.length).toUpperCase();
      const target = `${to}/${name}`;
      if (safeEntryPath(name) !== name || !SAFE_BUNDLE_PATH.test(target)) {
        throw new JsdosBuildError(`build.copyFromDisc[${index}] has an unsafe disc file name ${JSON.stringify(entry.path)}`);
      }
      const key = target.toLowerCase();
      if (seenTargets.has(key)) {
        throw new JsdosBuildError(`build.copyFromDisc has duplicate destination ${target}`);
      }
      seenTargets.add(key);
      plans.push({ target, entry });
    }
  }

  const total = plans.reduce((sum, plan) => sum + plan.entry.size, 0);
  let done = 0;
  for (const plan of plans) {
    const crc = new Crc32();
    let fileDone = 0;
    for await (const chunk of openIsoFile(source, plan.entry)) {
      crc.update(chunk);
      fileDone += chunk.length;
      done += chunk.length;
      report(total === 0 ? 1 : Math.min(1, done / total));
    }
    if (fileDone !== plan.entry.size) {
      throw new JsdosBuildError(
        `${disc.file.name}/${plan.entry.path}: read ${fileDone} of ${plan.entry.size} bytes`,
      );
    }
    // Like `files` and `writes`, an explicitly requested copy replaces an
    // existing packed file at the same case-insensitive bundle path.
    for (let index = planned.length - 1; index >= 0; index -= 1) {
      if (planned[index]!.name.toLowerCase() === plan.target.toLowerCase()) planned.splice(index, 1);
    }
    planned.push({
      name: plan.target,
      method: 0,
      crc: crc.value,
      compressedSize: fileDone,
      uncompressedSize: fileDone,
      discFile: { source, entry: plan.entry },
    });
  }
}

/** The URL js-dos loads and persists under (its persistence key, ADR 0001). */
export function bundleUrlFor(gameId: string): string {
  return `${BUNDLE_URL_PREFIX}games/${gameId}/${BUNDLE_FILE}`;
}

/** How js-dos sanitises a key into an OPFS file name (src/host/opfs.ts `keyToDirectory`). */
function jsdosKeyToFilename(key: string): string {
  return key.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
}

/**
 * Drop js-dos' own copy of a bundle after (re)building it: `bundleFromUrl`
 * serves `<opfsRoot>/caches/bundles/<key>` before any fetch, so a rebuilt
 * bundle at the same URL would stay invisible (ADR 0001, "version bundle
 * URLs"). Game saves (`<opfsRoot>/saves/…`) are deliberately left untouched.
 */
export async function dropJsdosBundleCache(url: string, opfsRoot = 'jsdos'): Promise<void> {
  try {
    await remove(`${opfsRoot}/caches/bundles/${jsdosKeyToFilename(url)}`);
  } catch {
    /* nothing cached */
  }
}

type ProgressFn = (fraction: number, label: string) => void;

/**
 * The build spec as the builder will really use it: what the recipe says, plus
 * the disc layout the archive itself asks for. Exported because "which config did
 * the app pick?" has to be answerable for an installed game, not only by digging
 * a 1 KB file out of a 371 MB bundle.
 */
export async function resolveBuildSpec(gameId: string, recipe: Recipe): Promise<JsdosBuildSpec> {
  const spec = parseJsdosBuild(recipe.build);
  // A CD-ROM game's disc is usually *inside* the zip we downloaded, where the
  // item's file list cannot see it but the extracted tree can. A curated spec
  // (two mounts, its own `iso`, `path`, `autoexec`, `writes` or `patches`) does
  // not want a detected disc grafted on top of what it already declares.
  if (
    spec.mounts.length === 1 &&
    spec.mounts[0]!.iso === undefined &&
    spec.autoexec === undefined &&
    spec.writes === undefined &&
    spec.patches === undefined &&
    spec.files === undefined &&
    spec.copyFromDisc === undefined &&
    spec.mounts.every((mount) => mount.as === undefined && mount.label === undefined && mount.isoFrom === undefined)
  ) {
    const probe = spec.mounts[0]!;
    if (probe.path === undefined) {
      try {
        const file = await readFile(`games/${gameId}/src/${probe.source}`);
        if (file.name.toLowerCase().endsWith('.zip')) {
          await applyArchiveCd(spec, probe, file, await readZipIndex(file));
        }
      } catch {
        /* the packing loop in build() reports a missing or broken source */
      }
    }
  }
  return spec;
}

async function build(
  gameId: string,
  recipe: Recipe,
  onProgress?: ProgressFn,
): Promise<{ launch: LaunchConfig; sizeBytes: number }> {
  // A Windows 95 game has no bundle: two disk images and a prepared drive (ADR 0033).
  if (recipe.build['win95'] !== undefined || recipe.build['win98'] !== undefined) {
    const win95 = await import('./win95');
    const { system, spec } = win95.readWin9xSpec(recipe)!;
    return win95.buildWin95(gameId, recipe, spec, onProgress, system);
  }
  const spec = await resolveBuildSpec(gameId, recipe);
  const sizeOf = (name: string): number => recipe.sources.find((source) => source.name === name)?.size ?? 0;

  const planned: PendingEntry[] = [];
  const discSources: RawDiscSource[] = [];
  // Two mounts can share one download: a CD game's folder mount (C:) and its
  // image mount (D:) both come from the same zip, and copying 371 MB twice into
  // one bundle is how you get a 742 MB bundle that takes four minutes to boot.
  // An image mount whose source no folder mount packs (a lone .bin, renamed to
  // 8.3-safe `as` form) is packed under its own drive. A mount that builds its
  // own ISO (`isoFrom`) always consumes its source itself: the loose files and
  // the image of them are different bytes, never a share.
  const packsLoose = (mount: JsdosMount): boolean => mount.iso === undefined && mount.isoFrom === undefined;
  const packedByFolderMount = new Set(spec.mounts.filter(packsLoose).map((mount) => mount.source));
  const packsOwnSource = (mount: JsdosMount): boolean =>
    packsLoose(mount) || mount.isoFrom !== undefined || !packedByFolderMount.has(mount.source);
  const packedFrom = new Set<string>();
  const packBytes = spec.mounts
    .filter((mount) => packsOwnSource(mount) && !packedFrom.has(mount.source) && packedFrom.add(mount.source))
    .reduce((sum, mount) => sum + sizeOf(mount.source), 0);
  let doneBytes = 0;
  let mountIndex = 0;
  // Reserve the last part of the planning phase for the second read of a disc
  // when copyFromDisc asks for it; otherwise retain the existing progress scale.
  const mountProgressMax = spec.copyFromDisc?.length ? 0.80 : 0.95;
  for (const mount of spec.mounts) {
    if (!packsOwnSource(mount)) continue; // an image inside another mount
    if (packedFrom.has(mount.source) && planned.some((entry) => entry.name.startsWith(`${mount.drive}/`))) {
      continue; // same download, already planned under its own drive folder
    }
    mountIndex += 1;
    const isoMount = mount.isoFrom !== undefined;
    const label = `${isoMount ? 'building the CD image from' : 'packing'} ${mount.source} (${mountIndex} of ${spec.mounts.length})`;
    const base = doneBytes;
    const fileSize = sizeOf(mount.source);
    const report = (done: number): void => {
      const fraction = packBytes > 0 ? (base + done) / packBytes : 1;
      onProgress?.(Math.min(mountProgressMax, fraction * mountProgressMax), label);
    };
    let file: File;
    try {
      file = await readFile(`games/${gameId}/src/${mount.source}`);
    } catch (err) {
      throw new JsdosBuildError(`source file ${mount.source} is missing (${String(err)})`);
    }
    planned.push(
      ...(await planSource(
        file,
        mount.drive.toLowerCase(),
        report,
        mount.as,
        isoMount ? undefined : spec.patches,
        isoMount ? { folder: mount.isoFrom!, label: mount.label ?? 'RETRO DISC' } : undefined,
        // A relative-pointer guest is a Windows one by definition, and Windows'
        // mouse acceleration is the one thing that breaks the mickey→pixel
        // arithmetic; `win31MouseNoAccel: false` opts out (ADR 0018).
        spec.win31MouseNoAccel ?? spec.pointerForward === 'relative',
        (raw) => discSources.push(raw),
      )),
    );
    doneBytes += fileSize;
  }
  if (planned.length === 0) throw new JsdosBuildError('nothing to pack: every mount is an image inside another mount');

  if (spec.copyFromDisc?.length) {
    await planDiscCopies(spec.copyFromDisc, discSources, planned, (fraction) => {
      onProgress?.(Math.min(0.95, 0.80 + fraction * 0.15), 'copying files from disc');
    });
    onProgress?.(0.95, 'copying files from disc');
  }

  // App-served binaries (`files`): a recipe source — same fetch, same digest
  // check as a game disc — copied verbatim to a named guest-tree path instead
  // of as the contents of a mount. This is how `dboxmpi.drv` reaches
  // c:\windows\ without the recipe inventing a drive for one 1.5 KB file
  // (docs/adr/0020-win31-integration-driver.md). Packed before `writes`, so
  // text we author still replaces it, and a declared size that disagrees with
  // the staged bytes is an error, not a surprise.
  if (spec.files?.length) {
    const fileDirs = new Set<string>();
    for (const entry of planned) {
      if (entry.directory) fileDirs.add(entry.name.slice(0, -1));
    }
    for (const one of spec.files) {
      const declared = recipe.sources.find((source) => source.name === one.source);
      if (declared === undefined) {
        throw new JsdosBuildError(`build.files names ${one.source}, which the recipe does not declare as a source`);
      }
      if (one.member === undefined && declared.size > RECIPE_FILE_CAP) {
        throw new JsdosBuildError(`build.files source ${one.source} is ${declared.size} bytes — the cap is ${RECIPE_FILE_CAP} (use a mount for real media)`);
      }
      let file: File;
      try {
        file = await readFile(`games/${gameId}/src/${one.source}`);
      } catch (err) {
        throw new JsdosBuildError(`source file ${one.source} is missing (${String(err)})`);
      }
      let packed: { crc: number; size: number; data?: Uint8Array; copy?: { file: File; offset: number; size: number } };
      if (one.member !== undefined) {
        // One member out of a zip source, extracted and re-stored (the member's
        // deflated stream has no meaning at the target path). The archive is a
        // normal recipe source — digest-verified by the fetcher — and the cap
        // applies to what actually enters the guest tree.
        if (file.size !== declared.size) {
          throw new JsdosBuildError(`build.files source ${one.source} is ${file.size} bytes on disk; the recipe says ${declared.size}`);
        }
        if (!file.name.toLowerCase().endsWith('.zip')) {
          throw new JsdosBuildError(`build.files source ${one.source} names a member but is not a zip`);
        }
        const entries = await readZipIndex(file);
        const want = one.member.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
        const entry = entries.find((candidate) => !candidate.isDirectory
          && candidate.name.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() === want);
        if (entry === undefined) {
          throw new JsdosBuildError(`build.files member ${one.member} is not in ${one.source}`);
        }
        if (entry.uncompressedSize > RECIPE_FILE_CAP) {
          throw new JsdosBuildError(`build.files member ${one.member} of ${one.source} is ${entry.uncompressedSize} bytes — the cap is ${RECIPE_FILE_CAP}`);
        }
        const offset = await localDataOffset(file, entry);
        const bytes = new Uint8Array(entry.uncompressedSize);
        let at = 0;
        for await (const chunk of zipEntryChunks(file, entry, offset)) {
          bytes.set(chunk, at);
          at += chunk.length;
        }
        if (at !== entry.uncompressedSize) {
          throw new JsdosBuildError(`build.files member ${one.member} of ${one.source}: read ${at} of ${entry.uncompressedSize} bytes`);
        }
        const memberCrc = crcOf(bytes);
        if (memberCrc !== entry.crc) {
          throw new JsdosBuildError(`build.files member ${one.member} of ${one.source} has CRC ${memberCrc}, the archive says ${entry.crc}`);
        }
        packed = { crc: memberCrc, size: at, data: bytes };
      } else {
        const crc = new Crc32();
        let done = 0;
        while (done < file.size) {
          const chunk = await readSlice(file, done, Math.min(COPY_CHUNK, file.size - done));
          if (chunk.length === 0) break;
          crc.update(chunk);
          done += chunk.length;
        }
        if (done !== declared.size) {
          throw new JsdosBuildError(`build.files source ${one.source} is ${done} bytes on disk; the recipe says ${declared.size}`);
        }
        packed = { crc: crc.value, size: done, copy: { file, offset: 0, size: done } };
      }
      const lower = one.path.toLowerCase();
      for (let index = planned.length - 1; index >= 0; index -= 1) {
        const name = planned[index]!.name;
        if (name.toLowerCase() === lower || name.toLowerCase() === `${lower}/`) planned.splice(index, 1);
      }
      const parts = one.path.split('/');
      planned.push(...folderEntries(parts[0]!, parts.slice(1).join('/'), fileDirs));
      planned.push({
        name: one.path,
        method: 0,
        crc: packed.crc,
        compressedSize: packed.size,
        uncompressedSize: packed.size,
        ...(packed.data !== undefined ? { data: packed.data } : { copy: packed.copy! }),
      });
    }
  }

  // Generated files win over packed entries of the same (case-insensitive) name:
  // a recipe can replace the archive's own `runapp.bat` with a batch that fits
  // our drive layout, and add folders (e.g. an empty `r/` for `-t ram`) that
  // DOSBox refuses to mount when they are missing from the extracted tree.
  if (spec.writes?.length) {
    const dirs = new Set<string>();
    for (const entry of planned) {
      if (entry.directory) dirs.add(entry.name.slice(0, -1));
    }
    for (const write of spec.writes) {
      const lower = write.path.toLowerCase();
      for (let index = planned.length - 1; index >= 0; index -= 1) {
        const name = planned[index]!.name;
        if (name.toLowerCase() === lower) planned.splice(index, 1);
        else if (name.toLowerCase() === `${lower}/`) planned.splice(index, 1);
      }
      const parts = write.path.split('/');
      const root = parts[0]!;
      planned.push(...folderEntries(root, parts.slice(1).join('/'), dirs));
      planned.push(textEntry(write.path, writeTextWithGameEnd(write.path, write.text, spec)));
    }
  }

  const configEntries: PendingEntry[] = [
    { name: '.jsdos/', directory: true, method: 0, crc: 0, compressedSize: 0, uncompressedSize: 0 },
    textEntry('.jsdos/dosbox.conf', dosboxConf(spec)),
    textEntry('.jsdos/readme.txt', README),
    textEntry('.jsdos/jsdos.json', JSDOS_JSON),
  ];

  onProgress?.(0.97, 'writing bundle');
  const stream = streamFrom(zipChunks([...planned, ...configEntries]));
  await writeFile(`games/${gameId}/${BUNDLE_FILE}`, stream);

  const url = bundleUrlFor(gameId);
  await dropJsdosBundleCache(url);
  const bundle = await readFile(`games/${gameId}/${BUNDLE_FILE}`);
  // ADR 0030 §4: the installer trusts each *source* (sha1, checked at download) and
  // believed the bundle it wrote. One member whose bytes disagree with the header beside
  // them kills the whole title — `_zip_to_fs` in `wdosbox-x.js` treats a CRC error as
  // fatal — and looks to a parent exactly like the emulator bug: a black stage, a Trouble
  // card, nothing to press. So read the bundle back and check every member.
  onProgress?.(0.98, 'checking the packed game');
  await verifyPackedBundle(bundle);
  onProgress?.(1, 'ready');

  const launch: LaunchConfig = {
    bundlePath: `games/${gameId}/${BUNDLE_FILE}`,
    bundleUrl: url,
    backend: spec.backend ?? 'dosbox',
    // What src/runtime/jsdos.ts does with the child's pointer, and what js-dos'
    // own UI is allowed to do with it (ADR 0014, extended by ADR 0018). A recipe
    // asks for `pointerForward: 'captured'` or `'relative'` on a Windows guest;
    // DOS games keep the default.
    pointerForward: spec.pointerForward ?? 'absolute',
    mouseCapture: spec.pointerForward === 'captured',
    ...(spec.pointerForward === 'relative' ? {
      // The measured ratio, unless the recipe says otherwise: spelled out here so an
      // installed game says out loud what its guest was measured to do.
      pointerScale: spec.pointerScale ?? POINTER_MEASURED_SCALE,
      ...(spec.pointerScaleY !== undefined ? { pointerScaleY: spec.pointerScaleY } : {}),
      ...(spec.pointerFlushMs !== undefined ? { pointerFlushMs: spec.pointerFlushMs } : {}),
      ...(spec.pointerChunkMickeys !== undefined ? { pointerChunkMickeys: spec.pointerChunkMickeys } : {}),
      ...(spec.pointerFirstTapRetryMs !== undefined ? { pointerFirstTapRetryMs: spec.pointerFirstTapRetryMs } : {}),
    } : {}),
    // ADR 0025: the validated script, carried as authored. `src/runtime/jsdos.ts`
    // turns a step's `key` into presses with the same exported table the builder
    // checked, so a game cannot launch with a script that failed validation.
    ...(spec.launchSteps === undefined ? {} : { launchSteps: spec.launchSteps }),
  };
  return { launch, sizeBytes: bundle.size };
}

function textEntry(name: string, text: string): PendingEntry {
  const data = new TextEncoder().encode(text);
  return {
    name,
    method: 0,
    crc: crcOf(data),
    compressedSize: data.length,
    uncompressedSize: data.length,
    data,
  };
}

// ---------------------------------------------------------------------------
// the packed bundle, read back and checked (docs/adr/0030 §4)
// ---------------------------------------------------------------------------

/** What {@link checkPackedBundle} walked over, and what disagreed with itself. */
export interface PackedBundleCheck {
  /** Members whose bytes were read and CRC'd (folders included: they carry a header too). */
  members: number;
  /** Uncompressed bytes of those members. */
  bytes: number;
  /** `name: why` for each member the bundle cannot vouch for, in archive order. */
  bad: string[];
}

/**
 * Read a written bundle member by member and check every member's CRC against the bytes
 * the bundle really holds — the same promise the installer already makes about each
 * *source*, turned around to point at its own output (docs/adr/0030 §4, where one member
 * of `c/WINDOWS/SYSTEM/ARIALBI.TTF` was packed with a right header and wrong bytes and
 * every launch of an installed, approved, 200 MB game died at `zip_to_fs: CRC error`).
 *
 * Streaming on purpose: a 2 GB bundle must not come back into memory. A deflated member
 * is inflated through the same `zipEntryChunks` the builder copied with — a member whose
 * stream will not stop where its header says it stops is exactly one of the damages this
 * looks for, and a length mismatch is reported as a bad member rather than thrown.
 */
export async function checkPackedBundle(
  file: File,
  onStep?: (done: number, of: number) => void,
): Promise<PackedBundleCheck> {
  const entries = (await readZipIndex(file)).filter((entry) => !entry.isDirectory);
  const bad: string[] = [];
  let members = 0;
  let bytes = 0;
  for (const entry of entries) {
    members += 1;
    if (entry.method !== 0 && entry.method !== 8 && entry.method !== 9) {
      bad.push(`${entry.name}: method ${entry.method} in a bundle we wrote ourselves`);
      continue;
    }
    const crc = new Crc32();
    let size = 0;
    try {
      const offset = await localDataOffset(file, entry);
      for await (const chunk of zipEntryChunks(file, entry, offset)) {
        crc.update(chunk);
        size += chunk.length;
      }
    } catch (err) {
      bad.push(`${entry.name}: ${(err as Error).message}`);
      continue;
    }
    if (size !== entry.uncompressedSize) {
      bad.push(`${entry.name}: ${size} bytes where the header says ${entry.uncompressedSize}`);
    } else if (crc.value !== (entry.crc >>> 0)) {
      bad.push(`${entry.name}: CRC ${crc.value.toString(16).padStart(8, '0')} where the header says ${entry.crc.toString(16).padStart(8, '0')}`);
    }
    bytes += size;
    onStep?.(members, entries.length);
  }
  return { members, bytes, bad };
}

/**
 * {@link checkPackedBundle}, as the install's answer: a damaged member fails the install
 * with a row a parent can act on, and the repair is the one the app already offers —
 * rebuild the bundle from the sources, which the failed install's *Try again* does.
 */
async function verifyPackedBundle(file: File): Promise<void> {
  const check = await checkPackedBundle(file);
  if (check.bad.length === 0) return;
  throw new JsdosBuildError(
    `the packed game came out damaged (${check.bad.length} of ${check.members} members;`
    + ` first: ${check.bad[0]}) — repair rebuilds it from the game's files`,
  );
}

export const jsdosBuilder: Builder = {
  kind: 'jsdos',
  build,
};
