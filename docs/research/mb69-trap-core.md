# Math Blaster 6-9: first-launch wasm trap, `core=auto` vs `core=normal`

Date: 2026-12-20  
Recipe: `math-blaster-6-9` (Windows 3.1, js-dos/DOSBox-X)

## Setup

The app was built from `git archive HEAD` at `b8f47fd` in
`~/.cache/rl-work/mb69-trap/src`, with the repository's `node_modules` symlinked in.
`pnpm -s build` completed successfully. The production output was served from
`server/serve.mjs` on `127.0.0.1:8871`.

One persistent Chromium profile was used. The title was installed once from **Add games**,
approved, and reached `ready` in 136 s. Its launch record points to
`games/math-blaster-6-9/bundle/game.jsdos`; the bundle is 240,463,215 bytes as installed.
The DOSBox configuration is inside that ZIP at `.jsdos/dosbox.conf`, not in the IndexedDB
`games.launch` object. The launch object's relevant fields were `bundlePath`, `bundleUrl`,
`backend: "dosboxX"`, and the recipe's `launchSteps`.

## Configuration under test

The complete `[cpu]` sections read from the two bundle variants were:

**Arm A — as installed (`core=auto`)**

```ini
[cpu]
core=auto
cputype=auto
cycles=auto
cycleup=10
cycledown=20
integration device=true
```

**Arm B (`core=normal`)**

```ini
[cpu]
core=normal
cputype=auto
cycles=auto
cycleup=10
cycledown=20
integration device=true
```

Only `core` changed; the other configuration sections, including `[dosbox] memsize=16` and
`[autoexec]`, were preserved. Arm B is 240,463,217 bytes, two bytes larger than Arm A. The full
rewritten archives passed ZIP CRC verification with 179 entries. Later arm switches rewrote
only the conf-containing ZIP tail and verified the new tail byte-for-byte after writing it
back to OPFS; js-dos's regenerable bundle cache was cleared at each switch.

## Launch method and measurement definitions

- **context**: `page.goto('about:blank')`, close the persistent browser context, and launch a
  new context with the same profile before tapping the shelf tile. This is the closest
  available fresh-first-launch condition without reinstalling.
- **inline**: return to the shelf in the same page/context and tap the tile again. Two such
  launches were recorded for each arm.
- If **Get Ready** appeared, **Start over** was selected; no saved generation was restored.
  No guest key or pointer input was sent by the harness.
- Trap times come from the app's IndexedDB `logs` rows named `js-dos: the emulator crashed`.
  Multiple times in one row include the automatic relaunch. **Auto relaunch** comes from the
  app's `started it again` log; **Trouble** is the child-visible Trouble card.
- The trap window is 90 s. Because this recipe has a long scripted launcher, picture observation
  continued to 270 s. Times are milliseconds from the actual session start (`sessionAt`, after
  Start over if that card appeared).
- At 60 s every launch that survived was still in the scripted loading phase. Hidden WebGL
  canvas readback was not accepted as a picture: the repository's `frame-proof.ts` documents
  that this readback is empty even on healthy sessions. Raw canvas samples are retained in the
  JSON, but the picture column uses full-viewport screenshots analyzed programmatically after
  the phase becomes `playing` and the loading cover is gone. The central 80% of the game canvas
  is sampled; a picture counts as non-black when its mean is greater than 0.5 and more than
  0.1% of sampled pixels have mean channel value greater than 12. This is a pixel result, not
  a semantic identification of the player roster.

The formal data is `~/.cache/rl-work/mb69-trap/formal-launches.jsonl` (20 rows), with console,
worker, and app-log evidence in `measure-raw.jsonl` and the same JSON rows. Earlier harness
warm-up files are separate and are not included in these totals.

## Per-launch results

### Arm A (`core=auto`) — context restart

| # | Trap ms (all traps) | Auto relaunch | Trouble | Reached picture |
|---:|---|:---:|:---|:---|
| 1 | 12405 / 35341 | yes | yes @ 45783 ms | no — Trouble |
| 2 | none | no | no | yes @ 242221 ms |
| 3 | 18307 | yes | no | yes @ 270015 ms |
| 4 | none | no | no | yes @ 249213 ms |
| 5 | 6672 / 23155 | yes | yes @ 33476 ms | no — Trouble |
| 6 | none | no | no | yes @ 237697 ms |
| 7 | none | no | no | yes @ 245884 ms |
| 8 | 13673 | yes | no | yes @ 261337 ms |

### Arm A (`core=auto`) — same-page relaunch

| # | Trap ms (all traps) | Auto relaunch | Trouble | Reached picture |
|---:|---|:---:|:---|:---|
| 1 | none | no | no | yes @ 238584 ms |
| 2 | 9632 / 26776 | yes | yes @ 37214 ms | no — Trouble |

### Arm B (`core=normal`) — context restart

| # | Trap ms (all traps) | Auto relaunch | Trouble | Reached picture |
|---:|---|:---:|:---|:---|
| 1 | none | no | no | yes @ 237599 ms |
| 2 | 10773 | yes | no | yes @ 262147 ms |
| 3 | 17202 / 44114 | yes | yes @ 54325 ms | no — Trouble |
| 4 | 23413 | yes | no | no within 270000 ms |
| 5 | 25708 | yes | no | no within 270000 ms |
| 6 | none | no | no | yes @ 247357 ms |
| 7 | 26559 / 51592 | yes | yes @ 62175 ms | no — Trouble |
| 8 | none | no | no | yes @ 246344 ms |

