# 0023. Busytown is pointed with relative mickeys on `dosboxX`, and the ratio is recipe data

Status: Accepted (extends 0014 and 0018 to a DOS guest; changes no decision in either)
Date: 2026-12-08
Supersedes: —

## Context

`busytown-1993` (Richard Scarry's Busytown v1.3, Novotrade/Paramount 1993, Archive.org
`msdos_Richard_Scarrys_Busytown_1993`) sat at C3 for a week: it boots to its town map — the picture
every spike identifies as mean ≈ 141 / warm-yellow ≈ 9.79 / green ≈ 14.07 / blue ≈ 34.46 — and no
click answered. Six spikes ruled out the usual suspects: IRQ12 is unmasked while the game runs
(`spikes/busytown-irq12`), the driver answers correctly and the game never queries the pointer
window (`spikes/busytown-setup`'s MPROBE, `spikes/busytown-int33log`'s census of 4 808 in-game
calls), `BT.PRE` carries no mouse byte, INT 74h is dispatched when nothing hooks INT 33h
(`spikes/busytown-x`), and clearing the js-dos mickey limiter from inside the guest changes nothing
(`spikes/busytown-rearm`: 15/15 and 18/18 clears, INT 74h entered zero times, nothing opened).

`spikes/busytown-core` found the gate: this title acts on **motion-then-press**, and the payload our
shipped wire hands it is empty. Read at the tag the vendored wasm is built from (`js-dos/emulators`
**v8.5.3**, `aeecd448025fcd8fc2843a780660a8f7`, named by `public/vendor/js-dos/emulators/emulators.js`
while the npm package says 8.5.4), in `native/jsdos/jsdos-mouse.cpp`:

* `Mouse_CursorMoved` (L570) re-latches `relativeMode = emulate` on **every** motion message (L575).
  The absolute wire arrives as `Mouse_CursorMoved(0, 0, x, y, false)`, so `xrel` is 0 and the two
  lines that accumulate motion (L585-586, which add `dx`/`dy`, and `dx` is `xrel` scaled) add
  **nothing**. The position `mouse.col/row` is written directly — so a callback-driven game sees a
  cursor that never moved.
* `Mouse_CursorMoved:582` doubles the vertical delta (`if (useps2callback) dy *= 2`): 0.5 guest px
  per mickey in Y where X is 1. That is why ADR 0018's single `scale` is wrong for this title and a
  second key is not decoration.
* `getRelMickey` (L157) hands those counters to `INT74_Handler` as `SI`/`DI` (L1194-1195), and
  `/0Bh` Read Motion Data (L976-980) hands the same pair to a poller. Busytown is handed a press
  with no motion in it, forever — which is every "no cursor appears, no click lands" note in this
  title's file.

On the vendored player, with `fixtures/dos-mouse` as the same-session positive control (banner
`MOUSEFIX drv=FFFF ver=0805 btn=0003 max=027F,00C7`; absolute taps 3/3 and the anchor+walk 3/3 with
the column landing on the aim to 0 px and the row at exactly half it, i.e. the 2:1 of L582), the
ADR 0018 relative walk on backend `dosboxX` at scale x1 / **y0.5**, chunk 120, flush 150, aimed at
picture (0.5,0.5), took the town map into the doctor's surgery four times: 94.76 / 94.96,
94.76 / 95.04, 94.82 / 94.96, 94.82 / 94.95 % of the picture at 4 / 9 s against idle controls of
0.35-0.49 %, in 12 of 12 row bands. Three controls in the same set: the shipped absolute tap at the
same point 0.38 %, the button with no motion before it 0.34 %, and the same relative wire on backend
`dosbox` 0.34 % — that core reports no mickey delta at all. At ADR 0018's **default**
`pointerScale: 2` the identical centre tap opened *the harbour* instead (`146-after.png`): half the
mickeys stops the believed cursor somewhere else, and the room you get is the room the mickeys
stopped on. The ratio is the decision; the interrupt never was.

## Options considered

1. **Ship it as data** — `backend: 'dosboxX'` + `pointerForward: 'relative'` + the measured ratios
   on the recipe's `build` block. `jsdos-builder.ts` already writes all five keys (its `pointerFlushMs`
   / `pointerChunkMickeys` support landed with ADR 0018) and `planRelativePointer` /
   `attachPointerInput` already emit exactly this wire, anchor before every press included. Chosen:
   a recipe edit plus its test, no new runtime surface.
