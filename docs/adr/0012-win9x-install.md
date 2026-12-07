# 0012. Win9x install and play in the browser: milestone 6 unblocked, and what the builder must add

Status: Accepted (install-in-browser demonstrated; play blocked on two build-time prerequisites, listed as decisions. Decision 5 — the 256-colour guest — is refined by 0016: the driver is vmdisp9x, its INF needs one added hardware-id line for v86's PCI ids, and the install must be restarted by Windows rather than by resetting the emulator.)
Date: 2026-12-07
Refines: 0009 (does **not** reverse it — the runtime, the slot model and the builder recipe all stand; this ADR
closes 0009's "Blocked" section, corrects its storage arithmetic, and adds three build requirements).
Raw log: `research/win9x-notes.md` §7-§12. Code: `spikes/win9x/` (new: `input.mjs`, `iso-fetch.mjs`,
`find-cursor.mjs`, `opfs-prune.mjs`, `scenarios/n1…n35`). Screenshots:
`docs/screenshots/math-blaster-6-9/`, `docs/screenshots/dk-human-body/`.

## Context

0009 stopped one step short of milestone 6: Win98 booted from our files and the CD was browsable, but
"running the title's `SETUP.EXE` inside the browser Windows" was never shown, so neither was "the installed
game and its native save survive a restart". This worker was asked to get the installer running for
Mega Math Blaster (Ages 6-9, `MEGAMB.EXE`, 2 CDs, data-only ISO) and the DK human-body title, to play into a
real activity, and to report what the v86 builder must produce.

Media (outside the repo, `~/retro-media/`): `math-blaster-6-9/MEGAMB.iso` 409,544,704 B sha1
`10655a09…38e7` ✓ matches the value recorded in `research/compatibility/math-blaster-6-9.json`, and
`dk-human-body/DKMMMAHB.iso` 624,304,128 B sha1 `7b5cdb44…57a14` ✓ matches. Nothing was downloaded twice;
disk stayed ≥ 4.4 GB free.

Measured on the same box/stack as 0009 (Arch, Node 26.13.1, Playwright 1.65.2 headless chromium,
`spikes/win9x/server.mjs` on 127.0.0.1, upstream Win98 SE guest + its factory state).

## What actually blocked 0009 (three bugs, none of them the shell)

| # | finding | evidence |
| --- | --- | --- |
| 1 | **Scancode set.** `drive.mjs`'s `key()`/`chord()` send PS/2 **set-2** codes, but this v86 build writes `keyboard_send_scancodes` bytes *raw* into the 8042 output buffer with no translation, and v86's own keyboard adapter emits **set-1** (its table maps `Enter:28`, `F8:66`, `ControlLeft:29`). So the "Enter" that never advanced the wizard was byte `0x5A` (nothing), the "F8" at the Startup Menu was `0x0A` = **the digit 9**, and "Ctrl" was `0x14` = **the letter A**. Only `keyboard_send_text` (v86's own mapper) ever reached the guest — which is exactly the pattern 0009 saw ("typed prefixes work, keys/chords do not"). | `vendor/v86/libv86.mjs` (minified `bc()` keyboard adapter: code table `w` + keyCode table `F`); `Pc.prototype.kbd_send_code` requires `enable_keyboard_stream`. Re-run with DOM keyCodes through `emulator.keyboard_send_keys([...])`: Ctrl+Esc opens the Start menu (pixel signature of the menu region: gray `192,192,192` 79.1 %, shot `m69-0-ctrlesc`), Enter advances InstallShield, Alt+F4 closes windows. |
| 2 | **Pointer gain.** Win98's default PS/2 pointer speed doubles deltas: 1 CSS px of browser movement = ~2 guest px (measured 1.96–2.09 on four probes, ~1.6 for the shortest move — so it is acceleration, not a constant). v86 drops `mousemove` events whose target is outside the screen container, so a walk that starts at the parked (0,0) can never reach guest y > ~950·0.5 = the bottom half of a 640×480 screen inside a 640×480 canvas. | `scenarios/n6-cal2.mjs` — diff-locate the pointer (snapshot → walk → diff; a moved pointer leaves exactly two changed clusters) at five targets; log lines `want (300,200) -> boxes [[592,400,…]]`. Fix in `input.mjs`: park by full-diagonal over-travel *inside* the container, then walk at 0.5 CSS px per guest px and re-measure the local gain per move. |
| 3 | **The cursor template lies over artwork.** 0009's closed-loop mouse relied on a whole-screen dark-outline/light-core match; over the disc's own cartoon bitmap it locked onto `(194,32)`/`(472,69)` and `drive.mjs` then re-based the host pointer on that false positive. | `spikes/win9x/find-cursor.mjs shots/n1-1-desktop.png` (17 candidates, all text glyphs); the diff locator finds the pointer unambiguously (`[72,72]` where the template said `[194,32]`). |

With those three fixed, **the installer runs in the browser**: Autoplay launches the disc's own
`TEASER.EXE`, one click on its `[Install]` button starts `D:\SETUP.EXE`, and the InstallShield 3 wizard walks
to **"Setup is now complete"** with Enter alone — no Start ▸ Run, no F8, no `WINSTART.BAT`, no QEMU. That is
the whole of 0009's "Blocked" list, and it is cheaper than any of its three proposed next steps.

Screenshots, in order: `01-autoplay-launcher` (the disc's launcher with `[Install]`),
`02-installshield-welcome`, `03-setup-256colour-info` (the setup's own colour-depth warning),
`04-setup-complete-plus-directdraw` (**"Setup is now complete"** plus the title's DirectDraw refusal),
`05-installed-program-group` (5 objects: game, editor, README, sampler, **Uninstall**),
`06-game-player-screen-16colours` (the title *running*, palette mangled), `07-desktop-shortcut-created`,
`08-installed-slot-restored-after-restart`.

The DK disc (My Amazing Human Body, the Win95-only edition) also installs itself in the browser: its
`AUTORUN.EXE` first runs **Apple QuickTime for Windows 2.1.2** from the disc (licence → Agree → Complete
Install → *Movie Player plays its sample movie*, `02`…`04`), the DK setup finishes, and the disc's Autorun
asks **"Would you like to run My Amazing Human Body?"** (`05`, `06`).

## Storage arithmetic corrected (0009's biggest number was wrong)

`save_state()` serialises **the mounted CD image**. Measured on one machine, one session
(`scenarios/n24-state-size.mjs`):

| slot | bytes |
| --- | --- |
| with `MEGAMB.iso` mounted | **478,310,888** |
| same state, `eject_cdrom()` first | **68,766,084** |
| difference | 409,544,804 vs the ISO's 409,544,704 |
| largest buffer inside the "with CD" state (`buffer_infos` header) | one buffer of **409,544,704 B** = 85.9 % of the file |
| zstd-19 of the ejected slot | **16,116,764** (8.0 s) |
| restore of the 68.8 MB slot, fresh browser process | **305–400 ms** |
| restore of the 478 MB slot | 3.4–4.9 s (read 3.0–4.4 s of it) |
| `save_state()` call itself | 62–398 ms |

This explains 0009's own numbers retroactively (139.8 MB "used session" with a 90.4 MB ISO mounted ⇒ ~50 MB
without it, and "60 MiB/slot at zstd-19" was closer to right than this worker first believed). The corrected
budget for one installed Win9x title: **image ≈ 300 MB + ISO + ~69 MB raw / ~16 MB zstd-19 per slot**, not
~60 MiB per slot with the disc inside it.

## Decision

1. **Keep 0009's runtime and slot model.** v86, pinned artifacts, `save_state()` slots, partfile image.
2. **Eject before snapshot, re-insert after restore.** The app's save path becomes
   `eject_cdrom() → save_state() → (on restore) restore_state(); mouse_set_enabled(true); set_cdrom(iso)`.
   Never snapshot with the disc mounted: it multiplies the slot by the size of the media. Titles that insist
   on the disc while playing are unaffected — they get it back at restore, before the child sees anything.
3. **The keyboard layer must use DOM keyCodes** (`emulator.keyboard_send_keys([13])`,
   `keyboard_send_text`), and the guest's 8042 must be woken after a restore (`enable_keyboard_stream = true`,
   mirrored in `scenarios/n28-script.mjs`'s pre-roll) — a restored state never re-sends the "enable data
   reporting" command, exactly like the mouse-enable trap in 0009 §Decision 6. `spikes/win9x/drive.mjs`'s
   set-2 table is kept (it is what produced 0009's evidence) but documented as wrong for this build; new
   scenarios use `spikes/win9x/input.mjs`.
4. **Pin the guest's pointer speed to 1:1 in the builder image.** Control Panel ▸ Mouse ▸ Motion ▸ first notch
   (and turn "Enhance pointer precision" off). Until then every automated click has to model a ~2×
   velocity-dependent gain, and the lower-right quadrant of the screen is unreachable in one walk.
5. **The builder must set 640×480×256 with a real display driver — this is now load-bearing, not a nicety.**
   Both titles refuse the stock guest: the setup shows *"This program requires 256 colors or greater to run"*
   and the game shows *"Microsoft DirectDraw — You must be running in 256 color mode or higher"*. The image
   this spike used carries only *"Standard PCI Graphics Adapter (VGA)"*, whose driver caps at 16 colours at
   640×480. This worker could not confirm what the palette dropdown actually offers: right-click ▸ Properties
   landed on the game's own window in the attempts made here, because the vendor's dialogs keep stealing
   focus — so "the stock driver cannot do 256 at 640×480" is the inference from the two guard dialogs plus
   the device name, not a read of the dialog. The builder recipe in 0009 already listed "set 640×480×256" and
   "VBE9x or `vmdisp9x`"; this ADR promotes both to requirements, and notes that `vmdisp9x`
   (<https://github.com/JHRobotics/vmdisp9x/releases>) would fix the pointer (VMMouse = absolute) **and** the
   depth with one driver — it needs a floppy or a builder-made ISO to get its files into the guest, which this
   box cannot produce (no `mtools`, no `mkisofs`, no sudo).
6. **Ship the vendor's own prerequisite chain.** The DK disc installs QuickTime 2.1.2 from itself before its
   own setup; a builder that runs only `DKSETUP\SETUP.EXE` will produce a title that refuses to play.
7. **DK edition split (answers the open question in `research/editions.md` §8, by reading exe headers with
   `spikes/win9x/iso-fetch.mjs --head`, Range-only, no media in the repo):**

   | edition | game payload header | verdict |
   | --- | --- | --- |
   | The Ultimate Human Body, 1994 (`DKMMTUHB`) | `DKCODE/BODY.EXE` 750,272 B = **NE 16-bit, targetOS=Windows, expectedWindowsVersion 0x030A (3.10)**; `SETUP.EXE` NE 3.00 | **runs on Win 3.1** → hand this edition to the ADR 0002 / win31 path, no Win9x guest needed |
   | Ultimate Human Body 2.0 (`DKMMBODY`) | `DKSETUP/SETUP.EXE` 107,512 B and `AUTORUN.EXE` 36,864 B = **PE32 i386 GUI (linker 6.0)**, payload in `DKSETUP/DATA1.CAB`+`DATA2.CAB`+`ENGINE32.CAB` (32-bit engine; CAB members not opened — the direct Archive file URL for the CAB returned a 146-byte error page and `cabextract` is absent here, so the CAB members were not opened) | treat as Win9x unless someone unpacks the CABs; its own dumps are data-only (0009 §Media forensics) |
   | My Amazing Human Body, 1997 (`DKMMMAHB`) | `DKCODE/MAHB.EXE` 2,382,848 B = **PE32 i386 GUI (linker 5.0)**, `DKCODE/DKRES32.DLL` PE32, `DKCODE/DIRECTX/` on the disc; only `SETUP.EXE` 14,968 B is an NE stub | Win9x only — the edition used in this spike |

   `iso-fetch.mjs` decodes `MZ` / `PE\0\0` at `e_lfanew` (0x3C) / `NE` with `targetOS` at +0x36,
   `otherFlags` +0x37, `expectedWindowsVersion` +0x3E — calibrated against `PROGMAN.EXE`, `USER.EXE`,
   `GDI.EXE`, `KRNL386.EXE` from `~/retro-media/_research/win31_nonshell.zip`, all four of which decode to
   `targetOS=2, expectedWindowsVersion=0x030A`, agreeing with `file(1)` and with the C8 note in
   `research/editions.md`.

## Consequences

* Easier: milestone 6's installer checkbox is done, with a route (Autoplay + one click + Enter) that the
  product can automate end to end; slots are 16 MB compressed, not 60; the DK edition question has an answer;
  and both titles' install paths are now known from behaviour, not from READMEs.
* Harder: the guest image is not shippable as-is — a Win9x title needs 256 colours and a 1:1 pointer before a
  child can play it, so the builder (not the browser) owns those steps; the DK product additionally needs
  QuickTime installed from the disc.
* Risk: this ADR proves *install* and *launch*, not *play*. No math round was completed, no DK body part was
  opened, and the Davidson RealKeeper profile ("Passport") file locations are still unverified, so
  `math-blaster-6-9` stays at **C3** (booted) and `dk-human-body` at **C2** (media hashes checked). The next
  worker needs a 256-colour guest first; everything after that is ordinary clicking.
* Risk: everything here was installed with **spike tooling**, not through the app. The app-level install flow
  (below) is the follow-up, and the DK title's own reviews (not our measurements) say it also needs a later
  DK "Windows XP patch"; that may bite even on a correct guest.

## What the v86 builder must emit (concrete; supersedes the recipe sketch in 0009)

```
games/<gameId>/v86/
  hda/                        # image WITH the title installed, 262144-B .zst parts or one Range-served file
  disc.iso                    # data-only ISO-9660 (verified single data track), served as-is
  meta.json                   # { imageBytes, partSize, memsize, vgaMem, v86:"3d290f2f", stateFormat:6,
                              #   factory:"factory.bin.zst", guestCrc, gameExe, cdDrive:"D",
                              #   prereqs:["quicktime-2.1.2"], display:"640x480x256", mouseSpeed:"none" }
  state/factory.bin.zst       # captured after install+first-run+display/mouse fixes, disc EJECTED (~16 MB)
```

Serving and partfile naming are unchanged from 0009. The app mounts `hda` + `disc.iso`, restores
`factory.bin.zst`, calls `mouse_set_enabled(true)`, `set_cdrom(disc)`, then sends the title's launch chords
(0009's recipe). Slot writes always eject first.

## Honest parent UX: is "parent runs the installer once in a window" acceptable?

**No, not as the product path — but yes as a documented relay fallback, and it is now cheap enough to keep
on the table.** Reasons, all measured here:

* The install is *not* a one-click affair: it is Autoplay → `[Install]` → six wizard pages → a colour-depth
  warning → a DirectDraw refusal, and it takes **~7 minutes and ~40 GB-minutes of block-cache churn** on this
  box (installMs 421,243 ms for Mega Math Blaster). A child will never see that flow, and a parent shouldn't
  have to retry it when one mistyped click lands on "Cancel" — the wizard is 16-bit InstallShield with no
  resume.
* The steps that matter (256-colour driver, QuickTime, pointer speed, `WINSTART.BAT` cleanup, eject before
  snapshot) are guest-configuration steps that must be *identical* on every install. Doing them by hand in a
  browser window is how you get one playable disc and nine broken ones.
* What the spike does prove is that the flow is *scriptable* — the same click/keystroke sequence a parent
  would perform fits in ~30 lines (`scenarios/n8-install.mjs`, `scenarios/n26-dk-install.mjs`). So the
  acceptable parent-facing version is: **the app performs the recorded install script inside a visible v86
  window, the parent watches it and types nothing**, with a "run the installer myself" escape hatch. That
  costs the builder nothing extra (the script is per-title data in `meta.json`) and it survives the offline
  rule because everything is local.
* Parent-visible UX stays one button: launch = restore factory state + `set_cdrom` + send the title's launch
  chords. The child never sees a desktop, and never needs to.
* If a title's installer refuses to be scripted (InstallShield variants do vary), fall back to 0009's
  QEMU-side build, which produces the same artifacts and is deterministic.
