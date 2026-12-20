# Completion report: Living Room PC (formerly Retro Learning)

Latest round first (round 6, 2026-12-20, on `main`, deployed). The sections after it are the 2026-12-08 report, kept as written. No media is committed.
Originally dated 2026-12-08. Written to the format in `docs/retro-learning/05-coding-agent-runbook.md`.

## Round 6, 2026-12-20: Windows 98 — MSB Volcano Adventure installs from Add games and plays from the shelf

Everything below is on `main`: `760b554` (the Windows 98 route), `443a6e0` (Volcano at C4, ADR 0040), `74275a4` (After Dark on Windows 98, ADR 0041), `292bc01` (the Windows 95 re-check) and `6150792` (the e2e update). Deploy `ec01f389`; the live bundle `index-UlXfuJyU.js` matched the build.

### Windows 98

- **Source.** Archive.org's `windows-98-in-dosbox-x`, `WinBox 98 SE.zip` (701,683,555 B, sha1 `beec94f0…`), is fetched at install and never committed. Its drive is a 4.3 GB FAT32 image stored with Deflate64, which neither the browser nor the earlier zip reader could open.
- **Method (ADR 0040).** The app streams the member through a new Deflate64 decoder (`src/runtime/inflate64.ts`, about 170 MB/s; it matched a reference decoder on the real 4.29 GB member). A FAT32 compactor (`src/runtime/fat32compact.ts`) keeps only the 75,100 used clusters plus 192 MiB of free space, giving a 518 MB C: whose sha256 matched a Python reference. From there it is the Windows 95 pipeline (ADR 0033): a FAT16 D: from the disc, a hidden prepare session, and the drive read back. `build.win98` sits beside `build.win95`; DOSBox-X gets 128 MB, an SB16 and the image's own geometry. Sockdrive was looked at and ruled out: 32-bit offsets, no cache eviction, fixed template sizes.
- **Walls, each in ADR 0040.** Welcome must be closed before `welcome.exe` can be deleted. InstallShield pages need 8 s quiet spells between Enters, or the Enters run ahead. The registration question needs a new `repeat` step (press until the picture changes), because a wait-for-change step timed out when the question was already up.
- **MSB Volcano Adventure: C4, "Worth a try".** Fresh profile, local build: Add games ▸ Install (1.1 GB: Windows 98 plus the 443 MB disc), "Unpacking Windows 98" in about 40 s, then the hidden prepare. The library shows 2,012 MB. From the kids' shelf: a clean desktop, the game starts by itself, then the intro, the Name screen, the Lava License and the bus with Ms. Frizzle (`docs/screenshots/win98-volcano/`). Page heap about 1,070 MB. Nothing is kept between sessions; audible sound was not checked (headless harness).

### Try it: a Windows 98 class

- A "Windows 98 CD" template sits beside "Windows 95 CD" for Windows CD items (`src/catalog/classify.ts`, `tryIt.ts`, `TryItPanel.tsx`), with its own hint and its own download line ("including Windows 98 from Archive.org").
- **After Dark Games 1998 on it (ADR 0041): stays out, C1.** Setup now walks its pages and starts copying, which it did not do on Windows 95, then fails `-113` on `D:\Mowin' Maniac.adz`. Windows 98 drops that long name just as Windows 95 did (ADR 0039), so nothing installs. Next step: give such names a Windows-style short name on D:, then retry (`research/compatibility/after-dark-games-1998.json`, `docs/screenshots/after-dark-win98/`).

### Windows 95 kept working

DK My Amazing Human Body and Puzzle Bobble 2X were fresh-installed from Add games on the Windows 98 build and played from the shelf. DK got past its title to the skeleton chef. Puzzle Bobble 2X went from its title through Game Select to Difficulty Select (`docs/screenshots/win95-after-win98/`). Both stay C4, "Worth a try". The Windows 95 DOSBox-X conf is unchanged and pinned by unit tests.

### Checks (one run, on `c112ecd`)

All green in one run: typecheck ok, lint ok, unit 799 of 799 (54 files), build ok, the full Playwright suite 14 of 14 (6.6 min). Earlier runs did not all pass, because of machine load and one real change:
- The first full run failed the Try it e2e test, which expected only "Windows 95 CD"; it was updated in `6150792`.
- The second run failed two password-hashing unit tests on timeouts. Another project's test suite had the load average at 26, and both files passed alone.
- The third run failed the DOS mouse e2e test on its 7-minute timeout (the suite took 7.6 min instead of about 3). It passed alone in 11 s.

### Workers

- Mistral 5 Nano: the sockdrive research, the FAT32 compactor and the Try it class.
- Qwen4: the Deflate64 decoder.
- Muse: the ADR 0040 draft.

I reviewed each piece, measured it against a reference, and committed it.

### Gaps

- A stalled Archive.org download (DK at 3% for half an hour) did not recover by itself; Pause then Resume restarted it at once. Worth an automatic retry.
- The first Windows 98 install takes about half an hour end to end, and the Windows 98 OS download is not shared between games yet.
- No saves on Windows 98 (as on Windows 95), so nothing is C5.

## Round 5, 2026-12-19/20: Windows 95 sound fixed — DK past its name prompt, Puzzle Bobble 2X with sound; fewer Trouble screens for a trapping emulator

