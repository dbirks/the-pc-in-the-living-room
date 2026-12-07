/*
 * Scenario N3: prove input plumbing with a *blind* walk (no cursor-template
 * feedback). The template matcher (drive.mjs cursorNear) is unreliable in front
 * of busy artwork — it locked onto (194,32) inside the teaser bitmap in run n2
 * and park() then re-based the host pointer on that false positive, so the walk
 * went nowhere. Here we park by over-travel (the guest clamps to (0,0)) and then
 * walk 1:1 in <=20px hops, which is exact while inside the screen.
 * Env: CD_URL CD_SIZE INS_X INS_Y LABEL DO_KEYBOARD
 */
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const LABEL = process.env.LABEL ?? "n3";
  const page = () => ctx.page();
  let box = null, host = null;
  const getBox = () => ev(() => {
    const cs = [...document.querySelectorAll("#screen_container canvas")]
      .filter((k) => k.offsetParent !== null && k.width > 8);
    const c = cs[cs.length - 1], r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, gw: c.width, gh: c.height };
  });
  async function hop(x, y) {                        // host pointer, css px, <=20px hops
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x - host.x), Math.abs(y - host.y)) / 20));
    for (let i = 1; i <= n; i++) {
      await page().mouse.move(host.x + (x - host.x) * i / n, host.y + (y - host.y) * i / n);
      if (i % 3 === 0) await page().waitForTimeout(12);
    }
    host = { x, y };
    await page().waitForTimeout(120);
  }
  async function park() {                           // over-travel both axes -> guest (0,0)
    await hop(box.x + box.w - 2, box.y + box.h - 2);
    await hop(box.x + 2, box.y + 2);
    await hop(box.x + box.w - 2, box.y + box.h - 2);
    await hop(box.x + 2, box.y + 2);
  }
  async function guest(x, y) { await park(); await hop(box.x + x, box.y + y); }   // guest px == css px (1:1)
  async function clickAt(x, y, dbl = false) {
    await guest(x, y);
    await page().mouse.down(); await page().waitForTimeout(120); await page().mouse.up();
    if (dbl) { await page().waitForTimeout(200); await page().mouse.down(); await page().waitForTimeout(120); await page().mouse.up(); }
    await page().waitForTimeout(900);
  }
  ctx.metrics.hardPark = async () => { await park(); };
  ctx.metrics.guest = guest;
  ctx.metrics.clickAt = clickAt;

  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await page().waitForTimeout(Number(process.env.WAIT ?? 30_000));
  box = await getBox();
  host = { x: box.x + 2, y: box.y + 2 };
  log("canvas box", JSON.stringify(box));
  const st0 = await ev(() => window.__spike.stats());
  log("stats", JSON.stringify(st0).slice(0, 160));
  await shot(`${LABEL}-0-before`);
  if (st0.tealPct < 60) {                          // something is covering the desktop
    await clickAt(320, 240);                       // click the middle of whatever it is (harmless probe)
    await page().waitForTimeout(2000);
  }
  // 1. pointer position proof: park, then place the pointer at a known corner
  await guest(Number(process.env.PROBE_X ?? 168), Number(process.env.PROBE_Y ?? 426));
  await shot(`${LABEL}-1-pointer`);
  // 2. click it (the teaser's Install button by default)
  await clickAt(Number(process.env.INS_X ?? 168), Number(process.env.INS_Y ?? 426));
  await page().waitForTimeout(Number(process.env.AFTER_CLICK ?? 25_000));
  await shot(`${LABEL}-2-after-click`);
  log("stats after click", JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 160));
  // 3. keyboard proof: Alt+F4 must close the foreground window
  if (process.env.DO_KEYBOARD !== "0") {
    await ctx.chord("alt", "f4", 1500);
    await page().waitForTimeout(6000);
    await shot(`${LABEL}-3-altf4`);
    log("stats after alt+f4", JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 160));
    await ctx.key("enter", 1, 8000);
    await shot(`${LABEL}-4-enter`);
  }
}
