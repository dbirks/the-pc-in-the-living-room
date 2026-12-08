# 0025. A recipe may ask the app to press its launcher once, so the child lands on the game

Status: Accepted (adds an opt-in key; changes no decision in 0014, 0018, 0019 or 0020) —
the *Cancellation* rule below is amended by the dated Update at the end of this file
Date: 2026-12-08
Supersedes: —

## Context

`math-blaster-6-9` is C5: it plays, it remembers every player, and `Keep going` brings the
roster back after the browser process is closed
(`spikes/c5-sweep/steps/mb69-restart.json`). What it is not is *self-starting*. The disc's
Atlas launcher boots into a Windows 3.1 `atMenu` window that asks for a `.bap` file before it
will show anything a child can point at, and the path from the boot prompt to the player roster
is a keyboard routine: `atMenu`'s title bar, `Alt+F`, `Enter`, the File Chooser's File Name
field, `Ctrl+A`, `Delete`, `megamb.bap`, `Enter`, one click to leave the Cinepak intro. ADR
0020 crossed that routine by hand and `spikes/c5-sweep` timed it — tap to roster ≈ 218 s, and
it needs a grown-up with hands on the keyboard for the whole of it.

Two shorter chords were tried before this key existed and both are dead
(`spikes/mb69-handsfree/README.md`, and the recipe comment commit f80ca82):

* the launcher's own `DefaultBap=` INI key, uncommented, leaves `atMenu` staring at you —
  0.00 % change over 150 s at 30/70/110/150 s, every shot the same 9,507 bytes;
* naming the app file on the command line (`d:\apps\megamb.bap`) *does* start the app, and then
  freezes it on the first intro frame: the same 150,737-byte picture for 210 s, idle 0.00 %,
  and `Space`/`Enter`/two clicks at 0.00-0.08 %.