Everything below is on `main`. Deploys: `d2e80247` (the IRQ fix), `bcfb55c2` (Puzzle Bobble 2X), `e5f58ff3` (ADR 0038's relaunches) and `c6cf1507` (Joliet long names, on `40d5177`); the live bundle `index-DwIH4XCc.js` matched the last build.

### Windows 95 sound

- **DK My Amazing Human Body: past the name prompt.** The prompt now closes after OK. The cause was an IRQ mismatch. The app-prepared Windows 95 drive kept the base image's legacy Sound Blaster 16 (`Enum\Root\*PNPB003`) active on IRQ 7, while the emulator raised the card on IRQ 5. A wave buffer never finished, so the prompt kept its hourglass. Found by bisecting in the app: spike C passed; app C hung even after a restart, from Run, and with QuickTime's INI fixed; app C with the spike registry passed; a registry diff pointed at the IRQ; app C with `irq=7` passed. Fix `9bf46e0` (`src/runtime/win95-sound.ts`), applied at install and at play, so older installs get it too. ADR 0037 is in `b8f47fd`. Re-verified on a fresh install (460 s, no retry): the prompt closes, "Take me apart" opens, and "Beat the bomb" starts (`docs/screenshots/dk-win95/app-08..13`). DK stays C4, "Worth a try": nothing is saved between sessions. Audible sound was not verified; the harness is headless.
- **Puzzle Bobble 2X: C3 to C4.** The same IRQ mismatch was its DirectSound hang. Sound effects are now on (`ac1d899`). Fresh install 751 s, no retry. It played past the Taito logo, the attract demo and Game Select, into stage 1 (score 40) (`docs/screenshots/pb2-win95/sound-on-01..03`). Music stays off: it is CD audio, and the disc is mounted as a hard disk.

### Windows 95 discs keep their long names; the other two Windows 95 titles retried

- **Joliet long names on D: (`ceef971`, ADR 0039).** After Dark's Setup failed with -113 on `D:\After Dark Games.exe`, which D: held only as `AFTERDAR.EXE`. `listIso` now reads a disc's Joliet tree and the FAT16 builder writes VFAT long-name records. 8.3 names are unchanged, a disc without Joliet builds byte-identical, and the fixed root falls back to 8.3 if long names would overflow it. Explorer shows the long names on D:.
- **After Dark Games 1998: retried, still out.** On IRQ 7 its Setup takes keys (a "Did you hear the sound file?" test comes first). With long names it stopped at -113 on `Mowin' Maniac.adz`, the one long name Windows 95 drops. Likely cause: its disc short name `MOWINMAN` is not one Windows would generate; the research is in ADR 0039. Renamed by hand in the guest, Setup completed and installed an After Dark Games group, but DirectX did not fit on C: (needs 15 MB) and the game page-faulted in ADGXPL10.DLL at start. A Try it install still installs nothing. Blockers are in ADR 0039 and the compat entry; shots are in `docs/screenshots/after-dark-win95/`.
- **MSB Volcano Adventure: retried, still out.** Installed through Try it with its InstallShield `INSTALL\SETUP.EXE` as the program, skipping the disc's launcher, it still said "requires Windows 98 or later" and exited (`c0ad204`). The check is in the installer itself.

### Shortlist walk and re-walk on the current build

- **Shortlist, fresh profile** (`docs/reports/shortlist-walk-round5-2026-12-20.md`, shots in `docs/screenshots/walk-round5/`, all read): the script carried 7 rows past their titles. It was stopped twice at its disk floor, and it did not cover four rows: Ocean (cut short), Math Blaster 4-6 (its Setup clicks missed), DK My Amazing Human Body and Puzzle Bobble 2X (no plan). Those four were fresh-installed and played past their titles by hand on `ceef971`. DK and Puzzle Bobble 2X therefore play with the long-name D:. Math Blaster 6-9 hit its known trap and ended on Trouble in its one script launch. **11 of 12 rows were seen past their titles.**
- **Walk script fixed (`40d5177`).** Math Blaster 4-6's Setup is now clicked at hand-measured page positions. A `--only math-blaster-4-6` run got through InstallShield to the BlasterPal name screen by itself.
- **Responsive re-walk** at 1366, 1024 and 600 px (`aa77e26`, `docs/reports/rewalk-round5-2026-12-20.md`): 20 screens × 3 widths, automatic checks clean, contact sheets read, no new problems. This script has no 40 px target check, so the sub-40 px controls from the earlier walk were not re-measured.

### Checks

| Check | Result |
|---|---|
| `pnpm typecheck` | exit 0 (on `40d5177`) |
| `pnpm lint` | exit 0 (on `40d5177`) |
| `pnpm exec vitest run` | 52 files, 766 tests, all passed (on `40d5177`). An earlier run under load average ~16 had 4 password-hashing timeouts, which passed on their own |
| `pnpm build` | exit 0 |
| `pnpm e2e` (full Playwright suite, one run, on `40d5177`) | 14 passed (4.3 min). Two earlier full runs each lost one `@network` test to an outside download stopping at 1 KB (Archive.org, then `downloads.scummvm.org` "upstream fetch failed"); the spec passed on rerun |
| Code review of `9bf46e0`/`ac1d899` (Qwen4) | no bugs; one fragile `$1`-then-digit replacement made explicit in `1418d5c` |

### Math Blaster 6-9's trap

20 launches through the app (`docs/research/mb69-trap-core.md`): the trap is DOSBox-X's own `RuntimeError: null function` in the emulator worker, 6.7–35 s in. It hit 5 of 10 launches with `core=auto` and 6 of 10 with `core=normal`, so the CPU core is not the cause, and it is not limited to the first launch after an install. With one automatic relaunch, 3 of 10 `core=auto` launches still ended on Trouble. The machine was heavily loaded, which may raise the rate. ADR 0038 (`7b4d0eb`): an early trap now gets up to two automatic relaunches per tap (a black stage still only one; at most three boots). Re-measured on `7b4d0eb` (10 launches, fresh install, lower load): 8 trapped at least once, 3 used both relaunches, 1 ended on Trouble (was 3 of 10), 9 reached the game.

### Not done / honest gaps

- DK is still C4. Nothing is saved between sessions, and audible sound was not verified.
- Puzzle Bobble 2X has no music. Its music is CD audio, and the disc is mounted as a hard disk.
- Math Blaster 6-9's trap is not fixed: it is inside the vendored emulator. ADR 0038 makes Trouble rarer; it does not remove the trap.
- After Dark Games 1998 and MSB Volcano Adventure stay out (ADR 0039; Volcano needs Windows 98). A Windows 98 runtime is the next step; see the research summary given to the owner on 2026-12-20: the ready-made images are 4.3 GB or a 31 GB dynamic VHD, so the likely route is installing from the retail ISO into a small C:.
- Windows 95 titles installed before `ceef971` keep their old D: (no long names) until they are reinstalled.

Workers: Muse drafted ADR 0037; Mistral 5 Nano wrote the research notes and compat entry and ran the Math Blaster 6-9 trap experiment; Qwen4 reviewed `9bf46e0` and `ac1d899`; Mistral 5 Nano also re-measured Math Blaster 6-9 after ADR 0038. Round 5b: Mistral 5 Nano wrote the Joliet change and its tests and researched the dropped long name; Muse drafted the walk report; Qwen4 ran the responsive re-walk and fixed the walk script's Math Blaster 4-6 plan; Mistral 5 Nano ran the Shortlist walk. The orchestrator reviewed and corrected each.

## Round 4, 2026-12-19/20: Windows 95 in the browser, and a playability sweep

Windows 95 games now run in the app on js-dos' DOSBox-X (ADR 0033, which supersedes 0032). Windows comes from
Archive.org's `win95_in_dosbox` image at install time on the parent's machine, and the game's disc is given to
Windows as a second hard disk. Nothing from a play session is kept. Everything below is on `main`, and the deploy of
`8ff7c3a` is live (bundle `index-CgHstmvN.js`, checked against the deploy build).

### Windows 95

- **Runtime (`46d1698`, ADR 0033).** A recipe's `build.win95` names the OS image, the disc, byte patches and a
  keyboard-only `prepare` script. At install the disc becomes an MBR + FAT16 `d.img` (`src/runtime/fat16.ts`).
  A hidden emulator boots Windows, runs the disc's own Setup and the base fixes (High Color, the MPU-401 conflict
  removed, an autostart entry), and shuts Windows down. C: is then read back into OPFS. Play boots both disks and
  Windows starts the game.