2. **A new `jsdos.ts` key** for the chunk/flush the task allowed: unnecessary — both keys exist and
   `POINTER_DEFAULTS` already says 120/150, which is what this title measured.
3. **Patch `wdosbox.wasm`** so the plain `dosbox` core reports a mickey delta on an absolute message.
   Rejected: the gate is not the interrupt, `dosboxX` is already vendored and already shipped for the
   Win 3.1 recipes, and this box has no `emcc`, `cmake`, `ninja` or `clang` — an emsdk install, a
   `v8.5.3` checkout and a build directory would breach this task's own 4 GB disk line (df read
   8.8 G free at the start, 6.4 G with the profile built).
4. **`pointerForward: 'captured'`, or js-dos' own mouse plugin.** Measured 0/4 hotspots each in
   `spikes/busytown-mouse`, with `document.pointerLockElement` null throughout — inconclusive
   headless, and it costs the child a visible cursor.
5. **Trust INT 33h `/1Ah` instead of measuring.** Busytown installs a sensitivity of
   `BX=CX=30, DX=50` and `Mouse_SetSensitivity:723` turns 30 into `(29²)/3600 + 1/3 = 0.5669`, which
   `Mouse_CursorMoved:579-580` multiplies every relative delta by; on that reading the true guest
   pixels-per-mickey would be ≈ 0.57 and a tap aimed at the picture's right edge would stop near its
   centre — the textbook explanation for a sign that never answers. **Measured and rejected**: the
   same anchor+walk+press wire at `--sx 0.567 --sy 1.133` changed **0.49 %** of the picture (no room
   opened; idle control 0.24 %) while `--sx 1 --sy 0.5` in the same session opened the surgery at
   **94.82 %** (`~/.cache/rl-work/busytown-ship/spike-sweep.log`, `out/ratio-sweep.json`). Whatever
   that sensitivity scalar touches, it is not this path. ADR 0018's empirical ratio stands here too,
   and the exit board's week of silence was a wrong aim — see the Decision.

## Decision

`src/catalog/recipes.ts`, the `busytown-1993` block: five keys added to `build`, `mounts` and
`start` untouched so the builder's `IAFIX.BAT` CD auto-detect still resolves the disc.

```ts
backend: 'dosboxX',
pointerForward: 'relative',
pointerScale: 1,
pointerScaleY: 0.5,
pointerChunkMickeys: 120,
pointerFlushMs: 150,
```

and `compat: { level: 'C4', saves: 'none', … }`. `pointerChunkMickeys`/`pointerFlushMs` equal
`POINTER_DEFAULTS` today and are written out because they are load-bearing here, so every other
recipe behaves exactly as before. `saves: 'none'`, not `'unknown'`: the title has no save system —
the changes archive behind a session is 416 B of four directory entries and no file
(`research/compatibility/busytown-1993.json`, 2026-12-07) — so "Keep going" can only re-boot it.

**The room's EXIT board: the earlier negative was an aim error, not the wire.** Measured off the
guest's own picture (a 640×480 `ci.screenshot()` in the spike and the canvas clip in the app, which
are the same rectangle): the white sign spans **x 550-611, y 384-403**, i.e. picture
**(0.914, 0.820)** — and the re-measure on the app's own screenshot `172-round-place-0.5-0.5.png`
(box x 1041-1122, y 640-672 of the canvas) gives (0.914, 0.820) too. Every failed aim in the last
week — `spikes/busytown-core`'s `--then 0.86:0.90` and the compat file's "roughly (0.856,0.879)" —
was 30-40 px **left and below the sign, on its post and the ground**. Tapped at where the guest drew
it, the sign answers, in both directions, through the app (evidence 5-7).

## Evidence

