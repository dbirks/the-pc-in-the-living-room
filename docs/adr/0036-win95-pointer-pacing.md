# 0036. Windows 95 pointer pacing: every mickey packet 30 ms apart, anchor included

Status: Accepted
Date: 2026-12-20
Relates to: 0018 (the relative-mickey wire this paces), 0033 (the Windows 95 runtime)

## Context

ADR 0033 put DK My Amazing Human Body on a prepared drive, and its taps landed
up to about guest x 400 and wrong further right. Measured through the app on
2026-12-19, a tap aimed at x 450 landed at 505, at 547 at 274, and at 600 at
87 (`docs/research/win95-pointer.md`, "Why production taps miss past x≈400").
The right-hand third of the screen, including DK's "Take me apart", never took
a tap. The same numbers were seen with any pause between moves, so the pause
was not the missing piece.

The measurements, taken on bare Windows 95 at 640x480 with acceleration on,
are in `docs/research/win95-pointer.md`. The guest's law is simple, per packet
and per axis ("Response curve — one paced packet, acceleration ON"):

- m mickeys move m px when m ≤ 2, and 2m px when m ≥ 3. For m = 1…10 the
  cursor moved 1, 2, 6, 8, 10, 12, 14, 16, 18, 20 px on both axes.
- Packets are signed bytes. A packet of 274 arrived as 18 and moved +36 px
  (2 × 18), measured 4/4. Every chunk must therefore be ≤ 127; 120 is safe.

The failure was spacing, not scale. Back-to-back packets are dropped or
desynchronised by the guest once a burst reaches three ("Anchor and burst
law — packet spacing is everything"):

- A burst of 9 × (−120, −120) packets, the anchor that pins the cursor to
  (0, 0), landed at (248, 28) with a 0 ms gap and at (0, 1) with any gap of
  16 ms or more.
- A burst of 3 × (−120, −120) at gap 0 landed at (92, 1) instead of (0, 0);
  bursts of 5, 9 and 20 at gap 0 also lost motion. Any gap ≥ 16 ms made every
  burst exact, up to 20 packets.
- Three 120-mickey walk packets at gap 0 landed at (208, 1) instead of the
  clamped 639.

The app sent the anchor as one synchronous batch and paced only the walk with
`pointerStepMs`, so the anchor landed at a chaotic offset while the app
believed it was at (0, 0), and walks of three or more packets lost motion on
top of that. That is why adding a pause between moves changed nothing.

## Decision

Pace every packet, the corner anchor included, 30 ms apart. The Windows 95
pointer keys live in one place, `src/runtime/win95-pointer.ts`:

- `pointerForward`: `relative` (ADR 0018's wire).
- `pointerScale`: 2.
- `pointerStepMs`: 30. Any gap ≥ 16 ms measured exact; 30 ms is the value
  validated in the sweep below.
- `pointerChunkMickeys`: 120.

`pointerFlushMs` stays 150, as before; it is not one of these keys.

In `src/runtime/jsdos.ts`, `walk()` now sends the anchor one packet at a time
with the same 30 ms wait as the walk, instead of one `sendBatch` call. And
`start()` applies these keys over the launch config stored at install, for
disk-mode `dosboxX` sessions only (`disksOf(stored) !== null` and
`backend === 'dosboxX'`). A game installed before this change therefore plays
with the current pointer numbers without being reinstalled. The change landed
in commit `9d37faf`.

No guest-side change is needed: the recipe works with acceleration on, and
the registry attempt to turn acceleration off did not take effect, so there
are no verified acceleration-off numbers to ship against
(`docs/research/win95-pointer.md`, "Acceleration off").

## Evidence

The paced recipe was validated on the bare guest with acceleration on, no
registry change: scale 2, chunk 120, anchor and walk each one packet every
30 ms, flush 150 ms ("Validation sweep — paced recipe, acceleration ON").

- 30 runs (10 targets × 3 trials): every landing within 1 px of target.
  x = 100, 300, 400, 500, 547, 600 and 630 at y = 240; y = 20 and 470 at
  x = 300.
- The one miss by a pixel is arithmetic, not loss: 547 / 2 = 273.5 rounds to
  274 mickeys, which is 548 px. Odd targets at scale 2 cannot do better.

In the app, on 2026-12-20, DK My Amazing Human Body's "Take me apart" took
the tap (`docs/screenshots/dk-win95/app-05-take-me-apart-tap-lands.png`) and
a tap in the bottom-right corner landed
(`docs/screenshots/dk-win95/app-07-bottom-right-tap-lands.png`).

## Consequences

- A tap takes longer. At 640x480 the anchor is 9 packets (overscan 968
  mickeys in chunks of 120) and a far-corner walk is 4 packets (320, 240
  mickeys, sent diagonally). That is 13 packets × 30 ms = 390 ms of pacing,
  plus a 150 ms flush after the anchor and a 150 ms flush after the walk:
  690 ms before the press. A tap near the corner costs less, in proportion
  to its walk.
- Stored launch configs no longer decide the pointer for Windows 95 games.
  Play overrides `pointerForward`, `pointerScale`, `pointerStepMs` and
  `pointerChunkMickeys` from `src/runtime/win95-pointer.ts` on every start,
  so a future pointer fix reaches installed games without a reinstall.
- DOS games are unchanged. The override applies only to disk-mode `dosboxX`
  sessions; every other guest keeps the launch config it was installed with,
  and ADR 0018's relative wire is untouched.
- The 30 ms value is a floor with margin, not a tuned optimum: 16 ms already
  measured exact. If a future guest needs a different gap, it is one number
  in `src/runtime/win95-pointer.ts`, and the sweep above is the test to
  re-run.
