# Windows 95 guest: relative PS/2 pointer response curve, anchor law, planner settings

Measured 2026-12-19/20 against bare Windows 95 (`?img=/os/drive-c.img&hdd2=none&cd=none`,
640x480) in the js-dos spike (`win95-dosboxx/www`, driver `~/.cache/rl-work/win95-pointer/idrive.mjs`,
CTRL 9420). All numbers below are measurements from that guest, not estimates. Scripts and raw
`*-out.json` results live in `~/.cache/rl-work/win95-pointer/`. The app code
(`src/runtime/jsdos.ts`, ADR 0018) was read, never modified.

## TL;DR — recommendation

**Ship the paced recipe; it needs no registry change and was validated at ≤1 px error.**

| setting | value | status |
|---|---|---|
| `pointerScale` | **2** | validated (POINTER_DEFAULTS already 2) |
| `pointerChunkMickeys` | **120** | validated (hard cap: every packet component must be ≤127, signed byte) |
| `pointerFlushMs` | **150** | keep as-is (wait after anchor and after walk) |
| `pointerStepMs` | **30** | validated walk pacing (any gap ≥16 ms works; 30 ms chosen) |
| anchor batch | **pace it too**: send the 9 anchor packets ≥16 ms apart (use the same 30 ms) | **this is the fix** — today `sendBatch(anchor)` fires them back-to-back |

Validation (acceleration ON, `validate-on.js`, 10 targets x 3 trials = 30 runs): every landing
within **1 px** of target (x = 100, 300, 400, 500, 547→548, 600, 630 at y = 240; y = 20 and 470 at
x = 300). The +1 px at 547 is inherent: 547/2 rounds to 274 mickeys = 548 px.

**Root cause of the production bug** (taps right up to x≈400, wrong beyond; 547→274, 600→87):
mickey packets sent back-to-back (gap 0) are dropped or desynchronized by the guest's 8042 path once
a burst reaches 3 packets. The app's anchor batch (9 packets, one synchronous loop) lands at a
chaotic offset instead of (0,0), and gap-0 walks of ≥3 packets lose motion. `pointerStepMs` only
paces the *walk* — the anchor batch is still sent back-to-back — which is why adding an 80 ms pause
"changed nothing". Details and tables below.

**Acceleration off**: the standard registry values are
`HKCU\Control Panel\Mouse` → `MouseSpeed="0"`, `MouseThreshold1="0"`, `MouseThreshold2="0"`.
The import attempted in this spike environment did **not** take effect (the curve after reboot was
byte-identical to acceleration ON), so there are no verified accel-off numbers here; the paced
recipe works with acceleration ON and is the recommendation. See "Acceleration off" below.

## Method

- **Cursor probe** (no image recognition needed): screenshot → send (+30,0) then (0,30) mickeys →
  screenshot → diff the two frames (per-pixel channel-sum > 90, cluster changed cells within 24 px)
  → the *old* glyph position is the first cluster = where the cursor was. The Win95 arrow is an
  11x19 white glyph with its hotspot at the top-left pixel, so cluster boxes read position directly.
  Settle ≥400 ms before every screenshot; the probe itself adds (+60,+60) px, accounted for.
- **Packets**: `ci.sendMouseRelativeMotion(dx, dy)`; each component is a **signed byte** — a packet
  of 274 arrived as 18 and moved +36 px (2x18), measured 4/4 (`walklaw.js`, `1pkt`). So every
  chunk must be ≤127; 120 is the app's cap and is safe.
- **Acceleration state**: ON throughout (default Win95 mouse settings; see "Acceleration off").
- Axes are independent (tested diagonals vs single-axis: `axes.js`, `law-out.json` `xy33`/`xy11`/`xy1010`),
  and negative motion mirrors positive (clamped at the screen edge).

## Response curve — one paced packet, acceleration ON

