# busytown-native — does Busytown's mouse work in a *native* DOSBox at all?

**Yes.** And on the way there this spike found the two reasons our own probes kept
dying, and measured the number the compat JSON owed: **during three in-game taps on
js-dos the mouse driver raised INT 74h exactly once, where the same observer in
native DOSBox Staging counts ten for three taps behind our own `/0Ch` client.**
Busytown installs a handler this emulator almost never reaches, and it is not
because the install is refused — both engines answer `/24h` with 8.05 and report
639x479 — but because the interrupt a driver raises to call it is not being raised.

## 1. The native differential

DOSBox Staging **0.83.1**, `dosbox-staging-linux-x86_64-v0.83.1.tar.xz`, sha256
`3c7c925e28a5c88ae9f9f1a315ad07d91176b135fbe5f6f240eeee148ed176b0` — the digest
the GitHub release lists for that asset *and* the one printed on
`https://www.dosbox-staging.org/download/linux/`; verified on the file. Unpacked
under `~/.cache/rl-work/busytown-native/`, no sudo, deleted at the end of the run.
`Xvfb :97` + `xdotool` + `import -window` (all already present). Conf: `output=texture`,
640x480 undecorated — the emulator's own log says `mode 12h … scaled to 640x480
pixels with 1:1 pixel aspect ratio`, so a window grab *is* the guest picture, the
same claim `ci.screenshot()` gives on the js-dos side. `[mouse]
mouse_capture=onstart mouse_raw_input=off`. C: mounted directly on
`~/retro-media/busytown-1993/busytown-dos`, launched by its own `BUSYCD.BAT`, no CD.

`./proof-native.sh --label proofA --point 320,240` (the script waits out the title
card rather than crediting a click for it, then idles, then taps once):

```
  fp   00.png           mean 150.2 green 63.37 blue 48.34 yellow 18.16   ← the town map
  diff 10-idle → 11-idle        0.44 %                                   ← idle control
  diff 00 → 20-opened4s         91.95 %
  diff 00 → 21-opened9s         98.57 %
  fp   21-opened9s      mean 134.8 green 68.88 yellow 11.26              ← a location
  OPENED: the picture is no longer the town map
