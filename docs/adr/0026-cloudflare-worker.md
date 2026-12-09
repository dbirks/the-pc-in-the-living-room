# ADR 0026: Public deployment as a Cloudflare Worker

Date: 2026-12-08. Status: accepted. Supersedes the "no external deploys" scope line for this one
target; ADR 0006 and 0011 (LAN box with server/serve.mjs) still stand for the living-room box.

## Context

The owner asked for a public URL. The app has no backend except two things server/serve.mjs does:
the COOP/COEP/CSP header set the emulators need, and the narrow Archive.org relay under /api/
(ADR 0003), which exists because Archive.org sends no CORS headers on downloads.

## Decision

- One Worker (`worker/index.mjs`, `wrangler.jsonc`) with static assets and `run_worker_first`, so
  every response carries the same header set as serve.mjs.
- The relay is ported to the Workers fetch API with the same rules: two URL shapes only, https
  upstreams on the host allow-list (never web.archive.org), redirects followed by hand, a file must
  be in its item's manifest, one validated byte range, whitelisted upstream headers, octet-stream
  attachments under `CSP: sandbox`. The per-process stream caps are not ported; the runtime bounds them.
- Workers cap an asset at 25 MiB; vendor/scummvm/scummvm.wasm is 32.5 MiB. `scripts/cf-prepare.mjs`
  copies dist/ to .cf-dist/, splits files over 20 MiB into `.partN` pieces plus `__split.json`,
  and the Worker streams them back together under the original URL (byte-identical, checked by sha1).
- Public, no login: no accounts, games and saves stay in each visitor's browser; nothing commercial
  is stored on Cloudflare. The relay can fetch only files that exist in an Archive.org item.
- `@cloudflare/vite-plugin` was considered: it would run the Worker inside `vite dev`, but it does not
  lift the 25 MiB asset cap and the dev/preview servers already carry the relay, so plain wrangler
  is simpler for now.

Deploy: `pnpm build && node scripts/cf-prepare.mjs && pnpm exec wrangler deploy`.
