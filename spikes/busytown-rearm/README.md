# busytown-rearm — re-arming js-dos's mouse limiter from inside the guest does not bring INT 74h back

**Verdict: the gate is not (only) `mouse.timer_in_progress`, and there is nothing to
ship.** A 2 216-byte TSR on the game's own INT 33h traffic cleared the stuck limiter
**15 times through `INT 10h AX=1115`** and **18 times through `INT 33h /00h`**, each
time re-installing the game's own handler and mask, and in both runs INT 74h entered
**zero** times in the whole session (`74=0000` in every telemetry record), the centre
press changed the picture by **0.24–0.45 %** against an idle control of 0.24–0.39 %,
and the town map's own fingerprint never moved. The one tap that would have proved C4
is the one tap that did not happen. The task's premise — "the only guest-visible lever
also erases the game's registration" — is answered: **it doesn't have to erase it**
(`/14h` gives the registration back and the same call puts it in, and `INT 10h AX=1115`
clears the flag without touching the registration at all). Erasing it was never the
problem.

Positive control passed first, as instructed: with REARM resident,
`spikes/busytown-int33log/m33tst.com` behind the hook still reports
`TST done events=000C presses=0003` for three taps — the bare number this repo measured
unhooked — and in that same record `a=0000 c=0000` (the TSR armed nothing while the
mouse answered) with `h=0223:0332 m=003F`, i.e. it had witnessed m33tst's own `/0Ch`.

## 1. Where the flag is set and cleared, from the source js-dos 8.5.4 actually ships

`js-dos 8.5.4` → `js-dos/emulators@v8.5.3` → `native/jsdos/jsdos-mouse.cpp` (the mouse
device the wasm compiles; `src/ints/mouse.cpp` in the same tree is not built — see
`spikes/busytown-irq12` §1). Read from the tag tarball and the pinned `native/dosbox`
submodule at `528578d5a6f7`.

Every write of `false` to the flag, and the only three places it happens:

```c
307  void MOUSE_Limit_Events(Bitu /*val*/) {
308      mouse.timer_in_progress = false;
309      if (mouse.events) {
310          mouse.timer_in_progress = true;
311          PIC_AddEvent(MOUSE_Limit_Events,MOUSE_DELAY);
             ... PIC_ActivateIRQ(MOUSE_IRQ);
331  if (!mouse.timer_in_progress) {          <- Mouse_AddEvent: the queue grows and
332      mouse.timer_in_progress = true;         the PIC is not touched while set
333      PIC_AddEvent(MOUSE_Limit_Events,MOUSE_DELAY);
334      PIC_ActivateIRQ(MOUSE_IRQ);
335  }
793      mouse.events = 0;                    <- Mouse_AfterNewVideoMode
794      mouse.timer_in_progress = false;
795      PIC_RemoveEvents(MOUSE_Limit_Events);
1305     mouse.timer_in_progress = false;     <- MOUSE_Init, once per boot
```

Everything the guest can reach, and what each one really costs:

