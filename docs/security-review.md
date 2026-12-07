# Security & robustness review — milestone 7

Date: 2026-12-07 · Reviewer: pi worker (read-only on code) · Scope: the relay, the static
server, the parental gate, save import/export, the install pipeline, the ScummVM host bridge,
the service worker, git hygiene and the response headers.

Milestone 7 asks us to "harden backup/restore, quota, interruptions, concurrency, runtime
upgrades, admin gating, security and Pi deployment"
(`docs/retro-learning/05-coding-agent-runbook.md:13`) and gate 2 asks for "relay security"
(`docs/retro-learning/06-research-gaps.md:8`). This document is the evidence for both.

**Status (milestone 7 fix pass).** The findings table below now carries a Status column.
"Fixed" means the row's own test in `tests/security/` was flipped from `it.fails` /
crash-asserting to a normal passing test that asserts the *new* behaviour, and
`pnpm vitest run` is green. "Accepted" means we keep the behaviour on purpose and the row
says why. The prose of every finding is preserved as written; the fix pass is documented
in `docs/adr/0011-serving-hardening.md`.

**Status (truth-up, 2026-12-07, catalog/parent pass).** Two rows were left "Open" here only
because their files belonged to another worker in the fix pass — **SEC-SW-DECODE** and
**SEC-HOST-QUERY**. Both are now Fixed with commits and asserted by their own tests; the
Status column and the CSP bullet below say so. Nothing else in the column changed: re-read
every "Fixed" row against the code (`server/serve.mjs`, `server/archive-relay.mjs`,
`src/lib/installer.ts`, `src/lib/saves.ts`, `src/lib/auth.ts`, `src/admin/AdminLayout.tsx`,
`.gitignore`) and each still holds.

**Threat model** (unchanged, from `docs/adr/0006-relay-and-serving.md`): the box sits on a home
LAN; there is no auth and no accounts; the relay is reachable by anything that can reach the
page; the "attacker" is (a) any device on the LAN, (b) a hostile or misconfigured Archive.org
item, (c) a malicious `.rlsaves` file a parent downloads and imports, (d) a curious 7-year-old.
Anyone controlling the browser or the disk is out of scope by design (`src/lib/auth.ts:1-9`).

## How to reproduce

The suite lives in `tests/security/` (7 files, 95 tests: 89 green, 6 `it.fails` = the findings).
`vitest.config.ts` currently includes only `tests/unit/**`, and this review may not edit it, so
run it with a one-file config (and please add `'tests/security/**/*.test.{ts,tsx}'` to
`test.include` so `pnpm test` covers it from now on):

```bash
cat > /tmp/vitest.security.config.ts <<'EOF'
import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: '/home/david/dev/the-pc-in-the-living-room',
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'https://localhost/' } },
    setupFiles: ['tests/unit/setup.ts'],
    include: ['tests/security/**/*.test.{ts,tsx}'],
    globals: false, testTimeout: 30000, hookTimeout: 30000,
  },
});
EOF
pnpm exec vitest run --config /tmp/vitest.security.config.ts
```

`tests/security/serve.test.ts` spawns the real `node server/serve.mjs` on a free port with a
temp doc-root, so it also proves the wire behaviour, not just the function's.

Live probes used during the review (recorded verbatim in *Evidence* below):

```bash
node server/serve.mjs --port 9547 --dir /tmp/secroot &      # docroot with index.html, assets/, a symlink to /etc
curl --path-as-is -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:9547/%zz'
ss -ltnp | grep 9547
```

## Findings

