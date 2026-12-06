# ADR 0003 — Acquisition: can a browser fetch Archive.org downloads directly?

- Status: proposed (research complete; implementation of the recommended path pending)
- Date: 2026-12-06
- Evidence: `research/archive-leads.json` (machine-readable manifests, per-file HTTP probe records, browser CORS probe),
  produced by `node research/archive-probe.mjs` — flags: `--browser` (real Chromium CORS check), `--discover`
  (candidate table only), `--peek <id>/<file>` (remote ZIP central directory), `--cat <id>/<zip>:<entry>` (read one small
  text entry via two ranged GETs), `--refresh`, `--probe-only`. Responses are cached outside the repo, so a warm re-run
  costs 0 requests.
- Supersedes the open question in `docs/retro-learning/01-background-evidence.md:22` and gap #2 in
  `docs/retro-learning/06-research-gaps.md`.

## Decision (short)

**No — a browser cannot read Archive.org file bytes cross-origin.** Discovery can be fully client-side
(`metadata`/`advancedsearch` send `Access-Control-Allow-Origin: *`), but every `/download/` response — the 302 from
`archive.org` and the 206 from the `dn*.ca.archive.org` / `ia*.us.archive.org` node — omits
`Access-Control-Allow-Origin`, so `fetch()` throws and `mode: 'no-cors'` yields an opaque, unreadable body.

Therefore:

1. **Ship local import as the always-available acquisition path** (`showOpenFilePicker` / folder import, hashed against
   the item manifest). This is the only path that works on static hosting and the only one we can certify.
2. **Add one narrow same-origin relay for dev and for the parent's self-hosted preview build**:
   `GET /api/archive/download/<identifier>/<filename>` implemented as Vite dev **and** preview middleware, restricted to
   Archive-owned hosts and to filenames present in the item manifest. It is a coded allow-list, not a URL parameter —
   **no open proxy**, per `docs/retro-learning/03-architecture-implementation.md:41`.
3. **Never build on direct cross-origin `/download/` fetches.** Range/ETag behaviour would be perfect for streaming
   (see measurements) if the CORS header existed; it does not, and we must not assume IA will add it.

## Measurements (2026-12-06, UA `retro-learning-research/0.1`, `Origin: http://localhost:4173`)

| Endpoint | Result | Meaning for us |
| --- | --- | --- |
| `GET https://archive.org/metadata/<id>` | `200`, `ACAO: *`, `application/json` | readable from the PWA: item discovery, manifests, md5/sha1 verification all work client-side |
| `GET https://archive.org/advancedsearch.php?...&output=json` | `200`, `ACAO: *`, `Access-Control-Allow-Methods: GET, POST, OPTIONS` | search UI in the admin panel needs no backend |
| `GET https://archive.org/details/<id>` (HTML) | `200`, no ACAO | scrape-safe only server-side; we don't need it |
| `HEAD https://archive.org/download/<id>/<file>` | `302 Found`, `Location: https://dn721801.ca.archive.org/0/items/...`, `Accept-Ranges: bytes`, **no ACAO** | host in the redirect varies per request (load balancing); never pin it |
| `HEAD` final node | `200 OK`, `Content-Type: application/zip`, `Content-Length: 140708650`, `ETag: "60d605a4-8630b2a"`, `Accept-Ranges: bytes`, `Last-Modified` | byte-exact size + strong validator available before downloading |
| `GET` final node, `Range: bytes=0-1023` | `206 Partial Content`, `Content-Range: bytes 0-1023/140708650`, same ETag, **no ACAO**, **no `Access-Control-Expose-Headers`** | random access works at HTTP level, is invisible to a cross-origin script |
| `GET` `If-Range: <stale etag>` + Range | `200 OK`, `Content-Length: 140708650` (whole file) | conditional resume semantics behave correctly |
| `GET https://archive.org/metadata/the-ultimate-human-body-2.0` | `200`, body `{}` (no `files`) | the search index can still list a withdrawn item; treat an empty manifest as "unusable" rather than "no files" |
| `GET` `If-Range: <matching etag>` + Range | `206`, `Content-Range: bytes 65536-66559/140708650` | **all 9 recommended files probed `resumable: true`** |
| `HEAD/GET https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip` | `200` / `206`, `Accept-Ranges: bytes`, `ETag`, `Content-Length: 1258407`, **no ACAO** | official demo is also blocked cross-origin; relay or import it too |
| Chromium `fetch` `https://archive.org/metadata/SOLARSYS_WIN` from `http://localhost:<port>` | `type: cors`, `200`, first readable chunk 14 253 bytes | confirms the API probe |
| Chromium `fetch` `https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip` | `TypeError: Failed to fetch` (default **and** with `Range` header) | the blocker, seen from a real page origin |
| Chromium `fetch(..., { mode: 'no-cors' })` on `/download/` | `type: opaque`, `status: 0`, body unreadable | opaque responses cannot be hashed, sliced or written to OPFS — service workers cannot bypass this |

