# busytown-irq12 — what actually gates IRQ12 under js-dos

**Not the mask.** Measured on the title's own town map with a silent observer
that passes a transparency control: the slave mask reads `00` (IRQ12 clear), the
master mask reads `78` (the cascade, bit 2, clear), and the slave in-service
register reads `00` whenever it is sampled outside a dispatch. Both fixes this
task was framed around are therefore empty, and both measured as such: fix (a)
re-clears bits that were never set (`fx=0000`), fix (b) finds no in-service bit
to clear (`eo=0000`), and in neither case does the centre tap open a location.
The line is simply never *requested*: three INT 74h entries per session against
the eleven or twelve the same build delivers for two taps at a DOS prompt. The
gate is upstream of the 8259 — the driver's own limiter flag — and the only
guest-visible lever on it (`INT 33h /00h`) also erases the game's `/0Ch`
registration, so it cannot ship. **C4 is not met; no .com is proposed.**

Three of this spike's own instruments were wrong, and are reported wrong in §2
and §3 rather than quietly dropped, because each of them produces a tempting
false positive. The two fields the conclusion rests on (`sir=`, the slave mask,
and `p=`, the slave in-service register read outside a dispatch) come from one
code path and agree across five sessions; `i1=` is not explainable and is called
broken; the function census is called unvalidated.

## 1. Read first, corrected: the shipped mouse device is not `dosbox/src/ints/mouse.cpp`

js-dos 8.5.4 pins `js-dos/emulators@v8.5.3`, whose `.gitmodules` pins
`native/dosbox` at `528578d5a6f7` (its `src/ints/mouse.cpp` is byte-identical to
`origin/main`, so the usual citation is not stale — it is just **not compiled**).
`targets/dosbox.cmake` builds the mouse device out of the tree and adds
[`native/jsdos/jsdos-mouse.cpp`] (line 154), a caiiiycuk fork of `mouse.cpp` with
a js-dos cursor model (`mouse.col/row` instead of `x/y`, a mickey residual
accumulator, `relativeMode`) and its own copies of every gate. Cite this file:

| what | line | why it matters here |
| --- | --- | --- |
| [`Mouse_AddEvent`] | 316 | the only raiser: queues an event, then `PIC_ActivateIRQ(MOUSE_IRQ)` (334) — **guarded by `if (!mouse.timer_in_progress)` (331)** |
| [`MOUSE_Limit_Events`] | 307 | the only thing that clears `timer_in_progress`; re-arms the activation every 5 ms (MOUSE_DELAY) while events are queued |
| [`Mouse_SetPS2State`] | 232 | masks IRQ12 (`PIC_SetIRQMask(MOUSE_IRQ,true)` at 238) whenever the PS/2 callback path is off; 243 unmasks when on |
| [`Mouse_ResetHardware`] | 729 | `PIC_SetIRQMask(MOUSE_IRQ,false)` — reached from `INT 33h /00h` (852) and `/21h` (854) |
| [`Mouse_AfterNewVideoMode`] | 793 | `timer_in_progress = false` + `PIC_RemoveEvents(MOUSE_Limit_Events)` |
| [`Mouse_Reset`] | 844 | `mouse.sub_mask = 0` — a `/00h` **forgets the game's `/0Ch` handler** |
| [`INT74_Handler`] | 1181 | the only caller of the user handler; needs `events>0 && !in_UIR`, then `sub_mask & type` |
| [`INT74_Ret_Handler`] | 1221 | re-arms the limiter after a dispatch |

The PIC is the fork's own [`src/hardware/pic.cpp`]:

* `raise_irq` (92) tests `if ((irr & bit) == 0)` **first**, so a request already
  latched in `irr` makes every later activation a silent no-op, and then
  `if ((bit & imrr) & isrr)` (96) — so the IMR **or** the in-service register
  can mask the line, and only the IMR is visible to a guest port read;
* `set_imr` (125) ends in `check_for_irq`, so clearing a mask re-presents a
  latched request on the spot — which is why a guest-side unmask (fix a) is a
  real experiment and not just a wish;
* `start_irq` (160) clears `irr` and **sets `isr`**: this is what a taken mouse
  interrupt leaves behind, and only an EOI ends it;
