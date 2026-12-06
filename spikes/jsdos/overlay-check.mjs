import { chromium } from '@playwright/test';
const context = await chromium.launchPersistentContext(`${process.env.HOME}/.cache/rl-busytown`, { headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log(`[err] ${m.text().slice(0, 300)}`); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://localhost:5173/');
await page.waitForTimeout(4000);
const text = await page.evaluate(() => {
  const el = document.querySelector('vite-error-overlay');
  if (!el) return 'no overlay';
  const body = el.shadowRoot?.querySelector('.message-body')?.textContent ?? el.textContent;
  return String(body).slice(0, 800);
});
console.log('[overlay]', text);
await context.close();
