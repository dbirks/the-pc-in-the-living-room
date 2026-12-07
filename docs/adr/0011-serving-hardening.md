# 0011. Serving hardening: loopback by default, and the CSP the app really runs under

Status: Accepted
Date: 2026-12-07
Supersedes: — (amends `0006-relay-and-serving.md`: the "How the living-room PC / Pi runs it"
section's `--host 0.0.0.0` advice and the header set; 0006 stays Accepted for the routes,
the manifest check, the piped bodies and the download/resume design)

## Context

Milestone 7's review (`docs/security-review.md`) found that the box we hand to a family
listens on every interface, dies on one malformed URL, sends no CSP, and proxies
user-uploaded Archive.org content with its declared content type on our own origin. All of
that is fixed in code; this ADR records the two decisions that changed *behaviour* rather
than just bugs: what address we bind, and what the Content-Security-Policy is.

Constraints measured this pass (2026-12-07, from this box):

* `curl -I https://archive.org/download/PUTTMOON-DOS/PUTTMOON.zip` → `302`
  `https://dn721308.ca.archive.org/0/items/PUTTMOON-DOS/PUTTMOON.zip`; the same for
  `BLACKHOL_ZIP` (`dn710604`), `dosgames` (`dn721801`), `emularity_win31` (`dn710107`),
  `msdos_Richard_Scarrys_Busytown_1993` (`dn710603`), and `QMART` answered
  `ia801503.us.archive.org`. Item metadata names the same shapes in
  `alternate_locations.servers` / `d1` / `d2`. So the host allow-list has to carry
  `ia<digits>.us.archive.org` **and** `dn<digits>.ca.archive.org` — pinning only
  `ia*.us.archive.org` would break every download, and the point of the allow-list is to
  throw away `web.archive.org`, which is a proxy of the whole web.
* IA publishes `md5` for every file it serves: checked live on `PUTTMOON-DOS`
  (`PUTTMOON.zip`: md5 `4b77e8de…`, sha1 `cfa8a37a…`), `BLACKHOL_ZIP` and `emularity_win31`
  (every file, `md5: True`). So a recipe built from item metadata has no excuse for not
  carrying a checksum.
* Chromium 1255 (Playwright) against the built app: js-dos 8.5.4 fetches its Emscripten
  glue as *text* and runs `eval.call(window, glueSource)`
  (`public/vendor/js-dos/emulators/emulators.js`, `loadWasmModule`, reached from
  `Emulators.bundleConfig`). Under `script-src 'self' 'wasm-unsafe-eval' blob:` the boot
  dies with an `EvalError` and the canvas never paints — so the review's "no `unsafe-eval`
  is needed" claim is wrong for this dependency, and we say so here rather than quietly.
* The ScummVM host page (`public/scummvm-host.html`) carries one inline event handler
  (`<canvas oncontextmenu="return false">`), which a CSP without `'unsafe-inline'` blocks.
* `Permissions-Policy: interest-cohort=()` logs a Chrome warning: the name is gone; the
  feature is `browsing-topics`.

## Options considered

**Bind address.** (a) Keep `0.0.0.0` and document it — one stray Pi on a café network is an
open, allow-listed proxy with someone's games and saves behind it, and the review measured
`0.0.0.0:9529` answering `/api/` for the whole LAN. (b) Bind loopback and require an explicit
opt-in — costs the LAN-TV case one flag and one line in the unit file. (c) Add auth to the
relay — a login in front of a box a 7-year-old uses is a bigger product decision, and ADR
0006's threat model does not include an authenticated device.

