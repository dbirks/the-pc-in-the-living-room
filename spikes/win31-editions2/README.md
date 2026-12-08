# spikes/win31-editions2 — copy-install Math Blaster 6–9, cold launch DK

Driver for this round (2026-12-08): the app's own loop — setup → Add games → Recommended →
Install → approve → shelf → tap → play → Home → new browser process → Keep going — with the
three measurements the previous rounds' `spikes/win31/app-play.mjs` could not make.

| file | what it answers |
| --- | --- |
| `run.mjs` | the phases (`install` / `play` / `restart` / `home` / `changes`) plus: `changes` reads the js-dos filesystem save **out of OPFS** and prints its zip central directory (that is how a first-boot `copy` into `C:\MATH1` is proved without a DOS shell), `move` puts the guest pointer somewhere and screenshots it (cursor calibration), `eval` logs what it returns, `--shot`/`--soak` parameterise `home`. |
| `steps/*.json` | the click/key scripts per title and phase. |

```bash
pnpm build && node server/serve.mjs --port 8758 --dir dist
node spikes/win31-editions2/run.mjs --game math-blaster-6-9 --phase install \
     --profile ~/.cache/rl-work/win31-editions2/p-mb69 --shots docs/screenshots/math-blaster-6-9
node spikes/win31-editions2/run.mjs --game math-blaster-6-9 --phase play --steps spikes/win31-editions2/steps/mb69-trace.json …
node spikes/win31-editions2/run.mjs --game math-blaster-6-9 --phase changes …   # list the guest tree
```

## Two traps this round drove into, both in the app's Play stage, neither in a recipe

1. **`.child-stage canvas` is not the picture.** js-dos leaves a `300x150` `<canvas>` in the
   stage *before* the one it renders into, so `querySelector('.child-stage canvas')` — what
   `spikes/win31/app-play.mjs` does — returns a box stretched to the full 1280x800 and every
   guest click is mapped ~⅓ off. Verified by moving the pointer to a computed page point and
   reading the guest arrow back out of the diff: it lands exactly at the page point.
   `run.mjs` picks the **largest** canvas instead (`canvasBox`) and has a `measure` shot flag +
   a `move` step to calibrate before aiming at a wizard button.
2. **A resumed session re-pauses.** The app raises its own `Stop playing?` card a few seconds
   after a restore (and again from the five-minute idle timer). While it is up, every guest
   click/key is swallowed and the stage is covered — indistinguishable in a screenshot from
   "the game went black and froze". `run.mjs` calls `dismissPauseCard()` before **every** step
   (`data-testid="done-keep-playing"`).

Symptoms explained by #1/#2 in this round's early logs: "the DK wizard went back to page 1",
"Math Blaster went black after OK and never answered again". Both were the harness.

## What the two titles did (honest state, details in research/compatibility/)

* `math-blaster-6-9` **C2 → C3**: the disc's InstallShield still refuses Win 3.1 (Error 102),
  so the recipe copies `D:\MATH1` → `C:\MATH1` itself (`c\W31MB.BAT`, plain `mkdir`+`copy` —
  DOSBox-X has **no internal XCOPY**) and lays its own `MATHB16.INI` (0,0,640,480,
  `FileOpenDir=C:\MATH1\`). Proof: the app's changes zip (82,431,213 B) lists all 66 `c/MATH1/*`
  files at disc sizes. The engine starts, `Alt+F` opens a live File menu, `Open App…` answers
  with the Atlas File Chooser at `c:\math1` showing `megamb.bap`; accepting it ends in a black,
  unchanging picture (three tries, no wasm error). Traps: 4 of ~12 cold sessions.
* `dk-human-body` **C4 held**: `Home` wrote a filesystem save (changes file 497,137 B) and the
  next cold session came back on the very wizard page it was left on — but the vendor wizard was
  never crossed again this round, so the corrected launch chord (`cd C:\DKMM\BODY` + the `C:\`
  argument) is still **unmeasured**. Traps: 1 of 3 cold sessions.

## Third trap, for whoever drives the DK wizard next

The `Stop playing?` card is dismissed by `run.mjs` before every step now, and the biggest-canvas
fix is in — but the DK setup's button aims still burned ~10 scripts this round. Two things were
measured, and both matter for the next attempt:

* the aim that the wizard actually answers on its **welcome** page is page `(430,510)` / `(395,448)`
  — and the stage's canvas rect is **not stable between sessions**: one session reports
  `(107,0,1067x800)`, another `(0,48,1280x800)`. Guest→page must therefore be re-derived from the
  live rect (or from a `move` step) before every click, never reused from an old screenshot.
* one aim (`guest 194,308` → page `430,513`) did cross welcome → Express/Custom (32 % of the
  picture), so the wizard is crossable; the **Install** button on that page resisted every aim
  tried (page 565,513 / 395,448, guest 275,306 / 275,308 / 275,277) — each left the guest on the
  same page with only the cursor moved, which is the signature of a click on dead area.