* OCW2 specific EOI (213) clears exactly one `isr` bit and re-checks;
* `PIC_SetIRQMask` (372) writes the same `imr` that a guest reads back at port
  A1h (`read_data`, 289) — so a TSR *can* see the emulator's own mask, and
  `E4`/`78` above are that combined state.

**Against DOSBox Staging 0.83.1, which works.** Staging splits the thing js-dos
keeps in one file: the DOS driver is [`mouseif_dos_driver.cpp`], the PS/2 device
is [`mouseif_ps2_bios.cpp`], and both raise the same line —
`PIC_ActivateIRQ(Mouse::IrqPs2)` (dos_driver 271, ps2_bios 772) with an unmask in
`reset_hardware` (965) and two more in the PS/2 path (540, 850). The behavioural
difference is not the interrupt. It is the *event model*: Staging coalesces
pending state into three flags (`has_mouse_moved`, `has_button_changed`,
`has_wheel_moved`) and re-arms through `delay_finished`, so a lost PIC event
self-heals on the next state change; the js-dos fork keeps a 32-deep queue plus
the single `timer_in_progress` bool, and `Mouse_AddEvent` will not touch the PIC
at all while that bool is set. One dropped `PIC_AddEvent` and the mouse interrupt
is off forever, with no mask involved. That asymmetry is the surviving candidate
for Busytown, and it is not visible from inside the guest.

## 2. Reading the 8259 in DOSBox: the trap this spike walked into

This fork's `read_data` (pic.cpp:286) has **two** cases, not three:

```c
if (pic->request_issr) return pic->isr;
return pic->imr;
```

There is no IRR read path at all — OCW3 `0x0A` only sets `request_issr = false`
(pic.cpp:201, the `else` branch), so the "select IRR" write actually selects the
IMR, and OCW3 without bit 1 (`0x08`, the conventional `select IMR`) is a **no-op**
because the whole select is inside `if (val&0x02)`. The selection is sticky. So:

* a poller that writes `0x0A`, reads, writes `0x0B`, reads — gets **IMR then
  ISR**, whatever it labels them;
* the *next* sample's plain `in 0xA1`, written before any OCW3, silently returns
  the **ISR** left selected by the previous sample;
* the master (21h) is unaffected if the poller never touches `0x20`, which is why
  one field of mine kept agreeing with itself while its slave twin drifted.

My line prints `i1=`/`im2=` (the plain reads) then `sir=`/`sig=` (the OCW3 pair),
which in this fork means, from the second sample onward: slave **ISR**, master
**IMR**, slave **IMR**, slave **ISR**. The values are all real; the labels in the
first cut of this README were not. What the corrected reading supports:

| field (best name) | at the prompt | on the map | meaning |
| --- | --- | --- | --- |
| master IMR (`i2=`) | `F8` at install | `78` | cascade (bit 2) **unmasked** in game — IRQ12's parent line is open |
| slave IMR (`sir=`) | `00` | `00` | **nothing masked**, IRQ12 included |
| slave ISR outside a dispatch (`p=`) | `00` | `00` | **not stuck in service** — the premise of fix (b), measured false |
| slave ISR inside the dispatch (`sig=`) | `10` | `10` | the trivially-true self-read, see below |
| slave plain read (`i1=`) | `E4` | `E4` | **unexplained**: constant across prompt and game, so it is neither the live mask (`sir=00`) nor the live ISR (`sig=10` in the same sample) — see the caveat below |
| INT 74h entries (`n74`) | `000C` for two taps | `0001`–`0003` per session | the delivery gap, and no location opens either way |

`nsk=0000` in every game run: no sample ever saw bit 4 set, in either register.

The `i1=` contradiction is why the mask conclusion is drawn from `sir=` alone. A
field that reads one constant value in two states that provably differ (masked
at install, unmasked at dispatch) is reporting a stale or wrong register, and I
cannot tell which from inside the guest. If you rebuild this observer, read the
mask as `OCW3 0x0A; in` and the in-service register as `OCW3 0x0B; in` **in every
sample**, in that order, and drop the plain read entirely.

