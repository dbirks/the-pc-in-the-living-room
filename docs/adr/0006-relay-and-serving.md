# 0006. Serving the app and relaying acquisitions on the living-room box

Status: Accepted; amended by 0011
Date: 2026-12-06
Supersedes: — (refines `0003`, which stays Accepted for the CORS facts and the acquisition decision)

## Context

ADR 0003 measured that Archive.org and downloads.scummvm.org never send
`Access-Control-Allow-Origin` on file downloads, so the PWA can read *metadata* directly but
can never read *bytes* directly, and prescribed a narrow same-origin relay. This ADR records
how that relay and the static server are actually implemented and run, plus the security
limits we hold ourselves to.

Constraints that shaped this:

- The product has **no mandatory backend**. A parent may open the app from `pnpm preview`, from
  a static host (GitHub Pages), or from a machine they run themselves. Only the last of those
  can offer acquisition, so the relay must be *optional at runtime* and the UI must degrade to
  manual import when `/api/` answers 404.
- COEP `require-corp` (needed for SharedArrayBuffer in DOSBox-X / v86) applies to the page that
  sets it: a cross-origin `<img>` or `fetch` without CORS headers is blocked. That is another
  reason thumbnails come through the relay — same-origin + CORP `same-origin` always loads.
- The box is a home LAN device (living-room PC or a Pi 4/5), not a public service: no auth, no
  accounts, so the relay must be safe against being turned into an open proxy by anything it
  talks to on the network.

## Options considered

| Option | Evidence | Verdict |
| --- | --- | --- |
| Direct cross-origin `fetch()` of `/download/` | measured in ADR 0003: 302/206 without ACAO; `mode:'no-cors'` yields an opaque, unhakable body | **No.** Rejected by measurement. |
| Public CORS-proxy / Cloudflare Worker in front of IA | Worker streaming against a 440 MB BIN is unmeasured; a third-party proxy in the child's data path is exactly the "no backend, no accounts" promise going away | Deferred (ADR 0003 follow-up 4). Not usable for the default install. |
| Parent-side `ia` CLI writing into `~/retro-media/<id>/` | works today, but nothing in the browser can then read it without a local file picker gesture | Kept as the manual import path (`importLocalFile()`), not as the relay. |
| `node server/serve.mjs` (this ADR) + the same middleware in Vite dev/preview | zero dependencies, one file, identical `/api/` behaviour under `pnpm dev`, `pnpm preview`, `pnpm serve` | **Chosen.** |

## Decision

**Ship one relay handler used by three hosts.** `server/archive-relay.mjs` exports
`createRelayHandler({ fetchImpl = fetch, log, maxStreams })` returning connect-style
`(req, res, next)`. It is mounted by `server/vite-relay-plugin.mjs` in `configureServer` **and**
`configurePreviewServer`, and by `server/serve.mjs` (production). The app therefore has exactly
one acquisition URL shape in every environment.

**Routes (GET/HEAD only), a code allow-list rather than a URL parameter:**

- `/api/archive/download/<identifier>/<path...>` — `identifier` must match
  `^[A-Za-z0-9._-]{1,100}$`; each path segment is percent-decoded and rejected if empty, `.`,
  `..`, or containing `\`, NUL or `/`. The handler then fetches
  `https://archive.org/metadata/<identifier>` (cached 10 min in memory) and answers **404 unless
  the decoded file name appears verbatim in `files[].name`**. Only then does it fetch
  `https://archive.org/download/<identifier>/<re-encoded path>` with `redirect: 'manual'`,
  following at most 5 hops and only while every `Location` host is `archive.org` or
  `*.archive.org` — any other target is **502**, so a hostile or misconfigured item cannot make
  this process fetch arbitrary URLs.
- `/api/scummvm-demo/<file>` — only `^[a-z0-9]+/[a-z0-9]+/[A-Za-z0-9._-]+\.zip$`, prefixed with
  `https://downloads.scummvm.org/frs/demos/`. That is the official demo tree, used as our CI
  fixture.
- Anything else under `/api/` → 404 JSON; anything outside `/api/` → `next()`. Routing is
  decided on the **raw** (undecoded) path so an encoded `%2Fapi/` cannot look like our namespace
  to one layer and not another.

