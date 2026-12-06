import { chromium } from '@playwright/test';
const context = await chromium.launchPersistentContext(`${process.env.HOME}/.cache/rl-busytown`, { headless: true, viewport: { width: 1280, height: 800 }, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? await context.newPage();
page.on('console', (m) => console.log(`[${m.type()}] ${m.text().slice(0, 260)}`));
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://localhost:5173/');
await page.waitForTimeout(3000);
await page.getByTestId('shelf-tile-ia-msdos-richard-scarrys-busytown-1993').click();
for (let i = 0; i < 24; i += 1) {
  await page.waitForTimeout(10000);
  const st = await page.evaluate(() => ({
    play: !!document.querySelector('[data-testid=play-home]'),
    loading: !!document.querySelector('[data-testid=child-loading]'),
    trouble: !!document.querySelector('[data-testid=play-trouble]'),
    stage: document.querySelector('.child-stage')?.innerHTML.slice(0, 90) ?? 'none',
    heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0,
  }));
  console.log(`[${(i + 1) * 10}s]`, JSON.stringify(st));
  if (st.play || st.trouble) break;
}
const logs = await page.evaluate(async () => {
  const load = new Function('u', 'return import(u)');
  const db = await load('/src/lib/db.ts');
  return (await db.db.logs.toArray()).slice(-8).map((r) => `${r.level} ${r.message} ${String(r.detail ?? '').slice(0, 120)}`);
});
console.log('[logs]', logs);
await page.screenshot({ path: '/tmp/diag.png' });
await context.close();