Production build (`pnpm exec vite build`), served by `node server/serve.mjs --port 8765 --dir dist`,
one fresh persistent profile `~/.cache/rl-work/busytown-ship/profile`, Playwright trusted mouse
events (move → press → 450 ms hold → release — `spikes/busytown-native` measured that a 12 ms
synthetic press registers 0 of 1 on this title) through the app's own `attachPointerInput`, so no
`__ci` and no spike player is in these numbers. Every measurement frame is the brightest of four
grabs 450 ms apart; every diff is also twelve horizontal row bands; the clip is the CANVAS box, not
the viewport (the `child-stage` is 4:3 inside 1280×800, so the picture is 1066.67×800 at x = 106.67
and a viewport fraction misses by up to 8 %). Idle control = the same window of grabs with nobody
touching the mouse. Reports: `~/.cache/rl-work/busytown-ship/out/{install,play,exit,keepgoing,restart}.json`.

1. **Install, approve, shelf**: setup → Recommended → install → `done` in **40.2 s**, sha1-verified,
   approved, tile on the shelf. Screens 160-163. Disk before 8.7 G free, after 6.4 G.
2. **Play → town map, on backend `dosboxX` through the app**: mean **140.7 / warm 9.79 / green
   14.12 / blue 34.46** — the map fingerprint to two decimals, 26 s after the canvas appeared.
   Idle control 0.42-0.62 %. Screens 164, 169, 176, 181, 184. So ADR 0017's worry about CD dumps on
   the X core does not stop this title reaching its map.
3. **Map tap through the app**: picture (0.5,0.5) → **94.91 % of the picture at 6 s, 12/12 bands**,
   idle 0.42 %; the picture that came up is the doctor's surgery (mean 119.2 / warm 9.29 / green
   32.82 / blue 42.73), the same room `spikes/busytown-native` opens natively with one click at
   (320,240). Screen 172. Picture (0.914,0.82) → **97.28 %, 12/12 bands**, into Bruno's inside
   (mean 135.9 / warm 28.56 / green 0.51). Screen 190.
4. **Something inside reacts**: (0.3,0.62) inside the surgery → **12.04 %, 7/12 bands**, mean
   140.5 → 124.3. Screen 174. (The room also animates by itself — one centre tap reads "knee" in
   `141-after.png` and "stomach" in `148-after.png` — so a small diff in there proves the picture is
   alive, not that the tap won anything.)
5. **Round trip — in and back out**: `out/exit.json` (the last run) tells it straight through. On the
   settled map (mean 140.7 / warm 9.79 / green 14.12 / blue 34.46, idle 0.51 %) the first tap at
   (0.5,0.5) changed 3.04 %; the next tap, at the drawn sign's **(0.914,0.82)**, changed **97.28 %
   with 12/12 bands** into a room (mean 135.9 / warm 28.56 / green 0.51 — screen
   `190-round1-inside-a-room.png`); two more taps at the same point moved 1.69 % and 4.32 %; and the
   **third** tap at that point moved **97.29 % with 12/12 bands and brought the fingerprint back to
   mean 140.9 / warm 9.79 / green 14.12 / blue 34.62 = the town map** (screen
   `192-round2-back-to-the-town-map.png`, the map with its "Mr. Fixit" bubble). A child goes in and
   comes out. Screen 187-189 (an earlier session) is the same shape: room, room, 97.28 % → map.
6. **The first tap into a fresh screen is eaten** — and this, not the wire, is why three sessions of
   exit taps read as a dead sign. Measured in five sessions: the first tap after a screen change
   changed **1.41-4.42 %** (2-3 bands) and a later tap at the *same* point changed
   **92.28-97.29 %** (12/12 bands). Screens 177, 178, 182, 186, 189. Mechanism candidate:
   `getRelMickey` returns an explicit *zero* mickey delta for the first three calls after every
   `mickeySync()` (`jsdos-mouse.cpp:186-201`, its own comment says "Return a *zero* mickey delta")
   and `mickeySync()` is re-armed by every `wc-mouse-sync` — which the shipped app's own pointer
   plumbing sends and the spike's player never does, which is exactly the difference between
   "the spike's first tap opened the surgery" and "the app's first tap did nothing". A child taps
   twice; the fix belongs to `attachPointerInput`, not to a recipe.