```

`87-native-click-opened-a-location.png` is that screen: the doctor's surgery, entered
by one click at the centre of the map. Reproduced twice more in this session (an
earlier run reached `mean 134.8 / yellow 11.26`; with the INT 74h counter resident a
tap sequence reached a different location, `mean 88 / green 37.7`, a change of
94.83 %, `91-native-tsr-loaded-click-opened-a-location.png`).

So C4 is reachable with these game files and emulator defaults. The blocker is
js-dos-side: the game's setup is not at fault (no BT.PRE mouse byte, no video-mode
problem — it boots in mode 12h here exactly as there), and no further conf key is
worth trying.

## 2. The three hotspots the earlier spikes tapped are not entrances

Four fresh native boots, one emulator process each (`sweep-hotspots.sh --label
sweepB`), each with its own idle control:

| point | Δ at 3 s | Δ at 8 s | fingerprint at 8 s |
| --- | --- | --- | --- |
| Bruno's Deli (445,305) | 0.98 % | 0.98 % | mean 150.2 / yellow 18.05 = the map |
| Fire Station (489,202) | 0.98 % | 0.97 % | mean 150.1 / yellow 17.96 = the map |
| tower (230,182) | 0.97 % | 0.97 % | mean 150.0 / yellow 17.94 = the map |
| hospital (300,300) | 0.94 % | 0.96 % | mean 150.3 / yellow 17.97 = the map |

That is the js-dos symptom set (0.9-1.0 %, still the map) *reproduced natively*,
which means the hotspots, not the input, explain those readings — `84-native-deli-tap-where-it-changed.png`
shows where the magenta actually is (clouds, patrol car). A move alone paints no
pointer natively either (0.79 %, clusters at cells `400,40` and `280,320`). The point
that does answer is the doctor's surgery at the CENTRE, (0.5,0.5) = (320,240).

Calibration, measured with our own `m33tst.com` in mode 12h with nothing else
hooked: a relative (300,300) from the wall gives callback position (300,150) →
**1.0 guest px per host px in X, 0.5 in Y**, so aim at picture (x,y) means
`mousemove_relative x, 2y` after homing. And a fast synthetic press is not a press:
`xdotool click 1` (12 ms) registered 0 of 1; `mousedown`, 450 ms, `mouseup`
registered every one. Answers from Staging's built-in driver: `/00h` `FFFF,FFFF`,
`/11h` `FFFF,0002` (2-button model), `/24h` `BX=0805` (the same 8.05 the vendored
wasm gives), `/26h` `/31h` `027F,01DF`.

## 3. Step 4: `M3374 N`, and the number

`m3374.S` / `build.sh` → a 696-byte `.COM` that hooks **only** INT 74h, chains with
`ljmp *%cs:g_old74`, and prints `M3374 t=NNNN fired=NNNN` from inside that hook. It
never calls and never replaces INT 33h. Two switches: `A` = ignore the BIOS InDOS
flag; `N` = do not hook INT 08h at all.

**`N` is mandatory, and the reason was worth finding out.** js-dos, same bundle, same
builder, only the tail differing: `M3374.COM` (clock hook on) never left text mode —
`83-jsdos-tsr-loaded-stays-in-text-mode.png`, 640x400 mean 8.9 — while `M3374.COM N`
came to the town map at mean 141.1 / green 14.07 / warm 9.79, and a bundle with no
TSR at all came to the same map at mean 141 (`85-jsdos-plain-map-same-harness.png`).
Two native runs that looked like the hook killing the boot (`89-…`, mean 0.0, and one
at mean 3.1) had mounted the probe from a **second local drive**, and Busytown does
not start when a second drive is mounted in front of it, hook or no hook: the same
clockless TSR copied into the game's own mounted C: tree reached the town map
(`90-native-tsr-loaded-town-map.png`, mean 150.2) and a tap then opened a location
with the counter resident (`91-native-tsr-loaded-click-opened-a-location.png`,
mean 88.0 / green 37.74 after a 94.83 % change). In-game native counts cannot be read
from the screen either way — a dump line is painted at the text cursor and the game
repaints it — so the native reference number below is the `m33tst`-controlled one.

With `M3374.COM N` in the `[autoexec]`, js-dos on backend `dosbox` is transparent
(`86-jsdos-int74-counter-in-game.png`, mean 141.1, warm 9.79, green 14.07, blue
34.47; idle control 0.35 %; three aimed taps 0.00 / 0.53 / 0.53 %) and the guest's
stdout holds exactly two lines:

```
M3374 installed old74=F000:13E0 indos=00B2:0001 now=0000 clock=0000
M3374 t=3192 fired=0001
```

**One INT 74h entry for the whole session** — boot, title card, map, five moves and
six button events — and in `N` shape a line can only be printed from inside an entry,
so the single line is the counter's own existence proof rather than a throttling
artefact. The same program in native DOSBox Staging, with our `m33tst.com` as the
driver client, climbed `0000, 0000, 0004, 0006, 0007, 000A`: **ten entries for three
moves and three taps**, and Busytown with it resident booted, sat on its map and
opened a location (`90-…`, `91-…`).

Put the three readable numbers side by side:

| engine | driver client at the time | INT 74h entries |
| --- | --- | --- |
| native DOSBox Staging 0.83.1 | our `m33tst.com` (installs `/0Ch`, polls) | **10** for three moves + three taps |
| js-dos backend `dosbox`, game never started (prompt / text mode) | nothing | 11 for three taps |
| js-dos backend `dosbox`, **Busytown on its town map** | the game | **1 for the whole session** |

(One row is missing on purpose, and it is the one the compat record still wants. In
mode 12h a dump line is painted at the text cursor and the game repaints it, so the
native count *with Busytown as the client* cannot be read off the screen — the 10 is
with our own `/0Ch` client, and the two are not the same experiment. What native does
give is the transparency check that matters: with this counter resident and the game
mounted alone (`M3374.COM N`, the `.COM` inside the game's own C: tree — see the
second-drive note in §4) Busytown came to its town map at mean 150.2 / yellow 18.16
(`90-native-tsr-loaded-town-map.png`) and the tap sequence that followed changed
94.83 % of the picture into a location, `mean 88.0 / green 37.74 / blue 30.10`
(`91-native-tsr-loaded-click-opened-a-location.png`, the music machine). A counting
observer that the game opens locations in front of is a transparent one.)

So the wasm engine is not mute: at a DOS prompt it raises the driver's event
interrupt eleven times for three taps. It raises it **once** in a session where
Busytown is up, has installed its `/0Ch` handler, and is being moved and clicked
five and six times. Since DOSBox's `mouse.cpp` makes `INT74_Handler` the only caller
of `mouse.sub_seg:mouse.sub_ofs`, the reading is that this game's handler is
essentially never entered under js-dos — which is the C4 mechanism, measured with an
observer that never touches INT 33h, and it inverts the old claim rather than
restoring it: not "this emulator never dispatches", but "it dispatches until this
title installs a handler". Counting the interrupt is not counting the call; the
honest closing measurement is in §Re-run.

The candidate that fits is capture state. DOSBox unmasks the mouse IRQ for callback
dispatch when it considers the pointer captured (`Mouse_AutoLock`,
`Mouse_SetPS2State`), our recipe ships `autolock=false` with
`pointerForward:'absolute'`, and native delivered everything here with
`mouse_capture=onstart`. It also explains the odd split the compat record already
contains: a poller (`fixtures/dos-mouse`, `/05h`) answers 3/3 in this same harness
while a callback-driven 1993 title wakes for nothing — state is readable, the call
never comes. `bustown-mouse` tried `pointerForward:'captured'` headless and
`document.pointerLockElement` stayed null, so that row is inconclusive, not negative:
pointer lock needs a trusted gesture in a headed browser.

## 4. Two bugs in our own observers, which is why the last two spikes saw darkness

* **DS-relative chaining.** `spikes/busytown-int33log/m33log.S`'s `h74` ends `incw
  g_74; popw %ds; …; ljmp *g_old74`. The `popw %ds` puts the interrupted program's
  DS back, and an unqualified memory operand is DS-relative, so the far pointer is
  fetched from *the game's* data segment and the chain jumps to whatever the game
  keeps there. `m33pump.S` chains through a saved pointer the same way. This spike
  reproduced the failure with the identical bug (a js-dos run came back at mean 0.0
  over a black 640x480 canvas) and the same hook with `%cs:` boots fine and opens
  locations. Therefore `67-logger-substitutes-game-quits.png`,
  `68-pump-fires-inside-the-game-dies.png` and busytown-x's `71-map.png` (mean 9.7)
  are suspect, and the conclusion drawn from them — that the pump is aimed at a
  mechanism that does not exist unaided — needs re-measuring with `%cs` builds.
* **Two things stop this title booting, and neither is the INT 74h hook** (§3): an
  INT 08h clock hook on js-dos, and a second local drive mounted in front of the game
  tree. A future TSR here must print from the interrupt it already hooks, and must
  live inside the game's own tree.

Also hit, and already owed elsewhere: `fixtures/dos-mouse/mouse.S` and
`spikes/busytown-setup/mprobe.com` poll the position as `AX=0300h` (stale `AL`),
which Staging's built-in driver rejects outright — its log prints `Interrupt 0x33
function 0x0300 not implemented`, and `MPROBE` then reports `pos=0000,0000` forever.

## Files

| file | what it is |
| --- | --- |
| `m3374.S`, `build.sh` | the INT 74h-only counter, with `A` and `N`. |
| `proof-native.sh` | boot → wait out the card → idle control → one aimed tap → location test → the location's own EXIT. The measurement at the top of this file. |
| `native-run.sh` | general native driver (`--phase game\|map\|control`). |
| `sweep-hotspots.sh` | one fresh boot per hotspot, so a miss cannot be confused with a stuck exit. |
| `mk-conf.mjs` | patches the release's own all-keys default conf, so every key not named is one the shipped binary uses. |
| `measure.mjs`, `hot.mjs`, `hot-boxes.mjs`, `block.mjs` | fingerprint / diff / where-the-change-is / the fixture's press tally. |
| `autoexec-game-74.txt` | the `[autoexec]` body of the js-dos bundle. |

## Re-run

```sh
SB=~/.cache/rl-work/busytown-native; mkdir -p $SB/work/{conf,cap,home,ctl}
curl -L -o $SB/dosbox-staging.tar.xz \
  https://github.com/dosbox-staging/dosbox-staging/releases/download/v0.83.1/dosbox-staging-linux-x86_64-v0.83.1.tar.xz
