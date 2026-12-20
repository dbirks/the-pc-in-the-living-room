# 0030. The Windows 3.1 wasm trap: measured rate, what it is not, and the one cheap mitigation

Status: Accepted for the mitigation (measured 2026-12-10; both proposals implemented 2026-12-11 — see
"Implemented". The trap itself is not fixed: the vendored emulator is unchanged and a boot still traps;
the one-relaunch budget is amended by 0038: an early trap now gets up to two)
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

## Implemented (2026-12-10/11, the win31-relaunch slice)

Both proposals in "Decision" are shipped. Nothing in `src/catalog/recipes.ts` changed; the emulator was not
bumped; the trap itself is still there. What changed is what the child wears, and what a damaged pack costs.

**1. An early trap restarts the game once, by itself** (`src/runtime/jsdos.ts`, `src/child/PlayScreen.tsx`).

* `onWorkerError` now raises `new EmulatorCrashError(text, { msSinceStart, guestTookInput, paintedBefore })`
  instead of a bare `Error`: same words for the parent's log, plus the three facts the decision needs.
  `EARLY_CRASH_MS = 60_000`, and the class computes `earlyRelaunch = msSinceStart < EARLY_CRASH_MS &&
  !guestTookInput`, so the gate lives with the measurement and the screen matches on one marker pair
  (`emulatorCrashed` + `earlyRelaunch`) exactly as it already matches on `pictureNeverReachedScreen` —
  `src/runtime/jsdos.ts` stays lazily loaded (docs/ARCHITECTURE.md "Runtime interface").