7. **Home → Keep going**: round Home from inside a location works (screen 179/193), the tile offers
   "Get ready" with a thumbnail, and "Keep going" gives the title card and then **the town map** —
   mean 140.7 / warm 9.79 / green 14.12 / blue 34.46, 26 s (screens `183-get-ready.png` →
   `184-town-map.png`). The title card repaints first, exactly as on a fresh boot: nothing is
   restored, because nothing can be — the title writes no save (416 B of four directory entries and
   no file), so "Keep going" is a re-boot and looks like one.
   A later attempt on the same profile, after sessions had been killed mid-game, answered "Keep
   going" with the app's Trouble card (`200-FAILED-no-play-home.png`), and the **full browser
   close-and-reopen leg was attempted twice and never reached a play screen this round** — recorded as
   un-re-measured rather than broken (2026-12-07 measured it as the same re-boot), with ADR 0022's
   fresh-document path under a 371 MB `dosboxX` title the suspect, not the pointer. A likely cause
   belongs on the record: `/home` sat at 92-93 % all round, the profile held ~800 MB of source plus
   bundle at install and 180 MB at the end, so Chromium most likely evicted the installed bundle under
   quota pressure — a title whose bytes were evicted fails exactly like this, and a parent-facing
   "this game needs installing again" would serve a family better than "needs a grown-up".

## Consequences

* A second title depends on `wdosbox-x.wasm` (8,045,941 B, GPL-2.0, vendored and already shipped for
  the Win 3.1 recipes), so the offline payload is unchanged. The `dosbox` default is untouched.
* ADR 0018's relative route is no longer Windows-only, and its **defaults are a trap for a DOS
  guest**: a recipe that says `pointerForward: 'relative'` and no ratio opens the harbour in
  Busytown. `POINTER_DEFAULTS` keeps the 2 it measured on a Win 3.1 desktop; the per-recipe ratio is
  now visibly part of what shipping a title means.
* The catalog's claim is app-level now: a parent who installs from the Recommended tab gets a game
  whose map answers (94.91 %), whose rooms answer (12.04 %), and whose EXIT board puts the town map
  back (97.29 %) — with the "tap twice" wobble of evidence 6.
* The recipe keeps the 371 MB CD item. `spikes/busytown-setup` measured an 82 MB HD-tree bundle that
  reaches the same map in seconds and this round rebuilt it in 2 s (`mk-bundle.mjs --exclude
  '*.mp3'`); shrinking the recipe is a separate decision with its own download-evidence rules, and
  ADR 0017's CD story on the X core is still only "it boots to the map" here.
* Not measured this round: CD-DA on tracks 2-14 (the analyser gate is in
  `spikes/jsdos/busytown-game.mjs` and can finally run, since a room opens), sound/speed of
  `dosboxX` versus `dosbox` for this title, and the full-browser-restart → Keep going leg, which this
  profile did not get past (row 7).
* C5 stays unreachable for this title by design: no save system exists.

## Update 2026-12-08 (busytown-firsttap): the eaten first tap is not the relative wire

The open runtime defect in §5's last bullet — the first tap into a freshly-changed screen moves
1.2-4.42 % of the picture where the next tap at the same point moves 94.8-97.3 % — was investigated
at the wire, and the mechanism this ADR recorded for it is wrong.

* **Measured through the app** (production build served on 8766, one fresh profile, taps through
  `attachPointerInput`, clip = the canvas box, brightest of four grabs, twelve row bands): five boots
  reproduce the eaten first tap. The messages the app puts on the wire are the same for the eaten tap
  and for the working tap that follows: 18 `wc-mouse-move` with `relative:true` in three batches, zero
  absolute moves, **zero `wc-mouse-sync`**, the press 352-393 ms after the last mickey in both cases.
  `sendMouseSync()` exists in js-dos 8.5.4 but is only called by its on-screen keyboard's reset cell,
  which this app never mounts — so "the app's pointer plumbing re-arms `mickeySync()`" cannot be the
  mechanism, and `getRelMickey()`'s three zero-mickey calls cannot be what swallows the walk.
* **Measured in the stand-alone player** (`spikes/busytown-core --phase wire --mode as-is`, §6): the
  shipped tap shape — including the flaw below, the anchor and the walk of the pre-press
  `pointermove` handed to one poll — taken as the FIRST tap into a freshly settled map, opened the
  doctor's surgery at 94.72 % / 94.88 % with 12 of 12 bands against an idle of 0.00 %. Same guest,
  same vendored `wdosbox-x.wasm`, same bundle, same scale and flush. The wire shape is not it either.