- **DK My Amazing Human Body: C4, "Worth a try".** It installs from Add games in about 8.5 minutes and plays from
  the shelf, through the title and Contents (`docs/screenshots/dk-win95/app-01..07`). The pointer bug that kept
  the right-hand third of the screen out of reach is fixed (`9d37faf`, ADR 0036). The guest drops bursts of three or
  more mouse packets sent back to back, so every packet is now sent 30 ms apart, the anchor move included. On the
  bare desktop, 30 of 30 measured taps landed within 1 px. In DK, "Take me apart" and a bottom-right tap land.
  Play applies the current pointer settings over the ones stored at install, so DK installed earlier gets the fix
  too (`1c7658e` tests it).
  **What it still cannot do:** every activity first asks for the child's name, and that prompt never closes after OK.
  The leads are in `docs/research/dk-name-dialog.md` and `docs/research/dk-sound.md`. The strongest is an
  unbounded wait in MAHB.EXE on an audio-codec (ACM) conversion. It stays C4 until an activity can be played.
- **Puzzle Bobble 2X: C3, "Worth a try" (`73505ed`).** A two-byte patch passes its CD-ROM check. Its sound,
  music, CD and joystick options are turned off in the registry, because with DirectSound on it hangs on the
  Taito logo (`docs/research/pb2-hang.md`). It plays Stage 1 from the shelf with the arrow keys and Space, with no
  sound (`docs/screenshots/win95-tryit/pb2-03..05`).
- **Left out, with the wall written down (ADR 0035):**
  - After Dark Games 1998: its Setup's Welcome page never takes the keyboard, so nothing installs. Its disc was
    also being called Mac-only; it is now read as a Windows/Mac hybrid (`9a44595`).
  - Magic School Bus Volcano Adventure: its installer says it requires Windows 98 or later, and ScummVM does not
    support its engine.
- **Try it has a "Windows 95" class** (`src/catalog/tryIt.ts`). Its generic prepare got the same first-boot pause
  and Run-line waits as DK's (`fd1716b`).

### Playability sweep (Shortlist, fresh profile)

Every Shortlist game was installed through the app in a fresh on-disk profile and played past its title, with the
screenshots read (`docs/reports/shortlist-walk-2026-12-19.md`, `docs/screenshots/shortlist-walk/`). Nine games
walked; Math Blaster 6-9 failed, and the two Windows 95 titles were checked by hand (above). What broke, and what
was done:

- **Math Blaster 6-9's first launch after an install trapped the emulator** 6–7 s in, during its first-boot copy of
  about 39 MB onto C:. That happened on 7 of 7 fresh first launches, including one started 5 minutes after the
  install, while later launches played on every build tried. ADR 0030's automatic relaunch did not cover it,
  because the launcher cover kept the screen at "loading"; it does now (`1d9e93d`, with a test that fails without
  the fix). The copy now happens at install time (`8ff7c3a`, `build.copyFromDisc`). Two fresh installs since:
  one first launch didn't trap, the other trapped and the app's relaunch played. Both reached the player list
  with no Trouble screen, so the copy wasn't the whole cause, but the child no longer sees the failure in
  these runs.
- **The Solar System zoom cropped its display test and Kids Setup** on any launch after the first. The zoom now
  follows a picture cue, the orange border of the classroom board (`4246e15`, ADR 0034;
  `docs/screenshots/msb-solar-system/zc-01..04`). A review then found that a stuck frame read could leave it
  zoomed for good; fixed in `40b0ce9`.
- **Puzzle Bobble 2X's search row and detail panel said "Tested here"** while its card said "Worth a try". Both now
  follow the card: only C5 says "Tested here" (`2f6f083`).
- The FAT16 reader reversed long file names made of several pieces (`1272601`), and an 11-character disc label
  would not build (`1a21b40`).

### Checks

Run on `8ff7c3a`:

