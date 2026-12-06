# Retro Learning — engineering handoff

Research checkpoint: 2026-12-05. The [original Deep Research report](deep-research-report.md) is preserved exactly as supplied. The six companion documents consolidate and reconstruct the detailed handoff from the available report and earlier research; their original separate attachment files were not supplied. The report retains its original ChatGPT-local citation markers and sandbox links; use the repository links below for the reconstructed companion documents. No commercial game was executed or Raspberry Pi benchmark performed during research.

## Read in order

0. [Original Deep Research report](deep-research-report.md)
1. [Background and evidence](01-background-evidence.md)
2. [Game catalog and recipes](02-game-catalog-recipes.md)
3. [Architecture and implementation](03-architecture-implementation.md)
4. [Tests and operations](04-tests-operations.md)
5. [Coding-agent runbook](05-coding-agent-runbook.md)
6. [Research gaps and decision gates](06-research-gaps.md)

## Product

A single-user, child-friendly offline educational game library, usable as a website or installed Chromium PWA. Parent-only setup/import/repair/backup; child sees approved games and Play/Continue/Home. React (not Vue), Vite, TypeScript, pnpm. Static hosting; optional narrow same-origin streaming acquisition Worker. No server-side database, account service, or server-side emulation. Same origin and browser profile share local data; no implicit cross-device synchronization.

## Evidence vocabulary

- C0: title identified; C1: source edition/media identified; C2: imported and hashes checked; C3: booted; C4: meaningful graphics/audio/input verified; C5: save/restart verified; C6: offline cold boot; C7: real Pi tested. These are cumulative. Catalog evidence is not execution evidence. Exact resume and native-save restore are distinct capabilities.
- Research candidates must not be shown as ready-to-install or certified without the relevant tests. Record specific edition hash, runtime version, configuration, test artifacts and limitations.
- Import only media the administrator is authorized to use; no commercial media, proprietary OS images, secrets, or personal saves belong in this repository. Public Archive availability does not imply redistribution permission. Use original synthetic fixtures and official demos for automated tests.
- Prefer simple local-first solutions and verified vertical slices over speculative architecture. Use the existing repository conventions if any. Do not introduce Vue or a mandatory backend.

Start with the runbook and the decision gates. The goal is working, exercised software, not a mock player or a document-only implementation.