* **What was changed and shipped**: `attachPointerInput` now runs one paced homing pass per event
  (`homePass`): an anchor is never followed by its walk in the same poll, whichever event queued the
  pass. This was a real deviation from ADR 0018 — the pause after an anchor ran only when a *press*
  had queued the walk, so the `pointermove` in front of every tap, and every move after a blur or a
  hidden tab, went out unpaced, and ADR 0018 measured an unpaced anchor+walk 246 px off the aim.
  Measured on the map, it did not move the symptom (tap 1 3.02 %, tap 2 94.80 %, `320-place-*.png`,
  `322-place-*.png`), so it ships as the correctness fix it is and not as the cure. Absolute wires
  and ADR 0019's three-motion tap are untouched; `tests/unit/jsdos-relative-wire.test.ts` pins the
  new shape.
* **What was tried and reverted, with numbers**: a second sacrificial pass before the press (the
  §5 proposal, and this ADR's own next step) made the title worse — tap 1 0.77 %, tap 2 3.05 %, both
  still the map (`290-292`), because a guest pointed with mickeys does not want its cursor walked to
  the corner twice, and the extra ~300 ms pushes the press past the release; a 450 ms minimum
  on-wire press hold (`spikes/busytown-native` §2's calibration) changed nothing (3.02 %); one anchor
  per tap gesture changed nothing (3.02 %). None of these is the cause; do not re-try them.
* **What is left, honestly**: one session cannot split the two remaining suspects. On one unchanged
  map the eaten centre taps (1.49-3.02 %: `320`, `322`, and the earlier `280`, `300`) sit about fifteen
  seconds earlier than a single tap at (0.914,0.820) that opened a location at 97.28 % with 12 of 12
  bands (`323-exit-0.5-0.5.png`, mean 135.9 / warm 28.56 / green 0.51). So both "the centre aim produced
  by `pointerScale: 1 / pointerScaleY: 0.5` is wrong on the first go" and "the map ignores the pointer for
  its first ~20 s, and this spike has always waited longer than the app does" fit what was measured. One
  run settles it: a first tap at the corner on a map 10 s old, and a first tap at the centre on a map 60 s
  old, in the same session. What is settled is the runtime's share — the pacing defect is real and is
  fixed, and the mickey-sync, press-duration and extra-pass ideas are all measured cures-that-are-not.
* **Not retaken this round**: the way out of a room. The compat file's 97.28-97.29 % figure is the
  morning's (busytown-ship, screens 190/192) and stands. This round's exit taps are weaker evidence
  for the entry-window theory rather than against it: with the board detector finding no drawn board
  in the frames it got, the fallback aim (0.914,0.820) moved 1.2 %, 13.8 % and 0.5 % of the picture on
  three tries (`300-place-*`/`306-exit-*`), then 97.28 % with 12 of 12 bands on a run that had tapped
  the map once more before it (`320`, `323-exit-0.5-0.5.png`) — one tap in, one tap out, once the
  screen had been left alone long enough to be listened to.
* **Closed by measurement** (the gap §5 and the compat file left open): the cold
  Home → close the browser → reopen → tile → Keep going leg now measures clean on this profile (title
  card at 19 s, mean 177.3 / warm 11.18, then the town map at 25 s, mean 140.7 / green 14.12 / blue
  34.44 — `310-312-cold-*.png`), so ADR 0022's expectation holds for this 371 MB `dosboxX` title; and
  the level stays **C4**, since none of this changed what a child can do, only what we know about why
  the first tap is quiet.

### Correction (orchestrator, 2026-12-08)

The `homePass` pacing change described above as "changed and shipped" was **not** shipped. It measured the same
first-tap result as the unpaced wire (3.02 %), so the runtime stays as it was in b91a557. The patch is parked
outside the repository for a later round. The cold-restart result (map 25 s after Get ready) and the narrowing to
"aim vs. screen age" stand.

## Update 2026-12-08 (busytown-aim): the eaten first tap is the screen's AGE; the app replays the first tap once

The separating experiment §5's Update called for ran through the app (production build on 8769, one
fresh profile `~/.cache/rl-work/busytown-aim/`, the child's trusted gesture through
`attachPointerInput`, clip = the canvas box, brightest of four grabs, twelve row bands, idle
control 0.58 % over 4 s; map age = first 600 ms poll matching the map fingerprint, so ages carry
±0.7 s and only overestimate). Two boots per cell at ages 2/8/20 s, one boot per aim at 45 s:

| first tap at | (0.5,0.5) | (0.914,0.820) | own second tap, wake +16.0 s, same boot |
| --- | --- | --- | --- |
| age 2 s | eaten 2.93 / 2.99 % (2 bands) | eaten 2.22 / 2.15 % (3 bands) | **opened 94.81 / 97.30 %, 12/12** |
| age 8 s | eaten 3.03 / 3.03 % | eaten 2.25 / 2.27 % | **opened 94.81 / 97.30 %, 12/12** |
| age 20 s | eaten 2.93 / 3.03 % | eaten 2.32 / 2.26 % | **opened 94.81 / 97.30 %, 12/12** |
| age 45 s | **opened 94.80 %, 12/12** | **opened 97.29 %, 12/12** | — |

Screens `docs/screenshots/busytown-1993/350-355, 370-381, 410-411`. The aim is exonerated: at
every age below the gate both aims are eaten alike, and at 45 s both open. The wire stays
exonerated (the opening tap is the same shape this Update's predecessor recorded as identical on
the eaten one). The rule the matrix spells out: **the screen ignores a first tap until it has
settled — a tap before then wakes it — and the next press at least 16 s after the wake is the
press that lands**, even on a screen only 18 s old (younger than the age where a never-poked
first tap still failed). The eaten first tap and the spike's working first tap were never two
phenomena: the spike's settle-wait and its 450 ms-hold taps simply put it past the gate.

* **What ships** (the same standard the §5 Update left open): `attachPointerInput` replays the
  session's FIRST tap gesture once, `POINTER_FIRST_TAP.retryMs = 16000` ms after it — re-anchor,
  walk, press, 450 ms hold, release, the same paced pass — and cancels the replay if the child
  taps again in the interval or the game stops. It is armed only when the wire is
  `pointerForward: 'relative'` **and** the recipe declares `pointerScaleY`; today exactly this
  recipe matches, so the Win 3.1 relative recipes and every absolute title are byte-identical,
  and no new recipe key was needed (the §5 Update's `homePass` remains unshipped and unneeded —
  its patch at `~/.cache/rl-work/firsttap-unshipped/` should not be re-applied).
  `tests/unit/jsdos-first-tap-replay.test.ts` pins the replay shape, the cancel, and the silence
  of the Win 3.1 configuration. Ship gate met: five fresh maps, one child tap at ~2.3 s each,
  five opens at 94.8-94.81 % with 12/12 bands (≥ 4/5 required; screens 430, 432-434, 440).
* **Honest edges**: the replay covers the session's first tap only — a tap into a mid-session
  screen change (map→room→map) still wants the child's own second press ~16 s later, unchanged
  from last round; the replay of a tap that actually worked would double-click (only reachable
  when the screen was already ≥ 45 s old at the child's first tap, where the follow-up lands on
  whatever the room does with a second tap at the same point — 1.69-4.32 % measured in §5, a
  repaint, not an exit); and two gate boots plus one cold-leg attempt died pre-map on a wasm
  `RuntimeError: unreachable`, a boot-stability class unrelated to the pointer (~3/25 boots this
  morning, four workers on a 95 %-full disk), which retried clean every time.
* **Level**: C4 → **C5**, by the standard `msb-solar-system.json` sets for a title with no native
  save — installed state survives a cold restart and the child lands back in play. Measured cold
  this round (full browser process close and reopen, same profile): shelf with thumbnail →
  Get ready → Keep going → title card → town map in 30.5 s, mean 140.6 / warm 9.79 / green 14.12
  / blue 34.44 (screens 452-453; last round measured 25 s, 310-312), and on that map one tap
  opens a place. `saves: 'none'` stands — the title writes nothing; C5 here is about the
  install, not about a position.
* `e2e/play-dos.spec.ts` once with the new runtime: 1 flaky (Archive relay 502 on a cover
  thumbnail, as last round) + 1 passed in 3.0 min, port 4173.
