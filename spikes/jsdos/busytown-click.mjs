/*
 * busytown-click.mjs — where does Busytown actually answer the mouse?
 *
 * Clicks at hand-picked coordinates changed nothing (0.4–0.8 % of the game area,
 * which is the map's own animation), so this clicks a grid over the map and
 * prints a diff map. A location that answers changes the whole screen; empty
 * scenery changes nothing. The grid also tells us whether the mapping from
 * canvas fraction to guest coordinate is the identity (it should be: the canvas
 * element *is* the 4:3 guest screen).
 *
 * Every click is move → move → down → up, so the guest sees motion to the point
 * before the button: a click at a place the guest never saw would prove nothing.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-click.mjs            # 5x4 grid, ~3 min
 *   COLS=7 ROWS=5 HOLD=300 node spikes/jsdos/busytown-click.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { changedFraction, fingerprintDistance, fingerprint } from './busytown-probe-lib.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-click`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
const COLS = Number(process.env.COLS ?? 5);
const ROWS = Number(process.env.ROWS ?? 4);
const HOLD = Number(process.env.HOLD ?? 250);
const WAIT = Number(process.env.WAIT ?? 4000);
mkdirSync(SHOTS, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)));
page.on('console', (m) => {
  if (/imgmount|Mounting|zip_to_fs|DosEditor/i.test(m.text())) console.log(`[console] ${m.text().slice(0, 160)}`);
});
await page.goto(BASE + '/');
await page.waitForTimeout(3000);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(2000);
}
await page.getByTestId(`shelf-tile-${GAME}`).click();
if (await page.getByTestId('get-ready').isVisible().catch(() => false)) await page.getByTestId('ready-keep-going').click();
await page.waitForSelector('[data-testid=play-home]', { timeout: Number(process.env.BOOT ?? 420_000) });
console.log('[boot] play-home reached');

const canvas = page.locator('.child-stage canvas').first();
let n = 0;
const snap = async (label) => {
  n += 1;
  const file = `${SHOTS}/${String(n).padStart(3, '0')}-${label}.png`;
  await canvas.screenshot({ path: file });
  return file;
};
const box = await canvas.boundingBox();

// The intro title screen plays for ~25 s; wait for the map (a bright frame).
let base = null;
for (let attempt = 0; attempt < 12; attempt += 1) {
  await page.waitForTimeout(6000);
  const a = await snap(`wait-${attempt}`);
  await page.waitForTimeout(4000);
  const b = await snap(`wait-${attempt}b`);
  const d = changedFraction(a, b, [0.03, 0.03, 0.97, 0.97], 24);
  console.log(`[wait ${attempt}] ${Math.round(d.fraction * 10000) / 100}% of the screen differs between two idle frames`);
  if (d.fraction < 0.02) {
    base = b;
    break;
  }
}
if (base === null) {
  console.log('[abort] the picture never settled');
  await context.close();
  process.exit(1);
}

let previous = base;
const rows = [];
for (let r = 0; r < ROWS; r += 1) {
  const line = [];
  for (let c = 0; c < COLS; c += 1) {
    const fx = (c + 0.5) / COLS;
    const fy = (r + 0.5) / ROWS;
    const x = box.x + box.width * fx;
    const y = box.y + box.height * fy;
    await page.mouse.move(x - 60, y - 40);
    await page.waitForTimeout(150);
    await page.mouse.move(x, y);
    await page.waitForTimeout(600);
    await page.mouse.down();
    await page.waitForTimeout(HOLD);
    await page.mouse.up();
    await page.waitForTimeout(WAIT);
    const shot = await snap(`grid-${r}-${c}`);
    const d = changedFraction(previous, shot, [0.03, 0.03, 0.97, 0.97], 24);
    const fp = fingerprintDistance(fingerprint(previous), fingerprint(shot));
    line.push(`${Math.round(d.fraction * 100)}%/${fp.toFixed(0)}`);
    if (d.fraction > 0.03) console.log(`[hot] click at ${fx.toFixed(2)},${fy.toFixed(2)} → ${Math.round(d.fraction * 100)}% changed`);
    previous = shot;
  }
  console.log(`[row ${r}] ${line.join('  ')}`);
  rows.push(line);
}
console.log('[shots]', SHOTS);
await context.close();
