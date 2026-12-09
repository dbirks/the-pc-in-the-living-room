# 0029. A game that quits by itself ends the session and shows the done card

Status: Accepted
Date: 2026-12-09

## Context

Measured on the production build 2026-12-09 (`docs/screenshots/walk/final/23-kids-after-mashing-1366.png`):
a child mashing keys in **Word Rescue** hits the game's own quit, the shareware *"Thanks for playing"*
screen scrolls past, and what is left on their screen is a bare `C:\>` — further mashing types
`werty` and answers `Illegal command: werty.` Nothing in the app reacts. The same class of bug on
**MSB Human Body** (Win 3.1) leaves a black stage instead of a prompt
(`docs/screenshots/msb-human-body/r-16-after-in-game-quit.png`). Both are the *game* ending, which is
a normal, expected thing for a game to do; the app was only ever written for the two endings it
controlled itself — the round Home button, and a session that failed.

`docs/design.md`: friendly recovery, one obvious action, always a way Home. The card for "the game is
over" already exists — `src/child/DoneOverlay.tsx`, the same two big buttons the Home flow opens.
What was missing was the app *knowing* the game ended.

Constraints taken from the task: the end must be a real emulator signal (watching the picture for a
`C:\>` prompt was ruled out before it was tried), the end step must come after the **last** command of
a recipe that runs Setup first or chains `if exist` lines, and a Win 3.1 title that returns to
Program Manager is not this case — only the one where `win.com` itself exits.

## Options considered

**Where to make the end happen.** DOSBox ends when its shell runs `exit`: DOSBox's own
`SHELL_CMD_EXIT_HELP` is "Exit from the shell", DOSBox-X's command-line help documents `-exit` as
*"Exit after executing AUTOEXEC.BAT"*, and the Archive.org `IAFIX.BAT` hints this repo already parses
ship exactly that idiom — `@call BUSYCD.BAT` then `exit` (`src/runtime/jsdos-builder.ts`, the
`ArchiveLayout` comment). The vendored wasm agrees: `strings` on
`public/vendor/js-dos/emulators/wdosbox{,-x}.wasm` carries both strings, and both backends' glue
(`wdosbox-x.js`) defines `emsc_ws_exit_runtime(){Module.exit=function(){Module.sendMessage("ws-exit")}}`
— the shell's `exit` leaves the emulator through that import and the worker posts `ws-exit`.
The alternative — js-dos' `-exit` CLI flag or a `[dosbox] exit_on_end=` conf key — is not reachable:
js-dos builds the emulator's own command line, and neither key exists in the vendored binaries.

**Which signal to listen to.** The documented handle is
`CommandInterface.events().onExit` (`node_modules/js-dos/dist/emulators/types/emulators.d.ts`:
`onExit: (consumer: () => void) => void`), and `src/runtime/jsdos.ts` already had a consumer for the
"exited before the first picture" case. Reading the shipped source
(`node_modules/js-dos/dist/emulators/emulators.js.map` → `src/protocol/protocol.ts`) says it is not
the whole story:

```ts
public exit(): Promise<void> {
    …
    this.exitPromise = new Promise<void>((resolve) => this.exitResolve = resolve);
    this.exitPromise.then(() => { this.events().fireExit(); });   // ← the only fireExit call site
    this.sendClientMessage("wc-exit");
}
private onExit() {                       // ← what `case "ws-exit"` runs
    if (!this.exited) {
        this.exited = true; …
        if (this.exitResolve) { this.exitResolve(); … }   // only resolves a host-initiated exit
    }
}
```

`fireExit()` — the function that walks `onExitConsumers` — is wired to the promise of a **host-side**
`exit()` and to nothing else. A guest that ends the session itself never calls it, so
`events().onExit` is silent about the one ending this task is about. (It fires on our own `stop()`,
which is why the old consumer had to guard on `halted`.) Measured, not inferred: every done card this
session produced logged `js-dos: the game ended itself | ws-exit on the emulator worker`, and never
`events().onExit`.

