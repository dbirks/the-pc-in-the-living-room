# mb69-launchsteps — ADR 0025: the app presses Math Blaster 6-9's launcher for the child

`spikes/mb69-handsfree` proved the two short cuts are dead (the `DefaultBap=` INI key leaves
`atMenu` on screen; the app file on the command line opens the app and freezes its first intro
frame). `spikes/c5-sweep` measured the long way round: six keys and six clicks, a grown-up at the
keyboard for three minutes, before a seven-year-old sees a player roster.

This spike does the long way round **in the app's hands**, from a new opt-in recipe key
(`build.launchSteps`, ADR 0025), and asks one question: *how long from the tap on the tile to the
roster, with nobody touching the keyboard?*

## Run it

```bash
pnpm build
node server/serve.mjs --port 8773 --dir dist          # the app + the Archive.org relay
P=~/.cache/rl-work/mb69-launchsteps/p1
node spikes/mb69-launchsteps/run.mjs --phase install  --profile $P --base http://127.0.0.1:8773 --timeout 1800000
node spikes/mb69-launchsteps/run.mjs --phase play     --profile $P --base http://127.0.0.1:8773 --timeout 600000 --keep-profile
node spikes/mb69-launchsteps/run.mjs --phase create   --profile $P --base http://127.0.0.1:8773 --timeout 600000 --keep-profile
node spikes/mb69-launchsteps/run.mjs --phase restart  --profile $P --base http://127.0.0.1:8773 --timeout 600000 --keep-profile
node spikes/mb69-launchsteps/run.mjs --phase reset    --profile $P --base http://127.0.0.1:8773 --timeout 120000
node spikes/mb69-launchsteps/run.mjs --phase cancel   --profile $P --base http://127.0.0.1:8773 --timeout 600000 --keep-profile
```

Phases are separate processes on purpose: a phase boundary **is** the browser restart that proves
persistence. The install phase goes through the Recommended card, so the recipe that plays is the
recipe that ships. `--fresh` wipes the profile; `install` always does. Shots and per-phase JSON go
to `docs/screenshots/math-blaster-6-9/result-*-launchsteps.json`.

Every phase has a hard watchdog (`--timeout`, default 6 min): on expiry it takes a screenshot,
writes `failure` into the result JSON and exits non-zero. Silence is a finding, not a hang.

## How the roster is recognized

By its pixels, because "a canvas exists" is not "the game ran". `spikes/c5-sweep/steps/mb69-zoe.json`
shot 302 read **colours 16 / mean 53.1 / white 0 %** — a flat grey window, a *low* colour count —
and that band (`mean 40…70`, `colours 10…40`, flags `--mean-low/--mean-high/--colors-min/--colors-max`)
separates it from everything the boot walks through:

| screen | colours | mean | white |
|---|---|---|---|
| DOS prompt / `autoexec` (the first painted frame) | 20 | 160.8 | 2 % ← `atMenu` over the desktop |
| the Atlas File Chooser open | 21 | 168.6 | 28 % |
| a Cinepak intro frame | 118-144 | 34-71 | ≈1 % |
| **the player roster** | **16** | **53.1** | **0 %** |

The first run of this spike called a 109-colour, mean-34 intro frame "the roster" at 170 s; the
upper bound on `colours` and the lower on `mean` are why that mistake is in the table and not in
the conclusion.

## What the driver counts

`keys` and `clicks` are incremented by the *driver*, per phase, and printed. `play` and `restart`
must both read `0 keys, 0 clicks` when the roster arrives — the one click C5's rule allows a fresh
process is `Keep going`, and it is counted. `create` is the child picking a name: driver input is
allowed there, because the claim is about *arriving*, not about playing.

## Results (2026-12-08, production `pnpm build`, served on 8773)

The script the app played is the recipe's: 60 s + 50 s of pure boot wait, atMenu's title bar
(guest 400,20 of 640×480), `Alt+F`, `Enter`, the File Name field (336,167), `Ctrl+A`, `Delete`,
`megamb.bap`, `Enter`, 50 s of intro, one click at 320,240, and a final 30 s wait that ends on the
roster. 12 steps, nothing after it.

| leg | phase | how it was cold | tap → roster | driver keys | driver clicks |
|---|---|---|---|---|---|
| 1 | `play` | fresh browser process on the installed profile | **215 s** | **0** | **0** |
| 2 | `restart` | fresh browser process, stored generation replayed | **215 s** | **0** | **0** |
| 3 | `play` | fresh browser process, same profile | **215 s** | **0** | **0** |
| 4 | `play` after `reset` | the guest's whole js-dos OPFS root deleted out of the page | **215 s** | **0** | **0** |
| 5 | `install` + `play` | a second profile, nothing on it but the recipe | **215 s** | **0** | **0** |
| — | `create` | the child naming a player, after the app arrived | 207 s to the roster, then New Player + `ZOE` + Enter + round Home | 4 | 2 |
| — | `cancel` | one `a` keydown at 25 s, inside the first wait | **no roster, ever**: `atMenu` unmoved at 90/150/215 s | 1 | 0 |

(A phase writes one result file, `result-<phase>-launchsteps.json`, holding its **last** run; where a
phase was run several times the numbers above are the ones read off the console as each leg ran, and
they did not vary: every `play` and `restart` leg wrote 215 s, 0 keys, 0 clicks.)

**Ship threshold: 3/3 cold runs must reach the roster hands-free. Five did, all at 215 s, all with
zero keys and zero clicks** — including a cold restart over a stored generation and a profile that
had nothing on it but the recipe. The one click C5's rule allows a fresh process (`Keep going`) was
not even needed on leg 2: the app went straight into the session and no card was up.