Reproduce:

```bash
node research/archive-probe.mjs --browser          # full run incl. Chromium check (cached, cheap)
curl -sIL -A 'retro-learning-research/0.1' -H 'Origin: http://localhost:4173' \
  https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip | tr -d '\r' | egrep -i '^(HTTP|location|access-control|accept-ranges|content-length|etag)'
curl -s -o /dev/null -D - -A 'retro-learning-research/0.1' -H 'Origin: http://localhost:4173' \
  -H 'Range: bytes=0-1023' -L https://archive.org/download/SOLARSYS_WIN/SOLARSYS.zip | tr -d '\r' | egrep -i '^(HTTP|access-control|content-(length|range)|etag)'
```

Corroboration: Archive's own in-browser player works because Emularity fetches from IA's own origin — the CSP on
`/download/` responses whitelists `https://emularity-engine.ux-b.archive.org/` etc. Nobody gets a CORS exception for
`/download/`.

## P0 recommendations (details, alternates and hashes in `research/archive-leads.json`)

| gameId | best item | file(s) | size | notes |
| --- | --- | --- | --- | --- |
| busytown-1993 | `msdos_Richard_Scarrys_Busytown_1993` | `Richard_Scarrys_Busytown_1993.zip` | 371 MB (ZIP holds `Busytown/CD/BUSYTOWN.BIN` 440.9 MB + `.CUE` + `dosbox.conf` + `IAFIX.BAT`) | `emulator=dosbox`, `emulator_start=Busytown/IAFIX.BAT`. Lighter alt `BusytownDOS/Busytown.zip` 82 MB = install tree with CD audio as 13 MP3s. |
| putt-putt-moon | `PUTTMOON-DOS` | `PUTTMOON.zip` | 11.6 MB | ZIP holds a loose ScummVM *He* dir (`PUTTMOON.EXE/.HE0/.HE1 5.4 MB/.TLK 11.3 MB/.DRV/.BRS`) + `PUTTMOON.BAT`; `emulator_start=PUTTMOON.BAT`. Use the official 1.26 MB ScummVM demo as the CI fixture. |
| msb-solar-system | `SOLARSYS_WIN` | `SOLARSYS.zip` | 140.7 MB | 195 entries = original CD data (`MSBSOLAR/`, `KIDSCAT/`, `SETUP.EXE`), **not** a bootable HD; `emulator_start="d:\runapp SETUP.exe"`; uploader states the in-browser emulator fails. |
| msb-human-body | `HUMANBODY_WIN` | `HUMANBODY.zip` | 197.8 MB | 1971 entries incl. Win 3.1 `DRIVERS/` (S3 801/924/928, SVGA); same `d:\runapp SETUP.exe`; uploader documents the in-browser video-settings pitfall. |
| msb-ocean | `magic-school-bus-ocean` | `MSEO101__01.zip` | 321.4 MB | ZIP holds a **mixed-mode 8-track dump** (Track 1 = 310.4 MB data, Tracks 2–8 = 7.6–22.4 MB audio) + `.CUE` — importer must rewrite the CUE (spaces/parens in names). No EN browser packaging exists; `bus-magique-ocean` (`SALTY_FR.BIN/CUE`, 420.7 MB) is French and not interchangeable. Alts: `TheMagicSchoolBusExploresTheOcean` ISO 270 MB, `mseo-101-01` BIN/CUE 425 MB. |
| math-blaster-4-6 | `math-blaster-ages-4-6` | `Math Blaster - Ages 4-6 (USA).bin` + `.cue` | 303 MB | Redump-backed v1.0C (1997), "CD-ROM for Windows & Macintosh". Verified naming: *Ages 4-6* is the 1997 Davidson retitle of *Math Blaster Jr.* (1996) — both are listed as candidates (`math-blaster-jr`, `dson_Math_Blaster_Jr._Win31Mac_1996_Eng`). |
| math-blaster-6-9 | `Math_Blaster_Age6-9_-_Windows95_Eng` | `MB69.bin` + `.cue` | 178 MB | Confidence **low**: this edition is Windows **95**, so it needs a Win95 guest, unlike every other P0 title. 1997 v1.0C (`math-blaster-ages-6-9-v1.0c-1997-davidson-cd`, 506 MB 7z) and the 2000 edition (272 MB) are alternates. |
| dk-human-body | `DKMMTUHB` | `DKMMTUHB.ISO` | 283 MB | *The Ultimate Human Body* v1.0 (1994, Win 3.1). Also listed: v2.0 1996 (`DKMMBODY` 498 MB, `ultimate-human-body-2.0` 495 MB, `dkmmbody_202403` BIN/CUE 599 MB) and *My Amazing Human Body* 1997 (`DKMMMAHB` 624 MB, `Dorling_Kindersley_My_Amazing_Human_Body_Win31_1997_Eng` 624 MB). |
| win31-base | `emularity_win31` ("Emularity Windows 3.1 Package", 1994) | `win31_nonshell.zip` | **2.8 MB** (83 entries, 5.49 MB uncompressed) | **IA's own in-browser Win 3.1 base.** `SOLARSYS_WIN`, `HUMANBODY_WIN` and `MSBEARTH_WIN` all carry `dosbox_drive_d = emularity_win31/win31_nonshell.zip`, i.e. a cross-item mount. Central directory proves a minimal `WINDOWS/` tree, `iniback/`, `archive.bmp` and **`runapp.bat` (127 bytes)** — the batch file that `emulator_start "d:\runapp SETUP.exe"` invokes. Sisters: `win31.zip`, `win31_800x600.zip`, `win31-bloat.zip` (9 MB). |
| win31-base, install path | `windows-3.11-in-dosbox` | `Windows 3.11.iso`, `hdd-250mb.zip`, `hdd-1gb.zip`, `SB16W3X.ZIP` | 11.9 MB + 252 MB / 1056 MB raw `.img` + 3 MB | For real installs / DOSBox-X: uploader says "files that are needed to install Windows 3.11 inside of DOSBox, onto a mounted HDD image, with video and sound drivers installed and properly configured". Other fallbacks: `win31vhd` (preinstalled VHD 21 MB/16.8 MB), `windows-3.1_202411` (qcow2), `dos_20240909` (DOS 7.1 + Win 3.1 `dos.img`), `microsoft-win-3.1-boot-discs`, `windows-3.1_202610` (12.9 MB ZIP). |

