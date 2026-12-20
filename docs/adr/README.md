# Architecture Decision Records

One file per decision: `NNNN-short-title.md`, numbered in order. Write one whenever we choose a runtime, a
storage/persistence approach, an acquisition method, a hosting/offline approach, or abandon an approach.

**ADRs are append-only.** Never rewrite an accepted ADR's decision. If we change direction, write a NEW ADR
that says what changed and why (with the evidence), set it to `Supersedes: NNNN`, and edit only the old ADR's
Status line to `Superseded by NNNN`. Failed experiments are worth an ADR too ("Rejected").

## Template

```
# NNNN. Title

Status: Proposed | Accepted | Rejected | Superseded by NNNN
Date: YYYY-MM-DD
Supersedes: NNNN (optional)

## Context
What problem, what constraints, what we measured.

## Options considered
Each with evidence (links, test output, screenshots).

## Decision
What we do, exact versions/APIs.

## Consequences
What gets easier/harder, risks, what to test next.

## Evidence
Commands run, results, URLs.
```

## Index
One row per file, in number order. Title and Status are quoted from each ADR's own heading and Status line.

| # | Title | Status |
|---|---|---|
| 0001 | DOS runtime: js-dos 8.5.4, self-hosted, offline-first | accepted (for the DOS / `backend: "dosbox"` path; `dosboxX` verified with a DOS program only, no Windows guest yet; no app code depends on this yet) |
| 0002 | Windows 3.1 CD-ROM games (Magic School Bus 1994–95) in the browser | Proposed (research + headless probes; no Windows guest booted yet) |
| 0003 | Acquisition: can a browser fetch Archive.org downloads directly? | proposed (research complete; implementation of the recommended path pending) |
| 0004 | ScummVM in the browser (WebAssembly) | accepted (spike complete, one open question about the artifact's provenance) |
| 0005 | v86 as Windows 9x runtime candidate and as the exact-save-state runtime | Accepted |
| 0006 | Serving the app and relaying acquisitions on the living-room box | Accepted |
| 0007 | js-dos bundles: layout, packing, serving, persistence | Accepted |
| 0008 | ScummVM in the app: host iframe, OPFS game data, save round trip | Accepted |
| 0011 | Serving hardening: loopback by default, and the CSP the app really runs under | Accepted |
| 0009 | Windows 9x runtime: v86 with state-slot persistence; js-dos/DOSBox-X excluded | Accepted (runtime + persistence model). Milestone-6 sub-step "installer runs in the browser" is **not** demonstrated — blocker and next step in "Blocked". |
| 0010 | ScummVM "Keep going" continues a slot: what a Humongous game lets us do | Accepted (the slot is recorded; auto-loading it is implemented and measured, and stays off for HE games) |
| 0012 | Win9x install and play in the browser: milestone 6 unblocked, and what the builder must add | Accepted (install-in-browser demonstrated for two titles; play needs a 256-colour + 1:1-pointer guest built off-device) |
| 0013 | PWA offline strategy: small precache, install-time engine warm-up, update that never interrupts play | Accepted |
| 0014 | Pointer input into js-dos guests: absolute forwarding from the runtime | Accepted, extended by 0018 |
| 0016 | 256 colours in the v86 guest: vmdisp9x (MIT) is the driver, and three things the builder must get right | Accepted, corrected by its own Update section (driver + licence stand; the `REV_00` INF fix was wrong — the guest reports `REV_02` — and the wizard route cannot work, because a root-enumerated legacy `*PNP0900` owns the desktop at 16 colours. 256 colours **still not achieved in-browser**; one measurement gates it, §14.5) |
| 0017 | Write our own ISO 9660 image at install time (`isoFrom`), and what it bought | Accepted (writer, wiring, mount built, tested and installed; the Windows 3.1 media check it aimed at **still fails**) |
| 0018 | Windows 3.1 guests are pointed with relative mickeys, not with pointer lock | Superseded by 0020 (the integration driver crossed the Human Body wizard through the app 2026-12-08; the relative route stays the documented fallback) |
| 0019 | Windows 3.1 guests keep taking relative mickeys: VBADOS's INT 33h driver is dead on our wasm, and the driver that replaces it is DOSBox-X's own | Superseded by 0020 (the successor it measured is now shipped and app-proven; the VBADOS rejection stands as measured) |
| 0020 | Windows 3.1 guests are pointed with DOSBox-X's integration driver: vendored `dboxmpi.drv`, absolute pointing, and the wizard crossed | Accepted (measured through the app on `msb-human-body`: the click-only Kids Setup wizard crossed end to end for the first time, gameplay reached, QUIT hotspot 17.4 % vs ≈0.4 % idle, Keep going survives a full browser restart) |
| 0021 | A recipe can place one member of a verified zip source into the guest tree (`build.files[].member`) | Accepted (Ocean's MCICDA.DRV from win31-bloat.zip; CD-audio gate closed, game installed and saved its own licence) |
| 0022 | Every game session starts in a fresh document; a save too big to copy still gives "Keep going" (`native` marker) | Accepted (play-dos keep-going 4/4 vs ~1/4 black before) |
| 0023 | Busytown is pointed with relative mickeys on `dosboxX`, and the ratio is recipe data | Accepted (measured through the app on the shipped recipe: map tap 94.91 % / 12 bands, a room reacts 12.04 %, and the room's EXIT board at its measured centre (0.914,0.820) brings the town map back at 97.28-97.29 % / 12 bands. Two open notes: the first tap into a fresh screen is eaten (a runtime defect, not a recipe one), and this round's "Keep going" attempt landed on the app's Trouble card |
| 0024 | A runtime file may come from an uploader's Windows tree when it is digest-pinned and no better donor exists | Accepted (Solar System: REGEDIT.EXE from `202507_2025/win31.zip`; the dialog is gone, gameplay reached) |
| 0025 | A recipe may ask the app to press its launcher once, so the child lands on the game | Accepted (`build.launchSteps`: bounded recipe data, played once per session after the first painted frame, measured through the app on `math-blaster-6-9` — tap to player roster with 0 keys and 0 clicks, `spikes/mb69-launchsteps`). **Updated same day — the cover**: while the script runs the child's loading screen stays over the stage, so their input neither reaches the guest nor cancels the script; Home is the way out (`spikes/launchsteps-cover`) |
| 0026 | The public deployment is one Cloudflare Worker serving the build and the narrow Archive.org relay | Accepted (`worker/index.mjs`, `wrangler.jsonc`; the 32.5 MiB ScummVM wasm is split by `scripts/cf-prepare.mjs` and joined by the Worker; renamed `living-room-pc` 2026-12-09, request logging off; custom domain living-room-pc.birks.dev, http redirects to https) |
| 0027 | A recipe may zoom the picture to one measured rectangle, and the child's taps still land | Accepted (`Recipe.zoomTo` in guest pixels, measured off `r-19-board-105.png`: Solar System's classroom is 328×248 of a 640×480 frame, not the 540×410 the handoff quoted, which is the same rectangle in screenshot pixels; on by default, `games.zoom === false` off; one CSS `scale` **on the canvas** — an ancestor transform is applied twice, measured. The transformed canvas box came out at the predicted pixel; a behavioural hotspot proof was not captured, and the ADR says so) |
| 0028 | The wake loop believes the screen, not the emulator's buffer | Accepted (draw-proof in `src/runtime/frame-proof.ts`; wedged = lit buffer + zero draws ≥ 15 s; one app-owned relaunch, then Trouble. Measured: 3 black "Keep going" sessions of 5, 3 recovered, each with two log rows) |
| 0029 | A game that quits by itself ends the session and shows the done card | Accepted (`exit` as the last generated `[autoexec]` line and the last line of a recipe's own launcher batch; `StartOptions.onGameEnded` fired by the runtime; measured on Cosmo's own quit and Word Rescue's — `docs/screenshots/cosmo-cosmic-adventure-part-1/91-game-quit-done-card.png`. **The signal is not `events().onExit`**: read from the shipped source and measured, `fireExit()` runs only for a host-initiated `exit()`, so the runtime watches the worker's `ws-exit` transport message instead) |
| 0030 | The Windows 3.1 wasm trap: measured rate, what it is not, and the one cheap mitigation | Accepted for the mitigation (5 traps in 26 launches = 19.2 % measured 2026-12-10, every trap 9.5–10.5 s after the tap as `WIN.COM` starts, host memory ruled out; the second class, one bad member in a packed bundle, measured with a page-side CRC walk). **Implemented 2026-12-11**: an early trap (`EmulatorCrashError`, < 60 s old, no child input into the guest, nothing saved) gets the app's one relaunch — the same budget ADR 0028 spends on a black canvas — and a packed bundle whose members disagree with their own CRC now fails the install ("the packed game came out damaged"); measured through the app after the change: 7 traps in 171 boots of `msb-human-body` (4.1 %, CI 2.0–8.3 %), 7 relaunches, 7 sessions reached the guest again, **0 Trouble screens**, and the check costs 4 s on a 191 MB bundle. The trap itself is not fixed (emulator unchanged); no cause found for the damaged member — fresh installs pack clean, so the check is the fix |
| 0031 | Try any item: an honest class for every Archive.org item, and a C1 "Try it" install behind it | Accepted (classifier + DOS route measured through the app on `msdos_Elfs_Christmas_Adventure_The_1992` — installed by the form and played past its title; the two items the parent named both answered with a reason: `DKMMMAHB` → "Needs Windows 95 or later" from `DKCODE/MAHB.EXE`'s PE header read through the relay, `PuzzleBobble2Win9X` → the same from its own description; and the Windows 3.1 CD route measured through the app on `chips_challenge_windows_3.x` — Program Manager and Chip's Challenge Lesson 1 on the guest screen (`docs/screenshots/walk/generic-install/17-win31-play-boot.png`)) |
| 0032 | Windows 95 boots in js-dos' DOSBox-X with no saving at all — and still cannot play a CD game | Superseded by 0033. Was accepted, as a **correction to ADR 0009 option B's reason** (0009 itself untouched, its decision stands): the persistence objection is void — a `dosboxConf` + `initFs` run with no bundle takes a stock Windows 95 image to its desktop in 12,967–17,872 ms (median ~15 s) at 640×480 with nothing written back, and the palette dropdown there offers 16/256/HighColor/TrueColor, so ADR 0016's wall is a *setting*, not the driver. What kills it instead is the disc: `imgmount` registers an ISO as `isoDrive` + emulated MSCDEX and **never** as an ATAPI device (its own drive-number table shows only the HDD at `1m`), so My Computer has no CD at all, while 793 MB of heap is the disc's rent (`spikes/win95-dosboxx`) |
| 0033 | Windows 95 games: a drive prepared once at install, the disc as a second hard disk, nothing kept from play | Accepted (DK My Amazing Human Body played past its title on 2026-12-11: Setup + QuickTime 2.1.2 + DirectX 3 walked once in a hidden emulator and C: read back with `fsReadFile`; High Color; MPU-401 removed for the SB16's Code 15; a 9-byte patch makes drive D: answer DRIVE_CDROM; the TS FAT16 disc builder matches `mkfat.py` byte for byte) |
| 0034 | Zoom follows the picture, not the launch count: a recipe's `zoomTo` may carry a picture cue | Accepted (Solar System's classroom border `rgb(223,89,12)` measures 49.3–49.5 % of the sampled band at tolerance 40, against 1.4–2.8 % for the full-screen room and 0 % for Kids Setup and Program Manager; zoom on after 2 consecutive hits, off after 3 misses, sampled ~1 Hz and stopped with the session; 0027's first-launch rule is superseded — a relaunch before the classroom is no longer zoomed — and the Library zoom item now reads `game.zoom !== false`, so an untouched row shows checked. Browser proof: `docs/screenshots/msb-solar-system/zc-01..04`) |
| 0035 | Windows 95 Try it: three titles measured, two walls a generic install cannot pass | Accepted (Puzzle Bobble 2X needed a two-byte CD-check patch and sound options off in the registry, so it became a curated recipe at C3; After Dark Games 1998's Setup Welcome page never took the keyboard, so nothing installed; MSB Volcano Adventure's installer requires Windows 98 or later and ScummVM's mTropolis still marks it unsupported; no Windows 98 image now) |
| 0036 | Windows 95 pointer pacing: every mickey packet 30 ms apart, anchor included | Accepted (back-to-back bursts of ≥3 packets are dropped by the guest, so the anchor and the walk are both paced at 30 ms, scale 2, chunk 120; 30 validation runs landed within 1 px, and play applies the current keys over the launch config stored at install) |
| 0037 | The Windows 95 guest's Sound Blaster is on IRQ 7, where the base image's Windows drives it | Accepted (DK's name prompt hung on IRQ 5 because the base image's Windows drives the card on IRQ 7; on IRQ 7 the prompt closes and "Take me apart" plays; amends 0033's IRQ 5) |
| 0038 | An early emulator trap gets up to two automatic relaunches per tap | Accepted (Math Blaster 6-9 trapped in 5 of 10 launches on `core=auto` and 6 of 10 on `core=normal` — DOSBox-X's `null function`, not the CPU core — and one relaunch left 3 of 10 on Trouble; one counter per tap now allows a black stage only as the first relaunch and an early trap up to two, so at most three boots; amends 0030) |
| 0039 | Windows 95 discs keep their Joliet long names; After Dark Games 1998 retried and still left out | Accepted (After Dark's Setup failed -113 on `D:\After Dark Games.exe`, which D: held only as `AFTERDAR.EXE`; D: now gets VFAT long names with 8.3 names unchanged; Setup then stopped on `Mowin' Maniac.adz`, which Windows drops, and once renamed by hand it completed, but the game page-faults in ADGXPL10.DLL after its DirectX install did not fit on C:; amends 0035) |
| 0040 | Windows 98: Archive.org's WinBox 98 SE drive, compacted at install | Accepted (the 4.3 GB `windows-98-in-dosbox-x` drive is streamed through a Deflate64 decoder and compacted to its used clusters with 192 MiB headroom at install, then the ADR 0033 prepared-drive flow runs unchanged; sockdrive is not usable unmodified for this image; Volcano installs from Add games and plays past its Name screen, C4) |
| 0041 | After Dark Games 1998 on Windows 98: the same long-name wall | Accepted (through the Windows 98 Try it class Setup now gets through its pages and starts copying, then fails -113 on `D:\Mowin' Maniac.adz` as on Windows 95; stays out, C1) |
