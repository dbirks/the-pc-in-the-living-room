# 0010. ScummVM "Keep going" continues a slot: what a Humongous game lets us do

Status: Accepted (the slot is recorded; auto-loading it is implemented and measured, and stays off for HE games)
Date: 2026-12-06
Supersedes: — (closes `0008-scummvm-integration.md` Known gap 2 as far as this build allows, and adds the C4 audio measurement for `putt-putt-moon`)

## Context

ADR 0008 proved the save round trip and wrote the honest caveat: *"Keep going restores
the save files; the game replays its opening and the child picks the slot with `L`."*
`docs/design.md` ("Get Ready": *Keep going* = continue where I was; principle 7,
"Remember where I was") does not accept that, so this ADR records what it takes to
continue a Humongous game without a key press, measured on the retail Putt-Putt Goes
to the Moon in the app.

Two things have to happen: something must **write** a save at the right moment, and the
engine must **load** it instead of the opening. Both were investigated in the pinned
build's source (`scummvm/scummvm` @ master, 2026-12-06) and on the real game.

### Reading the save file names is not enough — Humongous names them itself

```
measured in the engine's own FS:  puttmoon-puttmoon.sg0 36 B
                                  puttmoon-puttmoon.sg5 24,141 B
                                  puttmoon.s05          <- written by us, see below
                                  timestamps            (ScummVM's save manager)
```

* `ScummEngine::makeSavegameName(target, slot, temporary)`
  (`engines/scumm/saveload.cpp:980`) is `target + format(".%c%02d", temporary ? 'c' : 's', slot)`
  → `puttmoon.s05`. That is the name `Engine::loadGameState(slot)` opens, and it is what
  `ScummMetaEngine::listSaves` globs (`target + ".s##"`, `engines/scumm/metaengine.cpp:585`).