| guest call | reaches the clear by | what else it does |
| --- | --- | --- |
| `INT 33h /00h` | `:853` `Mouse_ResetHardware()` (→ `:729` `PIC_SetIRQMask(MOUSE_IRQ,false)`) falls through to `/21h` → `Mouse_Reset()` → `:818` `Mouse_AfterNewVideoMode(false)` | ``:844 mouse.sub_mask = 0`` (forgets the game's handler), `mouse.buttons = 0`, `:834` position to the centre, `in_UIR = false` (`:845`), `Mouse_AutoLock(true)`, ranges re-derived from the mode, `doubleSpeedThreshold = 64` |
| `INT 33h /21h` | same, minus the IRQ12 unmask | same |
| `INT 10h AX=00nn` | `int10.cpp:54-57` `Mouse_BeforeNewVideoMode(true); INT10_SetVideoMode(reg_al); Mouse_AfterNewVideoMode(true);` | reprograms CRTC/VGC **and clears the screen** — unusable over a painted map |
| `INT 10h AX=4F02` | `int10.cpp:544-547` (VESA set mode) | same class of damage |
| **`INT 10h AX=1115`** | `int10.cpp:209` `if ((reg_al&0xf0)==0x10) Mouse_BeforeNewVideoMode(false);` → the AL switch has no case for 15 → `:316 default: LOG_ERROR("Function 11:Unsupported character generator call %2X")` → `int10.cpp:318` `Mouse_AfterNewVideoMode(false)` | **nothing to the screen or the font.** Under AH=11 the implemented ALs are 00,10,01,11,02,12,03,13,04,14,20,21,22,23,24,30; anything else in 0x10–0x1F logs an error and still runs the tail call. `Before(false)` calls `RestoreCursorBackground()`, which returns at `:457 if (mouse.hidden || mouse.inhibit_draw) return;` — this title never calls `/01h`, so `hidden` is 1 and it is a no-op |
| `INT 33h /0Ch`, `/14h`, `/07h`, `/08h`, `/1Ah` | — | none of them clears the flag (`/0Ch` only sets `sub_mask/sub_seg/sub_ofs` and `Mouse_AutoLock(true)`) |

So `INT 10h AX=1115` is the smallest door in the file that clears the flag, and
`/00h` is the one that clears it *and* `in_UIR` *and* unmasks IRQ12. Both were tested.

`Mouse_AfterNewVideoMode` does have two side effects a TSR must undo: `mouse.events = 0`
(drops the queue — harmless *only* if you take the queue's word for it that nothing in
it was going to be serviced, which is exactly what the "INT 74h has been silent for a
whole window" gate is for) and re-deriving `min/max` from the video mode plus
`doubleSpeedThreshold = 64`. `/00h` adds the lost registration, the zeroed buttons and
the centred pointer.

## 2. The TSR (`rearm.S` → `REARM.COM`, 2 216 bytes on disk)

`rearm.S` + `build.sh` (the same `as --32` / `ld -N --oformat binary -Ttext 0x100` pair
as the last three spikes). Hooks: **INT 33h** (witness + clock + the hand), **INT 74h**
(liveness counter, and the only in-game print channel in the quiet builds), **INT 1Ch**
(text-mode dumps only). **INT 08h is not hooked** — measured breaker, `busytown-native`.
Every chain is `%cs`-qualified, DS/ES come back from the frame via `SAVEALL/RESTOREALL`.

* **Witness.** On every `/0Ch` and `/14h` that passes through, record `F_CX/F_DX/F_ES`
  from the caller's frame — the offsets `spikes/busytown-int33log` validated with its
  own control (`F_AX=16, F_CX=12, F_DX=10, F_ES=0`). This is the game's registration
  without any guessing: in game it recorded `h=0863:26B9 m=FFFF`, the same offset and
  mask `m33log` recorded from the same title (`08E4:26B9`, mask `FFFF`) at a different
  load segment.
* **The arm** (`rearm:`), all of it inside the game's own `INT 33h` call, with IF clear,
  no DOS: `/14h` **with the recorded triple** — which installs what we already believe
  and *returns* what the driver holds, so it is a read, a refresh, and never leaves the
  game unregistered for an instruction (if what came back differs and looks real, adopt
  it and install that instead; `x=` counts the mismatches, and it read `0000` in every
  in-game record: **the game's handler survived every one of the 33 clears**) — then
  `/31h`, `/1Bh`, `/03h` (ranges, sensitivity, position, and the buttons gate) — then
  the clearing call — then `/14h`, `/07h`, `/08h`, `/1Ah`, `/04h` to put all of it back.
* **The gate.** Arm only when (a) a `/0Ch` was personally witnessed, (b) ≥ `N` (16)
  witnessed driver calls since the last check, (c) `n74` did **not** move during that
  window, (d) ≥ `G` (64) calls since the last arm, (e) `/03h` reports no button held.
  While the interrupt answers, this program does nothing at all — and the control run
  says so (`a=0000 c=0000` with `74=000C`).
* **Cadence is driver calls, not ticks**, because there is no tick: in every in-game
  record `k=000C` (12 tick entries, all of them at the prompt before the game's `INT 08h`)
  and `t=DED1`/`t=EF93` *frozen* across dumps minutes apart — this title owns INT 08h,
  does not chain it, and the BIOS tick counter stops dead. That independently confirms
  `spikes/busytown-irq12`'s "INT 1Ch is useless as a metronome here", and it is why the
  re-arm runs off the game's own `/03h`+`/0Bh` polling, which is plentiful (`33=` rose
  by exactly `W` per record, 200 → 0x00C8…0x04B0).
* Options: `Z` clear via `INT 33h /00h` · `X` require the polled position to have moved ·
  `P` ignore InDOS when printing · `Q` silent · `A` telemetry cadence on stdout ·
  `W<nnn>` cadence · `N`/`G` window/gap in driver calls · `D`/`T` text dumps ·
  `M<nn>` in-game lines. Lines:
  `PICR a=AAAA c=CCCC 74=NNNN 33=NNNN h=SSSS:OOOO m=MMMM k=KKKK t=TTTT x=XXXX md=XX`

## 3. Measured

Bundles: the 82,004,9xx B HD tree (mp3s excluded) launched by its own `BUSYCD.BAT`,
`REARM.COM` written into the game's own `C:`. Backend `dosbox`, fresh OPFS root per run,
one browser profile, port 8759, `ulimit -c 0`. Harness `run.mjs`: settle on the map, idle
control, a 9–10 s **jiggle** (six points, 140 ms apart — motion is what makes the driver
produce the traffic REARM counts on, and it gives the gate its silent window), settle,
then a 450 ms press at the centre (the point `spikes/busytown-native` proved opens a
location), pictures at 4 s and 9 s, then a second press.

| run | bundle / options | numbers | read |
| --- | --- | --- | --- |
| control | `rearm-tst2` — prompt + `m33tst.com` behind the hook | `TST done events=000C presses=0003`; `PICR a=0000 c=0000 74=000C 33=0010 h=0223:0332 m=003F` | the hook is transparent, and the TSR does nothing while the mouse answers |
| `120-*` | `t2-silent` — `M0`, nothing printed in game | map `141.1/9.79/14.07/34.46`, idle `0.34`, centre press `0.53`/`0.39`, `opened: false` | measured picture, zero instrumentation on screen: no response |
| `121-*` | `t3-rearm` — default, `M3` (dispatch lines) | map fingerprint identical, presses `0.39/0.45` and `0.38/0.41`, `173` moves sent, **no `PICR` line at all in game** | INT 74h never entered: the first dispatch always prints, so zero lines ⇒ zero dispatches |
| `122-*` | `t5-probe` — `A M3 D300 T8` (tick dumps allowed in graphics) | same: no line in game | confirms INT 1Ch is dead in game, so the tick channel cannot carry telemetry either |
| `124-*` | `t9-a33` — `A W200 T5 M0`, clear = `INT 10h AX=1115` | `a=0003→000F`, `c=000F` (15 clears), `74=0000`, `33=00C8→03E8`, `h=0863:26B9 m=FFFF`, `x=0000`, `k=000C`, `t=DED1` frozen; map fingerprint `136.3/14.81/32.46` (our own telemetry row is in it); presses `0.45/0.41`, `0.37/0.38`, `opened: false` | **the re-arm ran 15 times, kept the handler every time, and produced no interrupt** |
| `125-*` | `t10-z` — `Z A W200 T6 M0`, clear = `INT 33h /00h` + full restore | `a=0012`, `c=0012` (18 clears), `74=0000`, `33=04B0`, `h=0863:26B9 m=FFFF`, `x=0000`, presses `0.44/0.44` and `0.24/0.24`, `opened: false` | same answer through the *other* door — the one that additionally clears `in_UIR` and unmasks IRQ12 |
| `126-*` | `t2-plain` — the same harness, no TSR at all | map `141/9.79/14.07/34.46`, idle `0.25`, presses `0.34/0.46` and `0.40/0.40`, `opened: false` | negative control: the jiggle-then-press sequence changes nothing by itself |

`125-map.png` vs `125-tap.png` is the pair to look at: the same map, and in the tap frame
a pointer sitting on the aim point that the map frame does not have — position reaches
the guest (whatever paints that arrow, the driver's cursor is `hidden`), a 450 ms press
does not. Nothing in this table is a location opening; `spikes/busytown-native`
`91-native-tsr-loaded-click-opened-a-location.png` is what that looks like.

One correction this buys `spikes/busytown-irq12` §3: its PIC7 census read `18(%bp)`,
which in the frame both this spike and `m33log` use is **`F_FLAG`** (the pushed FLAGS),
not the caller's AX — `F_AX` is `16`. A flags word read at an `int 0x33` entry is a
plausible way to answer `0000` for 6 429 consecutive calls, which is exactly the
`r0=n33` reading that spike refused to believe. Our own witness at the `m33log` offsets
returned the `m33log` census (`mask=FFFF`, handler offset `26B9`), so the
"Busytown resets the driver on every poll" theory can be closed: it does not.

## 4. So what is left

`timer_in_progress` was the last surviving theory in `busytown-irq12` §5 and it is now
measured against, from the guest, twice, with the game's registration preserved: clearing
it changes nothing. Of the four things `/00h` additionally fixes (unmask IRQ12 — already
clear by measurement, `in_UIR`, `sub_mask`, the pointer), only `in_UIR` was ever in
question and it went too. What is left is upstream of every guest call: nothing in the
queue to dispatch, or a `PIC_AddEvent`/`PIC_ActivateIRQ` that never lands. The next
measurement has to see the emulator's own state, which means the two-line `wdosbox`
patch `busytown-irq12` §6 already named — log inside `Mouse_AddEvent` at `:331` and
inside `MOUSE_Limit_Events` — and that is a decision for the recipe owner, not a spike.
**C4 stays unmet; the title stays C3 and off the shelf; no `.com` is proposed.**

For the record, what *would* have shipped, had `74=` moved: `rearm.S` (our own source,
0BSD), `REARM.COM` **2 216 B** written into the game tree, and one autoexec line before
the launcher —

```
REARM.COM                      (clear = INT 10h AX=1115, window 16, gap 64, silent)
```

with the shipped recipe's `--write c/REARM.COM=…` and no change to `src/`. The last
line is the honest summary of the cost: an autoexec line and 2 KB for a mouse that still
does not click.

## 5. Instruments that failed on the way (all of them ours)

* **A stdout channel that only exists in text mode.** `M3` printed nothing in game
  because the only in-game print site is INT 74h, and INT 74h is the dead thing;
  `A D300` printed nothing because INT 1Ch is dead too. The working channel is a print
  from the INT 33h hook — the site `busytown-irq12` §3 bug 1 warns about — but printed
  ≤5 times, only with `InDOS == 0`, at a homed cursor so all of it costs one row of the
  picture (`124-*`/`125-*` read 136.3 mean against the true 141 and are *not* the clean
  pictures; `120`/`126` are).
* **A telemetry file that never arrived.** `C:\RARM.TXT` (option `W`, `INT 21h/3Ch` at
  install, `/40h` records from the hook under an InDOS guard) exists in `ci.fsTree()` —
  `{"name":"RARM.TXT","size":0}` — and `ci.fsReadFile` returns 0 bytes: js-dos flushes
  the write overlay at teardown, so mid-run reads see an empty file. Worse, one
  `fsReadFile` on a path that is not there throws an `ErrnoError` **inside the page and
  takes the player down with it** (`page.evaluate: Target page, context or browser has
  been closed`, which is how run `t7-file` died and why its screenshots stop at
  `123-map.png`): read the tree first, then read only a path it names. This channel is
  wired up in `rearm.S` but is not usable against a running guest, and `run.mjs` now
  only ever reads a tree-confirmed path.
* **`t=` (the BIOS tick at `0040:006C`) is not a clock under this title**, frozen across
  records minutes apart; only the driver's own call count moves.
* **js-dos caches a bundle by URL**: every rebuilt bundle had to be served under a new
  name *and* a new `--opfs` root, which is why the bundle names are `t2-…`, `t9-…`.

## Files

| file | what it is |
| --- | --- |
| `rearm.S`, `build.sh` | the TSR (2 216 B) and its two-line build, with the source citations above in the header. |
| `run.mjs` | the driver: `--phase tst` (the `m33tst` control), `--phase game` (map → idle → jiggle → settle → two centre presses), `PICR` lines and `C:\RARM.TXT` records both read, screenshots via `--shot NN`. |
| `probe-fs.mjs` | the little `fsTree`/`fsReadFile` probe that found the two FS behaviours above. |
| `autoexec-*.txt` | the `[autoexec]` bodies each bundle was built with. |
| `.gitignore` | `*.com`, `*.o`, `work/`, `out/`, `shots/`, `*.log`, `*.jsdos`. |
| `~/.cache/rl-work/busytown-rearm/` | bundles (82 MB each, commercial media — deleted at the end of this spike), per-run JSON, one browser profile. |

## Re-run

```sh
./spikes/busytown-rearm/build.sh                                   # → rearm.com (2 216 B)
R=~/.cache/rl-work/busytown-rearm; S=$PWD/spikes/busytown-rearm; mkdir -p $R/out
node spikes/busytown-setup/mk-bundle.mjs --out $R/out --name rearm-game \
     --src ~/retro-media/busytown-1993/busytown-dos --exclude '*.mp3' \
     --autoexec-file $S/autoexec-game.txt --write c/REARM.COM=$S/rearm.com
node spikes/busytown-x/serve.mjs --port 8759 --bundles $R/out &
ulimit -c 0
node spikes/busytown-rearm/run.mjs --port 8759 --phase tst  --bundle rearm-tst --opfs t-rearm-tst --boot-ms 12000
node spikes/busytown-rearm/run.mjs --port 8759 --phase game --bundle rearm-game --opfs t-rearm-game --shot 130
```

For the numbers use `--autoexec-file $S/autoexec-game-a33.txt` (`REARM.COM A W200 T5 M0
D100000`, stdout telemetry every 200 witnessed driver calls) or
`$S/autoexec-game-za.txt` (the same with `Z`, i.e. the `/00h` door). For the picture use
`$S/autoexec-game-silent.txt` (`M0`) and expect nothing to move.