* `guestTookInput` is the cheap input flag this file did not have: two capture listeners installed with the
  session, `keydown` on `window` (where js-dos 8.5.4 hangs its key wire) and `pointerdown` on the game surface
  (where our forwarder and js-dos' mouse plugin pick pointers up), trusted events only — so the audio wake's
  synthetic `pointerdown` does not count and a tap on the round Home button is not "the child steering the
  guest". Detached with the session, one boolean in between.
* **"Nothing painted yet" is not the gate, and could not be.** A clean boot shows the guest 6.0 – 6.7 s after
  the tap (measured with a harness that counts only a picture the child can actually see — the loading cover
  carries the game's own cover art and its pixels are as bright as a booted guest; an early version of this
  harness was fooled by that, which is why the first batches' "paint" numbers read ~3.5 s), and every trap here
  landed 7.9 – 12.1 s after the tap, i.e. *after* the canvas lit. Gating on "not one frame painted" would have
  vetoed 7 of 7 relaunches. What does guarantee there is nothing of the child's to lose is their own input and
  the app's own save: no trusted key or pointer event had reached the guest (`guestTookInput`, watched at the
  two wires a child's input actually uses — `keydown` on `window`, where js-dos 8.5.4 hangs its key handler, and
  `pointerdown` on the game surface, where our forwarder and js-dos' mouse plugin pick pointers up; the audio
  wake's synthetic `pointerdown` is untrusted and does not count), and the session had never been asked to
  `save()` (`savedThisSessionRef` — today the only app save point is the round Home button, so this half is a
  restatement of the rule rather than a second net, and it is written down so a future auto-save cannot quietly
  break the promise).

* PlayScreen's relaunch path takes `PictureNeverReachedScreenError` **or** an early `EmulatorCrashError` on
  the same single budget per tap (one `wedgedRelaunchRef`, not two): both say "the app will start that again,
  once", and two budgets let a title that wedges and then traps make a child watch three boots with no game
  in any of them. The log row names which one it was: `warn` `Play: the emulator crashed while starting, so
  the app started it again`, detail carrying the emulator's own words, the milliseconds and the two conditions.
  A second crash of the same tap → Trouble, unchanged (`Play: The game stopped working`).

**2. The packed bundle is read back and CRC'd at install** (`src/runtime/jsdos-builder.ts`).

* `checkPackedBundle(file)` walks the written `game.jsdos` member by member through the same
  `readZipIndex` + `zipEntryChunks` the builder copied with, streaming (one `COPY_CHUNK` at a time), and
  returns `{ members, bytes, bad }`, where `bad` names each member whose bytes disagree with its header —
  a CRC that does not match, a length that does not, a stream that will not stop where the header says, an
  unexpected method. `build()` calls it after writing and before reporting `ready`; a non-empty `bad` throws
  `JsdosBuildError: the packed game came out damaged (N of M members; first: <name>) — repair rebuilds it
  from the game's files`, which lands as the install's error row and the parent's *Try again* re-packs it.
* Cost, measured on the biggest thing we ship: **4 s** for a 191 MB / 2,130-member `msb-human-body` bundle
  (2,059 file members, all clean) with a page-side CRC32 + `DecompressionStream('deflate-raw')` walk
  (`~/.cache/rl-work/win31-relaunch/run/crc/check.json`); the app's own fflate walk runs inside the same
  install that took 297 s end to end, the 197 MB download included. The install's progress label for the walk
  is "checking the packed game" (`0.98`), so a parent watching the bar sees the pause for what it is.

**Did the ADR's damaged member come out of the builder? Not on this evidence, and the check is the fix anyway.**

* The fresh install of `msb-human-body` through the app passed the check (0 bad of 2,130 members), and the
  js-dos cache copy the worker actually opens (`jsdos/caches/bundles/_opfs_games_msb-human-body_bundle_game.jsdos`,
  200,642,137 B) matched the written file member for member after 171 boots of play — also 0 bad. So neither
  the write nor the served copy corrupted anything in this profile, and the packing of this donor is
  reproducible-clean today.
* The donor itself (`emularity_win31/win31_nonshell.zip`, re-fetched, sha1 `28a5a7af…` as the recipe says):
  83 file members, every one CRC-clean under a *strict* inflate, **no member with general-purpose bit 3 set**,
  and for every deflated member the recorded `csize` is exactly what its stream occupies. That kills the
  mechanism this round liked — "a streamed source member whose recorded compressed size counts its data
  descriptor, so the verbatim copy swallows the following bytes" — for this archive: the builder's
  `localDataOffset` + `compressedSize` range is right, so the transplant of a *clean* donor cannot come out
  wrong by arithmetic.
* What is left is a wrong-byte-range that only appears once and then sticks: ADR 0030 saw the same member go
  bad twice in one profile, the second time after normal play. Consistent suspects, in the order the evidence
  now ranks them: (a) an interrupted or partially applied **streamed write** of the bundle — nothing has ever
  read that write back until this slice; (b) the worker's **cached copy** of the bundle, which is the bytes
  `_zip_to_fs` really reads and which this slice verified only once, at the end; (c) the ADR's own in-place
  `.jsdos/dosbox.conf` patcher, which writes into a packed bundle with `createWritable({keepExistingData:true})`
  + `seek` and, if the written body is a different length than the member's, shifts every later member and
  rewrites a neighbour's payload — that tool is what poisoned the batches in "Blocked", and it is the one
  component here that is *designed* to write a wrong length into a packed member. So: no fix shipped for the
  cause, a check shipped for the damage, and the child's route now refuses to install a game it cannot vouch for.

**Rates, on this box, the shipped app, `msb-human-body`, ten batches of one install and one profile.**
Every launch is the child's route — tile ▸ *Start over* ▸ watch ▸ Home — and every number is read from the
app's own `db.logs` rows plus what is on the screen; `--use-gl=swiftshader`, ~6.5 s tap-to-picture on a clean
boot, batches of 8–30 launches (`~/.cache/rl-work/win31-relaunch/run/*/runs.jsonl`, scratch):

| | |
| --- | --- |
| taps | 164 recorded (one more launch, with a trap and both its screenshots, lost its record line to a harness bug and is not counted) |
| traps (`js-dos: the emulator crashed`) | **7**, all `Uncaught RuntimeError: null function` or `unreachable`, 7.9 – 12.1 s after the tap (median 8.5 s) — the same timing profile ADR 0030 measured |
| relaunches (`Play: the emulator crashed while starting…`) | **7**, exactly one per trap, never a second for a tap |
| boots (taps + relaunches) | 171 → **4.1 % per boot**, Wilson 95 % CI 2.0 – 8.3 % |
| relaunched sessions that reached the guest again | **7 of 7** — each ended its launch on a running game with the Home button on it, no Trouble. The trap's own log row and the relaunch's are 0.1 s apart, and the one relaunch timed with the corrected picture detector was back on screen 23.3 s after the tap (≈15 s after the trap); the other repaint figures in `runs.jsonl` were written by the harness before that fix and are cover-art timings, so they are not quoted |
| Trouble screens the child saw | **0** |

Two things to read carefully in that table. The rate is below this ADR's own 5/26 = 19.2 %, and its CI
(2.0 – 8.3 %) only touches the bottom of that one (8.5 – 37.9 %) — with 171 boots the two measurements are
consistent with a true rate somewhere around 5 – 15 % on a quiet-ish box, not with a claim of "1 in 5"; the
harness here is lighter than the trap rig (no worker-message probe), and the two runs are 24 h apart on a box
with other things on it. Do not quote either number for the other Win 3.1 titles. And the Trouble column is
the point of the slice: with the relaunch in place, not one of the 164 taps ended on the card that needs a
grown-up, where 19 % would have predicted about 4 % (≈6 screens) and 4 % about 0.2 % (≈0). A child who is
unlucky twice in one tap still gets Trouble, and that path is unit-tested rather than waited for.

Screenshots, both read before committing, in `docs/screenshots/msb-human-body/`:
`r-30-relaunch-in-progress.png` (launch 9 of batch `b20c`, a real trap — the loading cover is back over the
stage, its bar moving, the warn row already in the parent's log), `r-30-game-after-relaunch.png` (the same
tap's guest: the DOSBox-X banner, the picture the relaunched session painted, no Trouble anywhere on it), and
`r-30-relaunch-reached-the-title-injected.png` (the same machinery driven by a dispatched
`rl-emulator-worker-error` carrying the emulator's usual words — the crash text and its timing injected, the
gate, the relaunch, the second boot and the log rows all the shipped app — taken because the harness needed
the screen at a specific moment of a 4 % event; it shows Program Manager and the *Microsoft Kids Setup* title
card, which is where a relaunched session arrives).

**Tests.** `tests/unit/play-crash-relaunch.test.tsx` (7): relaunch once on an early crash, one `warn` row and
no `error` row; a second crash of the same tap → Trouble and never a third boot; no relaunch after the child's
input or after 60 s; an unmarked error is not relaunchable; the wedge path and the crash path share the budget;
the relaunched session is the one Home asks to save. `tests/unit/jsdos-crash.test.ts` (+3): the marked error
carries the emulator's words, the gate is true only for `< 60 s` with no input, and `earlyEmulatorCrash` reads
the marker pair and nothing else. `tests/unit/jsdos-builder.test.ts` (+4): a freshly built bundle checks clean;
a stored member with one flipped byte fails the install and the row names `ARIALBI.TTF` and the CRC; a deflated
member whose stream disagrees with its header is named and fails the install; the count and the repair sentence
are in the row. `pnpm typecheck`, `pnpm lint`, `pnpm test` (661 tests) green.

**Follow-ups worth their own slice.** (i) Re-check a packed bundle *after* install — Diagnostics reading
`checkPackedBundle` for each installed game, and the same check over js-dos' cached copy, which is the file the
child's emulator opens; (ii) a parent-visible row for a game that was ready and is now damaged (today only the
install can fail loudly); (iii) if anyone repeats ADR 0030's config sweep, repack through the app's builder
with the recipe edited, and never patch a member inside a packed bundle.

### Implemented: evidence

```
pnpm typecheck && pnpm lint && pnpm test        # tsc clean · eslint clean · 44 files, 661 tests passed
                                                # (11 of them new: 7 + 3 + 4 across the three files named above)
pnpm exec vite build --outDir ~/.cache/rl-work/win31-relaunch/dist     # 77 MB dist, vendor copied
node server/serve.mjs --port 8828 --dir ~/.cache/rl-work/win31-relaunch/dist
pnpm exec playwright test -c ~/.cache/rl-work/win31-relaunch/harness/pw.config.ts \
   env MODE=install → then MODE=launch N=8..30, ten batches          # run/{install.log,launch*.log,b*/runs.jsonl}
```

* install through the app: 297 s end to end (197 MB download + pack + the new read-back check), one
  `Installed Magic School Bus: Human Body` info row, **no** row naming a damaged pack
  (`run/install-logs.json`).
* `run/crc/check.json` — the same arithmetic the shipped check does, run page-side over the installed file:
  `members 2130`, `checked 2059`, `bad 0`, `ms 4000ish`; the worker's cached copy
  `jsdos/caches/bundles/_opfs_games_msb-human-body_bundle_game.jsdos` (200,642,137 B) walked identically.
* `donor/probe.json` — the donor `win31_nonshell.zip` (sha1 `28a5a7af…`, as the recipe says) checked in Node
  with strict inflate + CRC and a block walker: `{ members: 83, withDataDescriptor: [], csizeOvershoot: [],
  bad: [] }`.
* traps, all seven: `runs.jsonl` records with `crashes: 1`, `relaunches: 1`, `workerErrors:
  ["Uncaught RuntimeError: null function"|"unreachable"]`, `tCrashMs` 7877 – 12146, outcome
  `played-after-relaunch`; zero records with `troubleSeen`.
* URLs relied on: none new — the shipped js-dos 8.5.4 vendor tree was read in place
  (`src/runtime/jsdos.ts`'s key-wire comment for where the guest's keyboard hangs, and
  `readZipIndex`/`zipEntryChunks`/`localDataOffset` in `src/runtime/jsdos-builder.ts` for the zip reading the
  check reuses).
