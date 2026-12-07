# `server/` — the static server and the Archive.org relay

One plain Node process, no dependencies, three entry points that share the same code so the
app has exactly one `/api/` contract:

| host | command | what it is |
| --- | --- | --- |
| `server/serve.mjs` | `pnpm serve` (port 8080) | production: static `dist/` + the relay under `/api/` |
| `server/vite-relay-plugin.mjs` | `pnpm dev`, `pnpm preview` | the same relay middleware, mounted inside Vite |
| `server/archive-relay.mjs` | `node server/archive-relay.mjs --port 8081` | the relay alone, for development |

## Running it

```bash
pnpm build
node server/serve.mjs --port 8080 --dir dist            # binds 127.0.0.1 — this machine only
node server/serve.mjs --port 8080 --dir dist --host 0.0.0.0   # opt in to serving the LAN
RL_HOST=0.0.0.0 node server/serve.mjs --port 8080 --dir dist  # same thing, for a systemd unit
```

`--host` wins over `RL_HOST`; the default is `127.0.0.1`. The startup line always names the
address it bound:

```
serving /home/david/the-pc-in-the-living-room/dist on http://localhost:8080 (bound to 127.0.0.1)
```

**Think before you bind a non-loopback address.** `/api/` is an unauthenticated, allow-listed
Archive.org proxy and this build has no login: on `0.0.0.0` every device on the network
(including the fridge) may drive it and reach the same origin that holds the parent hash, the
games and the saves. The server prints that warning at startup. It is the right thing for a
living-room TV box on a trusted LAN and the wrong thing anywhere else. The child's tablet
needs no access to `/api/` at all — by then the games are already in that browser's OPFS.

## What every response carries

`securityHeaders(pathname)` in `serve.mjs` is the single source: COOP `same-origin`, COEP
`require-corp`, CORP `same-origin` (SharedArrayBuffer for the wasm emulators), a
`Content-Security-Policy` measured against the real app in Chromium,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and a `Permissions-Policy`
that allows nothing. Every response — 200, 404, 400, 500 and the relay's — gets the set.
There is deliberately no `upgrade-insecure-requests`, because the box is plain `http://` on a
LAN, and there is no longer any per-path exception either: `/scummvm-host.html` used to be
the one URL that needed `script-src-attr 'unsafe-inline'` (for a single inline
`oncontextmenu` attribute), that handler now lives in `public/scummvm-host.js`, so
`cspFor()` answers the same policy for every path and `CSP_HOST_PAGE` exists only as the
place a future host-only exception would go (commit `0c9fbb9`).

The policy itself, line by line, is documented above `export const CSP` in `serve.mjs` —
including why `script-src` carries `'unsafe-eval'` next to `'wasm-unsafe-eval'` (js-dos
8.5.4's loader `eval.call(window, glueSource)`; the game does not boot without it, measured)
and why `img-src` allows `https://*.archive.org` while every game byte stays same-origin.

Relay answers (`/api/archive/download/**`, `/api/scummvm-demo/**`) never trust the item:
`application/octet-stream` + `Content-Disposition: attachment` + `nosniff` +
`Content-Security-Policy: sandbox`, with a genuine image (the item tile picture) as the one
`image/*` exception. Upstream redirects are followed by hand, https-only, inside an explicit
host allow-list (`archive.org`, `ia<digits>.us.archive.org`, `dn<digits>.ca.archive.org`,
`downloads.scummvm.org` — **not** `web.archive.org`). One simple `Range` is forwarded;
anything else is a 416 from us, so somebody else's error page never appears under our URL
space. At most 4 concurrent upstream streams and 2 per client, each with a 60 s idle timer.

## Bad requests cannot kill this process

A malformed percent-encoded URL is a `400`; any throw inside the handler is a `500` on that
one request; an unparsable request line is answered by the `clientError` handler. One hostile
URL from a LAN device must never take the living-room box down (SEC-SRV-CRASH), and
`tests/security/serve.test.ts` proves it by asking for four bad URLs and then checking the
server still answers.

Files below `--dir` are served only after `realpath` says they are inside `realpath(--dir)`,
so a symlink left in the docroot by a vendor checkout or a `cp -a` answers 404
(SEC-SRV-SYMLINK).

Decisions and measurements: `docs/adr/0011-serving-hardening.md` (bind address, CSP, relay
limits), `docs/adr/0006-relay-and-serving.md` (why a relay at all), `docs/adr/0003` (the
Archive.org CORS facts). The findings this code answers are in `docs/security-review.md`.
