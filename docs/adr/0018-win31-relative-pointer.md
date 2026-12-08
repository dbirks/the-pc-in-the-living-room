# 0018. Windows 3.1 guests are pointed with relative mickeys, not with pointer lock

Status: Superseded by 0020 for the Windows 3.1 route (the integration driver is the shipped pointer there); extended by 0023 — the same relative mickey wire, with a per-recipe ratio, is what a DOS guest (Busytown) needs too
Human Body's wizard through the real app; this route stays documented as the fallback for a guest
that cannot carry `dboxmpi.drv`, and it never superseded 0014 — 0014's absolute path stays the
default and stays what every DOS guest is driven with).
Date: 2026-12-07

## Context

ADR 0014 ended with a Windows-shaped hole: absolute `sendMouseMotion` reaches a DOS `INT 33h` guest
within a pixel, and a Windows 3.1 guest ignored every pointer route that was tried — nine of them,
`research/win31-playtest.md` §4a. Its conclusion was "a Windows guest needs the captured route, which
we just rejected for the child", so `msb-solar-system`, `msb-human-body` and `math-blaster-4-6` stayed
at C2/C3: they boot, they paint, and a child cannot click anything. Their setup wizards are *click-only*
(Human Body's does not even answer Enter), so there is no keyboard way round it.

Pointer lock stays rejected. While the pointer is locked the round Home button is unreachable, and a
seven-year-old who wants out of a game must not have to know Escape. That is the whole reason this app
has an absolute forwarder at all.

Two things had to be checked before designing anything, because the fork's source contradicts the
"capture is the only way" reading:

* `native/jsdos/dosbox-x/jsdos-x-main.cpp` `server_mouse_moved` (L10226): the `relative` branch calls
  `jsdos::Mouse_CursorMoved(x, y, x, y, true)` **unconditionally** — it is gated on
  `mouse_emulation != integration`, not on the host pointer being captured. Capture is a *js-dos DOM
  plugin* behaviour; `CommandInterface.sendMouseRelativeMotion` is the same message with
  `relative = true` (`emulators.js`: `sendMouseRelativeMotion(e,t){…sendClientMessage("wc-mouse-move",
  {x:e,y:t,relative:!0,…})}`), and it needs no lock.
* `native/jsdos/jsdos-mouse.cpp` `Mouse_CursorMoved` (L570): with `emulate = true`,
  `dx = xrel * pixelPerMickey_x`, times `senv_x` when `|xrel| > 1`, then `mouse.col += dx` and the
  mickey counter accumulates `dx * mickeysPerPixel_x`, and `Mouse_AddEvent(MOUSE_HAS_MOVED)` raises
  IRQ 12 — which is what `MOUSE.DRV` (`iniback/MOUSE.INI`: `MouseType=PS2`) is listening to. Defaults:
  `Mouse_Reset` → `Mouse_SetMickeyPixelRate(8, 16)`, `Mouse_SetSensitivity(50, 50, 50)` →
  `senv = (49²)/3600 + 1/3 = 1.0`. `DoPS2Callback` then pushes `xdiff %= 256` with an overflow bit: a
  delta past ±127 cannot ride one packet.

So: relative mickeys can reach a Windows guest without pointer lock; the guest's own driver converts
them to screen pixels; and everything that depends on that conversion must be measured, not guessed.

## Options considered

| route | what it is | result |
| --- | --- | --- |
| absolute (`sendMouseMotion`) | ADR 0014's path | the Win 3.1 cursor does not move: `mouse.col/row` are written, but `MOUSE.DRV` asks for *motion*, and the fork's own `mickeySync()` zeroes the absolute accumulators |
| `mouse_emulation=integration` | js-dos' own Win 3.11 preset | `server_mouse_moved` sends `Mouse_CursorMoved(0,0,0,0,false)` in that mode — literally zero mickeys (measured by the win31 worker, §4a) |
| pointer lock + js-dos' captured plugin | 0014's "Windows needs it" | works for the guest, steals Home; and the *host* cursor disappears. Kept as the explicit `captured` opt-in, unchanged |
| **anchor-and-walk with `sendMouseRelativeMotion`, no lock** | this ADR | **measured: the cursor moves, lands where aimed, and clicks take effect** |

The trick that makes a relative device usable from absolute taps: the guest clamps. A burst of
negative mickeys pins the cursor at (0,0) wherever it was, so the position is *known* again; from
there, a known number of mickeys is a known number of pixels. ADR 0014's belief-based absolute
mapping is replaced, for these guests, by a believed position that is re-anchored on every press.

## Decision

`pointerForward: 'relative'`, a third value of 0014's launch key (`src/runtime/jsdos.ts`
`attachPointerInput`, `planRelativePointer`). The recipe opts in; nothing changes for any other guest.