* The Humongous save panel does not use it. `SO_ROOM_SAVEGAME_BY_NAME`
  (`engines/scumm/he/script_v72he.cpp:800`) sets `_saveLoadSlot = 255` and
  `_saveLoadFileName`, and `ScummEngine_v60he::openSaveFileForWriting`
  (`engines/scumm/he/script_v60he.cpp:309`) maps that through `convertSavePath`, which
  prepends `_targetName + '-'` → `puttmoon-puttmoon.sg4` (ADR 0008's measurement).
  A numeric `-x`/`save_slot` therefore finds **nothing**: `requestLoad(4)` looks for
  `puttmoon.s04`, and `requestLoad(255)` needs the script-set `_saveLoadFileName`.

So the restore side has to hand the engine a file under the name *it* looks for. The
bytes are the same ScummVM serializer dump either way (`ScummEngine::saveState(out)` is
the one writer), so the host page copies the newest slot to `puttmoon.s05` while seeding
(`writeResumeAlias` in `public/scummvm-host.js`). The copy is never exported again, and
one slot is stored once per generation: a canonical file is dropped from
`export-saves` whenever the same slot also exists under the game's own name.

### The engine does load a slot at start-up — and HE games answer with their own error

`ScummEngine::setupScumm` (`engines/scumm/scumm.cpp:1736`):

```cpp
	// Load game from specified slot, if any
	if (ConfMan.hasKey("save_slot")) {
		requestLoad(ConfMan.getInt("save_slot"));
	}
```

and `ScummEngine::go()` (`engines/scumm/scumm.cpp:2792`) skips the boot script exactly
when that load worked:

```cpp
	if (_saveLoadFlag != 2 || !loadState(_saveLoadSlot, _saveTemporaryState)) {
		... runBootscript();
	} else { _loadFromLauncher = true; _saveLoadFlag = 0; }
```

`ConfMan::hasKey` deliberately skips the *defaults* domain
(`common/config-manager.cpp:441`), so `ConfMan.registerDefault("save_slot", -1)`
(`base/commandLine.cpp:360`) does not trigger it — the key has to be really set, by
`-x N` (transient domain) or by us in the target's ini domain.

Measured, in that order, on the retail game through the app:

1. `-x 5` appended after the positional target → `scummvm: Stray argument 'puttmoon'`,
   usage, exit (`base/commandLine.cpp` takes an optional short-option value from the
   *same* argv entry). The ini domain key is the reliable route for us; we generate the
   ini per launch anyway.
2. `save_slot=5` + the `puttmoon.s05` copy, and `save_slot=100` + the `puttmoon.c100`
   copy (100 is the slot `requestLoad` marks `_saveTemporaryState`, and `.c100` is the
   name that implies) → the ini really carried the key (read back through the engine's
   own `FS`), the engine *did* load the state — 25 s after *Keep going* there is no
   opening anywhere — but the game's own scripted panel first answers
   `Saveload Error. Disk Full? Press Enter to continue.`
   (`39-keep-going-he-saveload-error.png`), and only after a key press does the saved
   road appear (`40-after-that-error-and-enter.png`: Putt-Putt, the dog in the back
   window, the Fireworks Factory sign — 25 s is far too early for a fresh start, whose
   logo was shot 31). A green error box and a required key press are exactly what
   `docs/design.md` principle 4 ("nothing scary") and principle 5 ("safe to mash")
   forbid, so this is not a shippable child flow yet.

That is not an accident of our naming. `ScummEngine::canSaveGameStateCurrently` and
`canLoadGameStateCurrently` (`engines/scumm/saveload.cpp:102,188`) both refuse
`_game.heversion >= 62` with *"This game does not support saving/loading from the menu.
Use in-game interface"*, and the comment says why: *limited to original load and save
interface only, due to numerous glitches (see bug #3210)*. Putt-Putt Goes to the Moon is
HE v71: the state loads, and the game's save-panel script — which is the owner of its
own slots — reports the failure it was written to report when a load did not come
through it. So the mechanism is right and the *title* is the limit, and the flag stays
down.

### Nobody writes a save when the child presses Home

* ScummVM's autosave cannot help: `Engine::handleAutoSave`/`saveAutosaveIfEnabled`
  (`engines/engine.cpp:626,675`) only save when `canSaveAutosaveCurrently()` says yes
  (default: `canSaveGameStateCurrently()` → false for HE), **and** the call has to come
  from the engine: `grep -rn handleAutoSave engines/` finds the declaration and the
  definition and no caller — SCUMM is not among the engines that call
  `saveAutosaveIfEnabled()` (tucker, tot, tetraedge, sludge, sherlock, mohawk, mads …).
  So `autosave_period` in the ini is inert for this engine.
* Calling the engine ourselves was measured, not assumed. `Module` carries 39,026
  `_`-prefixed keys; `dlsym(0, …)` resolves main-module symbols — `pauseEngineIntern`
  → 1464 and `saveAutosaveIfEnabled` → 13320 — but returns 0 for every one we would
  need to make a save: `Engine::saveGameState`, `ScummEngine::saveGameState`,
  `ScummEngine::requestSave` (those live in the `libscumm.so` side module and are not in
  the global symbol table the loader hands out) and `Common::String`'s
  constructor/destructor/`operator=(const char*)`. Calling `saveAutosaveIfEnabled`
  through `getWasmTableEntry` for the running HE game wrote no file (`called: true` in
  one run, `idx: 0` — i.e. unresolvable — in another; no save appeared either way).
* What remains is driving the Humongous panel with synthetic clicks at fixed geometry,
  which ADR 0008 rejected and this session saw a reason to keep rejecting: the panel is
  a 3×3 grid of paper bags plus a name field, and a wrong click is a wrong save.

**Consequence for the child flow, stated plainly:** with this build, "Home saves
automatically" is true for js-dos snapshots and false for Humongous games. The child
saves once with the game's own panel (the panel is big, picture-led, and is what the
1993 game wants you to do), and everything after that is automatic: Home exports the
files, *Keep going* puts the child back at the newest slot… once the game lets us.
Today it puts the files back and plays the opening, as in ADR 0008.

## Options considered

1. **Record the newest slot in the generation, and pass it to the engine behind a flag**
   (chosen). The recording is unambiguously useful and testable today: it is what a
   fixed engine build, or a non-HE SCUMM title (whose saves *are* `<target>.sNN`), needs,
   and it turns "which spot do I continue" from a guess into a stored fact. The pass-on
   is measured to need one Enter press on an HE game — see the sequence above — so the
   flag is off rather than trading the intro for an error box.
2. `-x N` on the command line only — rejected as the sole mechanism: measured to be
   parsed as a stray argument in our argv order, and to need a canonical file name the
   HE panel never writes anyway.
3. `autosave_period` / `saveAutosaveIfEnabled` — rejected, measured and source-read
   (above): inert for SCUMM, and refused for HE even if it ran.
4. Synthetic clicks on the Humongous panel to save on Home — rejected (ADR 0008's reason
   stands, reinforced by seeing the panel).
5. Build our own ScummVM with a small exported `saveToAutosave()` C shim — the real fix
   for both halves, and out of this task's budget (ADR 0004's *Alternatives* already
   priced the toolchain). Kept as the follow-up that would let Home save and *Keep
   going* continue for real.

## Decision

* `src/runtime/scummvm.ts`
  * `ScummvmSaveFile` gained `size`/`mtime`; `ScummvmSaveArchive` gained `slot` and a
    per-file `mtime` — our own blob format, `saves.ts`'s `SaveRecord` untouched.
  * `scummvmSlotOf(name, target?)` parses a slot out of `<t>-<t>.sg4`, `<t>.s04` and
    `<t>.c10`; `newestScummvmSlot(files, target?)` picks the newest slot above
    `MIN_STATE_BYTES` (1 KiB — the panel's 36-byte `…sg0` stub is not a state, and
    picking it would fail the load and show the intro), ties broken by size then slot.
  * `save()` stores that slot in the generation; `start()` reads the slot back *before*
    the iframe exists and passes it to the host page as `resumeSlot=N`, which is what
    `AUTO_RESUME_ON_KEEP_GOING` gates. The flag is `false` with this section as its
    reason; flipping it is the whole enablement, because everything else is in place.
  * `exited` before the first painted frame now fails the boot instead of letting the
    child watch a loading bar for 210 s (measured: a rejected command line exits at once).