| id | sev | file:line | what | proof | fix | status |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-SRV-CRASH | **high** | `server/serve.mjs:86` (called from `:101`) | `safeJoin()` calls `decodeURIComponent(pathname)` outside any `try`. A malformed percent sequence (`/%zz`, `/%e0%a4%`) throws `URIError` inside the request listener → the whole Node process dies. One unauthenticated request from any LAN device (or one link a child taps) takes the living-room server down, and a systemd unit will loop-crash. | `tests/security/serve.test.ts › SEC-SRV-CRASH` (asserts the child exits non-zero with `URIError` on stderr); live: `curl 'http://127.0.0.1:9547/%zz'` → `000`, process gone | Wrap the decode: `let decoded; try { decoded = decodeURIComponent(pathname); } catch { return null; }`. Also add a belt: `server.on('clientError', (_e, s) => s.destroy())` and a `try { … } catch { send404(res) }` around the body of `createServeHandler`'s returned handler, so no single request can ever kill the process. | Fixed — 400 + handler/`clientError` wrapped; test asserts the box still answers after four bad URLs |
| SEC-SRV-BIND | med | `server/serve.mjs:79`, `server/archive-relay.mjs:311` | Default bind is `0.0.0.0` (`ss` shows `0.0.0.0:9529`), and the standalone relay binds all interfaces too. The relay has no auth: every device on the home LAN (IoT included) may drive an allow-listed proxy from the family's IP. | `tests/security/serve.test.ts › SEC-SRV-BIND` (fetches `/api/other` via the machine's own non-loopback IPv4 → 404 from the relay); live: `ss -ltnp \| grep 9529` | Default `host` to `127.0.0.1` and require `--host 0.0.0.0` (with a printed warning "relay is unauthenticated") for the LAN case; document it in ADR 0006's run section. Same for the standalone relay's `listen(port, host)`. | Fixed — default `127.0.0.1`; `--host`/`RL_HOST` opt-in with a startup warning; ADR 0011 |
| SEC-SRV-SYMLINK | med | `server/serve.mjs:85-90`, `:107`, `:133` | `safeJoin()` confines the *lexical* path but never `realpath`s. A symlink below `--dir` (vendor checkout, `cp -a`, a careless build step) is followed straight out of the docroot: `/link/secret.txt` served `/etc/passwd` in the test. | `tests/security/serve.test.ts › SEC-SRV-SYMLINK` (characterisation) | After `resolve()`, `fs.realpathSync(target)` and re-check `real === root \|\| real.startsWith(root + sep)`; on `ENOENT` fall through to the SPA path as now. | Fixed — every served file is realpath-checked inside realpath(--dir) |
| SEC-SRV-HEADERS | med | `server/serve.mjs:57-63` | COOP/COEP/CORP are there (good, SAB works), but there is no CSP, no `X-Content-Type-Options`, no `Referrer-Policy`, no `Permissions-Policy`. Nothing stops a single mis-served HTML file from running script on the app origin (see SEC-R-CT) — which is the origin holding the parent hash, the games and the saves. | `tests/security/serve.test.ts › SEC-SRV-HEADERS` (`it.fails`; the passing sibling asserts the trio) | Send the header set proposed in *CSP* below from `securityHeaders()` — one object, applies to every response and already shared by 200/404 paths. | Fixed — CSP + nosniff + `Referrer-Policy: no-referrer` + Permissions-Policy on 200/4xx/5xx and relay answers |
| SEC-R-CT | med | `server/archive-relay.mjs:36-43`, `:190` | The relay copies the upstream `content-type` verbatim and adds no `nosniff`. Archive.org items are user-uploaded, so a manifest file whose declared type is `text/html` is attacker-chosen content served **from our origin** at `/api/archive/download/<item>/<file>.html` → same-origin script → IndexedDB (auth hash, games, saves) and a `sessionStorage.unlockedUntil` write, i.e. parent-gate bypass. *Honesty note:* the passthrough mechanism is proven with a mocked upstream; I probed four real items and none published an `.html` file in `files[]`, so I have not demonstrated a live hostile item. | `tests/security/relay.test.ts › SEC-R-CT` | Treat the content type as untrusted input: `const SAFE = new Set(['application/zip','application/octet-stream','image/jpeg','image/png','application/json','text/plain; charset=utf-8'])` and force `application/octet-stream` when `PASSTHROUGH content-type` is not in it; always `res.setHeader('x-content-type-options','nosniff')`; add `content-disposition: attachment` for `/api/archive/download/`. | Fixed — relay answers octet-stream + attachment (images only for image names) + nosniff + `CSP: sandbox` |
| SEC-SAVE-MEM | med | `src/lib/saves.ts:228` | `importSaves()` starts with `await blob.arrayBuffer()` — the entire archive is materialised before a single byte is validated, and there is no size ceiling anywhere. A 2 GB "saves.rlsaves" on the Pi is a dead tab from one drag-and-drop. (Amplification is *not* the problem: RLS1 is uncompressed by design, so archive size = payload size.) | `tests/security/saves-import.test.ts › SEC-SAVE-MEM` (`it.fails`, counts `arrayBuffer()` calls on a blob that fails the magic check) | `const MAX_IMPORT_BYTES = 256 * 1024 * 1024;` → `if (blob.size > MAX_IMPORT_BYTES) throw new Error('Save archive is too large (256 MB limit)')` **before** the read; also cap `manifestLength` (8 MB) and `manifest.entries.length` (10 000); then per-entry `blob.slice(...)` instead of one shared `ArrayBuffer`. | Fixed — `blob.size` ceiling (256 MB) before any read; header/manifest/entries read as slices |
| SEC-INST-HASH | med | `src/lib/installer.ts:203-215`, `:328`, `src/lib/acquire.ts:387` | Digests are enforced **only when present**. `SourceFile.sha1` is optional, `recipeFromArchiveItem` copies whatever IA publishes (the API omits `sha1` for freshly-uploaded or re-derived files), `installLocalFile` has no digest at all, and `verifyFiles()` re-checks only the size. So a same-length substitution — a mutated mirror, a corrupted `.part` that passes size, a hostile item with the right byte count — is committed and the game goes `ready`. | `tests/security/installer-pipeline.test.ts › SEC-INST-HASH` (`it.fails`: install with no `sha1` reaches `done`), plus the passing sibling showing a *listed* sha1 is enforced and the `.part`+sidecar are destroyed | (1) in `startInstall`, refuse a relay source without a sha1 (`if (source.identifier && !source.sha1) throw new Error('no checksum for …')`); (2) in `verifyFiles`, re-hash the committed file (reuse `hashFile` from acquire, 1 MB chunks) and `VerifyError` on mismatch; (3) keep hashing local imports into `installs.files[].sha1` so /admin can show what was imported. | Fixed — digest always recorded, `verifyFiles` re-hashes, remote source without a checksum refused, unverified logged |
| SEC-GATE-ITER | med | `src/lib/auth.ts:19` | PBKDF2-SHA256 at 310 000 iterations, i.e. about half the OWASP Password Storage Cheat Sheet floor for SHA-256 (600 000, checked 2026-12). The row already stores `iterations`, so raising the constant is backward compatible. | `tests/security/parent-gate.test.ts › SEC-GATE-ITER` (`it.fails` → goes green when the constant is raised) | `export const ITERATIONS = 600_000;` and, inside a successful `unlock()`, re-derive + `setSetting('auth', …)` when `secret.iterations < ITERATIONS` (a ~1 s one-off on the parent's own unlock). | Fixed — 600 000 rounds, and a lower-count row is re-hashed (fresh salt) on the next correct unlock |
| SEC-GIT-PROFILE | med | `.gitignore:22-27`, `spikes/win9x/.p-jsdos`, `.p-v86` | ~970 MB of Chromium profiles (cookies, `Session Storage`, and a 301 MB `Default/File System` = the app's OPFS with installed bundles and saves) sit **untracked but not ignored** inside the repo, one `git add -A` away from a 1 GB commit of browser state. The rules say OS images, profiles and saves never go in the repo; `.gitignore` covers `profiles/`, `.profiles/`, `saves/` but not the `.p-*` / `dev-dist/` shapes the spike scripts actually create. | `tests/security/hygiene.test.ts › SEC-GIT-PROFILE` (`it.fails`, lists untracked-but-addable files > 10 MB); live: `git check-ignore -v spikes/win9x/.p-jsdos/Default/Cookies` → no match; `du -sh spikes/win9x/.p-*` → 302 M + 668 M | Add `dev-dist/`, `/spikes/**/.p*/` and `/spikes/**/shots/` to `.gitignore`; move the spike profiles under the already-ignored `profiles/`; if any profile already holds a real install, delete it rather than just ignoring it. | Fixed by the git-hygiene pass (.gitignore covers `.p*`/`dev-dist/`) |
| SEC-R-ID | low | `server/archive-relay.mjs:27`, `:238` | `IDENTIFIER_RE = /^[A-Za-z0-9._-]{1,100}$/` also accepts `.` and `..`, so `/api/archive/download/../PUTTMOON.zip` makes the relay request `https://archive.org/metadata/..` (live: 502 `metadata unavailable`). Still archive.org, still needs a manifest hit — but every other path validator in this repo rejects dot segments, and this one should too. | `tests/security/relay.test.ts › SEC-R-ID`; live: `curl …/api/archive/download/../PUTTMOON.zip` → `502 {"error":"metadata unavailable"}` | `if (identifier === '.' \|\| identifier === '..') return sendJson(res, 404, 'invalid identifier')` (or `^(?!\.+$)[A-Za-z0-9._-]{1,100}$`), and use `encodeURIComponent(identifier)` when building the metadata URL. | Fixed — `.`/`..`/`....` identifiers are 404 and never reach the metadata URL |
| SEC-R-HTTP | low | `server/archive-relay.mjs:151-157` | Redirect targets are checked by hostname only: an `http://archive.org/...` `Location` is followed in plaintext (downgrade of the game bytes). | `tests/security/relay.test.ts › SEC-R-HTTP` | `if (target.protocol !== 'https:') throw new RelayError(502, 'redirect off https')`. | Fixed — a non-https `Location` is 502 `redirect off https`, never fetched |
| SEC-R-SUB | low | `server/archive-relay.mjs:56-59` | Any `*.archive.org` is trusted, including `web.archive.org`, which is a proxy of the whole web: one allowed hop to `/web/2id_/http://evil…` yields attacker bytes (still gated by the item manifest, so today this is theory). | `tests/security/relay.test.ts › SEC-R-SUB` | Pin the hosts that IA's `/download/` actually redirects to (`api.archive.org`, `*.dl.us.archive.org`, `ia*.server.archive.org`, `*.archive.org` only if you must) and exclude `web.archive.org`, or keep the wildcard and note the decision in ADR 0006. | Fixed — explicit host allow-list; `web.archive.org` refused (ADR 0011 has the live redirect measurements) |
| SEC-R-RANGE | low | `server/archive-relay.mjs:46`, `:182` | The client's `Range` is forwarded unvalidated and unbounded. A 2 000-range header reaches IA and comes back as IA's own nginx **500 HTML page on our origin** (measured live). Request amplification + foreign error pages under our URL space. | `tests/security/relay.test.ts › SEC-R-RANGE`; live: `curl -H 'Range: bytes=0-1,0-1,…(×2000)' …` → `500` with `<center>nginx</center>` | Validate before forwarding: at most 1 range, `bytes=<int>-[<int>]`, span ≤ a configured max; otherwise drop the header. Relay only status+`content-*` for 2xx and replace any 4xx/5xx body with our own JSON. | Fixed — one `bytes=a-b`/`bytes=a-` (span-capped) or 416 from us; upstream 4xx/5xx bodies replaced by our own JSON |
| SEC-R-HEAD | low | `server/archive-relay.mjs:189-191` | A hostile upstream header value (CRLF) makes `res.setHeader` throw; the request dies as a 500. Node refuses the injection (no splitting) and the process survives, but the answer is ugly and unmapped. | `tests/security/relay.test.ts › SEC-R-HEAD` | `if (!^[\x20-\x7e\x80-\xff]+$/.test(value)) skip the header` inside the passthrough loop, or wrap `setHeader` in try/catch and answer 502 `unreachable upstream`. | Fixed — copied headers whitelisted by name and shape; an illegal value is dropped and logged, the request answers normally |
| SEC-R-STREAMS | low | `server/archive-relay.mjs:32`, `:170-176` | The 4-stream budget is global, not per client, and there is no idle timeout. One slow, deliberate download (any LAN device, a script on the child's tablet) turns every other install into `503 Retry-After: 5` forever. | `tests/security/relay.test.ts › SEC-R-STREAMS` (`maxStreams: 1`, one stalled body → second request 503) | Keep the budget, add a per-stream inactivity timeout (`upstream.body` idle → abort + release) and prefer `--maxStreams` per origin; ADR 0006's "politeness/rate limit toward IA" follow-up covers the same code. | Fixed — per-client cap (2) next to the global one, and a 60 s idle timer that aborts and releases |
| SEC-SRV-RANGE | low | `server/serve.mjs:130` | `Accept-Ranges: bytes` is advertised but `Range` is ignored (200 + full body). Legal, but it will bite anyone who later `fetch()`es a vendor file with a range, and the service worker's `/opfs/` route does implement 206, so the two disagree. | `tests/security/serve.mjs › SEC-SRV-RANGE` | Either implement single-range support the same way `src/sw.ts:parseRange` does, or stop advertising `accept-ranges` on static files. | Not in this pass — ranges still advertised and ignored; see ADR 0011 follow-ups |
| SEC-GATE-30S | low | `src/admin/AdminLayout.tsx:13`, `:52` | Expiry is checked on mount, on `focus` and every 30 s. An admin screen that is *already open* stays fully live for up to `GUARD_INTERVAL_MS` after the window expires — the parent's library page with its delete buttons, handed to the child. | `tests/security/parent-gate.test.ts › SEC-GATE-30S` (asserts the body is still there after expiry, and gone after a focus event) | Use a `visibilitychange` check as well, and/or schedule the next `setTimeout` for exactly `unlockedForMs()` instead of a flat 30 s; show a countdown so the parent sees it happening. | Fixed — re-checked on route change, every pointer/key interaction and visibility change, plus a timer for exactly the remaining window |
| SEC-GATE-LEN | low | `src/lib/auth.ts:23` | Minimum password 4 characters. Whoever can read the DB can grind 10⁴ candidates offline in seconds anyway, so this is about honesty more than strength: the docs call it "a password". | `tests/security/parent-gate.test.ts › SEC-GATE-LEN` | Keep the low bar (it is a gate) but either raise it to 6 with a strength hint in /setup, or reword the UI to "4-digit code" so the parent's expectation matches the promise. | Unchanged — accepted: it is a gate, not a secret; the UI wording is the fix, owned by the /setup work |
| SEC-GATE-TOKEN | low (accepted) | `src/lib/auth.ts:154-158` | The unlock window is a plain unsigned number in `sessionStorage` — one `setItem` in devtools opens admin; `sessionStorage` is also copied into tabs opened from an unlocked tab, so `lock()` in one tab does not close another. Documented as accepted; recorded so the acceptance stays explicit. | `tests/security/parent-gate.test.ts › SEC-GATE-TOKEN` | Nothing to fix inside the threat model; if we ever want more, the deadline could be an HMAC over the value with a device key in `IndexedDB` — still bypassable, so: leave it, keep the docs honest. | Accepted — unsigned `sessionStorage` deadline. Everything it protects is readable from the same devtools; see §Checked and fine and ADR 0011 |
| SEC-INST-URL | low | `src/lib/installer.ts:196-201` (`urlFor`) | `recipe.sources[].relayPath` is handed to `fetch()` verbatim: no same-origin or allow-list check. Curated data only ever says `/api/…` today, but a recipe is data, and ADR 0003 invites "recipe files" — a recipe with `https://evil.example/x.zip` or `http://192.168.1.1/` sends the browser (and its cookies) anywhere, with no digest to fall back on. | `tests/security/installer-pipeline.test.ts › SEC-INST-URL` (characterisation: the foreign URL really is fetched and the install goes `done`) | In `urlFor()`: `const u = source.relayPath ?? relayUrl(...)`; `if (!u.startsWith('/api/') && !u.startsWith('local:')) throw new Error('recipe source is not same-origin')`. Cover it in `src/catalog/recipes.ts` validation too. | Fixed — relayPath must be same-origin under `/api/` (or our own `/fixtures/` tree); foreign URLs never leave the app |
| SEC-SAVE-COUNT | low | `src/lib/saves.ts:236-300` | The entry count is unbounded: 3 000 zero-byte entries over 3 000 game ids → 3 000 files + 3 000 rows from one click (`pruneSaves` only caps per game). | `tests/security/saves-import.test.ts › SEC-SAVE-COUNT` | Cap entries per import (10 000) and per game (`KEEP_GENERATIONS × 4`) and report the rest as warnings. | Fixed — 10 000 entries per archive, 12 per game, both reported |
| SEC-SAVE-ORPHAN | low | `src/lib/saves.ts:253-260` | Entries for a game id that is not installed are imported anyway — hidden rows/files under a foreign id that a later install of that id will happily restore. | `tests/security/saves-import.test.ts › SEC-SAVE-ORPHAN` | `if (!(await db.games.get(entry.gameId))) { warnings.push('… not installed, skipped'); continue; }` | Fixed — an entry whose game id is not installed is skipped and reported |
| SEC-SAVE-NODIGEST | low | `src/lib/saves.ts:226-300` (format, doc block at the top) | RLS1 carries no per-entry checksum, unlike every download in the app. A truncated or tampered archive is imported silently and later restored into a running game. | `tests/security/saves-import.test.ts › SEC-SAVE-NODIGEST` | Format 2: `sha1` per entry (streamed while writing) + show it in /admin/saves. Keep reading format 1, with a warning line. | Fixed — RLS2 carries a SHA-256 per entry and import verifies it; RLS1 still imports, with a warning |
| SEC-SAVE-LABEL | low | `src/lib/saves.ts:264`, `src/admin/Saves.tsx` | The `label` from an imported archive is stored verbatim. Every render path I audited puts it into React text children, so it is escaped — but it is also a candidate export file name, where escaping does not apply. | `tests/security/saves-import.test.ts › SEC-SAVE-LABEL` | Sanitise on import (`replace(/[^\P{C}\s]/gu,'').slice(0,120)`) and never use a save label in a file name. | Fixed — control characters stripped, whitespace collapsed, clamped to 120 chars; labels are never used as file names |
| SEC-SW-DECODE | low | `src/sw.ts:150-166`, `:168-186` | `decodePath()` validates each raw segment, then `readOpfsFile()` splits the *joined decoded* path again — so `%2e%2e%2f` slips a `..` past the validator and into `getDirectoryHandle('..')`. Browsers reject that name, so nothing escapes (test shows 404 and no foreign bytes), but the validator is not what stops it. | `tests/security/service-worker.test.ts › SEC-SW-DECODE` | Reject any decoded segment still containing `/` (`if (decoded.includes('/')) return null`) and validate the final segment list in one place. | Fixed — commit `1617f61`: every decoded segment is rejected for `/`, `\\`, NUL, `..` or a drive name *before* any handle lookup, so nothing reaches `getDirectoryHandle` twice-decoded; `tests/security/service-worker.test.ts › SEC-SW-DECODE` now asserts the rejection |
| SEC-SW-ROOTS | low (accepted) | `src/sw.ts:48` | `SERVED_ROOTS = ['games','saves']` makes every save a plain same-origin URL (`/opfs/saves/<game>/<ts>.bin`), readable by anything that can run on this origin — including a hostile HTML file if SEC-R-CT/SEC-SRV-HEADERS are not fixed. `jsdos/` (the runtime's own bundle cache) is correctly *not* served. | `tests/security/service-worker.test.ts › SEC-SW-ROOTS` | Keep it (the child's "Keep going" needs it); fix SEC-R-CT + CSP instead. | Accepted — the child's "Keep going" needs it; SEC-R-CT + the relay's sandbox CSP close the path it depended on |
| SEC-HOST-QUERY | low | `public/scummvm-host.js:54-55`, `:68` | The host page validates `gameDir`, `target` and `engine`, but `home` and `extraArgs` come straight from the URL fragment into `savepath=` in the generated ini and into the engine command line. Impact is confined to that iframe's own IDBFS (the page bails when not framed, and messages need origin+source), but it is the one place where fragment text reaches a command line. | `tests/security/hygiene.test.ts › SEC-HOST-QUERY` | Validate `home` against `^/[A-Za-z0-9._/-]{0,64}$` and `extraArgs` against a fixed allow-list of flag names (or drop both from the fragment contract). | Fixed — commit `0c9fbb9`: `home` is checked against `^/[A-Za-z0-9._/-]{0,64}$` plus a no-dot-segment rule, and every `extraArgs` token must be on `EXTRA_ARGS_ALLOW_LIST` (a rejected flag is dropped and logged); the page also lost its inline handlers, so the CSP needs no `script-src-attr` exception any more — `tests/security/hygiene.test.ts › SEC-HOST-QUERY` (two tests) |
| SEC-GIT-IGNORE | low | `.gitignore` | `dev-dist/` (vite-plugin-pwa dev worker output) and the spike profile dirs are not ignored; SEC-GIT-PROFILE above. | `tests/security/hygiene.test.ts › SEC-GIT-IGNORE` (`it.fails`) | Add `dev-dist/` and `/spikes/**/.p*/`. | Fixed by the git-hygiene pass |
| (carried) | low | `docs/adr/0006-relay-and-serving.md:82`, ADR 0003 follow-up 4 | No politeness/rate limit toward Archive.org (≥1.1 s between upstream requests is still not implemented) and `.part` files have no TTL, so abandoned installs hold disk until the parent retries. Both already recorded in ADR 0006 "Risks to test next"; unchanged by this review. | — | Implement a token bucket in `createRelayHandler` + a GC pass over `*.part*` in /admin/storage. | Unchanged — IA politeness and `.part` GC stay with the /admin/storage work |

## Checked and fine (with the evidence)

* **Not an open proxy — 19 hostile `/api/` shapes refused, allow-list never left.** Encoded,
  double-encoded and quadruple-dot traversal, `..` inside the identifier, backslashes, NUL,
  absolute paths, `//`, host-shaped identifiers, manifest misses, non-zip and `..` on the
  ScummVM route, empty segment before the namespace, `..` back into the namespace: every one is
  a 4xx, and the recorded upstream URL list never leaves `archive.org/metadata|download` or
  `downloads.scummvm.org/frs/demos/`. `tests/security/relay.test.ts` (34 tests); live:
  `/api/archive/download/PUTTMOON-DOS/..%2f..%2fetc%2fpasswd` → 404 `invalid path`,
  `/api/scummvm-demo/scumm/he/x.sh` → 404, `/API/…` → 404 (case matters, correctly),
  `/%2fapi%2f…` → handed to `next()` (404) — routing on the raw path is what makes that work.
* **Manifest check works.** `/api/archive/download/PUTTMOON-DOS/NOPE.zip` → `404 file not in
  item manifest` (live + unit); nested names come back escaped (`relayUrl('PUTTMOON-DOS',
  'sub dir/NESTED.zip')` → `/sub%20dir/NESTED.zip`, test asserted).
* **Redirects** are followed by hand, max 5 hops, only inside archive.org: a foreign `Location`
  is a 502 and no request to that host is ever made; a 6-hop chain stops with 502
  (`tests/security/relay.test.ts`).
* **Header discipline.** Only `Range`/`If-Range` go upstream (`cookie`, `authorization`,
  `x-eve` dropped — test asserted on the recorded init); `set-cookie` and `transfer-encoding`
  from upstream never reach the client; every relay answer carries `cache-control: no-store`
  and `cross-origin-resource-policy: same-origin`.
* **Static server path handling** (`safeJoin`, `server/serve.mjs:85-90`): 11 traversal shapes
  (live + test) all end as either the SPA `index.html` or a 404; none returns a file above
  `--dir`. Only SEC-SRV-SYMLINK (above) escapes, and only with a symlink placed inside.
* **MIME table** maps `.wasm → application/wasm`, `.webmanifest → application/manifest+json`,
  `.jsdos → application/octet-stream`; unknown types fall back to `application/octet-stream`,
  so nothing uploaded to us is reinterpreted as script. No directory listing.
* **Parental gate crypto.** 16-byte random salt per `setPassword`, hash never stored as text
  (`tests/security/parent-gate.test.ts › stores a fresh random salt …` also asserts the whole
  `settings` table contains no password text), `constantTimeEqual` compares equal-length digests
  without an early exit (`src/lib/auth.ts:69-79`), and `iterations` travels with the hash so
  raising it later is not a breaking change.
* **Gate enforcement.** Deep-linking `/admin/library` while locked, and with a stale
  `unlockedUntil`, both redirect to `/admin/login` and never render admin content
  (`tests/security/parent-gate.test.ts`). Back/forward into `/admin/*` re-mounts
  `AdminLayout`, so the same guard applies; entering the child shelf calls `lock()`
  (`src/child/Shelf.tsx:157-159`), so "child presses home" closes admin. The only gap found is
  the 30 s window on an already-open screen (SEC-GATE-30S).
* **Save import bounds (RLS1).** 11 hostile entries in one archive — `../../..` game ids, `a/b`,
  empty, `C:windows`, unknown `kind`, size/offset past the payload, negative size, lying
  thumbnail offsets — each becomes a warning, exactly one row is written, and every written
  path starts with `saves/` with no `..` in it; the memory tree afterwards holds exactly one
  directory. Truncated/oversized manifest lengths and non-JSON manifests throw before any
  write. The format being uncompressed means there is no decompression-bomb amplification at
  all, which was a good call. (`tests/security/saves-import.test.ts`.)
* **Install pipeline zip slip.** `../`, `a/../../`, `..\` and `C:/` source names fail the
  install (`error` + `broken`) and leave *zero* files anywhere in OPFS; an "absolute"
  `/etc/passwd` is made relative and lands inside `games/<id>/src/etc/passwd`, which is where
  ARCHITECTURE.md says it belongs. Both builders reject the same shapes their zip parsers can
  be handed (`normalizeEntryPath`, `parseJsdosBuild` drive/path validation), and
  `cancelInstall('..')` throws instead of recursive-deleting the root. Quota: with
  `estimate()` reporting no room, the pipeline never sends a request and the parent reads
  "Not enough space on this computer for … (needs 4 KB)".
  (`tests/security/installer-pipeline.test.ts`.)
* **Resumability/verification.** A listed sha1 mismatch destroys `.part` *and* the sidecar, so
  the next attempt really restarts (test asserted on all three paths).
* **ScummVM postMessage bridge.** Host: `if (event.origin !== window.location.origin ||
  event.source !== window.parent) return;` (`public/scummvm-host.js:672`); parent: `event.source
  === this.iframe.contentWindow && event.origin === window.location.origin`
  (`src/runtime/scummvm.ts:275`). Both `postMessage` calls pass an explicit
  `window.location.origin`, never `*`, in our own code; the only `'*'` targets are inside
  `public/vendor/scummvm/scummvm.js` (vendored Emscripten `setImmediate`/main-loop pings, same
  window). `public/scummvm-host.html` loads no cross-origin URL at all — offline promise holds.
  A cross-origin frame cannot drive the host: `event.source` must be the parent window object.
* **Service worker `/opfs/`.** 13 escape attempts (`%2e%2e`, raw `..`, `%2f`, `C:`, NUL, empty)
  all end in 400/404 with no foreign bytes served; the two allowed roots are exactly
  `games` and `saves`; the `jsdos/` bundle cache is not servable; single `Range` → 206 with the
  right `Content-Range`, absurd range → 416, and non-GET/cross-origin requests are ignored
  entirely (`url.origin !== self.location.origin` check at `src/sw.ts:80-84`).
  (`tests/security/service-worker.test.ts` runs the real `src/sw.ts` with workbox mocked.)
* **Precache scope**: `globPatterns` only match the built `dist/` (app shell + self-hosted
  `vendor/**`), max 50 MB/entry; no game bytes, no OPFS content is ever precached.
* **Git hygiene**: the only tracked media-shaped file in the repo is our own
  `fixtures/dos-counter/COUNTER.COM` (584 bytes, source alongside it, allowed by the project
  rules); no `.iso/.bin/.cue/.img/.vhd/.jsdos/.sav` tracked, no `.env`/keys, no tracked file
  over 5 MB. `vendor/`, `public/vendor/`, `media/`, `profiles/`, `saves/`, `.env*` are ignored
  (SEC-GIT-PROFILE/IGNORE above are the holes).
* **`/api/` is unreachable as a proxy through the static path**: `pathname.startsWith('/api/')`
  is decided before any disk access, and `POST`/`PUT` under `/api/` are 404s.

## CSP and header set to propose (SEC-SRV-HEADERS / SEC-R-CT)

The app must keep working with: wasm (DOSBox-X, ScummVM, wlibzip), a js-dos **blob worker**,
blob: stylesheets and blob: cover images, an `/opfs/` route answered by the service worker, a
same-origin iframe for the ScummVM host, cross-origin *metadata* fetches to archive.org (which
do send CORS headers) and byte fetches that must stay same-origin (the relay). Measured in the
shipped vendor bundle: `new Worker(<blob url>)`, `URL.createObjectURL(new Blob([…],
{type:'text/javascript'}))`, `URL.createObjectURL(new Blob([…],{type:'text/css'}))`
(`public/vendor/js-dos/js-dos.js`); `wasm-unsafe-eval` is Baseline since 2022 (Chrome 97+/
Edge 97+/Firefox 102+ — caniuse), so no `unsafe-eval` is needed.

```
Content-Security-Policy:
  default-src 'self';
  script-src 'self' 'wasm-unsafe-eval' blob:;
  worker-src 'self' blob:;
  style-src 'self' 'unsafe-inline' blob:;      /* 'unsafe-inline': <style> blocks in index.html + scummvm-host.html */
  img-src 'self' blob: data:;                  /* covers are OPFS blobs, the canvas is not CSP-governed */
  media-src 'self' blob:;
  font-src 'self';
  connect-src 'self' blob: data: https://archive.org;   /* metadata + advancedsearch only; bytes go via /api/ */
  frame-src 'self';                                    /* /scummvm-host.html */
  frame-ancestors 'self';                              /* nobody frames the app; the host frames itself */
  manifest-src 'self';
  object-src 'none';
  base-uri 'none';
  form-action 'none';
  report-to 'csp';
X-Content-Type-Options: nosniff
Referrer-Policy: same-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=(), display-capture=(self)
Cross-Origin-Opener-Policy: same-origin            (already sent)
Cross-Origin-Embedder-Policy: require-corp         (already sent)
Cross-Origin-Resource-Policy: same-origin          (already sent)
```

Notes for the implementer:

1. Send it from `securityHeaders()` in `server/serve.mjs` (one place, already used on 200 and
   404 paths) **and** add the same object to `vite.config.ts`'s `server`/`preview` headers so
   `pnpm dev`, `pnpm preview` and `pnpm serve` stay identical — the reason the relay is one
   handler in three hosts (ADR 0006).
2. Do **not** add `upgrade-insecure-requests`: the box is served over plain `http://<box>:8080`
   on the LAN and that directive would break `/api/`.
3. Verify with the two real runtimes after landing it: `pnpm e2e` (`e2e/play-dos.spec.ts`,
   `e2e/play-scummvm.spec.ts`) plus a manual "does the child still get sound" — a CSP that
   silently blocks the js-dos worker looks exactly like a broken game to a 7-year-old.
4. If `frame-ancestors 'self'` ever fights an installed-PWA quirk, `frame-ancestors 'none'`
   still allows the app's own iframe (it is the same document's child) — re-measure, don't guess.

## Suggested fix order

1. SEC-SRV-CRASH (3 lines, remote process kill).
2. SEC-SRV-BIND + SEC-SRV-HEADERS/CSP + SEC-R-CT together: they are the same
   "what does the box answer with" decision, and the CSP is the only thing standing between a
   hostile archive.org item and the app's own IndexedDB.
3. SEC-INST-HASH + SEC-SAVE-MEM: the two "trust the bytes we did not make" holes.
4. SEC-GIT-PROFILE / SEC-GIT-IGNORE before anyone runs `git add -A`.
5. SEC-SRV-SYMLINK, SEC-GATE-ITER, then the lows in whatever order amuses you; the two
   ADR-carried items (IA politeness, `.part` GC) belong with /admin/storage work.

## Evidence (verbatim)

```
$ node server/serve.mjs --port 9547 --dir /tmp/secroot &        # docroot: index.html, assets/, link -> /etc
serving /tmp/secroot on http://localhost:9547
$ ss -ltnp | grep 9547
LISTEN 0 511 0.0.0.0:9547 0.0.0.0:* users:(("node-MainThread",pid=2158031,fd=21))
$ for u in /%zz /%2e /assets/%e0%a4%.js /%ff%fe; do curl --path-as-is -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:9547$u"; done
/%zz                   -> 000        (000 = the connection died with the process)
$ kill -0 2158031 || echo PROCESS GONE
PROCESS GONE
$ tail -8 /tmp/crash.9547.log
server/serve.mjs:86
  const decoded = decodeURIComponent(pathname);
URIError: URI malformed
    at safeJoin (…/server/serve.mjs:86:19)
    at Server.<anonymous> (…/server/serve.mjs:101:20)
    at parserOnIncoming (node:_http_server:1464:12)
Node.js v26.13.1
```

```
$ node server/serve.mjs --port 9531 --dir /tmp/secroot &
/api/archive/download/../PUTTMOON.zip                          -> 502 {"error":"metadata unavailable"}
/api/archive/download/..%2f..%2fetc/passwd                     -> 404 {"error":"invalid path"}
/api/archive/download/PUTTMOON-DOS/..%2f..%2fetc%2fpasswd      -> 404 {"error":"invalid path"}
/api/archive/download/PUTTMOON-DOS/%2e%2e/%2e%2e/etc/passwd    -> 404 {"error":"invalid path"}
/api/archive/download/PUTTMOON-DOS/PUTTMOON.zip                -> 200 (zip bytes)
/api/archive/download/PUTTMOON-DOS/NOPE.zip                    -> 404 {"error":"file not in item manifest"}
/api/archive/download/bad*id/x.zip                             -> 404 {"error":"invalid identifier"}
/api/other                                                     -> 404 {"error":"not found"}
/api/scummvm-demo/scumm/he/../x.zip                            -> 404 {"error":"invalid demo path"}
/api/scummvm-demo/%65%76%69%6c.com/x.zip                       -> 404 {"error":"invalid demo path"}
/%2fapi%2farchive%2fdownload%2fPUTTMOON-DOS%2fPUTTMOON.zip     -> 404 not found
/API/archive/download/PUTTMOON-DOS/PUTTMOON.zip                -> 404
POST /api/archive/download/…                                    -> 404
curl -H 'Range: bytes=0-1(×2000)' …                             -> 500 <center>nginx</center> (from IA, passed through)
curl -H 'Host: evil.example' /api/…                             -> 404 (Host is never used upstream)
$ git check-ignore -v spikes/win9x/.p-jsdos/Default/Cookies     -> (no match; `du -sh` = 302 M, File System = 301 M)
$ git ls-files | grep -iE '\.(iso|bin|cue|img|jsdos|sav|…)$'    -> fixtures/dos-counter/COUNTER.COM (584 B, ours)
```

```
$ pnpm exec vitest run --config /tmp/vitest.security.config.ts
 ✓ tests/security/relay.test.ts (34 tests)            ← open-proxy battery
 ✓ tests/security/serve.test.ts (17 tests)            ← traversal, symlink, headers, bind, crash
 ✓ tests/security/installer-pipeline.test.ts (12 tests)
 ✓ tests/security/hygiene.test.ts (10 tests)
 ✓ tests/security/parent-gate.test.ts (8 tests)
 ✓ tests/security/saves-import.test.ts (7 tests)
 ✓ tests/security/service-worker.test.ts (7 tests)
 Test Files  7 passed (7)
      Tests  89 passed | 6 expected fail (95)
```

The six `it.fails` are SEC-SRV-HEADERS, SEC-GATE-ITER, SEC-SAVE-MEM, SEC-INST-HASH,
SEC-GIT-PROFILE and SEC-GIT-IGNORE: each one turns green when its finding is fixed, which is
the regression test this review asks for. SEC-SRV-CRASH is asserted as a *passing* test
(it asserts the process dies); when it is fixed, invert that assertion.

## Status after the milestone-7 fix pass (2026-12-07)

All six `it.fails` are green and the crash-asserting test is inverted, so the suite is now
`pnpm vitest run` → **9 security files, every test passing, none expected to fail**. The
Status column above is the summary; what the fix pass changed in practice:

* **Server** — loopback by default (`--host 0.0.0.0` / `RL_HOST` to opt in, with a printed
  warning naming the unauthenticated relay), 400 for a bad percent-encoding, a wrapped
  listener + `clientError`, realpath confinement, and the full header set including the
  CSP. `server/README.md` is the run book; `docs/adr/0011-serving-hardening.md` is the
  decision and the measurements (including the live Archive.org redirect hosts).
* **CSP** — measured, not copied from §CSP above. Two differences from the proposal: the
  app needs `'unsafe-eval'` (js-dos 8.5.4's own loader `eval.call(window, glueSource)` —
  the game does not boot without it) and it needs `connect-src … blob: data:` plus
  `style-src 'unsafe-inline'`. The ScummVM host page *used* to need `script-src-attr
  'unsafe-inline'` for one inline `oncontextmenu`; that follow-up is done — the handler
  lives in `public/scummvm-host.js` now, so `cspFor()` answers one policy for every path
  including `/scummvm-host.html` (commit `0c9fbb9`).
  With that policy, `e2e/play-dos.spec.ts` passes against `node server/serve.mjs` and a
  scripted install-and-play of both runtimes logs **zero** CSP violations.
* **Relay** — `Content-Type: application/octet-stream` + `Content-Disposition: attachment`
  (+ `nosniff`, `Content-Security-Policy: sandbox`) for everything it proxies, except a
  real image thumbnail; explicit upstream host allow-list with `web.archive.org` out;
  https-only redirects; one simple range or 416 from us; per-client stream cap and a 60 s
  idle timer; upstream error pages replaced by our own JSON.
* **Saves** — 256 MB / 8 MB manifest / 10 000 entry / 12-per-game ceilings, entries for
  uninstalled game ids skipped and reported, `RLS2` with a SHA-256 per entry (RLS1 still
  imports, with a warning line), labels stripped of control characters and clamped.
* **Install** — a downloaded source with no published checksum is refused before the first
  request; `verifyFiles` re-hashes the committed file (same-length substitution caught);
  a file with no published digest is recorded with the hash we computed and flagged
  `unverified` in the row and in the log; `relayPath` must be same-origin under `/api/`
  (our bundled `/fixtures/` tree is the one documented exception);
  `recipeFromArchiveItem` needs md5 or sha1 on the game file, because IA publishes md5 for
  every file — re-verified live against `PUTTMOON-DOS`, `BLACKHOL_ZIP`, `emularity_win31`.
* **Gate** — 600 000 iterations with a silent upgrade on the next correct password, and the
  admin guard re-checked on route change, every interaction and every visibility change.

`SEC-SW-DECODE` and `SEC-HOST-QUERY`, the two rows this pass left open on purpose, are
fixed and asserted since (`1617f61`, `0c9fbb9` — see the Status column). **SEC-SRV-RANGE**,
**SEC-GATE-LEN** and the two ADR-carried politeness/GC items are unchanged. **SEC-GATE-TOKEN** and
**SEC-SW-ROOTS** stay accepted: the gate protects a 7-year-old, not an attacker with devtools
(everything it hides is readable from the same browser), and the child's "Keep going" needs
`/opfs/saves/**` — the reason it was risky was a hostile file becoming a document on our
origin, which the relay's octet-stream + `sandbox` + the CSP now prevent.

`pnpm typecheck` was red on exactly one line at the time of this review —
`vite.config.ts(67,9): 'outDir' does not exist in type 'DevOptions'`, another worker's
in-flight edit outside this review's file list. It is green again as of the 2026-12-07
truth-up above.
