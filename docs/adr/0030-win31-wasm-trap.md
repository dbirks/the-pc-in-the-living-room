# 0030. The Windows 3.1 wasm trap: measured rate, what it is not, and the one cheap mitigation

Status: Proposed (measured; no recipe change shipped, and one open question for the next round)
Date: 2026-12-10
Refines: `0028` (which recovers a wedged black session but not a trapped one), documents the crash `0023`/`0025` only mentioned in passing

## Context

A child on a real TV (Chrome 149, Linux x86-64, 2026-12-10) got the Trouble card twice in a row on Magic School
Bus: Human Body; the parent's diagnostics read `js-dos: the emulator crashed` / `Uncaught RuntimeError:
unreachable`. `docs/completion-report.md` has carried "about 1 boot in 5" since 2026-12-08 without a count
behind it. This ADR puts a count behind it, says where in the boot it happens, rules two theories in and two
out, and records a **second, unrelated failure class** that also ends on Trouble and was almost certainly
mis-read as the first one.

Method (all through the app, never around it — the child's route is the thing being measured): production
build (`pnpm exec vite build --outDir ~/.cache/rl-work/win31-trap/dist`), served by `node server/serve.mjs
--port 8822 --dir …`, persistent headless Chromium profile on disk, game installed from Add games ▸
Shortlist and approved, then tap tile → *Start over* → watch. One harness, several batches:
`~/.cache/rl-work/win31-trap/harness/trap.spec.ts` (Playwright, scratch — not committed, it patches files in
the profile). Per launch it records: outcome, ms from the tap to the first lit frame, ms to the worker's
error, the error text and stack as the worker thread saw it, the emulator worker's whole message stream, the
app's own log rows, js-dos' persistence archive, `MemAvailable` from `/proc/meminfo`, and a screenshot. The
worker probe wraps `window.Worker` in an init script (before `watchWorkerErrors` wraps it again) so it sees
`error.stack` and every transport message name, which the app's own listener does not keep.

Recipe under test: `msb-human-body` as shipped — `runtime: jsdos`, `build.backend: 'dosboxX'`, `memsize: 16`,
`cycles` unset (`auto`), `mouseEmulation: 'integration'`, `pointerForward: 'absolute'`. js-dos 8.5.4 vendored
in `public/vendor/js-dos` (emulators 8.5.3 per its release notes); `wdosbox-x.wasm` is 8,045,941 B with a
memory section of 1024 pages minimum (64 MiB) and 32768 pages maximum (2 GiB) — read off the binary, not from
the build flags.

## Measurements

### 1. The rate, on a quiet-ish box, N = 26 launches of one title

Three batches of the same install (a 2-launch smoke batch, then 12 + 12; the second 12 with js-dos' caches
and persistence wiped first and a 2 s filmstrip of the stage):

| batch | N | traps | note |
| --- | --- | --- | --- |
| smoke | 2 | 1 | |
| `base12` | 12 | 3 | two of them consecutive (#7, #8) |
| `base-clean` | 12 | 1 | caches + `.changes` deleted before the batch |
| **pooled** | **26** | **5** | **19.2 %, 95 % CI 8.5 % – 37.9 % (Wilson)** |

5/26 is the parent's "1 in 5" and it is compatible with two-in-a-row (base12 did exactly that; the chance of
at least one adjacent pair in 12 independent 19 % trials is about 1 in 6).

Every trap looks the same:

* **9.5 – 10.5 s after the tile tap**, i.e. **4.8 – 5.9 s after the canvas first lit** (median paint 5.2 s).
  The lit frame at ~5 s is the DOS banner and the mount lines; the worker's `ws-stdout` at the moment of the
  trap is still `Drive C is mounted…`, `MSCDEX: Mounted subdirectory: limited support.`, `Drive D is mounted
  as CDRom d/`, `Drive R is mounted as RAM drive` — so the trap lands **as `WIN.COM` takes over**, before
  Windows paints anything. The screenshot at the trap is a black stage under the Home button, never Program
  Manager, never the game's own picture.
* The error text is one of two: 4× `Uncaught RuntimeError: null function`, 1× `Uncaught RuntimeError:
  unreachable`. Same class — `RuntimeError: unreachable` is the wasm trap instruction, `null function` is a
  call through an indirect-call table slot that is empty. The app's log carries them verbatim (parent sees
  `js-dos: the emulator crashed` + `Play: The game stopped working` with the emulator's own words).
* `error.stack` is empty on every one (the trap escapes from inside the wasm with no JS frames), so the trap
  address is all anyone gets from the page.
* js-dos reports `ws-asyncify-stats` — the shipped `wdosbox-x.wasm` is an **ASYNCIFY** build, and messages of
  that name are counted (294 in one 12-launch batch).

### 2. Two theories are out, on this data

* **Not host memory pressure.** Median `MemAvailable` at a trapping launch 5,046 MB vs 4,953 MB at a
  playing one, and the two lowest-free batches in the whole run (4,056 MB and 4,126 MB) both *played*. The
  completion report's "more often under memory pressure" is not supported here; with a 2 GiB ceiling on the
  wasm's own memory and a 200 MB bundle, a grow failure would also have produced Emscripten's
  `Aborted(...)`/`OOM` text rather than a bare `unreachable`.
* **Not the recipe's memory or speed settings.** `[dosbox] memsize=16` and `cycles=auto` are what the recipe
  ships; the config sweep that would have tested `memsize=32`, `core=normal` and a fixed `cycles` **did not
  produce usable numbers** — every batch so patched died in the *other* class below before its first launch.
  See "Blocked". So the honest sentence is: no config change is *shown* to cut the rate, and none is shipped.

### 3. The literature points at asyncify, not at us

* `RuntimeError: unreachable` inside this exact emulator family is a known js-dos/emscripten bug class: the
  js-dos author's own [emscripten#18067](https://github.com/emscripten-core/emscripten/issues/18067) is
  "Asyncify problems after update to 3.1.24" with `Uncaught RuntimeError: unreachable at Normal_Loop()` —
  `Normal_Loop` is the DOSBox main loop.
* js-dos [releases](https://github.com/caiiiycuk/js-dos/releases): v8.5.1 "Fixed the browser DOSBox-X
  debugger crashing with `RuntimeError: unreachable` on MCP `RUN`/`VRT` by adding `DEBUG_Loop` to the
  **asyncify list**" — the same trap, one specific entry function at a time.
* [js-dos#221](https://github.com/caiiiycuk/js-dos/issues/221) is the `null function` twin ("null function or
  function signature mismatch"), and [js-dos#310](https://github.com/caiiiycuk/js-dos/issues/310) is the
  freeze-without-trap sibling.
* Nothing in the js-dos or DOSBox-X issue trackers, nor in the emulators 8.5.x changelogs
  ([js-dos.com/releases.html](https://js-dos.com/releases.html),
  [CHANGELOG.md](https://cdn.jsdelivr.net/npm/js-dos@8.5.4/CHANGELOG.md)), describes a trap at *Windows 3.1
  startup* specifically. A trap on an empty table slot ~5 s into a boot that the *native* build survives, with
  no JS frames, in an ASYNCIFY build, is an emulator-build defect. We cannot fix it from a recipe; we can only
  not make the child wear it.

### 4. The other class: `zip_to_fs: CRC error` (deterministic, and easy to mistake for the trap)

This install did not boot at all for its first 12 launches — same child-visible Trouble card, completely
different internals, and it is worth its own row in the parent's log because the app does not name it:

```
[console]  zip_to_fs: CRC error
[pageerror] ExitStatus           ← js-dos' worker exits; no RuntimeError anywhere in the text
every launch, ~3–7 s after the tap, forever
```

Cause, measured: exactly one member of the packed `.jsdos` had data that disagreed with its own CRC —
`c/WINDOWS/SYSTEM/ARIALBI.TTF`, method 8, `csize` 47,140, `usize` 71,880, central-directory CRC `85b3d157`
(both headers agree) but the bytes in the bundle inflate to 71,886 bytes with CRC `e18c216f`. The *source*
archive in `games/<id>/src/win31_nonshell.zip` is fine: every one of its 83 members checks out, so the
builder's verbatim transplant (`src/runtime/jsdos-builder.ts`, `zipChunks` → `entry.copy`) put wrong bytes
under a right header. js-dos' extractor (`_zip_to_fs` in `wdosbox-x.js`) treats one bad member as fatal for
the whole bundle, so the title is dead until somebody packs it again. A whole-archive check of all 2,059 file
members with a page-side CRC32 + `DecompressionStream('deflate-raw')` found exactly this one bad member, and
after the bytes were replaced from the source it found none.

Two things follow, and neither is a config knob:

1. **The app never re-verifies what it packed.** It verifies each *source* by sha1 at download and then trusts
   the bundle forever. One wrong member = a permanently broken game that the parent cannot see from any screen.
2. A second corruption of the same member was observed later, in the same profile, after normal play, which is
   why this ADR does not claim "install-time only" — it claims "the packed bundle's integrity is unmonitored".
   Reproducing that reliably is the next round's job.

## Options considered

| Option | Evidence | Verdict |
| --- | --- | --- |
| Lower/raise `memsize` (16 → 8 / 32), fix `cycles`, force `core=normal` | not measured this round — the batches died in class 4 first; host memory shows no correlation at all in the 26 launches that were measured | **Not shipped.** No evidence; a recipe change without numbers is the thing the runbook forbids. |
| Update the vendored js-dos / emulators build (8.5.4 / 8.5.3 today) | the asyncify-trap fixes in the changelog are per-entry and none mentions Win 3.1 boot; a bump also drags the mouse/persistence behaviour ADR 0014/0020 measured | **Deferred**, worth a spike of its own: it is the only lever that could remove the trap rather than cover it. |
| One automatic relaunch when the trap lands early (first ~60 s) | traps cluster at 10 s and are independent; at 10 s the guest has painted nothing and js-dos' persistence archive is untouched (20,800 B before the trap, 20,800 B after) | **Proposed** — see the decision. Cheapest thing the data supports. |
| Verify the packed bundle (CRC of every member) at install, and again in Diagnostics | class 4 is invisible until a child taps Play; the check costs one streaming pass at install time and is exactly what the installer already does to the sources | **Proposed** for the next slice; out of this task's file boundaries. |
| Re-pack `msb-human-body` from a different donor (ADR 0024's route) | the source archive is verifiably clean, so a different donor treats a symptom of our own packing, not the media | **No.** |

## Decision

Nothing in `src/catalog/recipes.ts` or `src/runtime/jsdos-builder.ts` changes on this evidence. What the
measurements do support, and what the next slice should build, is the pair under "Proposed" above; the shape
of the first one:

* Reuse ADR 0028's wake machinery, which already owns "this session has no picture, try once". The trap is
  the same child-visible situation (black stage, no way out but Home) arriving by a different route — the
  worker's `error` event instead of a draw counter stuck at zero — and it should get the same **one**
  app-owned relaunch, then Trouble.
* Gate it on *early* (`< 60 s` from the tap) and on *nothing painted yet*. Both halves are measured here: at
  10 s no title has drawn a frame, and a Win 3.1 title's state lives on `C:` inside js-dos' changes archive,
  which the trap does not shrink, zero, or replace — a relaunch resumes from the last real save, not from
  nothing. With a 19 % per-launch rate, one retry takes the child-visible failure rate to about 4 %.
* A trap *after* the title has painted must stay as it is (Trouble, and Keep going), because by then the
  guest may have written something the child cares about.

## Consequences

* "1 boot in 5" is now 5/26 with a CI, a timing profile, and the error texts, on one title. The other Win 3.1
  titles share the code path but were not counted this round (see Blocked) — do not quote 19 % for them.
* The parent's Trouble card is now known to sit on top of two different failures. A third row in Diagnostics
  naming `zip_to_fs: CRC error` ("the game files are damaged — reinstall") would have saved this round's
  first two hours.
* If a future bump of the vendored emulators changes the trap rate, re-run this harness; it prints the rate
  and the timing histogram it in one batch of 12 (≈7 min).

## Blocked / next

* **The config sweep did not happen.** Three batches (`core=normal`, plus the two that inherited its broken
  bundle) recorded 24/24 and 2/2 launches in class 4 instead of booting, because patching `.jsdos/dosbox.conf`
  inside a packed bundle from the page is not reliable with the tools at hand: the member's bytes are written
  and read back correctly, but the 4-byte CRC rewrite in the central directory does not land (`getFile()`
  still reports the pre-patch CRC there), and the same member that had gone bad once went bad again. That is a
  *harness* limitation, not a finding about the app, and it is why no `memsize`/`cycles`/`core` claim appears
  above. Whoever repeats it should repack the bundle through the app's own builder with the recipe edited,
  not patch it in place.
* `msb-solar-system` (6 launches) was not measured: the media is on disk (`~/retro-media/msb-solar-system`,
  384 MB) but installing it needed a second ~800 MB of profile and the box never got above 5.3 GB free with
  five workers on it. Budget ran out first.
* The correlation between a trap and the guest's *accumulated* `C:` changes (each played session grows that
  archive) was not tested; `changes` is recorded per launch now, so a later run can.

## Evidence

Commands and artefacts, all on this box (15 GB RAM, /home 4.6→5.6 GB free during the run), headless Chromium
1255 build from Playwright 1.65.2, `--use-gl=swiftshader`:

```
pnpm exec vite build --outDir ~/.cache/rl-work/win31-trap/dist     # 77 MB dist, vendor copied
node server/serve.mjs --port 8822 --dir ~/.cache/rl-work/win31-trap/dist
pnpm exec playwright test -c ~/.cache/rl-work/win31-trap/harness/pw.config.ts -g "mode launch"
   # batches: run/base12 (12, 3 traps), run/base-clean (12, 1 trap), run/sanity2 (2, 1 trap)
   # poisoned:  run/v2-core-normal (24, 24× class 4), run/probe-core (2, 2× class 4)
