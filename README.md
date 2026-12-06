# Retro Learning

Offline, child-friendly library of classic educational PC games (Magic School Bus, Putt-Putt,
Math Blaster, …) running in the browser via emulators (js-dos / DOSBox-X, ScummVM wasm, maybe v86).
Installable PWA, no backend, no accounts. Background: `docs/retro-learning/`.

## Requirements

- Node 26 (`.nvmrc`), pnpm 12 (`packageManager` field). Never npm/yarn.
- Chromium for e2e: `pnpm exec playwright install chromium`

## Commands

```sh
pnpm install        # install
pnpm dev            # dev server (sends COOP/COEP headers for SharedArrayBuffer)
pnpm build          # typecheck + production build (dist/, includes PWA sw.js + manifest)
pnpm preview        # serve the production build
pnpm typecheck      # tsc --noEmit (src, tests, e2e, configs)
pnpm lint           # eslint .
pnpm test           # vitest (jsdom)
pnpm e2e            # playwright (builds + previews on :4173 automatically)
```

## Layout

- `src/` app shell; routes in `src/routes.tsx` (`/` child library, `/play/:gameId`, `/setup`, `/admin/*`)
- `src/styles/` design tokens + base styles
- `tests/unit/` vitest unit tests, `e2e/` playwright tests
- Game media never goes in this repo — large downloads belong in `~/retro-media/<game-id>/` only

## Notes

- The dev and preview servers set `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (required for SharedArrayBuffer-based emulators).
- Commercial game ROMs/ISOs and browser saves are gitignored (see `.gitignore`).
