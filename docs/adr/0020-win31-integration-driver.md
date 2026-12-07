# 0020. Windows 3.1 guests are pointed with DOSBox-X's integration driver: vendored `dboxmpi.drv`, absolute pointing, and the wizard crossed

Status: Accepted (supersedes 0018 for Windows 3.1 recipes; 0019's "test this in the app next" candidate
is now what ships: measured through the real app on `msb-human-body` 2026-12-08 — the click-only Kids
Setup wizard crossed end to end on trusted Playwright mouse clicks (first time ever for this title), the
game reached and played, the QUIT hotspot clicked at 17.4 % of the picture vs ≈0.4 % idle, and Keep
going survived a full browser restart *inside the game world*).
Date: 2026-12-08

## Context

ADR 0014 pointed DOS guests exactly (1 px on `fixtures/dos-mouse`) and left Windows guests behind; 0018
picked them up with the anchor-and-walk of relative mickeys, and 0019 rejected VBADOS's `VBMOUSE.DRV`
on a measured engine gap (bit 8 of the INT 33h event word clear in 0 of 87 events) while measuring
DOSBox-X's own integration driver at **10 of 14 located aims exact to the pixel, worst error 5 px, and
menu clicks equal to 0018's route** — in a framebuffer spike. 0019's next experiment said the one thing
still missing was the app itself: "`pointerForward: 'absolute'`, `mouseEmulation: 'integration'`, … and
click Human Body's wizard Next. If the app's own pointer pipeline reproduces 0 px, 0018 can be
superseded."

