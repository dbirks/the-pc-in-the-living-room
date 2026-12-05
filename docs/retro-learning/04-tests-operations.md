# Tests, compatibility certification and Raspberry Pi operations

## Development commands (verify against pinned versions)

Install current supported Node LTS compatible with chosen Vite release; pin via packageManager/engines and commit pnpm-lock.yaml. pnpm install --frozen-lockfile in CI. Scripts: dev, build, preview, typecheck, lint, test (Vitest), test:e2e (Playwright), test:compat (opt-in), check (typecheck/lint/unit/build). Use pnpm exec playwright install chromium on supported dev/CI system. Agent CLI: pnpx @playwright/cli --help; verify installed command syntax, then open localhost, snapshot, click/fill via accessibility refs, screenshot, console/network inspection; use --help for exact version. Prefer source-controlled Playwright tests to ad-hoc CLI clicks. See https://playwright.dev/agent-cli/introduction. js-dos MCP optional for emulator investigation; do not block build if unavailable or ARM binary unsupported.

## Test layers

1. Unit: schema validation, source normalization, filename/extension/signature detection, cue paths, safe extraction, hash verification, range response parser, state machine transitions, save manifest compatibility, quota and lock failures.
2. Integration: real OPFS/IDB in Chromium, worker cancellation, partial writes/restart, staging reconciliation and corrupted checkpoint fallback, relay fixture server (no real commercial network required). Tests run production build through local server with headers and SPA fallback.
3. Browser e2e: real runtime plus synthetic DOS diagnostic fixture, not mocked canvas success. Generate original DOS program (e.g. assembly or C, reproducible toolchain/license) that displays counter, reads/writes SAVE.DAT, responds to keys/mouse, plays tone. Test counter changes and guest file bytes, flush, close whole persistent browser, reopen same profile, launch offline and verify counter. Optional Win3.x/95 diagnostic only with authorized OS.
4. Real-game opt-in: local authorized media paths supplied via environment outside Git, exact media hash and scenario version, C0-C7 ledger. Test actual meaningful game interaction. Never download commercial games in default public CI.
5. Physical Pi: headed Chromium/browser + installed PWA; real audio/mouse/display; offline reboot and crash recovery, memory/thermal/performance profiling.

## E2E matrix (minimum)

| Scenario | Assertion |
|---|---|
| onboarding | custom password verified; setup survives restart; no defaults/secret leaks |
| admin gating | direct route, expired session and import actions guarded; convenience gate documented |
| library | only approved ready games displayed; installation errors hidden from child |
| source discovery | debounce, paging, malformed metadata, no stale result race |
| acquisition | progress, cancellation, 206 append, 200 restart, changed validator, 416, 429, 403, 404, CORS fallback |
| extraction | CRC failure, path traversal, zip bomb, collision, missing cue file all fail safely |
| interruption | close browser during download/extract/commit; valid recovery on next open |
| quota | no data loss or phantom ready games on storage exhaustion |
| real runtime | frames rendered, guest input changes output, guest file written, no fatal console errors |
| native save | diagnostic counter and save bytes persist through full process restart |
| snapshot | pause/capture, close process, restore exact scene with matching disk; corrupt newest fallback |
| offline | install fully, disable network, close context, restart same profile, launch, save, restore |
| two windows | one writer lock, second window blocked, release on dispose |
| backup | export/import fresh profile, verify hashes and saved data, reject malformed path/manifest |
| update | pinned old engine and checkpoint compatibility; deferred SW activation |
| uninstall | remove assets only if unreferenced; retain saves unless explicitly deleted |
| accessibility | keyboard navigation, labels, focus, fullscreen escape and touch/mouse |
| PWA | manifest/scope/service worker correct, install manually on headed Pi, same-origin browser/PWA data shared |

Use deterministic HTTP fixtures with known hashes, controllable Range/ETag, injected disconnects, slow response, invalid CRC archives and original tiny disc images. Include large synthetic file benchmark but don't make heavy tests every CI job. No network in deterministic CI except installing dependencies. For persistent test use chromium.launchPersistentContext(tempProfile, ...) then context.close(), relaunch same directory and assert persisted data; avoid default isolated contexts for restart tests. For offline set context offline before navigation, verify network failures and local load; test installed PWA separately on hardware. Never claim actual PWA installation based solely on browser automation.

## Emulator evidence
Expose test-only diagnostics: ready state, engine/version, frame count/last frame, guest resolution, running program if supported, last confirmed save, errors. Record screenshots and trace on failure; capture representative guest screen regions and compare with tolerance (pixelmatch optional). Actual input via documented engine API or canvas click coordinates normalized to guest dimensions; screenshots can't alone prove audio. Test audio manually or instrument actual output signal; audio must include CD music and speech where relevant. Use state transitions/expected files instead of fixed sleeps. Store results with OS, Chromium, Pi model, runtime/recipe/media hash, steps, actual results, artifacts and known limitations. Do not publish proprietary game media/screenshots without permission.

## Per-game acceptance
Solar: classroom, opening and planet-transition codecs, explore planet, exact snapshot across restart/offline (no native save). Human: startup/body exploration, graceful exit, resume token and restored location, optional snapshot. Ocean: correct CD tracks, speech/music, beach and another area, save license and reload, edition detection, repeat launches (v1.0 cache issue), offline. Later MSB: install, enter actual activities, audio/video, guest save behavior, stop before releasing disc. Busytown: inspect IAFIX.BAT, launch, meaningful mouse activity and sound, test actual save or document restart-only. Putt-Putt: detect exact official demo/full edition, dialogue/audio, mouse interaction, native save if edition supports it. Math Blaster: verify specific age edition, exercises, profile/progress save, restart. DK: verify exact title and multimedia dependencies, animations/interactive body model and save capabilities. Each C-level must have evidence; C7 includes real Pi.

## Pi test protocol (proposed, not measured)
Baseline Pi 5 8GB, 64-bit Raspberry Pi OS, Chromium, active cooling, SSD 128–256GB (or actual available device documented). Record CPU/GPU/OS/browser version, RAM, storage/temperature, power supply. Pi 4 optional. Use 1080p display, render guest 640x480 aspect-correct, avoid unneeded high DPI scaling. Check cold/warm boot duration, peak browser/worker RSS, CPU, dropped frames, audio underruns, input latency, disk space, snapshot size/time, install duration, thermal throttling, offline reboot. Measure 15–30min gameplay; compare js-dos/v86 for same edition where possible. Candidate acceptance budgets (adjust from actual results): UI usable throughout import, no OOM, stable guest audio and responsive mouse, cold launch under ~30s after install where feasible, save/restore progress visibly reported; record measured rather than fabricated metrics. If poor Pi performance, tune guest RAM/cycles/core, reduce WASM copying, consider native Linux fallback only after documenting browser blocker. Chromium executable path on Pi may differ from Playwright bundled Chromium; use supported system browser with explicit executablePath for hardware testing.

## Operations
Serve production Vite dist over stable HTTPS (or localhost on Pi), check COOP/COEP if required, wasm MIME, manifest/service worker scope, SPA fallback. Optional relay via Wrangler/Cloudflare deploy only after security and streaming tests; do not deploy secrets or commercial media. Admin storage screen shows size and persistent status, save-only backup and export full library to authorized local storage. Warn before clearing browser data or changing origin. Test backup restore before relying on app for long-term progress. Record dependency licenses and update strategy; lockfile and pinned runtime assets, no silent breaking upgrades.