Two readings I want on record as worthless: `sig=10` is sampled from inside
`h74`, so it proves only that the CPU is servicing IRQ12 while my handler runs —
the first cut called that a stuck latch, and the `p=` field (the same register,
read from the game's own driver traffic) is what disproved it; and
`iff=0000`, the share of driver calls with IF set, is read from the wrong stack
slot, so forget it.

## 3. The observer, and the bugs it caught in itself

`picmask.S` + `build.sh` → `PICMASK.COM`, a `.COM` TSR (2.3 KB) that reads ports
21h/A1h and the slave IRR/ISR through OCW3 (`0x0A`/`0x0B` to `0xA0` — the form
`pic.cpp:197`/`281` honour, with ESMM/SMM left clear). Hooks: INT 33h (census +
sample), INT 74h (count + sample + one short line), INT 09h (read-out), INT 1Ch
(tick). Chains are `%cs`-qualified — `spikes/busytown-native` §4 records what an
unqualified `ljmp *g_old` after `popw %ds` does. INT 08h is never hooked.

* **Transparency control, passed**: `--phase self` runs our own `m33tst.com`
  behind the INT 33h hook and still reports
  `TST done events=000C presses=0003` — 12 callbacks for 3 taps, the bare number
  `spikes/busytown-x` measured. So on backend `dosbox` a *silent* chained INT 33h
  hook does not suppress dispatch, and the in-game register readings below are
  admissible.
* **Bug 1, mine**: the first version printed from inside the INT 33h hook. Two
  runs then showed the title stuck at text mode under a screen of our own green
  text (`103-map.png`), which is that spike reproducing the "the hook darkens the
  canvas" claim of `spikes/busytown-int33log` — but as an artefact of the
  *printing*, not the hooking. The hook now never calls DOS; the read-out moved to
  INT 09h/INT 74h.
* **Bug 2, mine**: `click4s: 9.86 %` in run 104 looked like the first click that
  ever worked. A row-band diff of `108-map.png` vs `108-walk.png` says the change
  is rows 0–87 and nothing below — the observer's own dump text, painted at the
  text cursor into mode 12h. Same in run 105. No click was measured there.
* **Bug 3, mine, and the one that nearly produced a fake finding**: the function
  census read the wrong stack slot. Ten words sit above the caller (`pushfw`
  plus nine saves), AX pushed first, so the caller's AX is at `18(%bp)`; `16(%bp)`
  is the saved **BX**. Every call counted as `/00h`, in the game *and* in the
  `m33tst` control, and the reading "Busytown resets the mouse driver on every
  poll" is enormous, well-fitted to the `Mouse_Reset:844` sub_mask wipe, and
  **false** — it was a BX read. Fixed in the current build (2408 B: offset now
  `18(%bp)`, census printed on the `PIC7` line, which is the only line that
  fires in game because the title owns INT 09h and my K hook never runs there),
  and the corrected read says it again — run 117 on the map:

  ```
  PIC7 im1=E4 im2=78 sir=00 sig=10 p=00 q=00 pi=E4 c3=0000 cB=0000 co=0000
         k=000C t=1BCD ax=0000 if=0000 n74=0003 n33=191D r0=191D rC=0000 eo=0000
  ```

  `n33=191D` driver calls, `r0=191D` of them function `0000`, nothing else, no
  `/0Ch` at all. **I am not reporting that as a finding.** It contradicts an
  instrument in this repo whose positive control passed — `spikes/busytown-int33log`
  counted `/0Bh` 3202×, `/03h` 1601× and `/00h` twice in a session, and recorded
  the game's `/0Ch` installation (`mask=FFFF, target 08E4:26B9`), which a
  every-poll reset would erase — and my own positive control does not run: the
  `m33tst`-behind-the-hook bundle dies at the first screenshot on the current
  build (`page.evaluate: Error: No frame received`), so the counting path is
  unvalidated while the register path is. Treat `r0=` as an open question with a
  specific failure mode (the hook counting an entry that is not a driver call —
  the `i33hd`/`MOUSE_BD` stub at `C7FF:0010` is reached both ways), and validate
  it before believing anything downstream of it.

## 4. Measured, on the town map, backend `dosbox`

Bundle: the 82,004,993 B HD tree (mp3s excluded) launched by its own
`BUSYCD.BAT`, with `PICMASK.COM` written into the game's own `C:` (the second
mount and the INT 08h hook are the two things that stop this title booting).
Map confirmed every time: `mean 141 / warm 9.79 / green 14.07 / blue 34.46`.