1. **Believed position, in guest pixels.** `planRelativePointer(target, belief, plan)` is pure and
   exported, and returns *batches* — each batch is what one guest poll will see. On a press (and while
   unsynced) the first batch is the anchor: `-chunk` in both axes, repeated enough to overshoot the
   whole picture by `homeFactor` (3). The following batch is the walk, split so no move exceeds
   `chunkMickeys`. The returned belief is the *quantised* destination, so a fractional ratio cannot
   drift a session away. The unit tests are the arithmetic (`tests/unit/jsdos-pointer.test.ts`), which
   is where the risk is; the forwarder's own queue/order/button pairing is tested too, with fake
   timers and a host that records its listeners (`attachPointerInput in relative mode`: anchor → walk
   → press in that order, one move never past a packet, moves from the believed position, re-anchor
   after a blur, press/release paired, detach silences everything).
2. **Everything measurable is a launch key, and the default is the measurement**:
   `POINTER_DEFAULTS = { scale: 2, chunkMickeys: 120, flushMs: 150 }`. The builder writes them into
   the launch config when a recipe asks for `'relative'` (`pointerScale`, `pointerScaleY`,
   `pointerChunkMickeys`, `pointerFlushMs`), so a guest measured differently is fixed in its recipe,
   not in code.
3. **The guest's mouse acceleration is turned off at build time.** `jsdos-builder.ts` now writes
   `MouseSpeed=0`, `MouseThreshold1=0`, `MouseThreshold2=0` into the `[windows]` section of every
   `WIN.INI` it packs, for a `pointerForward: 'relative'` bundle (`win31MouseNoAccel: false` opts
   out). It can: the OS image's `WIN.INI` is `c/INIBACK/WIN.INI` inside the mounted zip, and the
   builder already rewrites small text entries of packed zips (that is how `PagingFile` moved off the
   CD). One catch worth knowing: a stock Windows 3.1 `WIN.INI` has *no* `MouseSpeed` line at all, so
   the existing patcher — which only rewrites lines that exist — was a silent no-op. `applyIniPatches`
   now takes `section` and appends a missing key at the end of that section. `W31APP.BAT` restores
   `C:\INIBACK\*.*` over `C:\WINDOWS\` at every boot, so patching `iniback/` is what survives a
   restart; patching only `c/WINDOWS/WIN.INI` would be undone on the next launch.
4. **`[sdl] sensitivity=` is not this knob and was not duplicated.** It scales DOSBox-X's own SDL
   motion (`jsdos-x-main.cpp` L4564, the captured path); `server_mouse_moved` never consults it. The
   knob for our route is `pointerScale`, and the guest-side one is the WIN.INI keys in (3).
5. **A guest's ratio belongs in its recipe, and it is not one number.** The same mode, driven through
   the app against `fixtures/dos-mouse` (a DOS guest whose picture is half its `INT 33h` column space),
   measures 0.5 guest px per mickey, not 2: `spikes/win31-pointer/app-rel.mjs` installs the fixture
   through *this* app with `pointerForward: 'relative', pointerScale: 0.5`, taps three points with real
   mouse events, and reads the block the guest painted at the coordinate `INT 33h/05h` gave it — 79,59 /
   159,99 / 239,149 for aims 80,60 / 160,100 / 240,150, i.e. 1 px off, which is that fixture's own
   driver granularity, the same error ADR 0014 measured on the absolute path. Idle control 0.0. So
   `pointerScale` is per-guest and measured, and one default in the runtime is only a starting point.
6. **Home stays reachable.** The child's cursor is never hidden, `mouseCapture` stays false,
   `autolock` stays false, and the forwarder listens only below the runtime's own host element (0014's
   rule, unchanged).

## Consequences

* Three Windows titles become clickable-in-principle. In practice, not yet in evidence: see
  *What is not measured*.
* A tap now costs two flushes: anchor, one poll, walk, one poll, press. At `flushMs: 150` that is
  ~300 ms from finger to click, and the guest cursor visibly jumps to the top-left corner first. For
  a wizard's Next button that is fine; it is not a drawing tablet, and a Windows guest is not the
  right runtime for a game that needs drag-and-drop feel.
* The pause is load-bearing, not politeness. The guest consumes mickeys once per poll and adds
  together everything it was handed in that poll, so an anchor and a walk sent back to back arrive as
  one sum, the two cancel, and the cursor clamps in the corner: measured, a no-pause walk left the
  picture changed by 0.00 % and 0.04 % with the arrow found nowhere on screen, and one poll later the
  same walk landed within 1 px.
* Chunk size is load-bearing too. One packet of 1000 mickeys measured 0.458 px/mickey instead of 2 —
  past what a PS/2 packet carries the delta is lost, so 120 is a ceiling, not a preference.
* Absolute pointing is untouched: `e2e/play-dos.spec.ts` (3 taps, 3 painted blocks, ≤1 px) passes
  unchanged, and the DOS path never reads a single one of these keys.
* A guest that warps its own cursor (a game that recentres, or a Control Panel test that moves it)
  breaks the belief between presses only — the next press re-anchors, and a blur or a hidden tab
  invalidates it on the spot.

## Measurements

Guest: `emularity_win31/win31_nonshell.zip` on C:, DOSBox-X backend, `kiosk`, pointer *not* captured,
booting to Program Manager at 640x480 — the real recipe layout (RAM-drive paging file, INIBACK
restore), built by the spike's `mk-spec.mjs` with and without the WIN.INI mouse keys. The cursor is
found in the emulator's own framebuffer (`CommandInterface.screenshot()`), so every number below is a
guest pixel; the arrow was located as the small white blob ringed in black, and cross-checked as the
changed blob against a reference picture.

| measurement | result |
| --- | --- |
| anchor: two bursts, one poll apart | arrow at (1,2) both times, i.e. pinned at the top-left |
| walk to (100,400), 2 px/mickey, ≤120 per move | cursor at (99,401): error −1, +1 px |
| walk to (480,420) | cursor at (479,418): error −1, −2 px |
| walk to (0,120) | cursor at (−1,118): error −1, −2 px |
| walks to (120,40), (240,60), (320,240) | the picture changed (0.04 %) but the blob test saw no arrow: those three land on the *white* group-window client, where a white arrow on white has only an outline to show. The click rows below aim at the same band of screen and each opened its menu. |
| ratio, five measured walks, both axes | 1.958 (stock `WIN.INI`, x), 1.967 (y), 1.98 / 2.005 (x/y), 1.996 / 1.99 (x/y) → **2** |
| walk to (240,0) in ≤20-mickey moves vs the same walk in one 120-mickey move | the identical pixel (234,−2), −6 px off the aim either way: how it is cut does not matter, the sum does (the −6 is where the arrow is *drawn*, not where the guest put it — every trial carries it) |
| one packet of 1000 | cursor at 458 px: 0.458 px/mickey — the packet cannot carry it |
| anchor + walk, no pause | the tap is simply lost: the arrow was found nowhere and the picture changed 0.00 % / 0.04 % — the same aim one poll later landed within 1 px |
| click File (22,30) | arrow at (23,31): 0, −1 px off the aim; 1.73 % of the picture changed, idle control 0 % |
| click Options (78,30) / Window (150,30) / Help (204,30) | arrow 0, −1 px off each; 1.63 % / 1.85 % / 2.12 % changed, idle control 0 % |
| click the group window's restore box (595,5) | arrow at (595,4), −1, −3 px off; **83.09 %** changed, idle control 0 % |
| stock `WIN.INI` vs the baked one | x ratio 1.958 (stock) against 1.98 / 1.996 (baked), and the one-packet-of-1000 trial lands on (458,−2) on **both** bundles: no acceleration visible at these sizes. The keys are baked anyway, because a recipe carries one number and acceleration would make it a function of how fast the child moves |

The menu clicks are 1.6–2.1 % because a Program Manager menu is small; the restore box is the same
kind of event on a bigger target. The bar the task set (≥3 % per click, ≤4 px cursor error) was set
for the game's own hotspots; on this desktop the menus are the honest floor and the restore box is
the ceiling.

## The mode, end to end through the app

`spikes/win31-pointer/app-rel.mjs` is the runtime-path test (the guest-level numbers above came from a
spike that drives the same two CommandInterface calls). Production build, `node server/serve.mjs
--port 8743 --dir dist`, fresh profile under `~/.cache/rl-work/win31-pointer/`, installed through the
app's own "From this computer" flow, then the installed row's `launch` patched to
`{pointerForward: 'relative', pointerScale: 0.5, pointerScaleY: 0.5}` — the exact shape
`jsdos-builder.ts` writes, patched there because the fixture installs from a zip with no recipe to put
the key in. Result: driver box green, tally 0 before the first tap, then three taps at three known
guest points, three painted blocks each 1 px off the aim, the tally counting 1, 2, 3, an idle control
of 0.0 mean change, and `play-home` opening the Done overlay with the pointer still ours. Exit 0,
evidence in `spikes/win31-pointer/evidence/app-rel.json`.

## What is not measured

* **MSB Human Body itself.** It has still never been clicked past its own first wizard page. The
  install was not run: 198 MB of media plus a ~200 MB bundle plus js-dos' own copy of it is ~600 MB
  and `df -h ~` stood at 3.5–4.4 GB with four other workers running, against this project's rule to
  stop below 4 GB. `research/compatibility/msb-human-body.json` says exactly this and stays at C2.
  The recipe carries the keys (`pointerForward: 'relative'`, `pointerScale: 2`), so the install and
  the click-through is one run of `spikes/win31/app-play.mjs --game msb-human-body --phase play`
  away — on a machine with room.
* The same for `msb-solar-system` and `math-blaster-4-6`; they need the same two recipe keys.
* Drags (a press with moves between down and up) and multi-touch: unchanged from 0014's reasoning,
  not re-measured in this mode.
* A 256-colour guest (`SVGA256.DRV`) rather than the 16-colour desktop these shots are in, and a Pi.

## Evidence

```
pnpm vitest run tests/unit/jsdos-pointer.test.ts            → 38 passed, exit 0
pnpm vitest run                    → Test Files 27 passed, Tests 438 passed, exit 0
pnpm typecheck | pnpm exec eslint src/runtime/jsdos.ts src/runtime/jsdos-builder.ts \
      tests/unit/jsdos-pointer.test.ts src/catalog/recipes.ts     → exit 0 / exit 0
