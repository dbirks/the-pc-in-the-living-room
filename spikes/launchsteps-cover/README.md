# spikes/launchsteps-cover — the child never sees the launcher being pressed

ADR 0025's `launchSteps` gets Math Blaster 6-9 to the player roster hands-free in ~215 s
(`spikes/mb69-launchsteps`). The review of that commit found the child-facing hole: during those
three and a half minutes the child was *watching* a Windows launcher being driven, and any key or
tap cancelled the script for good and left them sitting on it. The fix is a **cover**: while the
app is pressing the launcher, the child is loading, and looks like a child who is loading.

This harness measures that claim through the app, on the one title that has a script.

| phase | what it claims |
|---|---|
| `install` | Recommended card → download → build → approve, in a fresh profile. |
| `play` | tap the tile → the loading screen is over the stage the whole time, its bar walks one step per script step; at ~55 s the driver mashes **10 random keys and 10 random taps** (Escape among them) → still covered, no pause card, and the roster arrives; when the cover comes down the guest is at the player roster. |
| `home` | tap the tile → 21 s into the script press the round **Home** button → back on the shelf, nothing saved, and a second session on the same profile comes back covered too. |

```
pnpm build
node server/serve.mjs --port 8775 --dir dist &      # the relay is on this same origin
node spikes/launchsteps-cover/run.mjs --phase install --timeout 840000
node spikes/launchsteps-cover/run.mjs --phase play    --timeout 560000
node spikes/launchsteps-cover/run.mjs --phase home    --timeout 200000
```

The cover is read from the DOM the screen publishes it in — `[data-testid="play-loading"]` carrying
`data-launch-cover="true"` and `data-launch-step="ran/of"`, plus the bar's `aria-valuenow` — because
that is the promise `PlayScreen` makes. The roster is read from the pixels, with the signature
`spikes/c5-sweep` recorded for it (colours 10–40, mean 40–70; the real screen reads 16 / 53.1 /
13,906 B), because that is the promise the recipe makes. Screens land in
`docs/screenshots/math-blaster-6-9` named `6NN-cov*.png`, results in
`result-<phase>-launchsteps-cover.json` there. Profiles: `~/.cache/rl-work/launchsteps-cover/`.

## Measured 2026-12-08 — one production build, this box, four cold legs

| leg | result |
|---|---|
| `install` | 30 s, no retries, approved. `600-cov-installed.png` |
| `play`, first attempt | **the emulator trapped** at ~10 s (`RuntimeError: unreachable`, the documented crash for this title *under load*, failures 4-5 of `spikes/mb69-launchsteps`). The screen's answer was the right one: the shot 9 s later read mean 234 / colours 133 — the Trouble screen (`walk/after/05-trouble.png` reads mean 239), not a dead loading screen — but the first cut of this harness could not tell the two apart and blamed the cover, so the leg was voided and the check made explicit. `6015-cov-down.png` is that voided leg's shot and stays for the record. |
| `play`, clean leg | cover present 4 s after the tap and at **every** one of 14 samples on the recipe's own timeline (15, 40, 55, 70, 100, 110, 116, 125, 140, 160, 180, 200, 215, 225 s). Bar (its own samples) `0.08, 0.08, 0.08, 0.15, 0.15, 0.15, 0.15, 0.31, 0.46, 0.85, 0.85, 0.85, 0.92, 0.92`, i.e. step `0/12 → 11/12`. Mash at 58 s: the 10 keys actually drawn — `f, ArrowLeft, k, Backspace, j, a, j, Escape, s, d` — plus 10 taps mid-picture, and the state read back `cover=true step=0/12 pauseCard=false trouble=false` — nothing cancelled, the script never knew. Cover came down **235 s** after the tap onto the roster: colours 16, mean 53.1, 13,906 B (`6235-cov-down.png`, `690-cov-roster.png`). Driver: 10 keys, 10 taps. Zero pageerrors. |
| `home` | cover at 3 s (`602-cov-home-before.png`), one click on `loading-home` at 21 s, shelf at 21 s (`620-cov-home-shelf.png`), second session back covered `0/12` (`621-cov-home-again.png`). Driver: 0 keys, 1 click. |

235 s against the 215 s the key was measured at: same build of the script, same open-loop waits, a
busier box — the extra 20 s is the boot, not the cover, and the point of the cover is that the child
spends it looking at a star and a bar instead of an Atlas File Chooser.

## What the legs say about the four rules

* **Cover for the whole script** — yes: 14 of 14 samples covered, and the cover only left when the
  script ended.
* **The picture stays behind it** — the cover's own screenshots hold at mean 46.6–47.7 from 15 s to
  225 s while the guest underneath runs from the DOS prompt (mean < 20) through `atMenu` (mean 160.8)
  and the white File Chooser (white 28 %) to Cinepak frames (colours 118–146). A translucent screen
  over that boot would have moved; it did not.
* **The child's fiddling stops mattering** — yes: 10 keys, one of them Escape, and 10 taps, and the
  script went on to press the launcher as if nothing had happened.
* **Home works** — yes: one tap, shelf, 21 s in, and the same document came back covered afterwards.
* **No dead end** — the void leg is the evidence here: a trapped emulator produced the Trouble
  screen, not a screen with nothing on it, and `PlayScreen`'s continuation refuses to push a child
  back into a game they already left.

## The rest of the suite

`pnpm exec playwright test` on this tree: the first whole-suite run reported `2 failed, 8 passed,
1 did not run` in 12.3 min — `play-dos.spec.ts:88` ("session 2, after *Keep going*: the game never
painted a picture") and `archive-flow.spec.ts:150`. Both are ADR 0014's black-second-session flake
and its archive-flow cousin, which the repo already documents as about one run in four on a loaded
box (`src/child/PlayScreen.tsx`'s own header says so); neither game declares `launchSteps`, so
neither session ever grew a cover, and the `play-dos` failure's own canvas line reads `vis=visible`
— the host was revealed, which is what the code does for a game with no script. Re-run alone, both
files pass: `3 passed (2.0m)`, then `2 passed` with `PLAYWRIGHT_EXIT=0`. The whole suite re-run
afterwards came back **11 passed (3.0 min), `PLAYWRIGHT_EXIT=0`**.

## What this does *not* prove

That a script using all 20 steps and the 60 s bound is a *tolerable* wait for a seven-year-old —
the bound is the argument and the walking bar is the answer we chose. And nothing here moves a
compatibility level: `math-blaster-6-9` was C5 and stays C5.