| run | shape | numbers | read |
| --- | --- | --- | --- |
| `pctl` | prompt, no client, 2 taps | `im2=F8 im1=E4 sirr=00 sigr=00 n74=000C t` advancing | the observer is right about a known-good state: unmasked, taken, EOI'd, tick alive |
| `pctl2` | prompt + `m33tst` behind the T hook | `TST done events=000C presses=0003` | the hook is transparent; control passed |
| `game-obs` | map, silent hook | slave IMR `00`, master IMR `78`, slave ISR `00` outside dispatch, `nsk=0000`, three `PIC7` lines | nothing masked, nothing stuck, dispatch entered three times, no location |
| `game-u` | same + `U` (re-clear A1 bit 4 / 21 bit 2 each sample) | `fx=0000` (nothing ever needed re-clearing); centre tap 5.50 %/5.53 % vs idle 0.35 %, fingerprint `132.8 / 9.79 / 15.15 / 30.99` = still the map | fix (a) is a no-op, as the masks predict |
| `game-e` | same + `E` (OCW2 specific EOI, `0x64` to `0xA0`, when ISR bit 4 reads set) | `eo=0000`, centre tap 5.61 %/5.08 % vs idle 0.28 %, same still-the-map fingerprint | fix (b) has nothing to clear; the stuck-ISR theory is not supported |
| `game-obs --phase walk` | ADR 0018 relative walk (`sendMouseRelativeMotion`, chunk 128, 1 µm/px, py=960) then a 450 ms press at the centre | 3 dispatches, `opened: false` | the one input shape busytown-x never tried **at the centre** also fails |
| `game-obs2`, run 117 | current build (2408 B): `OCW3 0x08` added, census offset fixed to `18(%bp)`, census on the `PIC7` line | `sir=00 sig=10 p=00 q=00 n74=0003 n33=191D r0=191D`, fingerprint still the map | mask and in-service readings reproduced; the census says all-`/00h` and is not believed (§3) |

`116-tap.png` is the picture to look at: the town map, one observer line across
the top, after a press-and-hold on the doctor's surgery — the point that natively
turns into 98.57 % of the picture.

## 5. So what gates it

The gate is not the IMR (measured clear in both bits), not the cascade, and not
the in-service register (measured clear outside a dispatch; and the `sig=10`
value the first cut printed was sampled from inside `h74`, i.e. of course it was
set — that reading was mine and it meant nothing).

What is left, in source order:

1. **`mouse.timer_in_progress`** (`jsdos-mouse.cpp:331`). While it is set,
   `Mouse_AddEvent` queues events and never touches the PIC — which is exactly
   the combination measured: queue presumably filling, `sirr=00`, INT 74h
   arriving only a couple of times per session. Only `MOUSE_Limit_Events` (a
   queued PIC event) and `Mouse_AfterNewVideoMode` clear it. This is the
   difference from Staging (§1) and the only theory that survives all the
   measurements. It is emulator state with no guest-visible surface.
2. **`in_UIR`** (1181/1202): entered handlers that do not come back through the
   driver's own frame leave it set, and then the queue drains nothing. Cannot be
   separated from (1) from inside the guest.
3. Ruled out by measurement: IMR masking by the game, IMR masking by
   `Mouse_SetPS2State` (the mask would read back), cascade masking, a stuck
   in-service bit, pointer-capture state (the shipped `autolock=false` shape
   delivers *moves* — `sirr`/`n74` say the request is the missing thing, not the
   coordinates), and the video mode.

Nothing here is shippable as a `.com`: the only guest call that clears (1) is
`INT 33h /00h`, and `Mouse_Reset` (`:844`) zeroes `sub_mask` in the same act, so
it would trade a dead interrupt for an uninstalled handler.

## 6. Next, in one line each

