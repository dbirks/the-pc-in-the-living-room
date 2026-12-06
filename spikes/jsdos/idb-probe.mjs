import { chromium } from '@playwright/test';
const context = await chromium.launchPersistentContext(`${process.env.HOME}/.cache/rl-busytown`, { headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? await context.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log(`[err] ${m.text().slice(0, 200)}`); });
for (const path of ['/', '/admin/library']) {
  await page.goto('http://localhost:5173' + path);
  await page.waitForTimeout(3000);
  console.log(path, JSON.stringify(await page.evaluate(() => ({
    url: location.href,
    idb: typeof indexedDB,
    controller: !!navigator.serviceWorker.controller,
    regs: navigator.serviceWorker.getRegistrations ? undefined : 'n/a',
    title: document.title,
    testids: Array.from(document.querySelectorAll('[data-testid]')).slice(0, 6).map((e) => e.getAttribute('data-testid')),
  }))));
}
await page.evaluate(() => navigator.serviceWorker.getRegistrations()).then((r) => console.log('[registrations]', r.map((x) => x.scope + ' ' + x.active?.scriptURL)));
await context.close();
