import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Port: never fixed.
 *
 * This suite used to hard-code 4173 with `reuseExistingServer: false`, and a full
 * run then died before the first assertion: `vite preview` refuses a busy port
 * (`--strictPort`), Playwright reports the webServer as failed, and *every* spec —
 * even `smoke.spec.ts`, which only loads `/` — fails in under a second. Measured in
 * the run of 2026-12-09 (`~/.cache/rl-work/e2e-runs/run2.log`):
 * `[WebServer] Error: Port 4173 is already in use` → 11 failed.
 * It is not our doing: several workers share this box and every checkout of this
 * repo asks for 4173, so whoever loses the race fails for a reason that has nothing
 * to do with the app (the same port is also what one run could reuse *someone
 * else's stale build* — the reason `reuseExistingServer: false` stayed).
 *
 * So: pick a port in the project's 9000–9999 range that `/proc/net/tcp` says nobody
 * is listening on, spread the search by pid so two suites on this box do not both
 * reach for the same one, let `--strictPort` keep the promise, and hand the same URL
 * to the specs through `PLAYWRIGHT_BASE_URL`, which `e2e/helpers.ts` (and the two
 * specs with their own persistent contexts) already read. `E2E_PORT=4173 pnpm e2e`
 * pins it again for whoever wants it. (A first attempt probed with `listen(0)` in a
 * child process; Playwright exports `FORCE_COLOR`, the child colourised its number,
 * and the parser read the `33` of an escape sequence — hence /proc, no shell.)
 */
function listeningPorts(): Set<number> {
  const ports = new Set<number>();
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue; // not Linux, or unreadable: fall through to "nothing taken"
    }
    for (const line of text.split('\n').slice(1)) {
      const local = line.trim().split(/\s+/)[1];
      const hexPort = local?.split(':')[1];
      const port = hexPort === undefined ? Number.NaN : Number.parseInt(hexPort, 16);
      if (Number.isInteger(port)) ports.add(port);
    }
  }
  return ports;
}

function freePort(): number {
  const taken = listeningPorts();
  const first = 9100 + (process.pid % 800);
  for (let offset = 0; offset < 800; offset += 1) {
    const port = first + offset > 9899 ? first + offset - 800 : first + offset;
    if (!taken.has(port)) return port;
  }
  throw new Error('no free port in 9100–9899');
}

const PORT = Number(process.env.E2E_PORT ?? process.env.RL_E2E_PORT ?? freePort());
const BASE_URL = `http://localhost:${PORT}`;
// Playwright evaluates this file again in every worker, and a worker that picks its
// own port dials a server that was never started (`net::ERR_CONNECTION_REFUSED`,
// measured). The first evaluation publishes the number; the rest inherit it.
process.env.RL_E2E_PORT = String(PORT);
// The specs build their own URLs (persistent contexts have no `baseURL` fixture).
process.env.PLAYWRIGHT_BASE_URL = BASE_URL;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // No retries: this suite is the release gate, and a retry hides the one run in
  // ten that a living-room machine would have hit. Everything that used to look
  // like flake had a cause (see the notes above and in e2e/helpers.ts); a red run
  // must mean "go read the log", not "it went green the second time".
  retries: 0,
  use: {
    baseURL: BASE_URL,
    // The runner must not trace. Three specs launch their **own** persistent
    // contexts (a throwaway context cannot survive a browser restart, and surviving
    // one is the test) and drive tracing by hand — `startTracing`/`stopTracing` in
    // `e2e/helpers.ts`, one trace file per session, attached when that test fails.
    // With the runner tracing too, its own stop collides with the spec's:
    // `profile.close()` threw `browserContext._wrapApiCall: Must start tracing before
    // stopping` and killed the offline half of archive-flow *after* the game had
    // already installed, played and saved (measured, 2026-12-09). `on-first-retry`
    // is the inert setting here (no retries) and the one the specs were written for.
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `pnpm build && pnpm preview --port ${PORT} --strictPort`,
    url: BASE_URL,
    // Never test someone else's build: a stale preview on 4173 once hid a regression.
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
