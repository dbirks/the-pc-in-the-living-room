# js-dos persistence spike (runbook milestone 1)

Standalone, throwaway, outside the app. Proves that **js-dos 8.5.4** runs a real DOS program
offline from local files, that the program writes `SAVE.DAT`, and that the write survives
closing the whole browser and reopening the same profile with the network gone.
Decision + measured API: [`docs/adr/0001-runtime-jsdos.md`](../../docs/adr/0001-runtime-jsdos.md).

Nothing here is imported by `src/` — the app scaffold (built in parallel) must not depend on
this directory except by copying the conclusions.

## Layout

| file | role |
| --- | --- |
| `package.json` | pins `js-dos@8.5.4` + `playwright@1.65.2` (browser build 1255 already installed) |
| `make-bundle.mjs` | dependency-free ZIP writer → `bundles/counter.jsdos` (`--exe`, `--out`, `--seed <n>`) |
| `server.mjs` | 100-line static server; maps `/vendor/js-dos/**` into `node_modules/js-dos/dist`, `Cache-Control: … immutable` for runtime assets, logs every hit to `access.log` |
| `index.html`, `spike.js` | player page: `Dos(el, {url, pathPrefix, …})`, exposes `window.__spike` (probe, pressSpace, save, fsTree, readSaveDat, cached, timings) |
| `sw.js` | cache-first service worker (precache + store) that makes the offline restart possible |
| `persist.spec.mjs` | **the test**: two browser sessions, same profile, second one fully offline; 19 assertions, non-zero exit on failure |
| `dosboxx-check.mjs` | optional: same fixture on `backend: "dosboxX"` |
| `debug-probe.mjs` | reopen the kept profile and poll the on-screen number (`--offline`, `--space`, `--keep-profile` run first) |
| `shots/`, `bundles/`, `.profiles/`, `access.log` | generated, gitignored |

## Run

```sh
cd spikes/jsdos
pnpm install
node make-bundle.mjs          # needs fixtures/dos-counter/COUNTER.COM (fixtures/dos-counter/build.sh)
node persist.spec.mjs         # -> "PASS 19/19 assertions"
node dosboxx-check.mjs        # optional, -> "PASS (dosboxX)"
```

`persist.spec.mjs` picks a random port in 9000–9999, starts the server itself, deletes
`.profiles/p1` first (unless `--keep-profile`), writes full-viewport screenshots to `shots/`,
kills the server before the second session and aborts every request in it, then compares the
pixel probe of run 1 and run 2.

## What the test asserts

1. fresh profile → screen shows `00000` (read from emulated pixels, not from the DOM);
2. one trusted `Space` key event and two injected `sendKeyEvent(32,…)` move it to `00003` and
   change the background colour;
3. `C:\SAVE.DAT` is `[3,0]` inside the guest (`ci.fsReadFile`), `props.save()` returns `true`
   and the persisted changes ZIP (116 bytes) sits in OPFS at `jsdos/saves/<key>`;
4. the browser is closed and the server killed; the same profile reopens with **every** request
   aborted: the page boots, the guest redraws `00003`, `SAVE.DAT` is back, and the probe
   (background RGB + 15 glyph bits per digit + hint bar) matches run 1 exactly.