* `public/scummvm-host.js`
  * `export-saves` reports `size` and `mtime` per file.
  * `import-saves` + `resumeSlot=N` in the fragment → `save_slot` in the target's ini
    domain and the newest slot copied to the name `Engine::loadGameState` opens; the
    copy is excluded from the next export so generations stay one-file-per-slot.
  * mtime round-trips through the generation (IDBFS would otherwise stamp everything we
    seed with "now" and destroy the ordering that "newest slot" depends on).

## Consequences

* Easier: the resume decision is data, tested in `tests/unit/scummvm-slots.test.ts`, and
  a future build flips one constant. A non-HE SCUMM title (indy3, COMI …) can be
  continued today by the same code, and that is the cheap experiment to try next —
  those games *do* save as `<target>.sNN`.
* Harder, and accepted: for Humongous titles the child still sees the opening after
  *Keep going*, and still has to save by hand once. ADR 0008's Known gap 2 stays open
  with this ADR as its investigation.
* A child-facing failure mode got better: an engine that quits before painting now
  reaches the Trouble screen in seconds instead of after the boot timeout.

## Evidence

* Source read (2026-12-06, `master`): `engines/scumm/{scumm.cpp,saveload.cpp,input.cpp,metaengine.cpp,he/script_v60he.cpp,he/script_v72he.cpp}`,
  `engines/engine.{h,cpp}`, `base/{commandLine.cpp,main.cpp}`, `common/config-manager.cpp`;
  docs: `https://docs.scummvm.org/en/latest/advanced_topics/configuration_file.html`
  (`save_slot`, `autosave_period`), `https://github.com/scummvm/scummvm/blob/master/engines/scumm/saveload.cpp`.
* Commands: `pnpm exec vitest run tests/unit/scummvm-slots.test.ts tests/unit/scummvm-builder.test.ts`
  → `Test Files 2 passed (2) / Tests 33 passed (33)`;
  `pnpm exec eslint src/runtime/scummvm.ts public/scummvm-host.js tests/unit/scummvm-slots.test.ts e2e/play-scummvm.spec.ts` → clean;
  `pnpm exec vite build` → exit 0; `node server/serve.mjs --port 9417 --dir dist` +
  `node tmp/autoresume-probe.mjs --mode=…` (throwaway driver) against a persistent
  profile on disk.
* Measured on the retail game (`31`…`41` in `docs/screenshots/putt-putt-moon/`):
  played ~90 s to the Fireworks Factory road (32), `S` opened the panel (33), a click
  filled slot 1 with a thumbnail (34), the disc committed it and the engine's save
  directory grew `puttmoon-puttmoon.sg5` 24,141 B (35), Home → one generation with
  `slot: 5`, *Keep going* after a full browser restart → the panel's files came back,
  the host wrote the canonical copy next to them (`puttmoon.s05`, later
  `puttmoon.c100`) and the engine's answer was the box in 39, then the opening (40).
  Home returned to the shelf (41). Auto-resume is therefore implemented, measured, and
  gated off (`AUTO_RESUME_ON_KEEP_GOING = false` in `src/runtime/scummvm.ts`).
* Audio (C4), inside the app's iframe with the tap from `spikes/scummvm/prelude.js`
  installed via `context.addInitScript` (so it exists before the engine connects
  anything; a tap installed after boot sees zero connections — measured): 1 tap on the
  mixer's master output, **peak 0.14669 / rms 0.064864** over 20 samples during the
  opening cutscene with dialogue, and **peak 0.09928 / rms 0.036304** over 20 samples on
  a second boot. For scale, ADR 0004's control sine read 0.32–0.72 at the same tap.
* App checks: `PLAYWRIGHT_BASE_URL=http://127.0.0.1:9417 pnpm exec playwright test
  e2e/play-scummvm.spec.ts --retries=0` → `1 passed (1.6m)`, exit 0, with the annotation
  `the demo writes no save file, so there is no slot for keep-going to continue
  (docs/adr/0004)`; `pnpm typecheck` → exit 0; `pnpm exec vite build` → exit 0.

* Offline: the worker's warm cache (`ENGINE_WARM` in `src/sw.ts`) answered
  `/vendor/scummvm/data/plugins/libscumm.so` → `200 16040735`,
  `/vendor/scummvm/data/fonts-imgui.dat` → `200 4000965`,
  `/vendor/scummvm/scummvm.wasm` → `200 34097685` from cache. The Workbox precache
  itself still holds 27 entries and no engine file (ADR 0013, another worker, owns that
  split; ADR 0008's Known gap 3 is closed by the warm cache, not by `globPatterns`).