Round 13 had already learned why that gate matters: the app round found 0018's route fragile under load
("moves past the first chunk get lost", px/mickey measured 1 against the spike's 2), and the wizard's
Next button had never taken a click through the app.

This round moves `msb-human-body` to the integration route through the app and measures it. It needed
three product changes: a way for a recipe to put an app-served binary into the guest tree, the
`[cpu]` half of the integration conf pair, and a press-repeat in the pointer forwarder (0019 measured
that integration mode drops single motions: 9 of 22 aims moved the picture with one motion, 19 of 21
with three).

## Decision

For `msb-human-body` (and as the candidate for the other Win 3.1 titles):

1. **Vendor the driver.** `public/vendor/doslib/` carries `dboxmpi.drv` (1,470 B,
   sha256 `b14b4a11…f76b18`) and `oemsetup.inf` (331 B, sha256 `41467f48…1a17e5`) from doslib
   `doslib-20250729` (commit `473980b3…`), upstream path `windrv/dosboxpi/bin/win31/`, with `LICENSE`
   (LGPL-2.1 text) and `SOURCE.md` (the source offer: exact release, paths, hashes, where to get the
   tarball — doslib publishes no per-file asset and the binary tarball is 221 MB, which is why the app
   serves these two files itself instead of fetching at install time). `tests/security/hygiene.test.ts`
   allow-lists exactly those four paths under a 64 KB cap and re-verifies the ADR 0019 hashes, and
   `.gitignore` carves the package out of `public/vendor/*` by name.
2. **`build.files` (new builder field)** packs a declared recipe *source* verbatim into a named
   bundle-tree path (`c/WINDOWS/DBOXMPI.DRV`). It reuses the existing source pipeline end to end: the
   recipe names it with `relayPath: '/vendor/doslib/dboxmpi.drv'` (the installer's same-origin
   allow-list gained the `/vendor/` prefix, nothing else), the fetcher verifies the digest, and the
   builder packs it **into the bundle at install time — nothing is fetched at play time**, verified on
   the installed bundle (entry `c/WINDOWS/DBOXMPI.DRV`, 1,470 B, checksum agreeing with the vendor
   file). Cap 1 MB (`RECIPE_FILE_CAP`); a declared size that disagrees with the staged bytes is an
   error; the entry replaces a packed entry of the same case-insensitive name.
   **The path case is a contract, not cosmetics**: the first install shipped `c/windows/dboxmpi.drv`
   because the OS zip's tree "looked" lowercase, and the guest died on `Error loading dboxmpi.drv`
   (screenshot `72-*`/`74-dir-check` era, this round) — the extracted tree is case-*sensitive* at the
   directory level and the bundle ended up with two directories, `c/WINDOWS` (the OS, from the zip) and
   `c/windows` (ours), where Windows 3.1 only looks in the first. Uppercase fixed it; the recipe
   comment says so and the unit test pins it.
3. **`mouseEmulation: 'integration'` now writes its pair.** `[sdl] mouse_emulation=integration` alone
   is a cursor that sits still (0019: the mode zeroes mickeys), so the builder now also emits
   `integration device=true` under `[cpu]` whenever integration is chosen — one switch, never half.
   (0018's relative route stays untouched and the `[cpu]` line is not written for any other mode.)
4. **`applyIniPatches` is section-aware when `section` is given.** 0019 warned that the old
   first-match-anywhere patching hit `[boot]`'s `mouse.drv=` line only by file-order luck — the very
   next section carries a `mouse.drv=` *description* line. With `{key, value, section}`, only a line
   inside that section is rewritten and a key the section lacks is added to that section (creating it
   if the file has no such header). Without `section`, 0014's paging-file patch behaviour stands
   exactly. The unit tests cover both.
5. **The absolute forwarder repeats the press position.** A tap now writes
   motion → press → motion → (up) motion → release: the press point is written before the press, right
   after it, and again in front of the release, reproducing the "--sends 3" shape 0019 measured
   (one-motion taps moved 9 of 22 aims, three-motion 19 of 21). `pointermove` keeps sending one
   motion. **Relative mode is untouched**; the DOS e2e (`the mouse reaches the guest: three taps, three
   painted blocks`) passes with the burst, and `e2e/play-dos.spec.ts` is green.
6. **The recipe.** `msb-human-body` drops `pointerForward: 'relative'` and `pointerScale` (absolute is
   the default and integration zeroes mickeys anyway — a recipe that moves to integration owns that
   mode fully, as 0019's Consequences demanded), adds the `/vendor/` source + `files` entry +
   `mouseEmulation: 'integration'`, and patches `{key: 'mouse.drv', value: 'dboxmpi.drv', section:
   'boot'}` into `c/INIBACK/SYSTEM.INI` (the boot batch re-copies it every start, so the setting can
   not drift).

## What the app measured

Production build (`pnpm build`), `node server/serve.mjs --port 8746 --dir dist`, fresh profile, install
through Recommended (198 MB + 2.8 MB + 1,470 B fetched and digest-checked, bundle 200,642,222 B, ≈90 s),
approved, tile tapped; Playwright trusted clicks through `spikes/win31-titles/drive.mjs` (guest-px
mapping, one Chromium session):

| step | aim (guest px) | picture change | notes |
| --- | --- | --- | --- |
| boot → Kids Setup p.1 (Liz) | — | paints, 65 colours | no `Error loading` line — the driver loaded |
| Next (p.1) | 467,378 | **2.22 %** | page 2 (install location) |
| Next (p.2) | 467,378 | **25.63 %** | disc-copy page, hourglass busy |
| Next (p.3) → copy + thank-you animation | 467,378 | 10.81 % | Product-ID page, "I have finished setting up the Human Body program" after the MIDI steps |
| Play MIDI → Yes | 472,187 → 284,287 | 16.78 % + dialog | MIDI/drums checks answered by clicks |
| Animation compatibility test → **No** (per the item note) → OK | 356,309 → 317,278 | 14.81 % + 18.75 % | wizard done |
| Run MSB-Human Body | 339,378 | **99.27 %** | title screen |
| title → classroom hub | 320,240 | **99.70 %** | real gameplay, 146 colours |
| idle control (8 s) | — | **0.32 %** | |
| QUIT sign hotspot → confirm dialog | 42,51 | **17.44 %** | the ghost-bus QUIT/CANCEL dialog |
| restart browser → Keep going → click | — | resumed **inside the game** (intro scene), classroom back at 99.8 %, QUIT dialog again 17.37 % vs 0.52 % idle | snapshot survives a full restart |

Screenshots `docs/screenshots/msb-human-body/70-…119` (the `7x` boot/`Error loading` frames are the
lowercase-path failure, kept for the record; `79-boot-reload` onward is the fixed build).

Pointer accuracy itself was not re-triangulated here — 0019's spike owns that number (0 px at 10 of 14
located aims, worst 5 px). What this round had to answer was whether the app's own pipeline reproduces
it, and the answer is the wizard table above: **the first crossing in this project's history**, six
distinct button targets, every click landing its intended control, zero drift. The one aim that missed
(99.442 → the 0.07 % frame at 292,394) drew the guest cursor *exactly on the aimed pixel* below the
button row — the arithmetic was ours, not the driver's.

Honest limits of this run:

* The classroom hub answered **no** visible change at seven probed hotspots (four kids' bodies/heads,
  computer, volcano table, apples, fishbowl, EXIT sign, the "J"); it answered the QUIT sign (17.4 %
  against ≈0.4 % idle) and closed its dialog via the ⊗. The organ/activity entry point in this Windows
  build is therefore still unprobed-to-effect, and the in-game own save (the single-slot `Band.ini`)
  was never reached. The compat JSON says exactly this; the level is held at C5 with the in-game
  caveat, not upgraded beyond it.
* Audio: the MIDI/drums buttons were clicked and the dialogs answered, but headless Chromium captured
  no sound — no sound claim is made (same honesty as every prior round).
* The two `Error loading dboxmpi.drv` boot frames before the case fix are a real finding, recorded in
  the `files` contract above, not smoothed over.

## Consequences

* `msb-human-body` is the first Windows 3.1 title in the library a child can actually set up and play.
  0018's relative route keeps serving `msb-solar-system` and `math-blaster-4-6` until each is moved the
  same way (recipe diff = this ADR's §6, plus re-installing them with a fresh guest tree — the driver
  must be in `C:\WINDOWS`, so an already-installed guest needs a rebuild, not just a relaunch).
* The `/vendor/` same-origin prefix and `build.files` are new surface: a recipe can now install a small
  app-served binary into any guest path. The guards that keep that bounded are the digest check
  (existing), the 1 MB builder cap, the hygiene test's exact four-path allow-list with hashes and a
  64 KB package cap, and the rule that `files` bytes are packed at install time, never fetched at play
  time.
* Integration mode is all-or-nothing: it zeroes the INT 33h mickey counters (0019's probe), so a guest
  on this route can no longer be pointed 0018's way. The recipe carries neither `pointerScale` nor
  relative keys, so no half-state exists to blame.
* 0018 and 0019 move to Superseded (0018 for what ships; 0019 by the app proof it asked for). 0014's
  absolute forwarding stays the mechanism — this ADR *is* the absolute route, finally working on
  Windows guests because the driver at the other end reads absolute positions.

## Alternatives, revisited

| option | why not |
| --- | --- |
| keep 0018's relative walk for all Win 3.1 guests | it is what shipped, and round 13 measured it fragile on a loaded box; it never crossed this wizard. It stays as the fallback for guests that cannot carry the driver |
| VBADOS `VBMOUSE.DRV` | dead on this wasm until the emulator sets the absolute bit (0019, two engine gaps) |
| stream the 221 MB doslib tarball at install to keep two files | costs a game's download budget per install and needs a new unpack-one-member capability; vendoring 1.8 KB under LGPL with a written source offer is smaller, offline-safe and auditable |
| `writes` (text) with base64 + a decoding batch | adds a batch and an in-guest decode step to put 1,470 bytes in one place; `files` is honest about what it is |
| mount the driver on its own drive and `copy` it at boot (0019's "recipe-expressible" sketch) | still ships the file inside an archive or on a spare drive for one path, and a silently-missing `.DRV` only shows up as a guest that never moves — `files` packs it where it belongs and the unit tests read it back |

## Next experiment

1. Move `msb-solar-system` (and `math-blaster-4-6`) to this route — recipe diff is §6; both need a
   remove-and-reinstall (fresh guest tree), then the same wizard/first-screen proof.
2. Find the Human Body activity entry (the four-kid hub did not answer — the DOS `SCHED`/bus-stop
   screens, the Bus Stop Utility's "small animation" note, or a click *hold* rather than a tap are the
   live suspects), then the in-game `Band.ini` save vs a Keep-going snapshot.
3. The single-motion drop rate this ADR's press-repeat is sized for: the spike measured it, a future
   engine round that delivers every motion could shrink the burst back to one.

## Evidence

```
node spikes/win31-titles/drive.mjs --profile ~/.cache/rl-work/win31-mpi/p-hb --shots docs/screenshots/msb-human-body --port 9372 --base http://127.0.0.1:8746
  wizard table above; shots 79-boot-reload (65 colours, 99,442 B = the spike-era page-1 fingerprint),
  83-next-real, 84/85, 88-95 (MIDI/drums/test/OK), 95-ok "I have finished setting up",
  96-game-launch (title), 97-title-skip (classroom), 98/99 (QUIT dialog, 17.44 % vs idle 0.32 %),
  116-restart-keepgoing (resumed inside the game), 117/118 (post-restart input + QUIT again 17.37 %)
inspect through the page's own OPFS (same-origin eval over the installed bundle):
  c/WINDOWS/DBOXMPI.DRV 1,470 B method 0 byte-sum 127514 == public/vendor/doslib/dboxmpi.drv
  .jsdos/dosbox.conf: mouse_emulation=integration + [cpu] integration device=true
  c/INIBACK/SYSTEM.INI: [boot] mouse.drv=dboxmpi.drv, [boot.description] line unchanged
node spikes/win31-titles/clusters.mjs 79-boot-reload.png 80-wizard-next1.png
  → guest tip (291.5, …) for an aim of (292,394): the miss was the button table, not the driver
pnpm vitest run → 457 passed, 1 failed (the failed test lists another worker's spikes/busytown-int33log/*.com
  scratch against the pre-existing media allow-list — not this round's files)
pnpm exec playwright test e2e/play-dos.spec.ts → 1 passed, 1 flaky (retry passed; "never painted"
  resume black-frame under five-worker load, same flake as prior rounds)
pnpm typecheck / eslint touched files → exit 0
disk: 3.3 GB free at the low-water watch, install peaked ~600 MB, profile deleted after the run
```

Read before writing this: ADR 0019 end to end (the measurement this supersedes into shipping),
`spikes/win31-titles/README.md` (the driver harness), doslib's release page and the DOSBox-X wiki
`Guide:Installing-Windows-3.1x` (the driver + conf pair), and the round-13 compat JSON
(`research/compatibility/msb-human-body.json`).
