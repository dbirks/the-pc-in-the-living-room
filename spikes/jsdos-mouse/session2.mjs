/*
 * session2.mjs — why does the *second* session of a game show a black canvas?
 *
 *   node spikes/jsdos-mouse/session2.mjs [--wake true|false] [--input true|false]
 *
 * Same page, same document: start a session, wait for the picture, stop it, start
 * again, and poll the guest's framebuffer. Prints the picture mean once a second,
 * the AudioContext states js-dos created, and the canvas geometry — because the
 * candidate explanations are exactly three, and this tells them apart:
 *
 *   audio      a suspended AudioContext stalls the emulation loop (`--wake false`
 *              disables src/runtime/jsdos.ts' constructor patch, `--wake true`
 *              keeps it);
 *   layout     js-dos sizes the canvas against its parent (`rc()`), so a parent
 *              that had no size when the session started leaves the picture
 *              letterboxed away — the printed canvas rect says so;
 *   loop       js-dos only leaves its idle state on a document input event: the
 *              run of `--input true` dispatches one synthetic `pointerdown` and a
 *              real mouse move, and if the mean jumps there, that is the gate.
 */
import { chromium } from '@playwright/test';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const PORT = Number(flag('port', 9613));
const WAKE = flag('wake', 'true');
const url = `http://127.0.0.1:${PORT}/spikes/jsdos-mouse/player.html?bundle=${encodeURIComponent('/spikes/jsdos-mouse/out/mouse.jsdos')}&capture=false&kiosk=true&wake=${WAKE}`;

const probe = () => {
  const ci = window.__ci;
  if (!ci) return { err: 'no ci' };
  return ci.screenshot().then((img) => {
    let sum = 0;
    const { data } = img;
    for (let i = 0; i < data.length; i += 4 * 37) sum += data[i] + data[i + 1] + data[i + 2];
    const canvas = document.querySelector('canvas');
    const box = canvas ? canvas.getBoundingClientRect() : null;
    return {
      mean: Number((sum / (Math.ceil(data.length / (4 * 37)) * 3)).toFixed(1)),
      size: [img.width, img.height],
      audio: (window.__audio?.created ?? []).map((c) => c.state),
      canvas: box ? { w: Math.round(box.width), h: Math.round(box.height), top: Math.round(box.top) } : null,
      hidden: document.hidden,
      visible: canvas ? getComputedStyle(canvas).visibility + '/' + getComputedStyle(canvas).display : null,
    };
  }, () => ({ mean: -1, err: 'no frame' }));
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 200)));
await page.goto(url, { waitUntil: 'load' });

async function waitPaint(label, seconds) {
  for (let i = 0; i < seconds; i += 1) {
    await page.waitForTimeout(1000);
    const out = await page.evaluate(probe);
    console.log(`  ${label} t=${i + 1}s`, JSON.stringify(out));
    if (out.mean > 8) return true;
  }
  return false;
}

console.log(`[session2] wake=${WAKE} first session`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120_000 });
await page.mouse.click(640, 400); // a real user tap, the way the child's first tap is
if (!(await waitPaint('session 1', 30))) throw new Error('the first session did not paint');

console.log('[session2] stopping, then starting a second session in the same document');
await page.evaluate(async () => {
  await window.__stop();
  window.__start();
});
const painted = await waitPaint('session 2', 30);
if (!painted) {
  console.log('[session2] second session stayed black: dispatching a synthetic pointerdown');
  await page.evaluate(() => document.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  await page.waitForTimeout(1500);
  console.log('  after synthetic pointerdown', JSON.stringify(await page.evaluate(probe)));
  console.log('[session2] …and one real mouse move + click on the canvas');
  await page.mouse.move(600, 400);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(1500);
  console.log('  after a real click', JSON.stringify(await page.evaluate(probe)));
}
await browser.close();
