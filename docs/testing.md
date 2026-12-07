# Testing

Four layers, cheapest first. Every one of them is a command, not a ritual: each
catches a class of bug the layer above it cannot see.

| Layer | Command | What it can catch | Needs |
| --- | --- | --- | --- |
| Types | `pnpm typecheck` | wrong shapes between modules | — |
| Lint | `pnpm lint` | unreachable code, ignored promises, style the house rules forbid | — |
| Unit + security | `pnpm test` | pure logic: recipes, builders, Dexie, the relay's and the parent gate's boundaries | — |
| Browser | `pnpm e2e` | the thing actually happens in Chromium: install, canvas, keyboard, save, restart, offline | built app + Chromium |

`pnpm typecheck` covers `src`, `tests`, `e2e` and the configs, so a spec that
does not compile fails the same gate as the app. The four fast layers in one
line, in the order that fails cheapest:

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

(`docs/retro-learning/04-tests-operations.md` calls this aggregate `check`; it is
not in `package.json` yet.)

## Vitest (`tests/`)

```bash
pnpm test                              # everything (22 files, 292 tests, ~10 s)
pnpm test tests/unit/installer.test.ts # one file
pnpm test installer                    # anything whose path matches
```

`tests/unit/` is behaviour of the modules: recipe parsing, the js-dos/ScummVM
bundle builders, Dexie schema and save generation, the archive relay's request
validation, the parent gate. `tests/security/` is the same code asked hostile
questions — path traversal through `/opfs/`, a relay pointed at a localhost,
a save import with a forged manifest, approving without a unlocked parent. Those
specs are the reason a change to `server/` or `src/sw.ts` needs a look at
`docs/security-review.md` too.

## Playwright (`e2e/`)

```bash
pnpm e2e                              # everything, including @network
pnpm e2e e2e/archive-flow.spec.ts     # one file
pnpm e2e --grep-invert @network       # the offline-safe subset (what CI should run per-push)
pnpm e2e --grep @network              # only the tests that use Archive.org
pnpm e2e --debug                      # inspector, one worker
pnpm exec playwright show-report      # the HTML report of the last run
```

The config (`playwright.config.ts`) starts its own server:
`pnpm build && pnpm preview --port 4173 --strictPort`, and reuses one that is
already listening. The archive relay is a Vite plugin mounted on dev *and*
preview (`configurePreviewServer`), so `pnpm preview` is a complete test target —
no separate dev server needed.

Specs and helpers:

| File | What it is |
| --- | --- |
| `e2e/helpers.ts` | one persistent-profile opener, parent-gate walk, OPFS/IndexedDB readers, pixel diff |
| `e2e/smoke.spec.ts` | routes render |
| `e2e/play-dos.spec.ts` | DOS runtime with a local fixture bundle: canvas, keys, Home saves |
| `e2e/play-scummvm.spec.ts` | ScummVM runtime with Putt Putt (needs `scripts/fetch-scummvm.mjs` media) |
| `e2e/archive-flow.spec.ts` | **the headline**: search → install → approve → play → Home → close → Continue offline |
| `e2e/pwa.spec.ts` | installable, cold-boots offline after a browser restart, update never interrupts play (see “PWA” below) |

### `@network` is a tag, not a directory

Anything that reaches Archive.org carries `@network` in its title, so it can be
selected or skipped without moving files:

```
pnpm e2e --grep-invert @network   # no internet needed
pnpm e2e --grep @network          # internet needed, ~2 min, one Archive.org item
```

Per-push CI should run the first line. The second belongs in a nightly or a
manual dispatch: it depends on an Internet Archive service that this project
does not operate, and a 503 there is not our bug. Its timeout is deliberately
generous (`test.setTimeout(1_500_000)`, with the install step itself allowed
10 minutes) because the relay streams the item from Archive on demand.

### What the headline test asserts, and how

Ten steps; the ones that are easy to fake and the evidence used:

