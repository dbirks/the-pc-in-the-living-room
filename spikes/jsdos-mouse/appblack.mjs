/* Why is the app's *second* session black? Drives profiles/play-dos (already
   installed by e2e/play-dos.spec.ts) and probes the state js-dos is in. */
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
const BASE = process.env.BASE ?? 'http://localhost:4173';
const PROFILE = resolve('profiles/play-dos');
const ctx = await chromium.launchPersistentContext(PROFILE, {
  headless: true, viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.addInitScript(() => {
  window.__h = { contexts: [], dos: 0 };
  const Base = window.AudioContext;
  class Rec extends Base { constructor(...a) { super(...a); window.__h.contexts.push(this); } }
  window.AudioContext = Rec;
  let real, wrapped;
  Object.defineProperty(window, 'Dos', {
    configurable: true,
    get: () => wrapped,
    set: (v) => {
      real = v;
      window.__h.dos += 1;
      wrapped = (el, opts) => real(el, { ...opts, onEvent: (n, a) => { if (n === 'ci-ready') window.__ci = a; opts.onEvent?.(n, a); } });
    },
  });
});
const probe = async (label) => {
  const out = await page.evaluate(async () => {
    const ci = window.__ci;
    let mean = null, size = null;
    if (ci) {
      try {
        const i = await ci.screenshot();
        size = [i.width, i.height];
        let s = 0;
        for (let k = 0; k < i.data.length; k += 4 * 37) s += i.data[k] + i.data[k + 1] + i.data[k + 2];
        mean = +(s / (Math.ceil(i.data.length / (4 * 37)) * 3)).toFixed(1);
      } catch { mean = 'no frame'; }
    }
    const c = document.querySelector('.child-stage canvas');
    const b = c ? c.getBoundingClientRect() : null;
    return {
      mean, size,
      audio: (window.__h?.contexts ?? []).map((x) => x.state),
      dosCalls: window.__h?.dos,
      hidden: document.hidden, hasFocus: document.hasFocus(),
      canvas: b ? `${Math.round(b.width)}x${Math.round(b.height)} at ${Math.round(b.left)},${Math.round(b.top)}` : null,
      inline: c ? c.getAttribute('style') : null,
      testids: [...document.querySelectorAll('[data-testid]')].map((e) => e.getAttribute('data-testid')).slice(0, 10),
    };
  });
  console.log(label, JSON.stringify(out));
};
// --- first session ---
await page.goto(`${BASE}/`, { waitUntil: 'load' });
await page.waitForTimeout(1200);
if (page.url().endsWith('/setup')) {
  if (await page.getByTestId('setup-start').isVisible().catch(() => false)) {
    await page.getByTestId('setup-start').click();
    await page.waitForTimeout(400);
  }
  await page.getByTestId('setup-password').fill('sunflower-lantern');
  await page.getByTestId('setup-password2').fill('sunflower-lantern');
  await page.getByTestId('setup-submit').click();
  await page.waitForURL('**/admin/add', { timeout: 30_000 });
  await page.goto(`${BASE}/`, { waitUntil: 'load' });
  await page.waitForTimeout(1000);
}
await page.goto(`${BASE}/play/dos-counter`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="play-home"]', { timeout: 180_000 });
for (let i = 0; i < 4; i++) { await page.waitForTimeout(1000); await probe(`  s1 t=${i + 1}`); }
// --- Home, then "Keep going" = second session in the same document ---
await page.getByTestId('play-home').click();
await page.getByTestId('done-home').click();
await page.waitForSelector('[data-testid="child-home"]');
await page.goto(`${BASE}/play/dos-counter`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1200);
const keepGoing = page.getByTestId('ready-keep-going');
if (await keepGoing.isVisible().catch(() => false)) await keepGoing.click();
else await page.getByTestId('play-home').waitFor({ timeout: 120_000 });
await page.waitForSelector('[data-testid="play-home"]', { timeout: 180_000 });
for (let i = 0; i < 8; i++) { await page.waitForTimeout(1000); await probe(`  s2 t=${i + 1}`); }
await page.mouse.move(640, 400); await page.mouse.down(); await page.mouse.up();
await page.waitForTimeout(2000);
await probe('  s2 after a real click');
await ctx.close();