* Get the positive control working on the current build (`--phase self` on
  `pctl6` dies with `No frame received` — check whether the census code faults on
  the `m33tst` path, then re-read the in-game census). Until that control
  passes, the `r0=` number above is not evidence, and the `/0Bh`+`/03h` census in
  `spikes/busytown-int33log` remains the record.
* Read the limiter flag from the host side: run the same tap through a
  `wdosbox` built with a two-line patch (log inside `Mouse_AddEvent` at the
  `if (!mouse.timer_in_progress)` branch, and inside `MOUSE_Limit_Events`) — that
  settles (1) versus (2) in one boot, and it is the first measurement that can
  see the actual gate. It needs a rebuild of the core, so it is a decision for
  the recipe owner, not a spike.
* Cheap interim: aim the ADR 0018 relative wire at the centre on backend
  `dosboxX`, where the fork's mickey path is known to report `SI/DI` non-zero
  (`spikes/busytown-x` table) — the absolute path's zero mickeys are the last
  payload difference that could still matter to a title that paints its own
  pointer, and `busytown-x` only tried it at a non-entrance.
* Fix the census offsets in `picmask.S` before trusting any `PIC3` line.
* Until C4 is met this stays off the shelf, and the 82 MB HD bundle stays the
  size note, not the recipe (`spikes/busytown-setup` last entry).

[`:Mouse_AddEvent`]: https://raw.githubusercontent.com/js-dos/emulators/v8.5.3/native/jsdos/jsdos-mouse.cpp
[`mouseif_dos_driver.cpp`]: https://github.com/dosbox-staging/dosbox-staging/blob/v0.83.1/src/hardware/input/mouseif_dos_driver.cpp
[`mouseif_ps2_bios.cpp`]: https://github.com/dosbox-staging/dosbox-staging/blob/v0.83.1/src/hardware/input/mouseif_ps2_bios.cpp
[`src/hardware/pic.cpp`]: https://github.com/js-dos/dosbox/blob/528578d5a6f7/src/hardware/pic.cpp
[`native/jsdos/jsdos-mouse.cpp`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp
[`Mouse_AddEvent`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L316
[`MOUSE_Limit_Events`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L307
[`Mouse_SetPS2State`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L232
[`Mouse_ResetHardware`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L729
[`Mouse_AfterNewVideoMode`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L793
[`Mouse_Reset`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L844
[`INT74_Handler`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L1181
[`INT74_Ret_Handler`]: https://github.com/js-dos/emulators/blob/v8.5.3/native/jsdos/jsdos-mouse.cpp#L1221

## Files

| file | what it is |
| --- | --- |
| `picmask.S`, `build.sh` | the observer TSR: 8259 registers + IRR/ISR + a dispatch counter, four hooks, five fix flags (`T K U E` and `D`/`M`). |
| `run.mjs` | drives it through the vendored player: `game` (map → idle → aimed press at the centre → read-out), `walk` (ADR 0018 relative wire, then the press), `self` (the `m33tst` transparency control), `obs` (text mode). Read-outs come *after* the pictures, on an inert Shift press. |
| `.gitignore` | `*.com`, `*.o`, `work/`, `out/`, `shots/`, `*.log`, `*.jsdos`. |
| `~/.cache/rl-work/busytown-irq12/` | bundles (82 MB each, commercial media), per-run JSON, profiles. |

## Re-run

```sh
node spikes/busytown-irq12/build.sh    # → picmask.com (2344 B)
R=~/.cache/rl-work/busytown-irq12; mkdir -p $R/out $R/obs
printf 'PICMASK.COM T K M4 D60000\ncd \\BUSYCD\nBUSYCD.BAT\n' > $R/obs-autoexec.txt
node spikes/busytown-setup/mk-bundle.mjs --out $R/out --name game-obs \
  --src ~/retro-media/busytown-1993/busytown-dos --exclude '*.mp3' \
  --autoexec-file $R/obs-autoexec.txt --write "c/PICMASK.COM=$R/obs/PICMASK.COM"
node spikes/busytown-x/serve.mjs --port 8759 --bundles $R/out &
node spikes/busytown-irq12/run.mjs --port 8759 --phase self --bundle pctl2 --boot-ms 12000   # control first
node spikes/busytown-irq12/run.mjs --port 8759 --phase game --bundle game-obs --shot 120
```