So the real signal is the transport message the worker posts before js-dos terminates it. That is
observable from the wrapper `watchWorkerErrors` already installs (ADR 0028 patched the `Worker`
constructor for the crash case); adding a `message` listener there sees `{name:"ws-exit"}` and costs
one shape check on traffic that is otherwise binary frames.

**Where the child lands.** DoneOverlay's right button means *resume* — resuming an emulator that has
exited is exactly the black stage this task exists to remove. It cannot be relabelled here (the file
belongs to the redesign work), so the same card is reused and the button's *verb* changes: on an ended
game it starts the game again, which is what "play it" means once there is nothing to continue.

## Decision

1. **Builder** (`src/runtime/jsdos-builder.ts`). `GAME_END_STEP = 'exit'`, appended as the **last**
   `[autoexec]` line by `autoexecLines()` whenever the spec starts a game (`start` or its own
   `autoexec` lines — a mounts-only bundle gets none, so it cannot quit before the child sees a
   pixel), and `writeTextWithGameEnd()` appends the same line to the end of every `.BAT`/`.CMD` the
   recipe ships in `writes`, in that batch's own line endings, never doubled. Both places, because
   DOS hands the shell's batch context to a batch invoked without `call`: `research/win31-playtest.md`
   §1 measured on this very stack that the `[autoexec]` lines *after* such a call never run. A recipe
   that wants the old "stay at the prompt" behaviour opts out with `build.exitOnEnd: false`.
2. **Runtime** (`src/runtime/jsdos.ts`). `watchWorkerErrors` now also re-broadcasts the worker's
   `ws-exit` as `WORKER_EXIT_EVENT`, with the moment that worker was built (so a session claims only
   its own — ADR 0022's second session in a page must not be ended by the first one's teardown) and
   whether a `ws-err` came first. One `noteGameEnded()` per session takes the first of
   `events().onExit` / `ws-exit` that speaks, ignores a session the child already stopped, and —
   after a picture (`painted` or `frameProofOf(host) > 0`) — calls the new
   `StartOptions.onGameEnded`. Before any picture it keeps doing what it did: the Trouble screen. A
   worker *error* outranks both: `workerFailed` turns the exit back into ADR 0028's crash sentence,
   so a wasm trap never reads as "all done".
   `JsdosGame` learns `markExited()`, and once set, `save()` answers `null` at once and `stop()`
   skips `props.stop()`: the worker is gone, and waiting for a reply that cannot come is 45 s of
   "Saving…" for a child who finished a game.
3. **Screen** (`src/child/PlayScreen.tsx`). A new `ended` phase, rendered with the existing
   DoneOverlay under the same dimming rule; `data-phase` and `child-play--ended` say which card it
   is. Its blue button leaves without asking the dead session for a save; its green button
   (`playAgain`) stops the ended session and starts a fresh one in the same document, the shape ADR
   0028's relaunch already uses. Escape on that card is the green button. A late `onTrouble` after
   the card does not take the card away. Nothing about the ending is logged as an error: the runtime
   writes `info | js-dos: the game ended itself | <which signal>`, and that line in the parent's
   Diagnostics is the whole audit trail.

## Consequences

+ Word Rescue and Cosmo — both flat `start:` recipes — are covered by the `[autoexec]` tail alone.
+ Win 3.1 titles (`c:\w31app` → `win <exe>`) are covered by the batch tail, which is the line DOSBox-X
  is certain to reach when `win` exits. **Not measured through the app** — it needs a ~300 MB install
  of a Windows guest, and the two DOS games prove the runtime half. It also cannot regress them: the
  step only runs where the shell actually returns.
+ A title whose chain ends in a batch **the archive ships** (Busytown's `BUSYCD.BAT`, the `IAFIX.BAT`
  family) keeps its own tail: we do not rewrite somebody else's batch, so on those the appended
  `[autoexec]` line is reached only if the shell comes back. Same behaviour as before this ADR.