**Request/response hygiene:** only `Range` and `If-Range` are forwarded upstream. Status is
passed through (200/206/416); `Content-Length`, `Content-Range`, `Content-Type`, `ETag`,
`Last-Modified`, `Accept-Ranges` are copied; every `Set-Cookie` and other hop header is dropped.
`Cache-Control: no-store` and `Cross-Origin-Resource-Policy: same-origin` are added. Bodies are
piped with `stream.pipeline(Readable.fromWeb(upstream.body), res)` — nothing is buffered — and an
upstream fetch is aborted as soon as the client's response closes (tab closed, download paused).

**Budgets:** at most 4 concurrent upstream streams per process, 503 + `Retry-After: 5` beyond
that; 10-minute metadata cache; no open proxy. Deliberately simpler than ADR 0003's sketch (which
proposed per-client byte budgets): one family, one box, and the browser already serialises
downloads. Rate-limit politeness toward IA (≥1.1 s between upstream requests) is **not**
implemented and is the main thing to add before this is ever public — see Consequences.

**Static serving** (`server/serve.mjs`, `pnpm serve`): plain `node:http`, `--port`/`--dir`, MIME
table including `.wasm → application/wasm` and `.webmanifest → application/manifest+json`;
`/assets/*` (Vite-fingerprinted) gets `public, max-age=31536000, immutable`, `index.html`,
`sw.js` and the manifest get `no-cache`; every response carries COOP `same-origin`, COEP
`require-corp` and CORP `same-origin`; extension-less paths fall back to `index.html` so the
react-router deep links work on refresh; path resolution is confined to `--dir` (`safeJoin`).
The service worker's `navigateFallbackDenylist: [/^\/api/]` (already in `vite.config.ts`) keeps
POST/GET `/api/` traffic off the cache.

**Downloads** (`src/lib/acquire.ts`): `.part` + sidecar `.part.json` (`{url, etag, bytes}`),
`Range: bytes=<size>-` + `If-Range`, restart-on-200, 416 handled as "already complete",
incremental hash-wasm SHA-1/MD5, `VerifyError` (deleting the `.part`) on any mismatch, rename via
the non-standard `FileSystemFileHandle.move()` when the browser offers it and copy+delete
otherwise, progress throttled to 4/s, `AbortSignal` pausing cleanly. opfs.ts has no append, so the
appender lives here: `createWritable({ keepExistingData: true })` + `seek(existingBytes)` on real
OPFS, buffered flush on the memory backend used by unit tests.

## How the living-room PC / Pi runs it

```bash
pnpm install --frozen-lockfile
pnpm build          # tsc --noEmit && vite build  -> dist/
pnpm serve          # node server/serve.mjs --port 8080 --dir dist
# on a Pi: systemd unit running the same two commands, or
#   Foreground=false: ExecStart=/usr/bin/bash -lc 'cd ~/the-pc-in-the-living-room && pnpm build && pnpm serve --port 8080'
```

Then open `http://<box>:8080` on the parent's device, add games, and install. The child's tablet
needs no access to `/api/`: everything is already in OPFS by then. Bind `--host 0.0.0.0` only on
a trusted LAN: the relay has no auth, and serving `/api/` to the whole internet would be serving
an (allow-listed) proxy. `/api/` is reachable by anything that can reach the page, so the app
ships the relay but treats a 404 from it as "acquisition unavailable, use import".

## Consequences

- Dev, preview and production share one `/api/` contract, so an e2e test can cover the real path.
- Downloads are resumable and verified before anything is marked ready, and a killed download
  costs the bytes already transferred, not the whole file.
- The relay is the only component that talks to the internet for the child's benefit; it logs
  identifier + file + status and never query strings or cookies.
- Risks to test next: (a) an IA-side change to the redirect chain (we'd see it as 502, never as a
  silent fallback to a foreign host); (b) politeness/rate limiting (follow-up ADR 0003 #4
  still open); (c) OPFS rename cost on Safari 17, which lacks `move()` — a 400 MB file is copied
  once at commit time; (d) `.part` files have no TTL, so abandoned installs keep disk until the
  parent retries or deletes the game (storage screen should garbage-collect them).

## Evidence

`pnpm exec vite build` (full `pnpm build` was red on an unrelated in-flight file when these ran)
then `node server/serve.mjs --port 9453 --dir dist`:

```
$ curl -sI localhost:9453/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip
HTTP/1.1 200 OK
content-length: 11636885
content-type: application/zip
etag: "655c6c91-b19095"
last-modified: Tue, 21 Nov 2023 08:38:41 GMT
accept-ranges: bytes
cache-control: no-store
cross-origin-resource-policy: same-origin

$ curl -s -o /dev/null -D - -r 0-1023 localhost:9453/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip
HTTP/1.1 206 Partial Content
content-length: 1024
content-range: bytes 0-1023/11636885
etag: "655c6c91-b19095"

$ curl -sI localhost:9453/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip
HTTP/1.1 200 OK
content-length: 1258407
content-type: application/zip
etag: "1333a7-4b1b196501100"

$ curl -s localhost:9453/api/other                      -> 404 {"error":"not found"}
$ curl -s -o /dev/null -w '%{http_code}' localhost:9453/api/archive/download/bad*id/x.zip          -> 404
$ curl -s -o /dev/null -w '%{http_code}' 'localhost:9453/api/archive/download/PUTTMOON-DOS/../../etc/passwd' -> 404
$ curl -s -o /dev/null -w '%{http_code}' localhost:9453/api/archive/download/PUTTMOON-DOS/NOPE.zip -> 404
$ curl -s -o /dev/null -w '%{http_code}' localhost:9453/api/scummvm-demo/scumm/he/x.sh             -> 404
$ curl -sI localhost:9453/            -> cross-origin-opener-policy: same-origin,
                                          cross-origin-embedder-policy: require-corp,
                                          cross-origin-resource-policy: same-origin,
                                          cache-control: no-cache
$ curl -sI localhost:9453/assets/index-BOL2wsRU.js -> content-type: text/javascript,
                                                      cache-control: public, max-age=31536000, immutable
$ curl -sI localhost:9453/manifest.webmanifest    -> application/manifest+json; cache-control: no-cache
$ curl -s -o /dev/null -w '%{http_code}' localhost:9453/admin/library -> 200 (SPA fallback)
```

Real Chromium (playwright-core, headless) against `pnpm dev --port 9194`, importing
`/src/lib/acquire.ts` in the page and downloading the ScummVM demo through the relay:

```json
{ "paused": { "name": "AbortError", "message": "download aborted" },
  "abortedAt": 557038, "total": 1258407, "partSizeAfterAbort": 557038,
  "sidecar": { "url": "http://localhost:9194/api/scummvm-demo/scumm/he/puttmoon-dos-demo-us.zip",
               "etag": "\"1333a7-4b1b196501100\"", "bytes": 557038 },
  "resumed": { "bytes": 1258407, "sha1": "0729966518d9efd9d1f479d9e8f703176db080e6" },
  "finalSize": 1258407, "leftover": { "part": false, "sidecar": false },
  "fetchLog": [ { "headers": { "accept": "*/*" } },
                { "headers": { "accept": "*/*", "range": "bytes=557038-",
                               "if-range": "\"1333a7-4b1b196501100\"" } } ] }
```

i.e. aborted at 44 %, the `.part` and sidecar were kept, the resume sent
`Range: bytes=557038-` + `If-Range` and got the rest, and the reassembled file hashes to
`0729966518d9efd9d1f479d9e8f703176db080e6` — identical to `sha1sum` of the same file fetched
straight from `https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip` by curl.
`tests/unit/acquire.test.ts` and `tests/unit/relay.test.ts` cover the deterministic cases
(resume, restart-on-200, mismatch, traversal rejection, foreign redirect, concurrency 503).

Sources read: `docs/adr/0003-acquisition.md`;
https://datatracker.ietf.org/doc/html/rfc7233#section-3.1 (Range), §3.2 (If-Range);
https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable,
https://developer.mozilla.org/en-US/docs/Web/API/FileSystemWritableFileStream/seek,
https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Cross-Origin-Embedder-Policy,
https://github.com/Daninet/hash-wasm README (incremental `createSHA1`/`createMD5`),
https://archive.org/developers/metadata.html, `metadata/PUTTMOON-DOS` live (2026-12-06, which
confirms `__ia_thumb.jpg` is listed in `files[]`, as `thumbnailRelayUrl()` assumes).
Vite 8 `configureServer` gotcha: whatever the hook returns is stored as a post-middleware hook and
called with no arguments, so the mount function must return `undefined`.