1. **The item is findable and installable** — the search result row, then the
   detail card's own "Ready to install" state (which means the item carries
   `emulator=dosbox` metadata) and the absence of the manual-config panel.
2. **The install really produced a bundle** — `install-state` reaches `done`, the
   file exists in OPFS at `games/<gameId>/bundle/game.jsdos`, and its length is
   re-read after the restart.
3. **"Approved" is not a checkbox we clicked** — the Library row's approved switch
   reads `on` afterwards, and the tile appears on the child's shelf.
4. **The game is running, not a picture of one** — the canvas paints (mean
   brightness 81.7 of 255 for the intro), and *one arrow-key move* changes
   1.8–3.3 % of the pixels **in one of the 19 column bands**. The band split is
   the point: a Mice Men move slides one column, an intro screen repaints
   seventeen to nineteen. "The pixels changed" alone was measured passing on a
   screen flip that no key caused.
5. **The picture was at rest when we pressed the key** — two screenshots bracket
   the move with no key between them; the drift measured between them is 0.00–0.04 %,
   so the change after the keys cannot be the game animating itself.
6. **The child's own write survived** — Home writes a generation into `db.saves`;
   the bytes behind its `opfsPath` are js-dos' filesystem-change ZIP, and inside
   it is `c/MICEMEN/MICEMEN.DFT`, a file *the guest created* (it is not in the
   downloaded zip, so its presence cannot be explained by the download).
7. **The restart is a real restart** — the context is closed, then reopened on the
   same user-data-dir. Nothing in the test re-seeds storage.
8. **Offline is real** — `context.setOffline(true)` blocks localhost too. The
   navigation reports `fromServiceWorker() === true`, `navigator.onLine ===
   false`, every resource's `transferSize` is `0`, and the route handler that
   would forward anything off the box recorded zero attempts.
9. **Persistence, proven twice** — the app's own save row, and the byte-for-byte
   equality of `MICEMEN.DFT` between the ZIP written online and the same ZIP read
   offline. "Byte for byte" is the assertion; a thumbnail is only decoration
   (its decoded width is still checked: 640 px).
10. **The state is still playable** — `Keep going` starts the guest with no
    network and the same measured column push moves the picture again; going Home
    a second time adds a generation (1 → 2).

Run it and you get 13 screenshots, `measurements.txt` and, for the first
session, a trace:

```bash
pnpm exec playwright show-trace test-results/archive-flow-*/trace-session-1.zip
```

The trace of session 1 is attached *before* the offline half starts, so a
failure offline still leaves the install and the first play on record.

### Why the browser profile lives under `test-results/`

`launchPersistentContext` needs a real directory, and IndexedDB, OPFS and the
Workbox caches are what the test is about. The default `testInfo.outputPath()` is
under `test-results/`, on disk, and that matters: on this machine `/tmp` is
tmpfs sized at half the RAM, and the precache alone (the ScummVM wasm is 34 MB)
makes `Cache.put()` reject, so a profile in tmpfs produces a service worker that
never activates and a test that fails for the wrong reason.

The profile is ~20 MB by the end of session 1 and 91–124 MB once the offline
session has repopulated the caches (precache + bundle + saves). Playwright wipes
the per-test output directory before the next run; `KEEP_PROFILES=1` copies it to
`profiles/` (gitignored) first, so a persistence failure can still be poked at
manually.

### Timing that was measured, not guessed

`measurements.txt` ends with a timings line, written by the test itself:

```
timings  search 3s  install 2s  first frame 5s  play 79s  offline shelf 3s  get ready 5s  offline play 56s
```

Two runs, measured on a warm machine with the preview server already up:

| Step | Observed |
| --- | --- |
| first run → search result row (includes the password setup) | 3–10 s |
| click Install → `install-state = done` (104 KB item, relay + builder) | 2 s |
| tile → runtime up, first painted frame | 4–5 s |
| one measured turn (intro wait, calm pair, push, up to 4 rounds) | 46–79 s |
| closed browser → shelf rendered offline | 3 s |
| Keep going → offline measured turn | 46–76 s |
| **whole test** | **2.1–2.7 min** |