+ math-blaster-6-9's `W31MB.BAT` ends in `command.com` on purpose, for diagnosis; the appended `exit`
  runs *after* the child leaves that prompt, so the diagnosis is intact and the leaving is friendly.
  An already-installed game keeps its old bundle until it is reinstalled — the end step is written at
  install time, so the fix lands on fresh installs (the proof games were installed after the build).
+ A game that ends by itself cannot be saved: js-dos tears the emulator's filesystem down with it, so
  the session's progress is gone whether or not anyone asks. This ADR makes that visible in the log
  instead of hanging on "Saving…". If it turns out to matter for a title with real saves, the follow-up
  is an autosave on a timer (or a `pause` before the end step), not a different exit signal.
+ A crash still means Trouble. The exit-after-`ws-err` case is deliberately not a done card.

## Evidence

Commands (2026-12-09, private build served on port 8818, fresh profiles):

```
pnpm typecheck → (no output, exit 0)
pnpm lint      → (no output, exit 0)
pnpm exec vitest run → Test Files 38 passed (38) / Tests 586 passed (586)
```

(One earlier full run of the same suite reported `1 failed | 585 passed` without naming it; six
later full runs, and this last one logged to `~/.cache/rl-work/game-exit/vitest.log`, are clean.)

Browser (private build on 8818, profiles under `~/.cache/rl-work/game-exit/`, driver
`probe.mjs` there). **Cosmo**, from its own menu (`Q`, then its `Y` confirmation), one session:

```
[round 1] {"class":"child-play child-play--menu child-play--ended","phase":"ended","ended":true,
           "done":"Stop playing?Back to my games▶Keep playing","home":false,…}
RESULT ended after round 1
[logs] info|js-dos: the game ended itself|ws-exit on the emulator worker
[logs] info|Play: the game had already ended, so there was nothing to save|
```

**Word Rescue**, the gesture the mashing walk stumbled into — the stage first (the game is a mouse
game), `Enter` past the intro, a name `K I D`, `Enter` to the main menu, `Q` to quit:

```
[round 1] {"class":"child-play child-play--menu child-play--ended","phase":"ended","ended":true,…}
RESULT ended after round 1
```

No `C\:\>` was left on the stage in either case, and nothing was logged as an error. Read
photographs: `docs/screenshots/word-rescue-part-1/90-game-quit-done-card.png` (the card over a dead
stage, Word Rescue's cover inside the green button),
`docs/screenshots/cosmo-cosmic-adventure-part-1/91-game-quit-done-card.png` (same card, Cosmo's
cover), `92-normal-home-card.png` (the round Home button's own card, unchanged by this ADR: it still
asks the session for a save — the log line `Play: saved …` in the same run says it saved and the run
then reported `reached the shelf, no save error`; its own shelf photograph was lost in cleanup).

Sources read for the API, all 2026-12-09:

* `node_modules/js-dos/dist/emulators/types/emulators.d.ts`, `types/impl/ci-impl.d.ts`,
  `types/protocol/protocol.d.ts` — the event surface.
* `node_modules/js-dos/dist/emulators/emulators.js.map` → `src/protocol/protocol.ts`,
  `src/impl/ci-impl.ts` (the quoted `exit()` / `onExit()` / `fireExit()` above).
* `node_modules/js-dos/dist/js-dos.js.map` → `../src/ws/ws-transport-layer.ts` (the player's own
  `ws-exit` dispatch and its `exit(){ this.sendMessageToSocket("wc-exit") }`).
* `public/vendor/js-dos/emulators/wdosbox-x.js` — `emsc_ws_exit_runtime`, and
  `Module.uncaught`, which sends `ws-err` ("Backend crashed, cause: …") *before* `ws-exit`: that is
  why the exit watcher carries a `crashed` flag.
* `strings` on `wdosbox.wasm` / `wdosbox-x.wasm` — `SHELL_CMD_EXIT_HELP`, `-exit`.
* https://js-dos.com/player-api.html, https://dosbox-x.com/wiki/DOSBox%E2%80%90X%E2%80%99s-Command%E2%80%90Line-Options