Single packets of m mickeys on one axis, ≥450 ms apart, cursor position tracked by diff. X from
`law-off.js` (start (400,200)), Y from `ylaw2.js` (start (200,100)). Both axes give the same law:

**m mickeys move m px when m ≤ 2, and 2m px when m ≥ 3** (per packet, per axis; magnitude-based).

| m (mickeys) | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| px moved, X axis | 1 | 2 | 6 | 8 | 10 | 12 | 14 | 16 | 18 | 20 |
| px moved, Y axis | 1 | 2 | 6 | 8 | 10 | 12 | 14 | 16 | 18 | 20 |

Raw cumulative X boxes (left edge) after each packet: 400, 401, 403, 409, 417, 427, 439, 453, 469,
487 (`law-off-out.json`; boxes merge because dx < glyph width 11 for all m ≤ 10). Raw Y box top
edges: 100, 101, 103, 109, 117, 127, 139, 153, 169, 187 (`ylaw2-out.json`).

Large packets and mixes (from (0,0), paced anchor, `walklaw-out.json`, 4 trials each, all identical):

| walk (mickeys, gap 0) | landed (px) | expected | verdict |
|---|---|---|---|
| (120,0),(120,0) | (480,1) | 480 | exact, 4/4 (gap 8 ms: also 4/4) |
| (120,0),(0,120),(34,0) | (308,240) | (308,240) | exact, 4/4 — axes independent, 34→68 px |
| (274,0) | (36,1) | 36 | exact — 274 wraps to 18 (signed byte), 2x18=36 |
| (120,0),(120,0),(120,0) | (208,1) | 639 (clamped 720) | **lost** — see burst law |

