/*
 * Scenario N26: install + start the DK human-body title in the browser guest.
 *
 * Same route as Mega Math Blaster, no shell automation: hot-plug the data-only ISO
 * -> Win98 Autoplay runs the disc's AUTORUN.EXE -> click its Install button ->
 * DKSETUP\SETUP.EXE (a PE32 installer, see research/editions.md C8 + iso-fetch.mjs
 * --head) -> screenshots all the way.
 *
 * Env: CD_URL CD_SIZE LABEL SNAP(=OPFS slot prefix) AUTO_WAIT CLICKS ENTERS
 *      FINISH_X FINISH_Y SHOTS
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/dk-human-body/DKMMMAHB.iso",
               size: Number(process.env.CD_SIZE ?? 624304128) };
  const L = process.env.LABEL ?? "dk";
  const num = (k, d) => Number(process.env[k] ?? d);
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 140);
  const stable = async (maxMs = 240_000) => {
    let prev = null, same = 0, t0 = Date.now();
    for (;;) {
      const s = await in2.stats();
      const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
      same = sig === prev ? same + 1 : 0; prev = sig;
      if (same >= 3) return { ms: Date.now() - t0, stable: true };
      if (Date.now() - t0 > maxMs) return { ms: Date.now() - t0, stable: false };
      await ctx.page().waitForTimeout(5000);
    }
  };
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: process.env.STATE_URL ?? "/media/v86-win98/state.bin.zst" });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 20) break;
    await ctx.page().waitForTimeout(2500);
  }
  const t0 = Date.now();
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(num("AUTO_WAIT", 20_000));
  await in2.park();
  await shot(`${L}-0-autoplay`);
  log("autoplay:", await top(), `${Date.now() - t0} ms after cd`);
  // click whatever the disc's launcher put on screen (env CLICKS=x,y;...), else Enter
  for (const spec of (process.env.CLICKS ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 12_000 });
    await shot(`${L}-1-click-${x}x${y}`);
    log(`click (${x},${y}):`, await top());
  }
  if (!process.env.CLICKS) { await in2.key("enter", 1, 15_000); await shot(`${L}-1-enter`); }
  const steps = [];
  for (let i = 0; i < num("ENTERS", 10); i++) {
    steps.push(await stable(num("STABLE_MS", 200_000)));
    await in2.key("enter", 1, 800);
    await ctx.page().waitForTimeout(num("STEPWAIT", 15_000));
    await shot(`${L}-2-step-${i}`);
    log(`enter ${i}:`, await top());
  }
  ctx.metrics.steps = steps;
  if (process.env.FINISH_X) {
    await in2.click(num("FINISH_X"), num("FINISH_Y", 438), { wait: 15_000 });
    await shot(`${L}-3-finish`);
  }
  ctx.metrics.final = await in2.stats();
  await shot(`${L}-4-final`);
  if (process.env.SNAP) {
    const t = Date.now();
    await ev(() => { window.emulator.eject_cdrom(); return true; });     // n24: the disc is copied into the state
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP);
    ctx.metrics.snapMs = Date.now() - t;
    log(`snapshot ${process.env.SNAP} (disc ejected):`, JSON.stringify(ctx.metrics.snap).slice(0, 170));
  }
}
