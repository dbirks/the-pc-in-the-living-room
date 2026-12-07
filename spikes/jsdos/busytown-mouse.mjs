/*
 * busytown-mouse.mjs — is the click even reaching js-dos, and in which mode?
 *
 * Busytown answers *nothing* on the map (19 grid clicks, 0 % of the screen each).
 * Before blaming the game's hot spots, check the plumbing:
 *
 *   * which DOM element is actually under the pointer (`elementFromPoint`), and
 *     whether anything of ours sits above js-dos' mouse overlay;
 *   * the geometry js-dos needs: canvas rect vs the guest size it reports
 *     (`ci.width()/height()`), because it letterboxes inside the canvas rect and
 *     a click mapped through the wrong box lands somewhere else in the game;
 *   * whether js-dos' own listeners see the events at all: `sendMouseMotion` /
 *     `sendMouseButton` are spied on the CommandInterface returned by ci-ready;
 *   * what `setMouseCapture(false)` (absolute pointing) does versus capture on.
 *
 *   pnpm dev --port 5173 --strictPort
 *   node spikes/jsdos/busytown-mouse.mjs
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { changedFraction } from './busytown-probe-lib.mjs';

const BASE = process.env.BASE ?? 'http://localhost:5173';
const PROFILE = process.env.PROFILE ?? `${process.env.HOME}/.cache/rl-busytown`;
const SHOTS = process.env.SHOTS ?? `${process.env.HOME}/.cache/rl-busytown-mouse`;
const GAME = 'ia-msdos-richard-scarrys-busytown-1993';
mkdirSync(SHOTS, { recursive: true });

const context = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
await context.addInitScript(() => {
  // What do our clicks become on the wire to the emulator worker? js-dos' CI
  // posts `wc-mouse-move` / `wc-mouse-button` messages; spying on Worker.postMessage
  // sees them without knowing any internals, and hooking `window.Dos` (which the
  // app assigns only when the game starts) keeps the props handle for the probe.
  const w = window;
  w.__rlMouse = { wire: [], events: [], props: null, locked: null };
  let realDos;
  Object.defineProperty(w, 'Dos', {
    configurable: true,
    get: () => (realDos === undefined ? undefined : (...args) => {
      const props = realDos(...args);
      w.__rlMouse.props = props;
      return props;
    }),
    set: (value) => {
      realDos = value;
    },
  });
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function spliced(message, ...rest) {
    try {
      const type = typeof message === 'object' && message !== null ? String(message.type ?? '') : '';
      if (/mouse|button/i.test(type) || /mouse|button/i.test(JSON.stringify(message)?.slice(0, 200) ?? '')) {
        w.__rlMouse.wire.push({ type, body: JSON.stringify(message).slice(0, 160), at: Date.now() });
        if (w.__rlMouse.wire.length > 300) w.__rlMouse.wire.shift();
      }
    } catch {
      /* not JSON-serialisable: not a mouse message we care about */
    }
    return post.call(this, message, ...rest);
  };
  for (const type of ['mousedown', 'mouseup', 'mousemove', 'pointerdown', 'click']) {
    w.addEventListener(
      type,
      (e) => {
        const target = e.target;
        w.__rlMouse.events.push({
          type,
          x: Math.round(e.clientX),
          y: Math.round(e.clientY),
          target: target ? `${target.tagName.toLowerCase()}${target.className ? `.${String(target.className).split(' ')[0]}` : ''}` : '?',
          buttons: e.buttons,
          at: Date.now(),
        });
        if (w.__rlMouse.events.length > 400) w.__rlMouse.events.shift();
      },
      true,
    );
  }
  document.addEventListener('pointerlockchange', () => {
    w.__rlMouse.locked = document.pointerLockElement ? document.pointerLockElement.tagName : null;
  });
});
const page = context.pages()[0] ?? (await context.newPage());
page.on('console', (m) => {
  const t = m.text();
  if (/mouse|Mouse|imgmount|Mounting/i.test(t)) console.log(`[console] ${t.slice(0, 180)}`);
});
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 160)));

await page.goto(BASE + '/');
await page.waitForTimeout(3000);
if (await page.getByTestId('login-password').isVisible().catch(() => false)) {
  await page.getByTestId('login-password').fill('sunflower-lantern');
  await page.getByTestId('login-submit').click();
  await page.waitForTimeout(2000);
}
await page.getByTestId(`shelf-tile-${GAME}`).click();
if (await page.getByTestId('get-ready').isVisible().catch(() => false)) await page.getByTestId('ready-keep-going').click();
await page.waitForSelector('[data-testid=play-home]', { timeout: 420_000 });
await page.waitForTimeout(30_000);