Items that already carry a browser boot config (searchable with `q=emulator:(dosbox) AND ...`, full list in the JSON
under `browserEmulationReady`): `SOLARSYS_WIN`, `HUMANBODY_WIN`, `MSBEARTH_WIN` (P1), `msbmltdn` (MSB demo),
`msdos_Richard_Scarrys_Busytown_1993`, `msdos_Richard_Scarrys_How_Things_Work_in_Busytown_1994`, `BusytownDOS`,
`busytown_dos`, `PUTTMOON-DOS`, `PUTTPUTT-DOS`, `putt-putt-goes-to-the-moon-ibm-demo`, `mathblasterepisode1` (4.5 MB
DOS Image Runner). These are the cheapest way to learn a working guest config: reuse their `emulator_start` (plus `dosbox_drive_*`) as an
`installHint`, then replace their `.BAT`/`dosbox.conf` with ours. The `_WIN` trio resolves to
`emularity_win31/win31_nonshell.zip` + `runapp.bat`, so our Win 3.1 base download is 2.8 MB rather than 250 MB.

## Design of the narrow relay

Contract (`docs/retro-learning/03-architecture-implementation.md:41` in force — this is the same shape, run locally):

- Route: `GET /api/archive/download/<identifier>/<filename>`, plus `GET /api/archive/manifest/<identifier>` (thin
  metadata cache). Nothing accepts a URL; identifier + filename only.
- Validation, in order: identifier matches `^[A-Za-z0-9._-]{3,100}$`; no `..`, backslashes, control bytes; manifest
  fetched from `https://archive.org/metadata/<id>` (cached 1 h) and the filename must appear with
  `format: 'ZIP|ISO Image|Cue Sheet|7zip|RAR|Unknown' original` provenance; reject `access-restricted` items.
- Upstream: `HEAD` `https://archive.org/download/...`, follow ≤ 3 redirects manually and require every hop host to match
  `^(archive\.org|www\.archive\.org|dn\d+\.ca\.archive\.org|ia\d+\.us\.archive\.org)$` — otherwise `403`.
  Forward only `Range` (single range), `If-Range`, `If-Range`'s validator from our own recorded ETag.
- Response: stream `upstream.body` (`pipe`, never buffer); set `Accept-Ranges: bytes`, `Content-Range`,
  `Content-Length`, `ETag` (upstream value), `Cache-Control: private, no-store`, and strip every
  `Set-Cookie`/`Authorization` hop header. Same-origin, so no CORS headers are needed or sent.
- Budgets: ≥ 1.1 s between upstream requests per process (measured politeness), 1 concurrent stream per client id,
  byte-per-hour cap, `429` + `Retry-After` on excess. Relay logs identifier+filename+bytes, never query strings with
  credentials.
- Vite wiring: one plugin exporting `configureServer(server)` **and** `configurePreviewServer(server)`, so `pnpm dev`
  and `pnpm preview --port 4173` behave identically and the PWA code path is the same in both.