The timeouts in the spec are deliberately far above these: install `600_000` and
runtime start `300_000`, because both depend on a service this project does not
operate and on a ~50 MB precache.

### Known sources of flake, and what the test does about them

| Risk | Mitigation in the test |
| --- | --- |
| Archive.org is slow, rate-limits, or 503s | `@network` tag so it can be skipped; 10 min install budget; the failure message names the item id |
| Mice Men's intro has three screens that can eat a key | the test waits for a *recognisable* state (bright + motionless) instead of a fixed script, then taps and presses the difficulty key; four measured rounds |
| js-dos drops keyboard focus when its overlay goes away | `tapCanvas()` before any key. Measured: nine keys changed exactly 0.00 % of the picture, then one click and one key started a game |
| the guest decides who moves first, so a push can be refused | up to four rounds; each round re-measures the idle drift before blaming a key |
| the game's own animation looking like input | the calm-pair control: idle drift must be under 1 % |
| the item changes upstream (re-upload, new version) | the assertions are about metadata, size class, and the file the guest writes — not about a hash of the download |
| a retried attempt finding tracing already on | `startTracing` stops and restarts; traces are per-session files |

If `@network` goes red, read `measurements.txt` first: it records the search, the
install, the boot brightness, the drift, the move, the save row and the thumbnail
width, so "the game did not move" and "Archive.org did not answer" are
distinguishable without rerunning anything.

### Thresholds, and how to re-measure them

The pixel numbers in the spec are measurements, not vibes, and the game may be
replaced one day — so here is the measuring stick. It prints, for one key at a
time, how much of the picture changed *and how wide across the 19 columns* that
change was, which is the number that decides the thresholds. Save it as
`tmp/probe-column-push.mjs`, run the headline test once so a profile exists, and
point it at that profile:

```bash
pnpm e2e e2e/archive-flow.spec.ts                 # leaves test-results/…/profile behind
node tmp/probe-column-push.mjs test-results/archive-flow-*/profile offline
```

```js
// Prints per-key picture diffs against a profile that already has Mice Men
// installed and approved. Nothing here is imported by the test suite.
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';

const [dir, offlineFlag] = process.argv.slice(2);
const context = await chromium.launchPersistentContext(dir, { channel: 'chromium', viewport: { width: 1280, height: 720 } });
if (offlineFlag === 'offline') await context.setOffline(true);
const page = await context.newPage();
await page.goto('http://localhost:4173/');
await page.getByTestId('shelf-tile-ia-msdos-micemen-shareware').click();
await page.getByTestId('get-ready').waitFor();
await page.getByTestId('ready-keep-going').click();
await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
await page.waitForTimeout(2_000);
const canvas = page.locator('.child-stage canvas').first();
const box = await canvas.boundingBox();
const home = await page.getByTestId('play-home').boundingBox();
const clip = { x: box.x + 2, y: home.y + home.height + 4, width: box.width - 4, height: box.y + box.height - home.y - home.height - 6 };

const diff = (a, b) => {
  const x = PNG.sync.read(a), y = PNG.sync.read(b), bands = 19;
  const hit = Array(bands).fill(0), total = Array(bands).fill(0);
  let changed = 0, mean = 0;
  for (let i = 0; i < x.width * x.height; i++) {
    const o = i * 4;
    mean += (y.data[o] + y.data[o + 1] + y.data[o + 2]) / 3;
    const d = Math.abs(x.data[o] - y.data[o]) + Math.abs(x.data[o + 1] - y.data[o + 1]) + Math.abs(x.data[o + 2] - y.data[o + 2]);
    const band = Math.min(bands - 1, Math.floor((i % x.width) / x.width * bands));
    total[band]++; if (d > 14) { hit[band]++; changed++; }
  }
  const px = (n * 100) / (x.width * x.height);
  return { pct: +px.toFixed(2), hot: hit.filter((h, i) => (h / total[i]) * 100 > 15).length, mean: +(mean / (x.width * x.height)).toFixed(1) };
};

const shot = () => page.screenshot({ clip });
await canvas.click({ position: { x: box.width / 2, y: box.height / 2 }, force: true });
let prev = await shot();
for (const key of (process.env.SEQ ?? 'Space,Space,e,ArrowRight,ArrowDown,ArrowDown,ArrowUp').split(',')) {
  await page.keyboard.press(key);
  await page.waitForTimeout(2_000);
  const now = await shot();
  console.log(key.padEnd(12), JSON.stringify(diff(prev, now)));
  prev = now;
}
await page.waitForTimeout(4_000);
console.log('(idle 4 s)  ', JSON.stringify(diff(prev, await shot())));
await context.close();
```

