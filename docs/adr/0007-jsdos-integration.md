# 0007. js-dos bundles: layout, packing, serving, persistence

Status: Accepted
Date: 2026-12-06
Refines: `0001` (which stays Accepted — the runtime choice and the API facts hold)

## Context

ADR 0001 proved js-dos 8.5.4 can run a bundle and keep its own filesystem changes. It did not
decide what a bundle is *in this app*: our catalog gives us one or more downloaded ZIPs per game
(`recipe.build.mounts`), stored verified in OPFS at `games/<id>/src/`, and js-dos wants a single
`.jsdos` file at a URL it can `fetch` — from a worker, so it cannot be an OPFS handle, and keyed by
that URL for persistence. Constraints that shaped the choice:

- Busytown 1993 is a 371 MB ZIP that unpacks to 420 MB, 97% of it one CD image
  (`Busytown/CD/BUSYTOWN.BIN`, 440 MB uncompressed). Windows 3.1 titles are 100–600 MB across two
  ZIPs. The tab's own heap ceiling measured 3.5 GB on this box, and the same browser must hold the
  extracted filesystem (Busytown peaks at 3.0 GB of tab heap).
- Everything stays on the device: no server may pack a bundle (ADR 0003/0006), and js-dos' own
  "give me a plain ZIP" path is its cloud packer.
- The child leaves with the Home button at any moment, and "Keep going" must land on the same
  screen; the parent must be able to export a save.

## Options considered

| Option | Evidence | Verdict |
| --- | --- | --- |
| js-dos cloud packer (`Dos({url})` with a plain ZIP) | one file per game, no work for us — but the bytes leave the house, and offline install is the product | **No.** Violates the no-backend rule. |
| Re-pack with `fflate.zipSync` in memory | simplest code | **No.** Needs source + output resident; for Busytown that is ~800 MB before the emulator's own 3 GB. |
| `@zip.js/zip.js` streaming writer | real streaming API | Kept as the fallback. Its reader wants whole entries; the transplant below needs only ranges. |
| One `.jsdos` per *drive* (several bundles, `initFs`) | `DosOptions` has no such field (ADR 0001 source read); `initFs` is on `DosboxOptions` below the player API, and the player's `bundle`/`bundlePersist` pair would have to be replicated for each | **No.** One bundle, several folders. |
| Transplant the source ZIPs' compressed entries into one `.jsdos` (this ADR) | 2 MiB of RAM per entry, no recompression, keeps DOSBox timing predictable | **Chosen.** |
| `imgmount` a folder as a CD | DOSBox has no folder-as-CD mount | **No.** A CD game needs its `.cue`/`.bin` file, see below. |

## Decision

**One `.jsdos` per game: an ordinary ZIP whose top-level folders are the DOSBox drives, with the
source archives' compressed bytes copied verbatim and only the records rewritten.**

`src/runtime/jsdos-builder.ts` (fflate 0.8.2, pinned exact, used for CRC/deflate helpers only):

```
.jsdos/dosbox.conf      the one config; everything else is defaults
.jsdos/jsdos.json       {"version":"1.0","mounts":[{"folder":"c","drive":"c"},…]}
.jsdos/readme.txt       where the game came from, for a parent opening the file
c/  d/ …                one folder per mount, holding that ZIP's tree
  <dir>/                folder records, before the first file inside them
```

- **Folder records are mandatory.** js-dos' extractor (`_zip_to_fs`, no `mkdir -p`) logs
  `zip_to_fs: unable to write file c/COUNTER.COM` and the worker then dies with `ExitStatus`; the
  player reports `DosEditorError: Timed out waiting for the emulator`. Measured with and without.
- **Verbatim entries.** Store stays store, deflate stays deflate; sizes, CRCs and flags come from
  the central directory (a data descriptor in the local header is ignored, zip64 is parsed, an
  encrypted archive is refused with a message the parent can read). Progress is therefore bytes of
  *compressed* source read — it reaches 95% as the last source finishes, not as it unpacks.
- **One copy per download.** Two mounts naming the same `source` (a CD game: folder mount `C:`,
  image mount `D:`) pack that ZIP once. Measured: a spec that packs it twice produced a 742 MB
  bundle from a 371 MB ZIP and the game did not finish booting in 180 s.
