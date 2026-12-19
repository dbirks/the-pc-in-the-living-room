# Coding agent runbook

Read the [original Deep Research report](deep-research-report.md) and the reconstructed engineering documents before coding. Use React, Vite, TypeScript and pnpm; do not switch to Vue or add a mandatory backend. Inspect the repository and implement real vertical slices, not a mock emulator.

## Milestones and exit criteria

1. Pin supported Node/pnpm and library versions, scaffold production build, and create an original DOS diagnostic fixture. Import it to OPFS, start actual js-dos, interact, write SAVE.DAT, save, close the entire browser, reopen the same profile offline, and verify the counter. Record actual APIs, asset manifest and test evidence. Investigate alternatives if persistence fails before expanding.
2. Implement local setup/admin gate, source/import model, Dexie database, staged installer, Web Locks single runtime, child library and Play/Home/Continue. Verify interruptions, restart, and failure states. No placeholder game can be marked ready.
3. Implement Archive search/metadata, file selection, local import and streaming download. Exercise deterministic Range/ETag/CORS/error fixtures. Verify real authorized download behavior and optional narrow same-origin relay; manual import remains fallback. No open proxy.
4. Exercise Busytown 1993 authorized media and official Putt-Putt Goes to the Moon ScummVM demo. Verify data detection, mouse/audio, offline launch and supported save modes. Verify save persistence with authorized full edition or suitable fixture when demo lacks saves.
5. Build authorized Windows 3.x template importer, actual WASM CD mounting, guest installer and direct launch. Start with easiest verified early MSB edition, then Human Body and mixed-mode Ocean; prove CD audio/video codecs and native save. Solar System requires exact machine snapshots for true resume; do not claim support until tested.
6. Windows 95/98: superseded by ADR 0033 — js-dos DOSBox-X with a drive prepared once at install (disc as a second FAT16 hard disk, Setup run once in a hidden guest, C: read back and kept; nothing saved between sessions). No Sockdrive/v86 comparison or snapshot proof is needed. Then test later MSB, age-specific Math Blaster and DK exact editions on that runtime.
7. Harden backup/restore, quota, interruptions, concurrency, runtime upgrades, admin gating, security and Pi deployment. Perform headed Chromium and installed PWA hardware test or clearly document physical steps remaining.

## Required agent exercise loop

- At each milestone implement, typecheck, lint, run Vitest and Playwright, build, inspect actual production app with Playwright CLI, exercise the flow, fix failures and rerun tests. Record commands, exit codes, traces and screenshots; canvas presence alone is not success.
- Verify current syntax using pnpx @playwright/cli --help or pinned local CLI; install skills if supported. CLI is for interactive investigation; commit repeatable @playwright/test tests. Use persistent browser context with same profile across full browser restart, and disable network before offline navigation. Use js-dos MCP if available, not required.
- Add .gitignore for commercial media, proprietary OS images, local browser profiles, user saves, credentials, private compatibility artifacts and build output. Use original or legitimately redistributable fixtures, document licenses. Never publish proprietary assets.
- Keep implementation simple. Record ADRs on runtime, disk backing, persistence, offline headers and relay. Do not introduce speculative abstractions before a working spike. Do not deploy externally or incur costs without authorization.
- Report results by exact media hash, runtime/config/recipe versions and C0–C7 levels. Distinguish native saves, filesystem state and exact resume; explicitly label unsupported capabilities.
- Acceptance: child opens same stable origin as web or PWA, sees approved games, plays actual guest, returns and continues supported state across restart/offline. Parent imports, recovers interrupted installs, verifies files and backs up/restores saves. No false compatibility claims.

## Completion report

List implemented files/features, commands actually executed and exit codes, automated/manual test counts, browser/OS/hardware, exact-edition compatibility, remaining blockers, deferred candidates, and setup instructions. If actual media or Pi is unavailable, complete synthetic vertical slices and record precise remaining steps rather than fabricate results.