const geometry = await page.evaluate(() => {
  const canvas = document.querySelector('.child-stage canvas');
  const rect = canvas.getBoundingClientRect();
  const chain = document
    .elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    .slice(0, 6)
    .map((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className ? `.${String(el.className).split(' ')[0]}` : ''}`);
  const style = getComputedStyle(canvas);
  const overlay = document.querySelector('[class*=mouse], [class*=overlay]');
  return {
    canvas: { w: Math.round(rect.width), h: Math.round(rect.height), x: Math.round(rect.left), y: Math.round(rect.top) },
    aspect: Number((rect.width / rect.height).toFixed(3)),
    pointerEvents: style.pointerEvents,
    chainAtCentre: chain,
    overlays: Array.from(document.querySelectorAll('.child-stage *'))
      .filter((el) => el !== canvas && el.getBoundingClientRect().width > 200)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} pe=${getComputedStyle(el).pointerEvents}`)
      .slice(0, 10),
    jsdosDom: Array.from(document.querySelectorAll('[data-runtime=jsdos] *'))
      .slice(0, 25)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')}`),
    overlayRect: overlay ? { w: Math.round(overlay.getBoundingClientRect().width), h: Math.round(overlay.getBoundingClientRect().height) } : null,
    pointerLock: document.pointerLockElement ? document.pointerLockElement.tagName : null,
  };
});
console.log('[geometry]', JSON.stringify(geometry, null, 1));

const box = geometry.canvas;
const snap = async (label) => {
  const file = `${SHOTS}/${label}.png`;
  await page.locator('.child-stage canvas').first().screenshot({ path: file });
  return file;
};

// Wait for the intro title to give way to the map on its own (no input).
let idle = null;
for (let i = 0; i < 10; i += 1) {
  const a = await snap(`idle-${i}a`);
  await page.waitForTimeout(5000);
  const b = await snap(`idle-${i}b`);
  const d = changedFraction(a, b, [0.03, 0.03, 0.97, 0.97], 24);
  console.log(`[idle ${i}] ${Math.round(d.fraction * 10000) / 100}% between two frames 5s apart`);
  if (d.fraction < 0.02) {
    idle = b;
    break;
  }
  idle = b;
}

// Click Bruno's Deli, and report exactly what js-dos was asked to do.
const setCapture = async (on) => {
  const ok = await page.evaluate((value) => {
    const props = window.__rlMouse?.props;
    if (!props?.setMouseCapture) return false;
    props.setMouseCapture(value);
    return true;
  }, capture === true);
  if (!ok) console.log('[capture] no setMouseCapture handle');
};

const probe = async (label, fx, fy, capture) => {
  if (capture !== undefined) await setCapture(capture);
  const x = box.x + box.w * fx;
  const y = box.y + box.h * fy;
  await page.evaluate(() => {
    window.__rlMouse.calls.length = 0;
  });
  await page.mouse.move(x - 60, y - 40);
  await page.waitForTimeout(200);
  await page.mouse.move(x, y);
  await page.waitForTimeout(700);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(5000);
  const after = await snap(label);
  const wire = await page.evaluate(() => window.__rlMouse.wire);
  const events = await page.evaluate(() => window.__rlMouse.events.slice(-10));
  const d = changedFraction(idle, after, [0.03, 0.03, 0.97, 0.97], 24);
  console.log(`[click ${label} ${fx},${fy}] ${Math.round(d.fraction * 100)}% changed; ${wire.length} mouse messages on the wire to the worker`);
  for (const m of wire.slice(0, 8)) console.log(`   wire ${m.type} ${m.body}`);
  console.log(`   page events ${JSON.stringify(events)}`);
  idle = after;
};

await probe('click-deli', 0.7, 0.63);
await probe('click-fire-station', 0.78, 0.4);
await probe('click-busy-tunes', 0.38, 0.85);
await probe('click-deli-captured', 0.7, 0.63, true);
await probe('click-deli-again-captured', 0.68, 0.6, true);
await probe('click-deli-uncaptured', 0.7, 0.63, false);
await context.close();
console.log('[shots]', SHOTS);