What it has to say (Mice Men, 1280×720, Easy):

| Key | pixels changed | column bands lit |
| --- | --- | --- |
| `Space` at the intro | 38–72 % | 9–19 of 19 |
| `e` at the difficulty prompt | 2–3 % | 0 |
| `ArrowRight`+`ArrowDown`, board at rest | 1.8–3.3 % | **1 of 19** |
| nothing (idle, 1.6–4 s) | 0.00–0.04 % | 0 |

So: `>= 1.5 %` of pixels and `<= 6` of 19 bands is "a column moved"; a whole
screen repaint lights up 17–19. The intro flip that fooled an earlier draft of
this test scored 33 % — bigger than a real move, and meaningless.

## PWA (`e2e/pwa.spec.ts` + `scripts/pwa-standalone.mjs`)

```bash
pnpm e2e e2e/pwa.spec.ts --workers=1   # @network: the demo install uses the relay
xvfb-run -a node scripts/pwa-standalone.mjs   # needs `pnpm preview --port 4173`
```

The spec is three serial tests on one profile (`profiles/pwa`, gitignored, on disk —
same reason as above):

1. **online** — parent setup, install + approve Counter Test and the Putt-Putt demo,
   then prove: the worker controls the page, every offline-critical URL sits in a
   Cache (precache ≈ 11 MB, plus the 68 MB engine warm-up in `rl-engine-v1`, measured
   by reading the cached bodies — the Cache API strips `content-length`), and CDP
   `Page.getInstallabilityErrors` is empty (Chromium's own install verdict).
2. **offline** — the context is closed and a new one opens on the same profile with
   `offline: true` and non-localhost routes aborted. Assertions: the document
   navigation is `fromServiceWorker()`, `navigator.onLine === false`, every recorded
   transfer is 0 bytes, the shelf renders, Counter Test plays (3× Space moves > 1.5 %
   of the game-area pixels), all 8 ScummVM engine URLs answer 200 from cache
   (`transferSize === 0`, full bodies), the demo boots offline, and nothing tried to
   leave the box.
3. **update** — with a game on screen, `dist/sw.js` gains a trailing comment and
   `registration.update()` runs: the worker must land in `registration.waiting`
   (state `"installed"` — the state enum has no `"waiting"`; the *registration*
   waits), the page must neither reload nor lose the canvas, and `SKIP_WAITING` then
   activates it. The `/play` detection has two arms (`clients.matchAll` URL and the
   `{type:'ROUTE'}` markers the app reports), because Chromium reports a stale,
   last-document-load URL for SPA navigation — measured and recorded in ADR 0013.

The standalone visual lives in `docs/screenshots/pwa/`: `install-log.txt` records
`PWA.install`/`PWA.launch`/`PWA.getOsAppState` over the CDP PWA domain (this
Chrome-for-Testing build launches apps into a tabbed window — logged), and
`standalone-x11-window.png` is the `--app=` window (no tabstrip, no toolbar) with the
shelf rendering. Re-run the command above to regenerate all five artifacts.
