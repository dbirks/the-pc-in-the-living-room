/*
 * geometry.mjs — what is the canvas' real box, and where does a page click become on
 * the guest picture? (run.mjs measured `.child-stage canvas` as the whole 1280x800
 * viewport while the screenshot clearly shows a 4:3 letterboxed picture, so the clip
 * was wrong and the aimed hotspots were not where the clicks landed.)
 *
 *   node server/serve.mjs --port 8742 --dir dist
 *   node spikes/busytown-mouse/geometry.mjs
 */
/* global process, console, document, getComputedStyle, innerWidth, innerHeight */
import { chromium } from '@playwright/test';

const BASE = process.env.RL_BASE ?? 'http://127.0.0.1:8742';
const GAME = process.env.RL_GAME ?? 'busytown-1993';
const PROFILE = process.env.RL_PROFILE ?? `${process.env.HOME}/.cache/rl-work/busytown-mouse/profile`;

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('child-home').waitFor({ timeout: 30_000 });
await page.getByTestId(`shelf-tile-${GAME}`).click();
await page.getByTestId('play-home').waitFor({ timeout: 300_000 });
await page.waitForTimeout(30_000);
const info = await page.evaluate(() => {
  const stage = document.querySelector('.child-stage');
  const canvases = [...document.querySelectorAll('canvas')].map((c) => {
    const r = c.getBoundingClientRect();
    const s = getComputedStyle(c);
    return {
      cls: c.className,
      parent: `${c.parentElement?.tagName}.${c.parentElement?.className}`,
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      buffer: `${c.width}x${c.height}`,
      css: `${s.width}x${s.height} object-fit=${s.objectFit} pos=${s.position}`,
    };
  });
  return {
    viewport: { w: innerWidth, h: innerHeight },
    stage: stage ? stage.getBoundingClientRect() : null,
    stageClass: stage?.className,
    canvases,
  };
});
console.log(JSON.stringify(info, null, 2));
await context.close();