| Check | Result |
|---|---|
| `pnpm typecheck` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm exec vitest run` | exit 0, 51 files, 755 tests |
| `pnpm build` | exit 0 |
| `pnpm e2e` (full Playwright suite, one run, on a clean export of HEAD) | exit 0, 14 passed in one run (3.5 min). Earlier runs that day each failed one test: a 101 KB Archive.org download was interrupted (network), and the offline-cache check missed `libscumm.so` while the disk had only 4 GB free; with 6 GB free it passed. |

Screens re-walked at 1366, 1024 and 600 px wide on the current build: grown-up and kids' screens, 30 shots
(`docs/reports/rewalk-2026-12-20.md`, `docs/screenshots/rewalk-2026-12-20/`). Nothing overflows, clips or
overlaps; I read the 600 px shots myself. Minor: at 600 px some grown-up controls are under 40 px tall (Diagnostics'
filter buttons at 36 px, Try it's checkbox, text links).

### Not done / honest gaps

- DK's activities are unreachable behind the name prompt (above). Windows 95 games keep nothing between sessions.
- Puzzle Bobble 2X has no sound.
- Math Blaster 6-9's first launch after an install can still trap; the app relaunches once by itself, and only if that also traps does a grown-up see Trouble (the next tap plays).
- Installing a Windows 95 game is long: about 670 MB of downloads, then several minutes of hidden Setup. The
  prepare script depends on this exact Windows image and on each installer's page order, and the install checks
  its result on C: and fails loudly rather than shelving a game that cannot start.
- Workers: Mistral 5 Nano did most of the code and research, Muse wrote ADRs and drafts, and Qwen4 did the browser
  walks. Every result was reviewed, and screenshots were read by me, before commit. One Qwen4 walk looped at its
  end; I stopped it and wrote up its results.

## Round 3, 2026-12-09: redesign, rename, Shortlist, new games, a green suite

Everything below is on `main` (since 2026-12-08 all work is committed on `main` and pushed after each verified
commit) and live at **https://living-room-pc.birks.dev** (also https://living-room-pc.pig.workers.dev). The old `retro-learning` Worker is deleted (it
answers 404).

### What changed

- **Grown-up area redesigned to `design/handoff/README.md`.** All 13 notes, screens 01–11 and decisions R0–R2:
  Nunito and the `--pa-*` tokens, a side menu with the install tray, Library (01) with an "On the kids' shelf"
  switch and a ⋯ menu, Add games (02–05), Install progress (03), Saves (06), Storage (07) with its ⓘ bubble and
  "Protect the games", Diagnostics (08), Settings (09), the lock screen (10) and Setup (11). Read-aloud is removed (R1).
  New installs go on the shelf by default (R0). `patches/install-lock-other-tab.patch` is applied: a second tab
  never starts a second download, and its bar only moves forward. `docs/design.md` matches.
- **Rename.** "Living Room PC" appears in the browser tab, the installed app's name (the manifest `id` is
  unchanged, so installed copies update in place), the side-menu brand and the setup text. The Worker is
  `living-room-pc`. Request logging is off, because setup promises that nothing is sent to us.
- **Shortlist** (it was "Recommended"). **Tested here** lists the 8 titles at C5. **Worth a try** lists Word Rescue
  and Cosmo at C4. Every card shows its level and an honest line. The two test games (`dos-counter`,
  `putt-putt-moon-demo`) appear only on Diagnostics, and Test play works for a game that is off the shelf while
  the grown-up area is unlocked.
- **Solar System zoom** (ADR 0027). It is on by default and switched off per game from the Library's ⋯ menu.
  It is never applied on a game's first launch, because that launch runs the title's own full-screen Setup and
  the zoom would hide Next. The geometry is proven: the transformed canvas lands on the predicted pixel. A click
  on a zoomed hotspot was not captured behaviourally.
- **A game that quits by itself** now ends on a friendly card, "All done!" with "Play again" and "Back to my
  games", instead of a DOS prompt (ADR 0029). js-dos' `onExit` does not fire for a guest quit, so the runtime
  listens for the emulator worker's `ws-exit`, and the generated autoexec ends the session after the last
  command. This is proven on Word Rescue and Cosmo. The Win 3.1 launcher has the same tail but was not measured.
- **The black stage after "Keep going" had a cause** (ADR 0028 and its addendum). Every session leaked two
  WebGL contexts in the tab, the `supportsWebGl()` probe and js-dos' painter, until js-dos' painter went mute,
  including for the relaunch. The probe is now cached and released, `stop()` releases the session's contexts,
  and the wake loop reads the visible canvas. A session that has a lit picture but never drew is painted by the
  app until js-dos draws, and that game's next session paints on the CPU. A session that is still black after
  one app relaunch shows Trouble with Home. `play-dos` with repeat-each=8 went from 5 failures to 0.

### New games (light testing, as asked)

| Title | Route | Level | Evidence |
|---|---|---|---|
| Word Rescue, part 1 (shareware, 1992) | DOS / js-dos | **C4**, under Worth a try | Installed through the app, played past the title into the first level; quitting with Q ends on the done card (`docs/screenshots/word-rescue-part-1/`, `research/compatibility/word-rescue-part-1.json`). |
| Cosmo's Cosmic Adventure, episode 1 (shareware) | DOS / js-dos | **C4**, under Worth a try | Installed through the app, played into level 1 (move, jump, help); quitting from its menu ends on the done card (`docs/screenshots/cosmo-cosmic-adventure-part-1/`). |
| After Dark Games (1998) | none | **C1**, left out | The CD is Windows 95 only (PE32). The app has no Win9x runtime yet (ADR 0009/0012/0016), so no recipe was added; a card that cannot install would be worse than none. The blocker is in `research/compatibility/after-dark-games-1998.json`. |

Saving was not tested on the two C4 titles; that is why they are not C5.

### Checks, 2026-12-09, on commit `81fe94c`

| Command | Exit | Result |
|---|---|---|
| `pnpm typecheck` | 0 | |
| `pnpm lint` | 0 | |
| `pnpm exec vitest run` | 0 | 591 tests |
| `pnpm build` | 0 | |
| `pnpm exec playwright test` (full suite, parallel, retries 0) | 0, 0, 0 | 12 passed in each of three runs in a row (1.9, 3.0 and 2.1 min) |

The suite's earlier failures under parallel load had root causes, which were fixed rather than retried. A fixed
port of 4173 collided with other previews, so each run now takes a free port. Retries are 0. The smoke test now
follows the `/setup` redirect and the redesign's done card. The black stage was fixed in the app, as above. The
worker's own runs on a busier box (load about 7) also saw one-off failures in the mouse spec, at its 420 s
ceiling, and in the archive-flow relay to archive.org. Neither appeared in the three runs above.

### Changes after the round, 2026-12-09 (asked for after review)

- **Address:** https://living-room-pc.birks.dev, set up as a Cloudflare Custom Domain on the same Worker (workers.dev
  still works). Plain http redirects to https. Every response is `Cache-Control: no-transform`, so Cloudflare cannot
  inject the zone's Web Analytics beacon; before this, the app's security policy blocked the beacon anyway.
- **Setup wording:**
  - Step 1 now says "nothing is sent off this computer". This is true of games, saves and settings; searches and
    downloads go to Archive.org through the site's relay.
  - Step 2's intro is just "It keeps the kids out of the grown-up area."
  - "They play without internet" has an aeroplane icon.
- **Covers:**
  - Four load at once (was one).
  - Cover pictures don't count against the local relay's per-client download cap.
  - Both relays let the browser cache cover pictures for a week; downloads stay `no-store`.
  - Math Blaster 4–6, Math Blaster 6–9 and DK Ultimate Human Body now show their Archive.org art instead of a letter.
  - On the live site, all 10 Shortlist covers were painted within the first second in a fresh profile.

**Final checks, on commit `020c0e5`:**

| Command | Exit | Result |
|---|---|---|
| typecheck, lint | 0 | |
| vitest | 0 | 591 tests |
| build | 0 | |
| full Playwright suite | 0, 0 | 12 passed twice (2.1 and 2.5 min), retries 0 |
| full Playwright suite on `0aaf4ad` (the storage bubble fix, the last app change) | 0 | 12 passed (2.5 min), retries 0; bubble re-measured on the live site at 1366/1024/600/390, no sideways scroll |

**Failures under load: reproduced, root-caused and fixed (2026-12-10).** The worker's two one-off failures had no
saved logs, so they were reproduced. The full suite ran repeatedly while a CPU burner kept the 8-core box at load
4–10, and every run kept its failure folder (`~/.cache/rl-work/load-runs/`, outside the repo). The first set failed
2 of 6, then later sets surfaced three distinct causes:

| Failure | Root cause | Fix |
|---|---|---|
| `pwa.spec.ts`: Counter Test missing from the shelf after its install; in another run, an install whose done card never came | **App bug.** A finished install wrote "game ready" and "job done" as two transactions. Leaving the "Ready!" card between them ended the runner; the next page resumed the job and set the game back to `installing`, off the kids' shelf, and re-ran the install. | One transaction (`src/lib/installer.ts`, commit `48a6b4c`), and a unit test that fails without it |
| `pwa.spec.ts`: 600 s timeout waiting for the setup password field | The setup helper checked once, without waiting, whether Start was visible. Setup renders nothing until it has read whether a password exists, so under load the check ran too early, skipped Start, and waited for a field step 1 never shows. | The helper waits for either setup step before deciding (`e2e/helpers.ts`) |
| `child-resilience.spec.ts`: Trouble shown, but "the injected fault was intercepted" was 0 | The test's start watchdog was 8 s. Measured under load, the engine request came 1.5–6.4 s after the tap, so the watchdog could fire on a slow start before the fault was hit. The app behaved correctly; the test proved nothing in that run. | 20 s start clock, and the test now records the request timing and the app's logged reason |
| `play-dos.spec.ts` mouse test: 420 s timeout (2 of 6 in the first loaded set) | **Unknown.** I suspected the install race, so I tested that: with the install fix reverted, 8 of 8 loaded runs passed. That does not support the suspicion. The timeout has not come back in the 22 loaded runs since the first set. The first set kept no failure folder; every run now keeps one, and the test attaches its own event trace when it fails. | Not fixed; it cannot be reproduced |
| archive-flow "relay 502 … operation was aborted" seen in every run | Not a failure. The relay cancels the archive.org fetch when the browser drops a cover request, then logged that as a 502. | Logged as "client went away … upstream cancelled" (`server/archive-relay.mjs`) |

After the setup-helper and watchdog fixes, **14 of 14 full runs passed at load 6–10**: 6 with the install fix and 8
with it reverted as a control. The install race is real by construction, and a unit test fails without the fix,
but these runs do not show it causing a suite failure. The next normal run passed too, 12 of 12 on `f69a1a8`.
The install fix is deployed.

### Changes after the round, 2026-12-10/11 (asked for after review)

| Asked for | What shipped | Evidence |
|---|---|---|
| See the error behind "needs a grown-up" | Diagnostics shows the emulator's own crash text; long details wrap | `4e23657`; the parent's screenshot showed `Uncaught RuntimeError: unreachable` |
| Human Body crashes ~1 in 5 | One automatic restart when the emulator crashes while starting (< 60 s, no child input, nothing saved); the packed bundle's CRCs are checked at install | ADR 0030; `a761500`: 164 taps, 7 crashes, 7 restarts, **0 Trouble screens**. Cause of the damaged pack not found; the check is the fix |
| Install anything, not only tested games | **Try it**: every Archive.org item gets a class and a reason; DOS and Windows 3.1 CD items install as "Not tested here" | ADR 0031, `61b3226`: Elf's Christmas Adventure past its title, Chip's Challenge at Lesson 1; DK My Amazing Human Body and Puzzle Bobble 2 read "Needs Windows 95 or later" with the evidence |
| Detail panel visible far down the list; honest row badges | Sticky panel (scrolled into view when narrow); restricted rows read "Can't download" | `e20faeb`, shots in `docs/screenshots/walk/archive-ui/` |
| Puzzle Bobble DOS "click to begin" on archive.org | Measured: the item is `stream_only` (access-restricted); its files do download without a login, so the block is a policy choice. Kept; **the parent's decision is pending** (block, or allow with a tick-box). Our own Putt-Putt carries the same flag | archive-ui report, above |
| Magic School Bus Volcano Adventure | C1: needs Windows 98 or later (README, both EXEs PE32) | `d40d0d9`, `research/compatibility/msb-volcano.json` |
| A Windows 95 emulator (saving not needed) | Two routes measured. **v86**: boots Win98 SE, sees the disc, stuck at 16 colours (`docs/research/win95-routes.md`). **DOSBox-X, no saves** (ADR 0032): Win95 desktop in ~15 s, mouse 1:1, 256 colours offered; Windows sees no CD drive, so the disc is given as a second hard disk built from the ISO in 0.5 s — Windows shows `Dkmmmahb (D:)` and DK's own setup runs to the QuickTime installer | `d4cf246`, `df5c69d`; shots `docs/screenshots/dk-my-amazing-human-body/` |

**Where DK My Amazing Human Body stops.** The test harness typed `:` as `;` (it held Shift with PC scan code 42; js-dos wants
340), so every path the installer was given was wrong. That is fixed in `spikes/win95-hdd/player.js`. The run that would
use it did not start: the worker model's server answered 502 to every request on 2026-12-11. Next: type `C:\` to confirm,
run `D:\DKCODE\MAHB.EXE`, install QuickTime if asked, reach the title, then wire a no-save Win95 recipe. The Win95 base
image (Archive.org `win95_in_dosbox`) has no stated licence — a parent decision before it goes into the app.

### Re-sweep on 2026-12-11 (build `8b3a49c`, after Try it, the sticky detail and the crash restart)

Run by hand with `pnpx @playwright/cli` against the production build served by `server/serve.mjs`; shots in
`docs/screenshots/walk/final-1211/`. Word Rescue, Cosmo, Putt-Putt, Solar System and Ocean were installed through the
Shortlist in this run.

- **Walk:** all nine grown-up screens at 1366×900, 1024×768 and 600 px (27 shots, each looked at on contact sheets
  beside the 2026-12-09 set). Layout unchanged from the comparison above; the Archive.org tab now carries the
  Try it reasons ("Open to see why", "Tested here") and keeps its detail panel beside the list.
- **Shelf default:** each install ended on "Ready! … is on the kids' shelf", and the Library switch is on.
- **Link paste:** a `/details/` and a `/download/` link both open "The Elf's Christmas Adventure — DOS, try it".
- **Storage ⓘ bubble:** opens with a click and with Enter; Escape closes it and returns focus to ⓘ; an outside click
  closes it. "Protect the games" answers "Protected."
- **Lock now:** goes to the shelf; a typed `/admin/library` lands on `/admin/login`.
- **Two-tab install:** tab B (unlocked in its own tab, since the unlock is per tab) showed Ocean "Installing ·
  Downloading 13 %" in its tray and made **0** download requests while tab A ran 10 → 18 → … → 95 → 100 %.
  In that in-memory test profile the install then failed at the end with the browser's quota error at 703 MB used.
  The same install in an on-disk profile finished ("Ready!", ~300 s), so that failure was the test profile's
  in-memory storage. The new CRC check only reads.
- **Kids' screens:** shelf → tap Ocean → loading → Microsoft Kids Setup on screen → Home → "Stop playing?" →
  Back to my games → shelf (`k1`–`k5`).
- Typecheck, lint, 661 unit tests and the full Playwright suite (12 passed, one run) were green on `a761500`, the
  last app change.
- **Shortlist against the evidence:** Tested here = the eight C5 recipes (Putt-Putt, Busytown, Solar System,
  Human Body, Ocean, Math Blaster 6–9, The Ultimate Human Body, Math Blaster 1st Grade), each card saying what was
  tested; Worth a try = the two C4 recipes (Word Rescue, Cosmo). The two `testOnly` recipes are not on the
  Shortlist; they are under Diagnostics ▸ Test games. Full-page shot `04-shortlist-full-1366.png`.
- **Name:** the installed app's home-screen label (`short_name`) was still "Games"; it is now "Living Room PC"
  (`c1f11f8`, deployed; the live manifest reads `"name":"Living Room PC","short_name":"Living Room PC"`). The tab
  title, side menu and setup text already read Living Room PC; the old retro-learning Worker answers 404.
- **The handoff's 13 notes, on today's build** (shots in `walk/final-1211/`): 1 test games off the Shortlist, only in
  Diagnostics ▸ Test games (`04-shortlist-full`, `08-diagnostics`); 2 every screen in the redesign (27 walk shots);
  3 search rows with covers, maker and size, detail with publisher, year, platform, download size (`02-search`,
  `02-link-paste`); 4 `/details/` and `/download/` links open the item; 5 install page, done card and side-menu tray
  (`03-done`, `03-two-tab-b`); 6 the Storage ⓘ bubble (`07-storage-bubble`); 7 no read-aloud setting (`09-settings`,
  R1); 8 "On the kids' shelf" switch (`01-library`); 9 installs land on the shelf (R0); 10 the bar only climbed
  across the two-tab run (10 → 18 → … → 95 → 100 %, never back); 11 Solar System zoom — ADR 0027, not re-measured
  today; 12 two-step setup with the four points (run at the start of this sweep); 13 flat buttons on every screen.
- **Solar System zoom, re-measured:** first launch unzoomed (by design, Kids Setup runs then); second launch
  zoomed by default — `data-zoom="on"`, `scale(1.93548)` at origin 51.6 % / 48.3 %, the ADR 0027 rectangle.
  **Bug found:** the first session was left before Kids Setup was finished, so Kids Setup ran again on the second
  launch, now zoomed onto the classroom rectangle — its Next/Quit/Help buttons are outside the crop, so a child
  cannot get past it (`k6-solar-zoomed-1366.png`). Workaround: finish Kids Setup on the first launch, or turn the
  zoom off for that game. Fix needed: switch the zoom on only once the game has reached its classroom (a signal
  from the picture, or from Kids Setup's own write to C:), not merely after one earlier launch.
- **Targets beside today's shots:** `compare-targets-01-07-04.png` (Library, Storage with the bubble, Shortlist).
- **After Dark Games 1998** stays left out (C1, blocker in `research/compatibility/after-dark-games-1998.json`: no
  Win9x runtime in the app). ADR 0032 is the route that would change that.

### Handoff checks and the walk

These were run by hand with `pnpx @playwright/cli` against the production build:

- **Shelf default:** installs say "is on the kids' shelf", and the switch is on.
- **Shortlist groups:** each card is in the right group.
- **Link paste:** both `/details/` and `/download/` links open the item.
- **Storage ⓘ bubble:** opens with the mouse and the keyboard; closes with Escape and an outside click.
  "Protect the games" answers "Protected."
- **Lock now:** after locking, typed `/admin` URLs land on the gate.
- **Two-tab install:** tab B made 0 download requests, and tab A's bar ran 60 → 78 → 85 → 92 → 98.

Every grown-up screen was shot at 1366×900, 1024×768 and 600 px wide into `docs/screenshots/walk/final/`. The
"before" shots are `design/handoff/before/`, and the target is `design/handoff/screens/`. **Screen by screen against `design/handoff/screens/`** (my 1366 shot beside the target, each pair looked at;
then every 1024 and 600 shot of `walk/final/` on contact sheets). At 1024 every screen keeps the 240px side menu
and the 1366 layout with narrower cards. At 600 the menu stacks above the content with its links wrapping in
three columns, as the handoff's layout note asks, and every screen goes to one column (Settings' three password
fields wrap two plus one; Setup and the lock card fill the width). The seeded states the handoff's walk step asks
for (installing, error with "Try again", save-point rows, the ⋯ menu, "Needs attention") are in the worker's walk,
`docs/screenshots/walk/redesign/`, and were compared too: `03-installing-*`, `03-error-1366`, `06-saves-1366`,
`01-library-menu-open-1366` match targets 03, 06 and 01. The data differs because the walk used a fresh
profile with Word Rescue and Cosmo, not the mock's four games; layout, copy and controls are what was compared.

| Target | Walk shot | Result |
|---|---|---|
| 01 Library | `01-library-*` | Matches: side menu, header with count and "+ Add games", cover cards, the "On the kids' shelf" switch, Test play and ⋯. The tray and card for an install in progress show only during an install, and the walk had none running then. |
| 02 Archive.org search | `02-search-*`, `02-link-paste-download-1366` | Matches: tabs, search box with the link hint, result rows with real Archive covers, honest chips ("Tested here", "Can't install yet") and sizes. The side-by-side detail opens on click or a pasted link (the link-paste shot); the target shows it already open. |
| 03 Installing and done | `03-done-*` | "When it's done" matches: cover, "Ready!", "… is on the kids' shelf.", Test play and Back to library, "Not for the kids yet? Take it off the shelf". "While it installs" was watched live in the two-tab check and is shot, seeded, as `walk/redesign/03-installing-*` (bar, steps, Pause, Cancel, Details), matching the target. |
| 04 Recommended → Shortlist | `04-shortlist-*` | Matches the target's cards (cover, maker, year and platform, a tested chip, an honest line, Install with size). It goes beyond the target as the goal asked: the tab is "Shortlist" with "Tested here" and "Worth a try" headings. A cover can be blank for a moment while covers load a few at a time. |
| 05 From this computer | `05-local-*` | Matches: dashed drop zone, Choose file…, Name on the kids' shelf, Program to start (DOS) with its hint, the sand note. Install stays disabled until a file is chosen, and the fields are narrower than the mock's full width. |
| 06 Saves & backups | `06-saves-*` | Matches: backup bar (Download backup, Restore from a file…) and per-game cards with Delete saves. These games keep no saves of their own, so the walk shows "This game has no saves of its own. Nothing to back up." rather than save-point rows; the rows are covered by `tests/unit/admin-screens-678.test.tsx`. |
| 07 Storage + ⓘ bubble | `07-storage-*`, `07-storage-bubble-1366` | Matches: "MB used" bar with per-game legend, "Keep games safe on this computer" with the bubble (same two paragraphs, same placement), "Protect the games", and the Each game list. |
| 08 Diagnostics | `08-diagnostics-*` | Matches: the "Can this computer run the games?" checks with the version line, the Test games card (Counter Test and Putt-Putt Moon demo), "What happened lately" with All / Problems only, Copy report. |
| 09 Settings | `09-settings-*` | Matches: Grown-up password (three fields, Change password) and Lock with "Lock now". No read-aloud setting, as R1 decided. |
| 10 Lock screen | `10-lock-*` | Matches: padlock, "Grown-ups only", password, full-width Unlock, "Back to games". The Home button is the child side's own round button, as the handoff says ("unchanged"), so it is white like on the kids' screens and not the mock's filled blue. Unlock is disabled until something is typed. |
| 11 First-run setup | `11-setup-step1-*`, `11-setup-step2-*` | Matches both steps word for word, including the four points, "At least 4 characters." and the "Forgot it later?" note. |

**At 1024×768 and 600 px** (`walk/final/*-1024.png`, `*-600.png`, each looked at on contact sheets):

| Screen | 1024×768 | ~600 px |
|---|---|---|
| 01 Library | Side menu kept; two cards a row, switch and buttons intact | Menu stacks on top (links wrap in three columns, then Lock and Back); cards two a row |
| 02 Archive.org | Side menu kept; search box and Search on one line, rows full width | Stacked menu; search box and button still on one line; rows full width with cover, chips, size |
| 03 Done | Card left-aligned beside the menu | Card full width under the menu, buttons on one line |
| 04 Shortlist | Two cards a row, "Tested here" heading | One card a row, heading kept |
| 05 From this computer | Drop zone, fields and note as at 1366 | One column; fields stay readable |
| 06 Saves | Backup bar on one line | Backup bar wraps: Download backup beside the text, Restore under it; game cards full width |
| 07 Storage | Usage bar, protect card, each-game list | Protect button drops under the "Not protected yet" text; the ⓘ bubble ran off the right edge (fixed, see below) |
| 08 Diagnostics | The two cards side by side | The two cards stacked, Copy report under the title |
| 09 Settings | Three password fields on one row | Fields wrap two plus one |
| 10 Lock | Card centred, Home top-left | Card fills the width, Home top-left |
| 11 Setup | Both steps centred | Both steps fill the width; all text intact |

Then measured at full size in a real browser rather than read off the contact sheets. Each check compared the
page's scroll width with the viewport and listed any element past either edge. The check covered all eleven
screens at 1366, 1024 and 600, the Archive.org results after a search, the done card after a real install, and
the Storage ⓘ bubble open.

The measurement found one bug the contact sheets hid. At 600 px the open bubble ran from 392 to 752 px, so the
page scrolled sideways. On narrow screens the bubble is now anchored under the heading row at the card's width
(`src/admin/storage.css`). It now measures 32–568 px at 600 and 32–358 px at 390, and it no longer covers the
heading. After the fix, no screen scrolls sideways and nothing is past an edge, at any of the three widths.

Overlap between elements was judged by eye on the full-size 600 shots, not measured.

The kids' screens were
re-walked: shelf, get ready, playing, mashing, Home, "Stop playing?", and back to the shelf.

### Still open

- The zoomed Solar System hotspot click is proven by geometry only.
- The Solar System zoom crops Kids Setup's buttons if the first session ended before Kids Setup finished.
- The Win 3.1 "game quit itself" path is wired but not measured.
- A session the app is painting is polled four times a second, not pushed, so it is slightly less smooth until
  js-dos' own painter returns.
- Escape inside a game opens our pause card rather than reaching the game. That is why Word Rescue quits on Q.
- No Win9x runtime in the app yet (ADR 0032 is the route), so After Dark Games, DK My Amazing Human Body and
  Volcano Adventure are not installable.
- Ocean, Busytown and Math Blaster 6–9 still have the limits listed above.

## What was built

A React 19, Vite 8, TypeScript and pnpm PWA with no backend. A grown-up installs old learning games from
Archive.org, and a 7–8-year-old plays them from a shelf of big cover tiles.

- **Child side** (`src/child/`, design in `docs/design.md`):
  - a shelf of big cover tiles;
  - a "Get Ready" choice between *Keep going* (showing the last picture) and *Start over*;
  - a full-screen game with a round Home button that is always visible;
  - a bold *Stop playing?* card, also opened by Escape;
  - a friendly Trouble screen for a missing bundle, an emulator crash (a worker error) or a stall;
  - an idle nudge ring;
  - every game session starts in a fresh document (ADR 0022).
- **Parent side** (`src/admin/`), behind a password gate:
  - Library;
  - Add games: Recommended recipes, an Archive.org search (software-only, most downloaded first) and a local file;
  - install progress, with an explicit *Show to kids* step;
  - Saves & backups: the last three save points per game, restore, export and import;
  - Storage, Diagnostics and Settings.
- **Runtimes** (`src/runtime/`):
  - js-dos 8.5.4 for DOS and for Windows 3.1 (ADRs 0018–0020: the dboxmpi integration mouse driver gives absolute pointing);
  - ScummVM wasm for SCUMM titles;
  - v86 for Windows 9x, best effort (ADR 0016).
- **Install pipeline** (`src/catalog/`, `src/install/`):
  - recipes with checksummed sources;
  - generated ISOs (ADR 0017);
  - verified single members taken out of zip sources, which is how Microsoft runtime files such as VfW 1.1 and MCICDA are fetched at install time and never vendored (ADR 0021);
  - files kept in OPFS, with records in Dexie.
- **Saves:**
  - the game's changes ZIP, plus a thumbnail;
  - a `native` marker when a save is over 16 MB, so *Keep going* still works (ADR 0022).
- **Offline:**
  - a service worker made with vite-plugin-pwa;
  - a cold boot with the network off works.
- **ADRs:** 0001–0025 in `docs/adr/`. They are append-only; a change of direction adds a new ADR.

## Commands run and their exit codes

Final run, 2026-12-08, on commit `719fc68`:

| Command | Exit | Result |
|---|---|---|
| `pnpm typecheck` | 0 | |
| `pnpm lint` | 0 | |
| `pnpm exec vitest run` | 0 | 32 files, 514 tests |
| `pnpm build` | 0 | |
| `pnpm exec playwright test --workers=1` | 0 | 11 passed (5.6 min) |

The first Playwright attempt in this run exited 1 before any test ran: my own walk preview was still holding a port. I stopped it and reran.

The log is in `~/.cache/rl-work/final-checks.log`, a local file outside the repo.

## Tests

- **Unit:** 514 Vitest tests in 32 files.
- **End to end:** 11 Playwright tests in 6 specs.
  - **archive-flow:** first-run setup → search Archive.org → install → approve → child shelf → play, where a keypress changes the picture → Home → *Keep going* after a full browser restart with the network off.
  - **play-dos:** keyboard input, focus, the menu, saving and *Keep going*, plus a mouse test.
  - **play-scummvm**
  - **child-resilience:** engine bytes that never arrive lead to Trouble, and Home works on a slow loading screen. Crash → Trouble is covered by a unit test (`tests/unit/jsdos-crash.test.ts`).
  - **pwa:** installable online; an offline cold boot where the DOS fixture plays and the ScummVM engine boots; a waiting update while a game is open.
  - **smoke**
- **Fixtures:** `fixtures/dos-counter` and `fixtures/dos-mouse` are 0BSD programs we wrote. The DOS demo is freely redistributable.
- **Manual:** I played every P0 title (below) and walked every screen of the production build with `@playwright/cli`. The before/after shots are in `docs/screenshots/walk/{before,after}/` (pairs 01–28; the final re-walk of every remaining screen is shots 29–37).
  A last re-walk on 2026-12-08 against the build of `719fc68` (shots 38–45, fresh profile): first run → password →
  install the Counter Test fixture → *Show to kids* → shelf → play. Space moved 84–85 % of the picture (counter 1→4).
  Keys mashed while loading, Escape included, opened *Stop playing?* with *Keep playing* as the big default, and never
  reached the game (after *Keep playing*, Space still counts). *Keep going* shows the saved picture. The gate answers a
  wrong password and a burst of Enters with "That's not it. Try again." and a big Home. One unexplained stall (the
  counter stopped answering once, in the first session) did not come back in three tries. The white strip under the
  test game is the fixture's own "save succeeded" bar, not an app bug. The parent area was re-walked the same day (shots 46–53): Library
  empty and with a game, install progress ending on *On the kids' shelf*, Storage, Saves & backups, Diagnostics,
  Settings; *Lock* returns to the shelf, and a typed `/admin/settings` while locked lands on the gate.

**Known flakes, honestly stated:**

- **play-dos "Keep going" stays black.** The second session stayed black in 3 of 8 runs earlier today, on a machine with full swap. The 3.5 s settle went in (`eb74240`). Since then: 11/11 single runs, 5 of them under full CPU load, and four of my full-suite runs all passed. It is not proven gone. A future failure prints the page console and the canvas sizes. Even when the picture stays black, the child still has Home.
- **One worker full-suite run** (launchsteps-cover, under load) had 2 failures. They passed on the immediate rerun and on a targeted rerun, and the worker did not record which tests they were.
- **An unknown unit test.** One `vitest run` out of 7 had a single failure that did not happen again, so I could not name the test.

## Browser, OS and hardware

- **Browser:** Chromium build 1255 (bundled with Playwright 1.65.2), headless for the test suites and headed for the PWA standalone-window check (`docs/screenshots/pwa/`).
- **System:** Arch Linux, kernel 7.3.6; Node 26.13.1; pnpm 12.23.0.
- **Hardware:** Intel i7-7700 (4 cores, 8 threads), 15 GB RAM.

## Compatibility of each edition

Every title was downloaded through the app, installed, launched and played past its title screen into real gameplay.
Saving and a full browser restart were tried on each. All eight reach **C5**. Evidence is in `research/compatibility/<id>.json` and `docs/screenshots/<id>/`.

C5 means "save/restart verified". For a title with no save feature of its own (Busytown, Solar System, DK), it means the
installed game comes back after a full browser restart and the child lands back in play.

| Title (exact edition) | Route | Level | What a child gets |
|---|---|---|---|
| Putt-Putt Goes to the Moon (DOS, SCUMM HE) | ScummVM | **C5** | Plays with sound; saves through the game's own screen, and they survive a restart. |
| Magic School Bus: Human Body | Win 3.1 / js-dos | **C5** | Plays; the game's own resume point survives a restart. |
| Math Blaster Ages 4–6 v1.0.2c | Win 3.1 / js-dos | **C5** | Plays; progress survives a restart. |
| Math Blaster Ages 6–9 (Mega Math Blaster v1.0) | Win 3.1 + VfW 1.1 | **C5** | The app presses the launcher behind the loading screen (ADR 0025): about 3.5 minutes to the player list, no input from the child. The player record survives a restart. |
| Magic School Bus: Solar System | Win 3.1 + REGEDIT (ADR 0024) | **C5** | One tap reaches the classroom in about 84 s, with no keys. The game has no saves. |
| Busytown v1.3 (1993) | DOS / js-dos, relative pointer on dosboxX (ADR 0023) | **C5** | One tap opens a place; the first tap lands about 16 s later because the game ignores input until its screen settles. The exit sign leads back. The game has no saves. |
| DK The Ultimate Human Body v1.0 (1994) | Win 3.1 | **C5** | Opens on its own main menu about 31 s after Keep going, with no keys; pages answer clicks. The game has no saves. |
| Magic School Bus: Ocean | Win 3.1 + VfW + MCICDA | **C5** | Plays after two or three Enters past a CD-audio message: the beach, the bus, the diver's licence. The licence saves once it is committed (name, Tab, age, Tab, Enter → Save → a box), and after a restart LOAD brings the diver back (screens 888–906; re-driven by hand in 909–925). |

## Remaining blockers and next steps

- **Ocean:** a grown-up has to press Enter two or three times past the "CD Audio Error 26" message on each launch,
  and the licence form only saves after Tab and Enter, which a child will need shown once. Error 26 turned out not to
  gate saving (spikes/ocean-cue-save, spikes/ocean-progress-save). Next step: script those Enters with `launchSteps`
  (ADR 0025), as for Math Blaster 6–9.
- **Busytown:** the first tap on a screen that has only just changed still waits about 16 s; that is the game's own
  delay. Only the session's first tap is replayed, so later screen changes can still want a second tap (spikes/busytown-core §7).
- **Math Blaster 6–9:** the scripted launch takes about 3.5 minutes behind the loading screen. A faster start needs the
  launcher to accept its app file, and both known ways of doing that are measured dead (spikes/mb69-handsfree).
- **Emulator stability:** about 1 boot in 5 of the Windows 3.1 titles traps in the wasm (`RuntimeError: unreachable` /
  `null function`), more often under memory pressure. The child gets the Trouble screen with Home, and the next launch
  normally boots.
- **Audio:** not verified on the Windows 3.1 titles, because every run was headless with no audio output.

## Deferred

- Windows 95/98 titles: best effort, recorded in ADR 0016 and `research/win9x-notes.md`. None is on the P0 list.
- Raspberry Pi performance runs. A Pi was not available, so the timings above are desktop only.
- Better cover art for the fixtures, which show letter tiles.

## Setup

```bash
pnpm install
pnpm build && pnpm preview --port 4173   # production build with the service worker
# open http://localhost:4173, tap Start, set a grown-up password, then use Add games
pnpm exec playwright install chromium     # once, for the e2e suite
pnpm typecheck && pnpm lint && pnpm exec vitest run && pnpm exec playwright test --workers=1
```

To install as an app, open the preview in Chromium and choose *Install app*. Once it has loaded one time, it boots offline.
Game media is downloaded by the app into the browser's OPFS. Local research copies live only in `~/retro-media/<id>/`,
and `.gitignore` blocks media, OS images, profiles and saves.

## Re-run on 2026-12-08/09 (all six Win 3.1 / SCUMM titles replayed on the current build)

Putt-Putt, Busytown, Solar System, Human Body and DK replayed to C5 and were checked by eye (`r-*` shots in
each game's folder). Math Blaster 4–6 had a real bug the first C5 hid: the launch probe looked for
`C:\MB4_6\MBJR.EXE`, which Setup never writes, so Setup re-ran on every launch. The recipe now probes
`WELCOME.EXE` and launches the group item's own command from its working directory; Keep going after a
browser restart lands on the name screen with no Setup (r-55), and the pal record survives (r-59).
Also live: a public Cloudflare Worker (ADR 0026), https://retro-learning.pig.workers.dev.

Checks on this commit: typecheck 0, lint 0, vitest 0, build 0. Playwright: 9 passed, 1 failed in the
full parallel run (`play-dos` "Keep going" — the game never painted after the restart), and that spec
passes 2/2 when run on its own; recorded as a load-dependent flake, not fixed.