Leg 1's shot trail is the argument, read as a trace: `atMenu` unmoved at 20/40/60/80/100/110/116 s
(9,507 B, colours 20, mean 160.8 — the launcher waiting), the picture *changing* at 125 s and the
Atlas chooser open at 135-150 s (colours 21, mean 168.6, white 27.9 %), Cinepak frames at 170-200 s
(colours 118-146), the flat grey roster at 215 s (13,906 B, colours 16, mean 53.1). Nothing between
the tap and that last frame came from the driver. Then leg 1 sat on it for two more minutes
(`3960-ls` at 230 s, the same 13,906 B, the same mean): **the script ran once**, and did not come
back on a wake, a visibility change or a second paint.

215 s against the ≈218 s the C5 sweep measured for a grown-up: the same three minutes, with nobody
at the keyboard.

## What the two legs were designed to catch, and what they caught

*The cancel leg* exists because "their input wins" is worth nothing if the check only happens at a
step boundary — and this script's first step boundary is 60 s away. One `a` keydown at 25 s, while
the script is inside its first wait, and the guest sat on `atMenu` for the rest of the phase:
`6090-ls`, `6150-ls` and `6215-ls` all read colours 20 / mean 160.8 / **9,507 B** — the launcher's
own unmoved picture, byte for byte the frame the child would have seen if the app had never pressed
anything. No File menu, no chooser, no intro, no roster. The script was dead and stayed dead.

It took six attempts to get that number, and the first five are worth keeping in mind because they
are the traps in this kind of measurement, not in this key: attempt 1 pressed `Escape`, which opens
the Stop-playing card, so what it read (colours 129, mean 238.1, 32,673 B) was the app's own cream
card rather than the guest; attempt 2 shared a profile with another phase and never got a shelf;
attempts 3 and 4 reached the guest and then the emulator thread died with `RuntimeError: null
function` — the documented wasm trap in `src/runtime/jsdos.ts` ("measured on msb-ocean and
math-blaster-6-9 **under load**"), and those two runs were sharing a 95 %-full box with a Playwright
spec and a second browser. The app handled that correctly (Trouble screen, not a black canvas).
Attempt 5 pointed at a profile with nothing installed on it. Attempt 6, alone on the machine, is the
table. `Escape` must never be the key: the card would stop the script for a different reason than
the one under test.

*The create leg* is where this spike is weakest, and it is a bug in the driver rather than in the
app. The first attempt clicked "New Player" before measuring the picture box — through `toPage`'s
geometric fallback, the trap `spikes/win31-editions2` documents — and then closed the browser 1.5 s
after the round Home, which is not long enough for an 82 MB changes ZIP to be copied. So its cold
roster came back pixel-identical to c5-sweep's *pre-ZOE* shot (0.07 %, against 5.06 % to the ZOE
shot): the attempt proves the app reached the roster again, and proves nothing about the player.
Both bugs are fixed in the driver now (`measurePicture()` before the first guest click; 20 s for
the save), and the re-run's reading is in `result-create-launchsteps.json` / `result-restart-launchsteps.json`.
Naming a player was never part of what ADR 0025 claims — the script stops at the roster precisely
so that the first thing the child does is choose who they are — and C5's own persistence evidence
is c5-sweep's guest-tree diff, not these pixels.

## What the waits are, and what they are not

The two opening pure waits (60 s + 50 s) are the boot plus, on a first boot, the 39 MB copy onto
C:. They are copied from `spikes/c5-sweep`, which measured `atMenu` at 110-134 s after the tap —
**under load, on a box with four other workers on it.** On this box, idle, `atMenu` was already up
at the 20 s shot in every one of the five legs, so the script spent ~90 s waiting for a window that
had been sitting there since the first frame. That is the safe direction for an open-loop script:
too late is a later roster, too early is a keystroke into a screen that cannot use it.

Two consequences worth saying out loud:

* These waits can be cut roughly in half for this machine, and were not, because the machine this
  app ships onto is a living-room machine with something else running on it, and because the
  measurement the numbers came from was itself a loaded one. A future round should re-measure them
  against a *loaded* box (or make the runtime wait for a screen rather than a wall clock, which is
  what `pointerFirstTapRetryMs`'s "the screen's age, not the aim" finding argued for) and shorten
  them with evidence.
* The leg that deletes the guest's whole js-dos root (`reset`) is the one that exercises the copy
  install, and it reached the roster too (leg 4) — so the pre-roll covers a first boot on this box.
  It does not promise anything about a slower one, and the script's last step is a wait rather than
  a key press so that the worst case is "the child is looking at the launcher, as they always were".

## Not measured here, and why

* **A player surviving a restart, through this key.** The `create` leg named ZOE into the dialog
  (the 411/412 shots read colours 122 / mean 114 / white 32.6 % — a white name box, which the
  first attempt's aim bug never produced) but did not finish the dialog before the budget ran out,
  so the cold-restart-with-ZOE leg is `spikes/c5-sweep`'s evidence, not this spike's. ADR 0025
  stops at the roster, so nothing in the ADR depends on it. The next driver run needs a click on
  the dialog's OK (or a longer settle before `Enter`) rather than a bare `Enter`.
* **`launchSteps` on any other title.** One recipe carries the key, and the catalog test says so.
  `msb-ocean` and `dk-human-body` stop behind click-through *wizards*, which are a different
  problem: they need to see what they clicked, and a blind script cannot.
* **The runtime's own unit surface.** `tests/unit/jsdos-launch-steps.test.ts` covers the bounds,
  the press order, the gesture, the abort at once, the pause-card rule and `cancel()`; the app legs
  above cover the parts a unit test cannot, which is whether the guest actually answers.
