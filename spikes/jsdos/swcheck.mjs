/*
 * swcheck.mjs — is the service worker of the built app actually in control?
 *   pnpm exec vite build && pnpm preview --port 4173
 *   node spikes/jsdos/swcheck.mjs
 * It only observes; registering here as well would hide the bug it looks for.
 */
import { chromium } from '@playwright/test';

const base = process.env.BASE ?? 'http://localhost:4173';
const context = await chromium.launchPersistentContext('/tmp/rl-swcheck', { headless: true });
const page = await context.newPage();
page.on('console', (m) => console.log('[console]', m.text().slice(0, 200)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)));
await page.goto(base + '/');
for (const wait of [1000, 4000, 8000]) {
  await page.waitForTimeout(wait);
  console.log(
    `after ${wait}ms`,
    JSON.stringify(
      await page.evaluate(async () => ({
        controller: !!navigator.serviceWorker.controller,
        regs: (await navigator.serviceWorker.getRegistrations()).map((r) => ({
          scope: r.scope,
          active: r.active?.state ?? null,
          waiting: r.waiting?.state ?? null,
          installing: r.installing?.state ?? null,
        })),
      })),
    ),
  );
}
await context.close();
