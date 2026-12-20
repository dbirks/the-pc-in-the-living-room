# 0038. An early emulator trap gets up to two automatic relaunches per tap

Status: Accepted
Date: 2026-12-20
Amends: 0030 (its "one relaunch" mitigation; 0030's measurements stand) and the shared budget of 0028/0030

## Context

ADR 0030 answers an early wasm trap (before the child's first key or tap, nothing saved) with one
automatic relaunch, sharing ADR 0028's single relaunch for a black stage. That assumed a trap rate of
about one launch in five (5 of 26, 2026-12-10).

Math Blaster 6-9 traps far more often. On 2026-12-20 a measured run of 20 launches through the app
(docs/research/mb69-trap-core.md) recorded:

- the trap is DOSBox-X's own `RuntimeError: null function` in the emulator worker, 6.7–35 s in;
- 5 of 10 launches trapped with `[cpu] core=auto` and 6 of 10 with `core=normal`, so the CPU core is
  not the cause, and the trap is not limited to the first launch after an install;
- with one relaunch, 3 of the 10 `core=auto` launches still ended on the Trouble screen, because the
  relaunch trapped as well.

The machine was heavily loaded during that run (load average around 19), which may raise the rate.
Fixing the trap needs a change to the vendored js-dos/DOSBox-X build, which this project does not make.

## Decision

One counter per tap (reset by each fresh ask, as before) replaces the single flag in
`src/child/PlayScreen.tsx`:

- a black stage (ADR 0028) is relaunched only if nothing has been relaunched yet;
- an early trap (ADR 0030, same conditions: before the child's input, nothing saved, the session on
  screen) is relaunched while the count is below `EARLY_TRAP_RELAUNCHES = 2`.

So a tap never puts more than three boots in front of the child, and the parent's log gets one warn
row per relaunch, as before.

## Consequences

- If each launch traps on its own with probability p, a tap ends on Trouble with probability p³
  instead of p²: about 1 in 8 instead of 1 in 4 at the rate measured for Math Blaster 6-9, and under
  1 % at ADR 0030's 19 %. Measured after the change: see the last section.
- A trapping game can make the child wait through up to three boots; each trapped boot costs the
  6.7–35 s before its trap lands.
- The trap itself is unchanged. Math Blaster 6-9 stays below C5, and its compatibility entry says so.
- Tests: tests/unit/play-crash-relaunch.test.tsx (a second early crash is relaunched, a third is
  Trouble; a wedge then a crash relaunches once more; a black stage after a crash relaunch is Trouble).

## Measured after the change (2026-12-20)

10 launches of Math Blaster 6-9 on `7b4d0eb`, a fresh install, load average 6–10
(docs/research/mb69-trap-core.md, "Re-measure after ADR 0038"): 8 launches trapped at least once (12 traps),
3 used both relaunches, 1 ended on Trouble (it trapped a third time), and 9 reached the game's picture.
Before the change, 3 of 10 ended on Trouble.