- **Mount semantics** mirror Emularity's `DosBoxLoader` (`mountZip` + `startExe` in
  `db48x/emularity/blob/main/loader.js`): the start string may be `Busytown/IAFIX.BAT`,
  `d:\runapp SETUP.exe` or `COUNTER.COM`; `/` and `\` split it, the last token is the command line,
  the folders before it become `cd` (with `/` → `\`), and a leading drive letter picks the mount.
  A mount with `path` roots that drive at a folder inside the bundle; a mount with `iso` emits
  `imgmount <drive> <file> -t cdrom`.
- `[cpu] cycles` defaults to `auto`; `memsize` to 16 MB; `[sdl] autolock=false` so the Home button
  keeps working with a mouse-driven game. `output=surface`, `mapperfile=mapper-jsdos.map`,
  `usescancodes=true` match what js-dos' own bundles ship.

`src/sw.ts` answers `GET /opfs/<path>` from `navigator.storage.getDirectory()` with
`Content-Type: application/zip`, full and `206` range responses (`Accept-Ranges`, `Content-Range`)
and a 404 for a missing or escaping path. The URL is stable and derived, never random:
`/opfs/games/<id>/bundle/game.jsdos`. It is simultaneously the js-dos *cache* key and its
*persistence* key (`<url>.changes`), so:

- after any rebuild the builder deletes js-dos' copy in `jsdos/caches/bundles/` — that copy is a
  second full size of the game (measured: 354.2 MB for Busytown) and would otherwise go stale;
- "Keep going" is free: js-dos replays its native changes itself; we only replay our own copy when
  the native one is gone (cleared site data, an imported backup);
- `save()` is bounded to 45 s and the copy into our `saves` table to 16 MB. With the generic recipe
  Busytown's diff had not finished after five minutes (measured, the probe's own 300 s deadline),
  and `PlayScreen` shows "Saving…" until `save()` settles — Home must never hang, so the diff is
  abandoned and the reason logged. With the CD layout the same game saved in 0.2 s.

Vendor files are copied out of `node_modules` by `scripts/copy-vendor.mjs` (9 files, 18.6 MB:
`js-dos.{js,css}` plus the five files the backends actually fetch) into `public/vendor/js-dos/`, and
`injectManifest.globPatterns` precaches them together with `vendor/scummvm/**` at up to
50 MB per entry. **Precaching is limited by the browser's cache quota at install time**: on this
box, with a Chromium profile on tmpfs, one 34 MB entry made `Cache.put()` reject, the install event
failed and *no* worker ever activated — so the browser tests run against a profile on disk
(`e2e/play-dos.spec.ts`).

## Consequences

- Three copies of a big game exist: the verified source ZIP, the bundle, and js-dos' cached copy of
  the bundle (measured `usage` 1.1 GB for Busytown). `removeGame` clears all three (the cache purge
  on rebuild does the middle two).
- A game that dirties hundreds of megabytes of its drive cannot be saved inside the deadline; it
  loses progress on Home. Busytown is that game today (its installer step writes files).
- CD-image games need a recipe that says so: `mounts: [{drive:'C',source,path:'c/Busytown'},
  {drive:'D',source,iso:'c/Busytown/CD/BUSYTOWN.CUE'}]`, `start: 'BUSYCD/BUSYCD.BAT'`. The generic
  recipe derived from Archive metadata (one mount, `emulator_start` as the start string) boots the
  item's launcher but leaves a black screen, because the launcher's own batch expects a mounted CD.
- The dosbox.conf we generate replaces any config inside the source ZIP — deliberate: the games
  must agree on `autolock`, `cycles` and the mount layout we control.

## Evidence

- Unit: `tests/unit/jsdos-builder.test.ts` (16 tests) — autoexec for `Busytown/IAFIX.BAT`, two
  mounts with `d:\runapp SETUP.exe`, the CD mount, verbatim deflate copy, data descriptors,
  traversal paths, case duplicates, zip64, progress, purge.
- `pnpm e2e e2e/play-dos.spec.ts` → 1 passed (13.0 s, exit 0): install → play → three spaces must
  move the sampled 8×8 grid by more than 12 (assertion) → Escape opens the menu instead of quitting
  the guest → Home → tile → Keep going → the grid must be within 9 of the post-space frame and more
  than 12 away from the fresh-game frame.
- `node spikes/jsdos/app-probe.mjs` (counter fixture): `[play] RUNNING`, background tints
  blue→green→red→magenta for counter 1→4, keep-going identical to the last frame.
- `node spikes/jsdos/busytown-install-dev.mjs` (dev origin): 371 MB install in 35–36 s,
  `install-state=done`, `library-approve-…=true`.
- `node spikes/jsdos/busytown-gate.mjs` (`BT_MODE=cdrom`): rebuild 1 s, bundle 371 424 824 bytes,
  autoexec `['echo off','mount c c/Busytown','imgmount d c/Busytown/CD/BUSYTOWN.CUE -t cdrom','c:',
  'cd BUSYCD','BUSYCD.BAT']`; `docs/screenshots/busytown-1993/*` — the animated Busytown map
  painted inside the app; the generic recipe's screenshot is black.
- Sources read: js-dos 8.5.4 source maps (`src/host/opfs.ts`, `src/host/bundle-storage.ts`,
  `src/player-api-load.ts`, `src/window/dos/dos-window.tsx`), `dist/emulators/*.js`
  (`_zip_to_fs`, `emsc_extract_bundle_to_fs`, `ws_init_runtime`),
  `github.com/db48x/emularity/blob/main/loader.js`, `github.com/101arrowz/fflate` (central-directory
  reading, `Unzipped`, CRC32), `vite-plugin-pwa` dev-mode registration, Archive.org
  `msdos_Richard_Scarrys_Busytown_1993` metadata and file listing.