**CSP.** (a) Ship the review's proposed policy and let js-dos break — unacceptable: a CSP
that silently kills the emulator looks to a child exactly like a broken game. (b) Loosen
`script-src` to `'unsafe-inline' 'unsafe-eval'` — throws away the one thing the policy is
for (a hostile HTML file from the relay running script on the app origin). (c) Allow
`'unsafe-eval'` (needed by the vendor's loader) while keeping inline script, remote script,
`object`, `base` and `form-action` blocked, and keep the relay's own `sandbox` + octet-stream
headers as the primary defence. Chosen.

## Decision

**Bind `127.0.0.1` by default.** `--host 0.0.0.0` (or `RL_HOST=0.0.0.0`, or any other
address) opts in, and the startup line names the address it bound:

```
serving /home/david/dev/the-pc-in-the-living-room/dist on http://localhost:8080 (bound to 127.0.0.1)
```

With a non-loopback bind it also prints `SECURITY: /api/ is an unauthenticated Archive.org
proxy …`. The standalone relay (`server/archive-relay.mjs`) does the same. This is a
behaviour change for anyone who used a LAN IP without a flag: pass `--host 0.0.0.0`.
`server/README.md` is the run book.

**Send this CSP on every response** (200, 404, 500 and the relay's own answers), from
`securityHeaders(pathname)` in `server/serve.mjs`:

```
default-src 'self';
script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:;
worker-src 'self' blob:;
style-src 'self' 'unsafe-inline' blob:;
img-src 'self' blob: data: https://archive.org https://*.archive.org;
media-src 'self' blob:;
font-src 'self';
connect-src 'self' blob: data: https://archive.org;
frame-src 'self';
frame-ancestors 'self';
manifest-src 'self';
object-src 'none'; base-uri 'none'; form-action 'none'
```

plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(), browsing-topics=()`
and the existing COOP/COEP/CORP trio. `/scummvm-host.html` additionally gets
`script-src-attr 'unsafe-inline'` (a document of its own, no secrets in it, and the
one inline handler the vendored page needs). **No `upgrade-insecure-requests`**: the box is
plain `http://` on a LAN and that directive would break every `/api/` call.

`blob:` stays in `script-src`/`worker-src` because js-dos builds its worker from a blob URL;
`'unsafe-eval'` is only reachable from script that CSP already allowed to run, so the
injection path the policy exists to close (hostile HTML from the relay) is still closed —
and it is closed twice, because the relay no longer serves anything as HTML at all:
`application/octet-stream` + `Content-Disposition: attachment` + `nosniff` +
`Content-Security-Policy: sandbox`, with a real image (image/jpeg|png|gif|webp) allowed only
when the item's *file name* is an image too.

The relay's upstream rules moved with it: https-only redirects, the exact host allow-list
above, one simple `bytes=a-b` / `bytes=a-` range or a 416 from us (never IA's error page on
our URL space), whitelisted response headers validated by shape, a per-client stream cap (2)
next to the global one, and a 60 s idle timer so a stalled download cannot hold a slot.

## Consequences

* A LAN tablet reaches the box only after the parent opts in — one flag in the systemd unit.
* The header set is one object in `server/serve.mjs`; `pnpm dev`/`pnpm preview` are *not*
  identical until `vite.config.ts` (another worker's file this pass) imports
  `securityHeaders` / `securityHeaderPairs` from it — the patch is in the milestone-7 report.
  Until then only `pnpm serve` proves the CSP.
* `'unsafe-eval'` is a real weakening and we should try to get rid of it: the clean fix is a
  sandboxed same-origin iframe for the js-dos runtime (the ScummVM host already shows the
  shape), or seeding `Emulators`' compiled-module cache before the loader runs.
* The CSP must be re-measured whenever a runtime or vendor bundle changes: run
  `pnpm build && node server/serve.mjs` and `e2e/play-dos.spec.ts` / `e2e/play-scummvm.spec.ts`
  against it, and watch for `securitypolicyviolation`.

## Evidence

```
$ node server/serve.mjs --port 9611 --dir /tmp/secroot2      # docroot with index.html, assets/, link -> /tmp/outside2
serving /tmp/secroot2 on http://127.0.0.1:9611 (bound to 127.0.0.1)
$ ss -ltn | grep 9611
LISTEN 0 511 127.0.0.1:9611 0.0.0.0:*                  ← was 0.0.0.0 before the fix
$ for u in / /%zz /%e0%a4% /link/secret.txt /assets/app.js /admin/library /api/other \
      '/api/archive/download/../PUTTMOON.zip'; do curl -s --path-as-is -o /dev/null -w '%{http_code} ' …; done
200 400 400 404 200 200 404 404                          ← 400s are new, /link/secret.txt is the symlink fix
$ curl -sI http://127.0.0.1:9611/ | grep -iE 'content-security|x-content|referrer|permissions'
content-security-policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' blob:; …
x-content-type-options: nosniff
referrer-policy: no-referrer
permissions-policy: camera=(), microphone=(), geolocation=(), display-capture=(), browsing-topics=()

$ curl -s -o /dev/null -D - -r 0-1023 'http://127.0.0.1:9731/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip'
HTTP/1.1 206 Partial Content · content-range: bytes 0-1023/11636885 · content-type: application/octet-stream
content-disposition: attachment; filename="PUTTMOON.zip" · x-content-type-options: nosniff
content-security-policy: sandbox
$ curl -s -o /dev/null -w '%{http_code}\n' -H 'Range: bytes=0-1,0-1,2-3' '…/PUTTMOON.zip'   → 416
$ curl -s -o /dev/null -D - '…/api/archive/download/PUTTMOON-DOS/__ia_thumb.jpg' | grep -i content-type
content-type: image/jpeg                                  ← the one inline exception
```

Chromium 1255 (Playwright, persistent profile on disk) against `node server/serve.mjs
--port 9731 --dir dist` (`profiles/csp-check/check.mjs`, a throwaway script in a gitignored
directory): parent password → install the Counter fixture (our own
`/fixtures/dos-counter.zip`, sha1-checked) → approve → play → press Space three times →
Home → install the ScummVM Putt-Putt demo through the relay → play:

```
counter stage: { visible: true, meanBefore: 81.5, meanAfter: 131, changed: 49.6 }   ← the game reacted
scummvm stage: { visible: true, … }                                                  ← the host iframe painted
CSP violations: 0
Other console/page errors: 1 → [console] Failed to load resource: … 404 (the script's own /api/other probe)
relay 404 headers: { status: 404, csp: 'sandbox', nosniff: 'nosniff' }
```

`pnpm exec playwright test e2e/smoke.spec.ts e2e/play-dos.spec.ts` with
`PLAYWRIGHT_BASE_URL=http://127.0.0.1:9812` against the same process: `3 passed` (the
`play-dos` spec asserts zero console errors, so a CSP violation would have failed it).

Sources read: js-dos 8.5.4 `public/vendor/js-dos/emulators/emulators.js` (`loadWasmModule`,
`WasmModulesImpl.bundleConfig`) and `js-dos.js` (`createObjectURL(new Blob([…],
{type:'text/javascript'}))`, `type:'text/css'`); the live `archive.org/metadata` probes above;
`docs/security-review.md` §CSP; OWASP Password Storage Cheat Sheet (PBKDF2-HMAC-SHA256
600 000 rounds); MDN `Content-Security-Policy`, `Permissions-Policy`, `Referrer-Policy`.
