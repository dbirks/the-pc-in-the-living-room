# Research gaps and decision gates

Read the [original Deep Research report](deep-research-report.md), especially its final blockers section. This checklist is a proposed implementation and evidence plan, not completed empirical validation.

| Area | Current evidence | Gate |
|---|---|---|
| 1 Engines | js-dos, ScummVM, v86 documented | real pinned runtime API spike |
| 2 Archive | selected catalog listings | exact manifests, hashes, CORS/redirect/Range, authorized acquisition and relay security |
| 3 Early MSB | original requirements, paths and native saves | English discs, install, audio/codecs, save/snapshot |
| 4 Later MSB | Mars/Concert Pentium 133+, Win95/98, 16MB RAM, 4x CD, 640x480/256 colors; CD ejection crash across five activity centers; ADR 0033 Windows 95 runtime now exists | per-edition manifest, installer/exe, engine and native saves |
| 5 Richard Scarry | Busytown DOS ZIP/launch hint | inspect archive/BAT, gameplay and saves, other editions |
| 6 Math Blaster | age-edition aliases and media leads | exact Ages 4–6 and 6–9 editions, OS, installer, native progress |
| 7 Putt-Putt | official demo and ScummVM compatibility | WASM build/data detection and durable save |
| 8 DK | My Amazing Human Body 1997 Win95/WinG/QuickTime vs Ultimate Human Body 2.0 Win3.1/95; My Amazing shipped C4 via ADR 0033 | 2.0 edition: media, installation and interaction |
| 9 Windows/CD | native DOSBox-X guides, mixed-mode evidence; ADR 0033 prepared-drive runtime (no saves) | actual WASM mount/audio, licensed templates, per-game Win95 prepare scripts |
| 10 Saves | native behavior documented; candidate snapshot APIs | durable exact snapshot with matching disk and crash rollback |
| 11 PWA | web API evidence | production cache, offline reboot, installed Pi PWA, quota/eviction |
| 12 Admin | proposed contracts | real install/approval/gating/recovery |
| 13 Tests/Pi | proposed harness | run tests, headed Pi hardware measurements |
| 14 Master spec | handoff | revise from measured results |

## Highest-risk issues

- Solar System lacks native progress save. js-dos filesystem save/editor export is not RAM state. Quick-save UI does not establish export/import across browser restart; inspect actual source and test. v86 fallback has explicit machine-state API but verify matching disk/config, CD audio and Pi performance.
- Windows 95/98 persistence: superseded by ADR 0033 — the drive is prepared once at install and read back; nothing is kept between sessions, so no writable-disk persistence or snapshot proof is needed. Remaining risk is prepare-script fragility (dialog positions depend on the exact base image) and long installs, not persistence.
- Mixed-mode media: preserve BIN/CUE and IMG/CUE descriptors and tracks; data-only ISO conversion may lose CD audio. Require authorized OS/drivers/media. Validate audio, video and activity beyond title screen.
- Direct Archive CORS may be blocked; browser service worker cannot bypass opaque fetch. Optional streaming relay must be secure and honor source restrictions; validate actual Worker limits and large file transfers.
- No commercial media execution, Windows installation, ScummVM compilation, Worker deployment or Raspberry Pi benchmark was performed in the research. No C2–C7 certification established. (Superseded in part by ADR 0033: a Windows 95 install and play session were measured in the browser; see that ADR.)

## Decisions and evidence

Explicit product choices: React/Vite/TypeScript/pnpm, slim hosting, browser/PWA local state, single user, parent admin, minimal manual steps, target games, rigorous Playwright testing. Proposed choices requiring validation: js-dos first, ScummVM for Humongous, v86 fallback, OPFS/Dexie, optional Cloudflare Worker, optional content-addressing, retain three save generations, Web Locks, Pi 5/SSD baseline.

For every game record exact edition, metadata URL, filenames/size/hash where verified, source authorization, runtime and config versions, guest OS, installer and launch steps, dependencies, known issues, native/save/snapshot status, test observations and references in research/compatibility/<game-id>.json. Use null/unknown for missing values. Do not invent sources or claim support from title-screen-only tests.