```

* per-launch records: `~/.cache/rl-work/win31-trap/run/*/runs.jsonl`; worker message stream per launch in
  `run/*/probe/NN.json`; screenshots `run/*/shots/NN-trap.png` (black stage, Home button only); boot
  filmstrip `run/base-clean/film/` (one stage crop every 2 s — the trap frame is black).
* `run/*/crccheck.json` — whole-archive member check: `membersChecked 2059`, `badCount 1` naming
  `c/WINDOWS/SYSTEM/ARIALBI.TTF`, `cdCrc 85b3d157`, `mine e18c216f`; the same check on
  `games/msb-human-body/src/win31_nonshell.zip`: `membersChecked 83`, `badCount 0`; after replacing the
  member's bytes from the source: `badCount 0` (and the very next launch painted Windows 3.1 — the wizard
  reached, matching ADR 0020's screenshot).
* wasm memory section of the shipped `wdosbox-x.wasm`: `min 1024 pages (64 MiB) max 32768 pages (2 GiB)`.
* js-dos' worker message vocabulary, counted over one 12-launch batch: `ws-sync-sleep` 1,136,146 ·
  `ws-extract-progress` 26,396 · `ws-update-lines` 909 · `ws-asyncify-stats` 294 · `ws-stdout` 126 ·
  `ws-err` 66 · `ws-ready` 12 (the asyncify stats and the stdout lines are the emulator worker's own words;
  the app does not keep either).
* URLs relied on: <https://github.com/emscripten-core/emscripten/issues/18067>,
  <https://github.com/caiiiycuk/js-dos/releases>, <https://github.com/caiiiycuk/js-dos/issues/221>,
  <https://github.com/caiiiycuk/js-dos/issues/310>, <https://js-dos.com/releases.html>,
  <https://cdn.jsdelivr.net/npm/js-dos@8.5.4/CHANGELOG.md>,
  `node_modules/js-dos/dist/emulators/types/emulators.d.ts` (no `updateConfig` in this version's
  `CommandInterface`, which is why a config change means a new bundle), and the vendored
  `public/vendor/js-dos/emulators/wdosbox-x.js` (`_zip_to_fs` → `Unable to extract bundle archive`).