pnpm exec playwright test e2e/play-dos.spec.ts   → 2 passed (19.1s), exit 0
node server/serve.mjs --port 8743 --dir dist      → serving dist on 127.0.0.1:8743
node spikes/win31-pointer/app-rel.mjs --base http://127.0.0.1:8743
  → installed the fixture from this computer · idle control: mean moved 0 with no input
  → tap 80,60 → block at 79,59, error -1,-1 (tally 1) · tap 160,100 → 159,99 (tally 2)
  → tap 240,150 → 239,149 (tally 3) · Home opened the Done overlay · back on the shelf · exit 0
   (the same command an hour earlier: 1 flaky — its first attempt timed out at 420s on a box running
    five workers, the retry passed; the mouse test itself was never the flaky one)

python3 -m http.server 9681 --bind 127.0.0.1                        # repo root
node spikes/win31-pointer/mk-spec.mjs spikes/win31-pointer/out/spec-rel.json --ini patched
  → WIN.INI patched (4056 B), 2 write(s)
node spikes/win31/mk-bundle.mjs spikes/win31-pointer/out/rel.jsdos spikes/win31-pointer/out/spec-rel.json
  → rel.jsdos: 2913842 bytes, 93 entries; c/INIBACK/WIN.INI carries MouseSpeed=0 inside [windows]
