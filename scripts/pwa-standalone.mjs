/**
 * Standalone-window proof for docs/screenshots/pwa/ (run under xvfb-run):
 *
 *   pnpm build && pnpm preview --port 4173 &          # serving dist/
 *   xvfb-run -a -s "-screen 0 1400x900x24" node scripts/pwa-standalone.mjs
 *
 * Three artifacts, one per claim:
 *
 *  - `browser-tab-shelf.png`    — the app in an ordinary browser tab (baseline).
 *  - CDP install evidence       — `PWA.install` + `PWA.launch` + `PWA.getOsAppState`
 *    via the browser-scoped PWA domain (Chrome 120+; the same commands
 *    puppeteer wrapped in 2026). Output is printed and mirrored into
 *    `install-log.txt`. NOTE (measured): in this Chrome-for-Testing build
 *    `PWA.launch` opens the app in a *tab of a normal window* (outerHeight −
 *    innerHeight ≈ 131), so it cannot serve as the no-browser-UI screenshot.
 *  - `standalone-app-content.png` / `standalone-x11-window.png` — a real
 *    standalone window: Chromium `--app=<url>`, which renders exactly the
 *    standalone surface (title bar, no tabstrip, no toolbar). The page shot is
 *    the content; the x11 shot is the whole window, proving the missing UI.
 *
 * Docs: https://chromedevtools.github.io/devtools-protocol/tot/PWA/
 *       https://github.com/chromium/chromium/blob/main/docs/webapps/cdp/demo.mjs
 *       https://developer.chrome.com/docs/apps/apprunmodes
 */
/* global process, console */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const BASE = process.env.STANDALONE_BASE ?? 'http://localhost:4173';
const OUT = 'docs/screenshots/pwa';
const PROFILE = join(process.cwd(), 'profiles', 'pwa');

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'install-log.txt'), `standalone proof ${new Date().toISOString()} base=${BASE}\n`);
const log = (line) => {
  console.log(line);
  appendFileSync(join(OUT, 'install-log.txt'), line + '\n');
};
const run = (cmd) => execSync(cmd, { encoding: 'utf8' }).trim();

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: false, // real window; xvfb-run gives us a display
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`${BASE}/`);
await page.waitForTimeout(2500); // app boot + worker registration
await page.screenshot({ path: join(OUT, 'browser-tab-shelf.png') });

// --- CDP: install the app, launch it, ask the browser what it thinks ----------
try {
  const browser = context.browser();
  if (browser === null) throw new Error('no browser handle on the persistent context');
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('PWA.install', { manifestId: `${BASE}/`, installUrlOrBundleUrl: `${BASE}/` });
  log('PWA.install → ok');
  const before = context.pages().length;
  await cdp.send('PWA.launch', { manifestId: `${BASE}/`, mode: 'window' });
  await page.waitForTimeout(3500);
  log(`PWA.launch → ok (${before} → ${context.pages().length} pages)`);
  const appPage = context.pages()[context.pages().length - 1] ?? page;
  const geo = await appPage.evaluate(() => ({ inner: [globalThis.innerWidth, globalThis.innerHeight], outer: [globalThis.outerWidth, globalThis.outerHeight] }));
  log(`launched window geometry: ${JSON.stringify(geo)} — outerHeight−innerHeight≈${geo.outer[1] - geo.inner[1]} means this build shows browser UI, so the standalone shot comes from --app= below`);
  try {
    log(`PWA.getOsAppState → ${JSON.stringify(await cdp.send('PWA.getOsAppState', { manifestId: `${BASE}/` }))}`);
  } catch (error) {
    log(`PWA.getOsAppState → ${String(error).slice(0, 120)}`);
  }
  await cdp.send('PWA.uninstall', { manifestId: `${BASE}/` });
  log('PWA.uninstall → ok (profile left clean)');
} catch (error) {
  log(`CDP PWA domain failed: ${String(error).slice(0, 200)}`);
}
await context.close();

// --- a real standalone window: --app= ----------------------------------------
const standalone = await chromium.launchPersistentContext(PROFILE, {
  headless: false,
  args: [`--app=${BASE}/`, '--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1024,700'],
  // no viewport: the page fills the window like a launched app (Playwright
  // keeps CDP control without emulating a fixed viewport when it is unset).
  viewport: null,
});
const appPage = standalone.pages()[0] ?? (await standalone.newPage());
await appPage.waitForLoadState('domcontentloaded');
await appPage.waitForTimeout(3500); // app boot inside the standalone window
await appPage.screenshot({ path: join(OUT, 'standalone-app-content.png') });
const geo = await appPage.evaluate(() => ({ inner: [globalThis.innerWidth, globalThis.innerHeight], outer: [globalThis.outerWidth, globalThis.outerHeight] }));
log(`--app window geometry: ${JSON.stringify(geo)} (inner == outer: no tabstrip, no toolbar)`);
try {
  const ids = run('xdotool search --name "Retro Learning"').split(/\s+/).filter(Boolean);
  const appWin = ids[ids.length - 1];
  if (appWin !== undefined) {
    run(`import -window ${appWin} ${join(OUT, 'standalone-x11-window.png')}`);
    log(`x11 capture of window ${appWin} → ${OUT}/standalone-x11-window.png`);
  } else {
    log('xdotool found no "Retro Learning" window');
  }
  writeFileSync(join(OUT, 'standalone-windows.txt'), run('xdotool search --name "Retro Learning" getwindowgeometry %@'));
} catch (error) {
  log(`x11 capture unavailable (xdotool/import?): ${String(error).slice(0, 100)}`);
}
await standalone.close();