So 120 mickeys → 240 px (the app's scale-2 assumption holds), and the 2x rule keeps holding up to
the packet cap; the only non-linearity is the signed-byte wrap past 127.

## Anchor and burst law — packet spacing is everything

The anchor is a burst of (−120,−120) packets that clamps the cursor to (0,0). How the guest handles
that burst depends entirely on the gap between packets.

**Anchor burst, 9x(−120,−120), from mid-screen** (`gaplaw.js`; cursor was at (300,80), probe moved
it to (360,140); result = position after the burst, should be (0,0)):

| gap between packets | 0 ms | 16 ms | 33 ms | 50 ms | 100 ms |
|---|---|---|---|---|---|
| landed | (248,28) | (0,1) | (0,1) | (0,1) | (0,1) |

**Burst of k identical (−120,−120) packets, gap 0**, from (300,80) (`burstlaw.js`; all should clamp
to (0,0) from k=2 on):

| k | 1 | 2 | 3 | 5 | 9 | 20 |
|---|---|---|---|---|---|---|
| landed | (60,1) | (0,1) | (92,1) | (124,1) | (188,1) | (108,1) |
| verdict | exact | exact | lost | lost | lost | lost |

Gap-0 bursts of ≤2 packets are processed perfectly; from k=3 the guest mis-processes the stream —
the landed position is chaotic (not a clean multiple of the packet: k=3 applied only −208 px, less
than one full −240 px packet, i.e. packets are dropped *and* desynchronized). One gap-0 3-packet mix
escapes ((120,0),(0,120),(34,0) → exact, 4/4), so gap-0 bursts of ≥3 packets are **unreliable**,
not deterministically lost. Any gap ≥16 ms made every burst exact in every test (k up to 20,
16/33/50/100 ms). The production recipe uses 30 ms.

**Mechanism** (source: `caiiiycuk/emulators` — the js-dos 8.x emulator backends; copies of the
relevant files are in `~/.cache/rl-work/win95-pointer/`):

- js-dos queues mouse events and drains them **once per frame** (`jsdos-events.cpp`,
  `jsdos::Mouse_CursorMoved` pushes, `DoMouseEvents` drains). A synchronous JS loop — which is what
  `sendBatch` is — therefore puts the whole burst into the emulator in one frame.
- The 8042 response buffer is **8 bytes** (`dosbox-kbd.cpp:113`, `uint8_t buf8042[8]`); when
  `KEYBOARD_Add8042Response` finds it full it logs `"8042 Buffer full, dropping code"` and calls
  `KEYBOARD_ClrBuffer()` — it drops the byte *and wipes the buffer* (`dosbox-kbd.cpp:326-349`).
  Bytes are handed to the guest on a paced timer (`KEYDELAY = 0.3`, `dosbox-kbd.cpp:46`).
- The emulator also re-arms relative-mickey sync passes (`jsdos-mouse.cpp:151-177`,
  `mickeyRelSyncTries`), another way pending relative deltas can be eaten around clamps.

Whatever the exact micro-causes, the operational rule measured here is unambiguous:
**pace every mickey packet ≥16 ms apart; back-to-back bursts of ≥3 packets lose motion.**

## Why production taps miss past x≈400

What `src/runtime/jsdos.ts` sends today (read-only reference; line numbers from this tree):

- **Anchor** (`planRelativePointer`, line 818): for 640x480 at scale 2, `overscan =
  max(640/2, 480/2)*3 + 8 = 968` mickeys → **9 packets**: 8x(−120,−120) + (−8,−8), all pushed as
  **one batch**. `walk()` sends it with `sendBatch(anchor)` (lines 1101-1105), and `sendBatch` is a
  synchronous `for` loop over `ci.sendMouseRelativeMotion` (lines 1084-1086) — **gap 0**. Per the
  burst law above, that burst lands at a chaotic offset (measured range from mid-screen:
  (92,1)…(188,1) instead of (0,0)) while the app's *belief* is set to (0,0).
- **Walk** (`mickeySteps`, line ~865): target px → mickeys at `scale`, chunked ≤120. With the default
  `stepMs = 0` the whole walk is also `sendBatch` — gap 0. Walks needing ≤2 packets usually survive;
  ≥3 packets lose motion (3x120 gap-0 landed (208,1) instead of the clamped 639, 4/4).
- **`pointerStepMs`** (option `stepMs`, lines 958-963, 1108-1119) paces **only the walk loop**. The
  anchor batch is still sent back-to-back no matter what `pointerStepMs` is — which is exactly why
  the field test "add an 80 ms pause between moves" changed nothing: the anchor drift D survived.

So a production landing = target + D + walk-loss, where D is the chaotic anchor offset (different
for every tap) and walk-loss kicks in at ≥3 packets. The measured production taps fit:

| target x (y≈472) | landed | reading |
|---|---|---|
| 300 | 301 | D≈+1, walk ≤2 packets survived |
| 400 | 404 | D≈+4, walk ≤2 packets survived |
| 450 | 505 | D≈+55 (chaotic anchor) |
| 480 | 618 | D≈+138 |
| 510 | off right edge | D large positive |
| 547 | 274 | 274 mickeys = 3 packets → walk loss, plus D |
| 600 | 87 | 300 mickeys = 3 packets → walk loss, plus D |

The failures are therefore **non-deterministic** (D varies per tap); "correct up to x≈400" was one
sample of small-D runs, not a hard threshold. Pacing both the anchor and the walk removes D and the
walk loss entirely (next section).

## Validation sweep — paced recipe, acceleration ON

`validate-on.js` (raw rows in `validate-on-out.json`). Exact recipe, every number:

- `scale = 2`, `chunkMickeys = 120`, walk pacing `pointerStepMs = 30`.
- Anchor: **9x(−120,−120), one packet every 30 ms**, then wait 250 ms (paced — this is the change
  the app needs; today's anchor is the same 9 packets gap-0).
- Walk: mickeys = round(target/2), split into ≤120 chunks, **one packet every 30 ms**.
- Settle 600 ms, then probe ((30,0)+(0,30), diff) to read the landing spot.
- No registry change; guest acceleration ON (default).

30 runs (10 targets x 3 trials). Landed = old-glyph box top-left:

| target | landed (3 trials) | dx | dy |
|---|---|---|---|
| (100,240) | (100,240) x3 | 0 | 0 |
| (300,240) | (300,240) x6* | 0 | 0 |
| (400,240) | (400,240) x3 | 0 | 0 |
| (500,240) | (500,240) x3 | 0 | 0 |
| (547,240) | (548,240) x3 | **+1** | 0 |
| (600,240) | (600,240) x3 | 0 | 0 |
| (630,240) | (630,240) x3 | 0 | 0 |
| (300,20) | (300,20) x3 | 0 | 0 |
| (300,470) | (300,470) x3 | 0 | 0 |

*the target list contains (300,240) twice, hence 6 trials.

**Max error 1 px, all 30 runs, requirement was ≤3 px.** The single +1 px at x=547 is arithmetic,
not loss: 547/2 = 273.5 → 274 mickeys → 548 px (odd targets at scale 2 can't do better). The task's
x list (100…630) is covered at y=240 and the y list (20, 470) at x=300; axes are independent (above),
so the cross product follows. This is the sweep behind the `dx 0 at x 100..500` rows in
`validate-on-out.json` — produced by *scale 2 / chunk 120 / 30 ms-paced walk / 30 ms-paced anchor /
flush 250+600 ms, acceleration ON, no registry values*.

Note what is **not** required: no `pointerScale` change, no chunk change, no flushMs change, no
guest settings. Only packet pacing — and pacing the *anchor*, which `pointerStepMs` does not reach.

## Acceleration off — attempted, did not take effect, no verified numbers

The standard Win95 "no acceleration" settings are:

```
REGEDIT4

[HKEY_CURRENT_USER\Control Panel\Mouse]
"MouseSpeed"="0"
"MouseThreshold1"="0"
"MouseThreshold2"="0"
```

(`MouseSpeed` 0/1/2 = acceleration off / low / high; the measured ON curve — 1:1 up to 2 mickeys,
then 2:1 — is consistent with the default speed-1 profile, threshold ≈2 mickeys.)

What was done in the guest:

1. Built `A.REG` by typing the lines above into a DOS window; `regedit /s A.REG` exited silently;
   **the file contents were never verified before the reboot** (the `type A.REG` screen decode was
   inconclusive) — the most likely failure point.
2. Rebooted the guest via Start → Shut Down → Restart (reboot confirmed: fresh desktop, cursor
   recentered at 320,240).
3. Re-measured m = 1…10 paced single packets (`law-off.js`, post-reboot): the curve was the **same
   acceleration-ON curve** (dx = 2m for m ≥ 3; raw boxes 400,401,403,409,…,487 in
   `law-off-out.json`). Conclusion: the import did not take effect.
4. A second attempt through the regedit GUI (Run → `regedit`, Ctrl+F → "MouseSpeed") was started but
   not completed; the driver was torn down per the resume instruction before it could be finished.

Caveats for anyone retrying:

- Guest disk writes are **RAM-only** in this spike (the disk images under
  `~/.cache/rl-work/win95-dosboxx/www/os/` never change); a page reload wipes `A.REG` and any
  in-guest state. Verify `type A.REG` *and* the value inside regedit **before** rebooting.
- Even with guest acceleration verified off, do not assume 1 mickey = 1 px blindly: the emulator
  carries its own mickey↔pixel mapping (`jsdos-mouse.cpp:114-115`, `mickeysPerPixel_x/y`) and a
  relative-sync mechanism (`mickeyRelSyncTries`). Re-measure the curve and re-tune `pointerScale`
  (and `pointerStepMs`) before shipping an accel-off configuration.

**Recommendation: do not gate the fix on the registry.** The paced recipe above lands ≤1 px with
acceleration ON, on a stock guest, with zero guest-side changes. If the product later wants the
linear curve anyway, apply the three registry values above, verify them in regedit, reboot, re-run
`law-off.js`/`ylaw2.js` (expect a flat m-px-per-mickey law), and only then consider `pointerScale=1`.

## Reproducing

All under `~/.cache/rl-work/win95-pointer/` (scratch dir; `node_modules` symlinked from win95-hdd):

- Driver: `PORT=8847 CTRL=9420 Q='img=/os/drive-c.img&hdd2=none&cd=none' node idrive.mjs`
  (copy of win95-hdd's HTTP-driven Playwright driver; POST `/eval` runs JS in the guest page,
  `/shot?n=NAME` writes `shots/NAME.png` server-side; `/quit` shuts it down). Boot ~25-110 s.
- Harness: POST `calib.js` to `/eval` to install `window.__P` (`wait/shot/diff/send/btn/home`).
- Measurement scripts → raw output: `law-off.js`→`law-off-out.json` (X curve), `ylaw2.js`→
  `ylaw2-out.json` (Y curve + bursts), `gaplaw.js`→`gaplaw-out.json`, `burstlaw.js`→`burstlaw-out.json`,
  `walklaw.js`→`walklaw-out.json`, `validate-on.js`→`validate-on-out.json` (the sweep), plus
  `axes.js`, `law.js`, `sweep.js`, `quirk*.js`, `anchor-time.js`, `burst.js` and their outputs.
- Pixel viewers (no eyes needed): `pngview.mjs`, `bitview*.mjs`, `textscan*.mjs`, `colors.mjs`,
  `pix.mjs`, `menuview.mjs`, `dlgview.mjs`.
- Gotchas learned the hard way: never send a manual ALT+F4 chord (it wedges the guest into a static
  teal/black dither; only a page reload recovers); `location.reload()` via `/eval` is the fast reset
  (~25-35 s warm) and wipes all guest RAM state; settle ≥400 ms before shots; screenshot via the
  `/shot?n=` endpoint, never `curl -o`.

## Sources

- `src/runtime/jsdos.ts` (read-only): `planRelativePointer` line 818 (anchor overscan formula),
  `mickeySteps` ~line 865, `POINTER_DEFAULTS = { scale: 2, chunkMickeys: 120, flushMs: 150 }` lines
  968-972, `attachPointerInput`/`walk`/`sendBatch` lines 1030-1125 (anchor batch is one synchronous
  `sendBatch`; `stepMs` paces only the walk), launch keys `pointerScale`/`pointerScaleY`/
  `pointerFlushMs`/`pointerChunkMickeys`/`pointerStepMs` lines 1992-2011. ADR 0018.
- Emulator source (copies in the scratch dir, fetched during this investigation): `dosbox-kbd.cpp`
  (`buf8042[8]` line 113; `KEYBOARD_Add8042Response` lines 326-349 incl. "8042 Buffer full, dropping
  code" → `KEYBOARD_ClrBuffer`; `KEYBUFSIZE 32*3` line 44; `KEYDELAY 0.3` line 46),
  `jsdos-events.cpp` (`DoMouseEvents` per-frame drain, lines 103-116), `jsdos-mouse.cpp`
  (`getRelMickey` line 157, `mickeyRelSyncTries` lines 151-152, `mickeysPerPixel_x/y` lines
  114-115). Upstream: https://github.com/caiiiycuk/emulators (js-dos 8.x backends; see also PR #24
  on `getRelMickey`), https://github.com/caiiiycuk/js-dos, and DOSBox-X upstream
  https://github.com/joncampbell123/dosbox-x.
- Win95 mouse acceleration registry keys `MouseSpeed`/`MouseThreshold1`/`MouseThreshold2` under
  `HKCU\Control Panel\Mouse`: standard Windows 95 mouse-control-panel settings (0 = no
  acceleration); referenced while preparing `A.REG`, import effectiveness not verified here.