So the game will not be talked into starting itself, and the only thing left that reaches the
roster is the routine itself, pressed by somebody. The constraint the child does not care about
is who presses it. The runtime already synthesizes a *tap* the same way the child's tap arrives
(ADR 0014, and ADR 0019's repeated press position on the integration wire), and the child-facing
keyboard already reaches the guest through js-dos' own keydown path. Nothing here needs a new
channel: it needs permission for the app to use the ones it has, once, at the right moment, and
a rule that says when to stop.

## Options considered

**Ship the routine in the guest's own `autoexec` (a keystroke-injection batch).** Rejected
before it was written. The routine has to run *after* Windows is up and *after* the Cinepak
intro has been clicked through, which is a state no `autoexec` line can observe; and the copy
onto C: has to happen first on the first boot, so a fixed delay would press into DOS. It also
puts the child-facing behaviour in a file the guest can rewrite.

**A "Start the game for me" button on the child's screen.** Rejected. The child of seven cannot
find or read it, and a button the grown-up presses is the status quo with an extra step.

**A timer that presses keys N seconds after `start()`.** Rejected as unbounded: the first
painted frame is minutes from the launcher on this title (the 39 MB copy-install runs between
them), and a script that fires into a machine with no picture, or while the Stop-playing card is
up, is a machine that types `megamb.bap`<Enter> into the child's save screen.

**Recipe data, opt-in, run by the runtime once, after the first painted frame, cancelled by the
child's own input.** Chosen. It is the same shape as `pointerFirstTapRetryMs` (ADR 0023): the
recipe says what its launcher wants, the builder bounds it, the launch config carries it, the
runtime plays it and stands down the moment the child touches anything.

## Decision

A js-dos recipe may carry `build.launchSteps`: an array of 1 … 20 steps, each

```ts
{ waitMs: number; key?: string; click?: { x: number; y: number } }
```

* `waitMs` is 0 … 60 000 ms of guest time before the step's action. A step with no action is a
  pure wait, which is how a boot longer than the bound is crossed (Math Blaster's is two 60/50 s
  waits, not one 110 s wait).
* `key` is a key name (`Enter`, `Tab`, `Delete`, `F12`, …), a modifier chord (`Alt+F`, `Ctrl+A`,
  `Shift+Tab`), or plain text typed one character at a time (`megamb.bap`). 1 … 32 characters.
  Anything the allow-list cannot name is a build-time error, not a silent no-op.
* `click` is a tap at guest-relative coordinates, 0 … 1 on both axes — the same normalised space
  a child's tap is mapped into, which is why it is refused (`need the absolute pointer wire`)
  on a recipe whose `pointerForward` is not `absolute`: ADR 0018's relative wire walks the cursor
  through a belief about where it is, and a scripted click there would be a guess.
* A step may press a key or click; not both. Steps run in order.

The key codes are the DOSBox-X codes js-dos itself uses, read off the vendored player rather
than from memory (`public/vendor/js-dos/js-dos.js`: `KBD_enter:257`, `KBD_esc:256`,
`KBD_tab:258`, `KBD_backspace:259`, `KBD_insert:260`, `KBD_delete:ca=261`, `KBD_left:263`,
`KBD_right:262`, `KBD_up:265`, `KBD_down:264`, `KBD_home:268`, `KBD_end:269`, `KBD_pageup:266`,
`KBD_pagedown:ua=267`, `KBD_f1:290 … KBD_f12:301`, letters and digits as their own uppercased
ASCII, `KBD_leftshift:ra=340`, `KBD_leftctrl:oa=341`, `KBD_leftalt:na=342` — the *left*
modifiers, which is what the player's own DOM table maps keyCode 16/17/18 to).

`parseJsdosBuild` validates it, `jsdosBuilder.build` copies the validated steps into the
`LaunchConfig` (`launch.launchSteps`) and gives the key to nobody else — a game that does not
declare it gets a launch config with no `launchSteps` in it at all, and its bundle bytes do not
change. `src/runtime/jsdos.ts` re-validates the stored array (`readLaunchSteps`) rather than
trusting what a previous version wrote: one bad step cancels the whole script instead of running
half of it, because a script that stops before the click that activates the window would type
`megamb.bap` at a DOS prompt.

The runner (`runLaunchSteps`) plays the script once per session:

* **Start.** When the session's first painted frame arrives — the same `wakeUntilPainted`
  promise that retires the audio wake, so the script cannot start on a black canvas. Only for a
  session that starts at the launcher: `restore.kind === 'snapshot'` is refused. For js-dos
  every session is like that (a resume replays the save *files* and the guest boots from its own
  `autoexec` again), but the rule is written down instead of assumed.
* **Keys.** `ci.sendKeyEvent(code, pressed)` directly, not `simulateKeyPress(...codes)`. The
  vendored player's own combination helper presses every code at one instant and releases them
  in the same order 16 ms later, which lifts Alt off *before* the letter — on a Win 3.1 guest
  that types an `f` into the File Name field instead of opening the File menu. The runner holds
  the modifier under the letter and releases it last, holds each press 120 ms (above the 16 ms
  the soft keyboard gives itself, below the 250 ms at which keyboard repeat starts typing
  `ffffff`), and — for a `click` — sends motion, press, motion, hold, motion, release: the exact
  gesture a child's tap makes on the absolute wire, including the repeated press position ADR
  0019 measured.
* **Cancellation.** Any *trusted* `keydown` or `pointerdown` on `window`, capture phase, stops
  it where it stands — mid-wait, not at the next step boundary — and it never starts again for
  that session. The child's input always wins, including a tap on the round Home button (which
  is outside the runtime's host but inside the same window, and the Stop-playing card is one
  event behind it). Untrusted events do not count, which is what keeps the runtime's own
  synthetic audio wake (`wake()` dispatches a `pointerdown` on `document`) from cancelling the
  script it is trying to help.
* **The Stop-playing card.** Checked before every op and on every slice of a wait: while the
  session is paused or stopped the script aborts, and it is not resumed if the child says
  `Keep playing` — the pause was a decision, whatever started it.
* **Long waits are sliced** (`checkMs` 250 ms), never one timer, so the two rules above land
  during a minute-and-a-half boot rather than at its end.
* `stop()` cancels it too, and the outcome is logged (`js-dos: the launcher script stopped
  early`, with the step it reached) unless it stopped because the child was there.

`math-blaster-6-9` is the only recipe that carries it.

## Evidence

`spikes/mb69-launchsteps/run.mjs` drives it through the app, phases as separate processes. The
app is built (`pnpm build`) and served by `node server/serve.mjs --port 8773 --dir dist` (the
relay on that same origin serves the source, so the install needs no second port); profiles live
under `~/.cache/rl-work/mb69-launchsteps/`. The driver counts every key and click it sends, so
"zero child input" is a number in `result-<phase>-launchsteps.json`, not a claim in prose.

Measured 2026-12-08, one production build, one machine, four cold sessions:

| session | how it was cold | tap → roster | driver keys | driver clicks |
|---|---|---|---|---|
| `play` on the installed profile | fresh browser process | **215 s** | **0** | **0** |
| `restart` on the same profile | fresh browser process, stored generation replayed | **215 s** | **0** | **0** |
| `play` again | fresh browser process | **215 s** | **0** | **0** |
| `play` after `reset` | the guest's whole js-dos OPFS root deleted out of the page | **215 s** | **0** | **0** |
| `play` on a second profile, installed minutes earlier | nothing but the recipe existed | **215 s** | **0** | **0** |

Every one of them read the same way: `atMenu` unmoved from 20 s to 110 s (9,507 B, colours 20,
mean 160.8), the Atlas File Chooser open at 125-150 s (colours 21, mean 168.6, white 28 % — the
chooser's white field is the tell), Cinepak frames at 170-200 s (colours 118-146), and the flat
grey roster at 215 s (colours 16, mean 53.1, 13,906 B — the signature `spikes/c5-sweep` recorded
for this screen). 215 s is the same three minutes the grown-up path took (≈218 s, C5's own
number); what changed is that those three minutes now need nobody.

Two rules were measured as separately as possible:

* **Once per session.** The first run held on the roster for two further minutes (`3960-ls` at
  230 s, the same 13,906 B) — a script that restarted on a wake or a second paint would have
  walked the guest back into the chooser.
* **The child's key wins.** `cancel` phase: one trusted `a` keydown at 25 s — inside the first
  wait, before the script has clicked anything — and the guest sat on `atMenu` for the remaining
  three minutes of the phase: `6090-ls` / `6150-ls` / `6215-ls` all read colours 20, mean 160.8,
  9,507 B, byte for byte the launcher's own unmoved picture. No File menu, no chooser, no roster:
  cancelled and not restarted. `Escape` is deliberately not the key, because it opens the
  Stop-playing card and the card would then be what stopped the script. Getting that one number
  took six runs, and `spikes/mb69-launchsteps/README.md` keeps the five failures (the card read as
  the guest, a shared profile, and two `RuntimeError: null function` emulator traps — the
  documented crash for this title *under load*, which is what a Playwright spec on the same box
  is). Take the phase alone on a quiet machine.

What this spike did *not* re-prove is said plainly in `spikes/mb69-launchsteps/README.md` and in
the title's compatibility file: the first `create` leg clicked "New Player" through the driver's
geometric fallback rather than a measured picture box, and closed the browser 1.5 s after the
round Home — before an 82 MB changes ZIP can be copied — so its cold roster came back looking
like a roster with no player on it (0.07 % from c5-sweep's pre-ZOE shot, 5.06 % from its ZOE
shot). That is a driver bug on my side of the glass, fixed the same day (`measurePicture()`
before the first guest click, 20 s for the save); it says nothing about ADR 0025, which stops at
the roster and leaves naming a player to the child, and nothing about C5, which c5-sweep proved
with the guest tree rather than with pixels.

Code-side: `tests/unit/jsdos-launch-steps.test.ts` (bounds, the chord's press order, the click's
gesture, the abort at once, the pause-card rule, `cancel()`), the carry-through pair in
`tests/unit/jsdos-builder.test.ts` (the declared script lands in the launch config; an
undeclared game's config does not gain the word `launchSteps` anywhere in it), and
`tests/unit/recipes.test.ts` (exactly one recipe declares it, every click is inside the picture,
and the script ends on a screen rather than on a key press).

## Consequences

* A title at C5 can now be *self-starting* at C5 without a new kind of access: the app presses
  the same keys and makes the same taps it already lets the child make.
* The bound is the feature. A recipe cannot write a macro: 20 steps, 60 s per wait, 32 characters
  of text, a key allow-list, and no click on a wire that cannot land one. The key exists to walk
  one launcher, not to script a game — and the script ends where the child's agency starts.
* Waits are open-loop, so a slower machine is a later roster, not a wrong one: every step's
  target (atMenu's title bar, the File Name field) is inert until it exists, and the sequence
  cannot run ahead of a boot it has already waited through. A *faster* machine is the risky
  direction — which is why the first two steps are pure waits and why the atMenu click is not at
  t=0. On this box the launcher was already up at 20 s, so 110 s of pre-roll is patience, not a
  race.
* The child's own input is a hard stop, so a launch script can never fight a child who has taken
  over; and because it is a *stop* and not a *pause*, a title whose script was cut short is left
  exactly where the child put it.
* Next: `msb-ocean` and `dk-human-body` both stop behind a click-through wizard rather than a
  launcher; if a second recipe wants this key, it needs its own measurement and its own
  evidence entry, and the catalog test will notice it arriving.

## Update (2026-12-08, same day): a scripted launch is part of LOADING

The review of the commit above found the child-facing hole in it. The key works — five cold legs,
215 s from the tap to the player roster with zero child input, `spikes/mb69-launchsteps` — but for
those three and a half minutes *the child is watching a grown-up's launcher being driven*, and the
rule "the child's own key wins", which is right in principle, is a trap in practice: one tap out of
boredom cancels the script for good and leaves a seven-year-old on an Atlas File Chooser with no
idea what any of it says. The picture they were promised arrives only after the routine, so the
routine is loading. It should look like loading.

So the child's loading screen now stays over the stage for the whole script — the **cover**. What
changed, and what did not:

* **Unchanged**: the recipe key, its bounds, the builder's validation, the step order, the waits,
  the once-per-session rule, the first-painted-frame start, and the measured 215 s. The script is
  the same script; the commit that superseded nothing is still the evidence for it.
* **Amended — Cancellation**: while the cover is up, the child's input does **not** cancel the
  script, because it is a tap on a loading screen and not a child taking over the guest. The gate
  is honest and one-way: `runLaunchSteps(..., { ignoreInput })` is consulted per event, and
  PlayScreen calls `setCovered(false)` when the cover comes down, so *uncovered* the rule above is
  exactly what still happens. The one thing a covered child can press is the round Home button,
  and it does what it has always done on a loading screen: stops the session — which stops the
  script with it, `aborted: 'stopped'` — and goes straight back to the shelf, with nothing to save
  because nothing was played.
* **Amended — what the guest hears**: nothing. `PlayScreen` swallows `keydown` on `window` in the
  capture phase while the cover is up (before js-dos' own window listener, which is why it is
  attached at mount and not when the cover appears), and the cover is the element under the child's
  finger, so a tap never reaches the pointer forwarder either. The guest is not given the keyboard
  until the cover comes down — `focusGame()` runs after it, not before.
* **Amended — the picture stays behind the cover**: a session that has a script to press keeps
  `host.style.visibility` hidden until the script ends, which is the same rule the adapter already
  applied between mounting and `ci-ready`. The loading screen's own background goes opaque for the
  duration, so the promise holds twice over.
* **New — the bar walks per step**: `RunningGame.launchScript` exposes `of`, `ran()`, `onStep()` and
  `done`; the cover's bar is `(ran + 1) / (of + 1)`, so it is never empty and the last step lands it
  on full. It measures the launcher now, which is why it restarts when the bytes finish.
* **New — the cover cannot be a dead end**: `done` settles for every way the script can end —
  finished, `stopped`, `halted`, `child-input`, and a new `never-painted` for a guest that never got
  a frame to press at. If the emulator died, `onTrouble` has already landed the child on Trouble, as
  everywhere else; otherwise the cover comes down and the child plays. Home always worked, and a
  screen with a way out and no game behind it is the bug, not the cover.

Code: `src/runtime/jsdos.ts` (the watch, the two new runner options, the hidden host),
`src/runtime/types.ts` (`RunningLaunchScript`, one optional member on `RunningGame`),
`src/child/PlayScreen.tsx` (+ `child-loading--cover`). Tests:
`tests/unit/launchsteps-cover.test.tsx` — the screen holds the cover for the whole script and hands
over after it, ten keys and an Escape die at the cover and travel normally once it is down, Home
during the cover leaves with one `stop()` and no `save()`, three early ends all reach the game, a
game with no script is untouched, and the runner's `onStep`/`ignoreInput` pair both ways.

Measured 2026-12-08 through the app (`spikes/launchsteps-cover`, results and screens in
`docs/screenshots/math-blaster-6-9/result-*-launchsteps-cover.json` / `6NN-cov*.png`, production
build served by `node server/serve.mjs --port 8775 --dir dist`, fresh profile): one clean cold leg,
cover present 4 s after the tap and at **every one of 14** samples on the recipe's own timeline
(15 … 225 s), the bar walking `0.08 → 0.92` as the steps landed `0/12 → 11/12`; 10 random keys
(`f ArrowLeft k Backspace j a j Escape s d`, Escape among them) and 10 random taps thrown at it at
58 s and the script pressed on regardless and
reached the roster — cover down at **235 s**, picture colours 16 / mean 53.1 / 13,906 B, `spikes/c5-sweep`'s
signature for that screen, zero pageerrors — and the cover's own shots holding at mean 46.6–47.7
the whole way while the guest under it crossed `atMenu` (mean 160.8) and the white chooser (white
28 %), which is what an opaque cover looks like; a second leg, Home pressed 21 s into the script, back on
the shelf in the same second, nothing saved, and the next session covered from its first moment. 235 s
against this file's own 215 s is the same open-loop script on a busier box: the boot was slower, not
the cover. The first leg of the set never counted — the emulator trapped at 10 s (`RuntimeError:
unreachable`, the documented crash for this title under load) and the child's screen went to Trouble,
(the screen 9 s later read mean 234 against the Trouble screen's 239, not a dead loading screen),
which is the recovery this section promises; the leg was voided and rerun clean.

Consequences of the amendment, said plainly: a launch script is no longer interruptible by the
child it is written for, so its bounds are the only thing between a tap on a tile and the game, and
`LAUNCH_STEP_MAX` × `LAUNCH_STEP_WAIT_MAX_MS` is now also the longest a child can be asked to wait
for one. It is bounded, it is recipe data, it is watched by the Diagnostics log when it goes wrong,
and the child has a house in the corner that has never once failed to work.