echo "3c7c925e28a5c88ae9f9f1a315ad07d91176b135fbe5f6f240eeee148ed176b0  $SB/dosbox-staging.tar.xz" | sha256sum -c
tar -C $SB -xf $SB/dosbox-staging.tar.xz
./spikes/busytown-native/build.sh                                   # → m3374.com
./spikes/busytown-native/proof-native.sh --label proofB --point 320,240    # ~2 min
# the js-dos counter row (the number to beat: fired=0001, three taps):
node spikes/busytown-setup/mk-bundle.mjs --out $SB/out --name game-74n \
  --src ~/retro-media/busytown-1993/busytown-dos --exclude '*.mp3' \
  --autoexec-file <(printf 'M3374.COM N\ncd \134BUSYCD\nBUSYCD.BAT\n') \
  --write "c/M3374.COM=$PWD/spikes/busytown-native/m3374.com"
node spikes/busytown-x/serve.mjs --port 8756 --bundles $SB/out &
node spikes/busytown-x/run.mjs --port 8756 --phase try --bundle game-74n --backend dosbox \
  --opfs bt74n2 --profile bt74n2 --boot-ms 45000
```

**The next measurement**, in one line: the same `M3374 N` bundle behind a *captured*
pointer in a headed browser (`pointerForward:'captured'` + the ADR 0018 gesture),
aimed at (0.5,0.5) with a 450 ms hold. If `fired` leaves 1, the capture theory is
confirmed and the recipe's pointer handling is where the fix goes; if it stays 1,
capture is not it either and the search moves into the wasm's `mouse.cpp`.

## Recipe

Unchanged: `busytown-1993` keeps `backend: 'dosbox'` and stays off the child's
shelf at C3. What moved is the shape of the remaining problem: from "the game
ignores the mouse" (which the previous four spikes all measured and none
explained) to "the emulator does not raise the interrupt a Microsoft-style driver
calls a handler from, for this game, in this configuration" — a sentence with a
number attached, an engine that does it right for comparison, and a single
experiment that decides it.