B4 and B5 ended the 270 s observation still in launcher step `11/12`; they are not counted as
pictures reached. B3 and B7 ended on Trouble.

### Arm B (`core=normal`) — same-page relaunch

| # | Trap ms (all traps) | Auto relaunch | Trouble | Reached picture |
|---:|---|:---:|:---|:---|
| 1 | none | no | no | yes @ 246144 ms |
| 2 | 9869 | yes | no | yes @ 261891 ms |

## Totals

| Arm | Kind | Launches | With at least one trap | Trap events | No trap within 90 s | Auto relaunch | Final Trouble | Picture reached |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| A (`core=auto`) | context | 8 | 4 | 6 | 4 | 4 | 2 | 6 |
| A (`core=auto`) | inline | 2 | 1 | 2 | 1 | 1 | 1 | 1 |
| B (`core=normal`) | context | 8 | 5 | 7 | 3 | 5 | 2 | 4 |
| B (`core=normal`) | inline | 2 | 1 | 1 | 1 | 1 | 0 | 2 |

Across both launch kinds, Arm A has 5 trapping launches of 10 and Arm B has 6 of 10. The
context-restart picture times overlap between arms; B4 and B5 had no picture by 270 s, while
A3's picture was recorded at 270.015 s.

## Conclusion

In these 20 launches, `core=auto` produced 4 trapping context restarts out of 8 (6 trap events),
while `core=normal` produced 5 out of 8 (7 events); automatic relaunch occurred in 4 and 5 of
those 8 launches respectively, and a visible non-black picture was reached in 6 versus 4. Each
same-page pair contained one trapping launch. The observed picture times overlap, and B4/B5
were still at launcher step 11/12 at the picture deadline. These small, sequentially batched
counts do not establish that either CPU core removes or causes the wasm trap.

## Re-measure after ADR 0038 (2026-12-20)

Build and install: a fresh `git archive HEAD` at
`7b4d0eb73500f1fab5f31ce2e0d0a03a549709f17c7f0264196d0af5d60a8dda`
was built in `~/.cache/rl-work/mb69-trap/src` with the repository's `node_modules`
symlinked and `pnpm -s build` completed successfully. `server/serve.mjs` served that
build from the repository root on `127.0.0.1:8871`. A fresh Chromium profile was used;
Math Blaster 6-9 was installed once from Add games (Recommended), approved, and reached
`ready` in 87 s. Its launch record points to
`games/math-blaster-6-9/bundle/game.jsdos` (240,463,215 bytes as installed). The bundle
and its configuration were not edited; the HEAD recipe generates `core=auto`.

Method: the same context-restart method as Arm A above was used, with a new browser
context over the same installed profile for each of 10 launches. Each launch was observed
until Trouble or 300 s; after the first accepted picture, monitoring continued for later
traps or Trouble. Trap times are milliseconds from the harness session start (after Start
over if that card appeared), and include every `js-dos: the emulator crashed` row. Auto
relaunch is the count of the app's `started it again` warn-log rows. Trouble is the
child-visible `trouble-screen`. Picture detection is the same full-viewport PNG analysis
as above: the central 80% of the game canvas, mean greater than 0.5 and more than 0.1% of
sampled pixels with mean channel value greater than 12. This is a pixel result, not a
semantic identification of the player roster. No guest key or pointer input was sent by
the harness.

| # | Trap ms (all traps) | Auto relaunches | Trouble | Reached picture within 300 s |
|---:|---|---:|:---|:---|
| 1 | 9005 / 26050 | 2 | no | yes @ 275659 ms |
| 2 | 9807 / 27821 | 2 | no | yes @ 275706 ms |
| 3 | none | 0 | no | yes @ 238503 ms |
| 4 | 12923 | 1 | no | yes @ 263185 ms |
| 5 | 13200 | 1 | no | yes @ 264150 ms |
| 6 | 11115 | 1 | no | yes @ 259613 ms |
| 7 | 10131 | 1 | no | yes @ 257071 ms |
| 8 | 8351 | 1 | no | yes @ 257966 ms |
| 9 | 9548 / 27718 / 44235 | 2 | yes @ 54506 ms | no — Trouble |
| 10 | none | 0 | no | yes @ 237201 ms |

Totals:

| Launches | With ≥1 trap | Trap events | With ≥1 auto relaunch | With exactly 2 auto relaunches | Trouble count | Picture count |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 8 | 12 | 8 | 3 | 1 | 9 |

Load average (`uptime`):

- Start, immediately before launch 1: `01:48:12 up 18 days,  2:07,  2 users,  load average: 6.08, 10.35, 13.38`.
- End, after launch 10: `02:35:54 up 18 days,  2:55,  2 users,  load average: 7.56, 8.07, 9.04`.

In these 10 launches, 8 had at least one trap (12 trap events), 3 used two automatic
relaunches, 1 showed Trouble, and 9 reached a picture within 300 s. Launch 9 used both
relaunches, trapped a third time, and ended on Trouble; launches 1 and 2 also used both
relaunches but reached pictures. These are the observed counts for this run, not a
CPU-core comparison.