- Out of scope here: the Cloudflare Worker variant (still wanted for the hosted demo, but Worker body-size/streaming
  limits against a 440 MB BIN must be measured before we claim it works).

## Consequences

- The library screen can list candidates, sizes and hashes with **zero** backend — the metadata API is CORS-open.
- Resume and integrity are solvable: strong ETag + working `If-Range` + `Content-Range`, and md5/sha1 from the manifest.
- Download size is a UX problem for a 7–8-year-old's tablet: 4 of 9 picks exceed 280 MB; two items (Busytown 82 MB,
  Putt-Putt 11.6 MB) are dramatically lighter alternatives to their 371 MB / 145 MB siblings — prefer bundles whose ZIP
  central directory proves loose game files.
- Public availability ≠ redistribution permission: only the parent triggers acquisition, media lands in
  `~/retro-media/<game-id>/` or OPFS, never in the repo (`docs/retro-learning/README.md:23`).
- Win 3.1 is a *system* dependency, not a file — but a small one: `SOLARSYS_WIN`/`HUMANBODY_WIN` carry game data plus
  the boot hint, and the referenced base image is the 2.8 MB `emularity_win31/win31_nonshell.zip`, whose `runapp.bat`
  documents the full start sequence (see below the table). A from-scratch install path
  (`windows-3.11-in-dosbox`) stays available for DOSBox-X.
- The `math-blaster-6-9` pick needs a Win95 guest; either accept a second base image or replace the title.

## Follow-ups

1. Peek `MSEO100__01.zip` (`magic-school-bus-ocean-alt`) and the `scholastics-...-ocean` 7z + `flac.zip` pair to decide
   which Ocean dump preserves audio best.
2. Unpack `windows-3.11-in-dosbox` `Windows 3.11.iso` in a sandboxed guest and record a deterministic install script +
   `dosbox.conf` template (SVGA + SB16 settings) for the Win 3.1 titles.
3. Test whether `ia` CLI (`uv tool install internetarchive`) + s3 keys beat the relay for bulk parent-side downloads
   (Archive's automation policy applies either way).
4. Measure `Retry-After`/429 behaviour under a 4-request burst before enabling parallel streams in the relay.
5. Compare `win31.zip` / `win31_800x600.zip` / `win31-bloat.zip` for the best default base image, and check whether
   the `emularity_win31` package carries a license/redistribution note before we bundle it in a preset.
6. Decide Busytown packaging: the 82 MB `BusytownDOS` bundle replaces CD audio with 13 MP3s, so verify the game still
   plays them before choosing it for low-bandwidth homes.

## Sources read

- Search/metadata endpoints used live: `https://archive.org/advancedsearch.php?q=...&output=json` and
  `https://archive.org/metadata/<identifier>` (all 9 titles; results in `research/archive-leads.json`)
- Official API docs: https://archive.org/developers/index-apis.html,
  https://archive.org/developers/md-read.html, https://archive.org/developers/metadata.html,
  https://archive.org/help/aboutsearch.htm
- Older mirrors consulted by the handoff: https://doc-tools.readthedocs.io/en/ia-test-gsod/item-search-apis.html,
  https://doc-tools.readthedocs.io/en/ia-test-gsod/md-read.html,
  https://github.com/internetarchive/internet-archive-skills
- https://datatracker.ietf.org/doc/html/rfc9110#section-14.2.2 and RFC 7233 §3.2 (`If-Range`) for conditional range semantics
- https://downloads.scummvm.org/frs/demos/scumm/he/puttmoon-dos-demo-us.zip (official demo probed for CORS)
- Emularity background: https://github.com/db48x/emularity,
  https://internetarchive.archiveteam.org/index.php/Emularity,
  https://blog.archive.org/2015-05-08/making-your-dos-programs-live-again-at-the-internet-archive/,
  uploader tutorial https://archive.org/details/howtodoupload, and a comparable Win 3.1 item
  https://archive.org/details/Gemstorm_1020 (`Dosbox_drive_c` / `Dosbox_drive_d` / `Emulator_start d:\runapp ...`).
- The `d:\runapp <exe>` convention was decoded by reading the 127-byte `runapp.bat` out of
  `emularity_win31/win31_nonshell.zip` with two ranged GETs (`node research/archive-probe.mjs --cat
  "emularity_win31/win31_nonshell.zip:runapp.bat"`):

  ```bat
  @echo off
  path=c:\;d:\windows\;d:\;e:\
  copy d:\iniback\*.* d:\windows\
  c:
  cd \
  d:\windows\win %1 %2 %3 %4 %5 %6 %7 %8 %9
  ```

  So the recipe is: mount the Win 3.1 zip as `D:`, restore the pristine `WIN.INI`/`SYSTEM.INI` from `d:\iniback`, then
  start Windows with the game's setup program as argument. Our own launcher can copy exactly this behaviour.