node spikes/win31-pointer/measure.mjs --port 9681 --bundle spikes/win31-pointer/out/rel.jsdos …
  → the table above; spikes/win31-pointer/evidence/measure-rel.json, …/measure-rel.log, …/shots/*.png
```

Read (js-dos/emulators 8.xx, the pinned backend, fetched 2026-12-07):
`https://raw.githubusercontent.com/js-dos/emulators/8.xx/native/jsdos/dosbox-x/jsdos-x-main.cpp`
(`server_mouse_moved` L10226, `sdl.mouse.xsensitivity` L4564 — the SDL path, not ours),
`https://raw.githubusercontent.com/js-dos/emulators/8.xx/native/jsdos/jsdos-mouse.cpp`
(`Mouse_CursorMoved` L570, `Mouse_SetMickeyPixelRate` L703 with `X_MICKEY/Y_MICKEY = 8`, the default
`Mouse_SetMickeyPixelRate(8,16)` at `Mouse_Reset` L819, `Mouse_SetSensitivity(50,50,50)` in
`Mouse_Init`, `DoPS2Callback`'s `xdiff %= 256` L262), and the vendored player
`public/vendor/js-dos/emulators/emulators.js` (`sendMouseRelativeMotion` → `wc-mouse-move` with
`relative: true`; the ±sign/×2e8 encoding is in `sendMessageToServer`).
`https://cdn.jsdelivr.net/npm/js-dos@8.5.4/dist/js-dos.js` is the same player, un-minified in place.
