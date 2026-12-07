/*
 * Scenario N21: play the installed Mega Math Blaster / Ages 6-9 past its guards
 * and make it write its own save.
 *
 * Sequence learned from the screenshots:
 *   folder window (Installer left it open) -> select "Mega Math Blaster" (388,163)
 *   -> Enter -> DirectDraw nag "256 color mode or higher" OK at (320,257)
 *   -> the game's own Passport screen (player list + "New Player" blob at ~(77,155))
 *   -> New Player -> name field -> Enter -> profile exists.
 * Everything is screenshotted; the caller decides what to click next from the PNGs.
 *
 * Env: SLOT LABEL CD_URL CD_SIZE ICON_X ICON_Y OK_X OK_Y NP_X NP_Y PLAYER ANSWER
 *      ACTIVITY SNAP_SLOT NAG_AGAIN
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const L = process.env.LABEL ?? "m69";
  const num = (k, d) => Number(process.env[k] ?? d);
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 130);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(10_000);
  await in2.park();
  await shot(`${L}-A0-start`);
  log("A0 start:", await top());

  // close the Autoplay launcher if it is covering the folder window
  if (process.env.CLOSE_TEASER !== "0") {
    await in2.click(num("TEASER_X", 490), num("TEASER_Y", 44), { wait: 4000 });
    log("A1 teaser closed:", await top());
  }
  // select the shortcut and run it
  await in2.click(num("ICON_X", 388), num("ICON_Y", 163), { wait: 3000 });
  await shot(`${L}-A1-selected`);
  await in2.key("enter", 1, num("LAUNCH_WAIT", 45_000));
  await shot(`${L}-A2-after-enter`);
  log("A2 after Enter (game starting):", await top());
  // the DirectDraw nag
  await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 15_000 });
  await shot(`${L}-A3-nag-dismissed`);
  log("A3 after nag:", await top());
  if (process.env.NAG_AGAIN) {
    await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 15_000 });
    await shot(`${L}-A4-nag2`);
  }
  // wait for the game's own screen to settle, screenshotting
  let prev = null, same = 0;
  for (let i = 0; i < num("SHOTS", 6); i++) {
    await ctx.page().waitForTimeout(7000);
    const s = await in2.stats();
    await shot(`${L}-A5-screen-${i}`);
    log(`A5 screen ${i}:`, JSON.stringify(s.top).slice(0, 120));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 2) break; } else same = 0;
    prev = sig;
  }
  // player creation
  if (process.env.PLAYER) {
    await in2.click(num("NP_X", 77), num("NP_Y", 155), { wait: 10_000 });
    await shot(`${L}-A6-newplayer`);
    log("A6 after New Player:", await top());
    await in2.typeFast(process.env.PLAYER, 45);
    await ctx.page().waitForTimeout(3000);
    await shot(`${L}-A7-typed`);
    await in2.key("enter", 1, 15_000);
    await shot(`${L}-A8-created`);
    log("A8 after Enter:", await top());
    for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
      const [x, y] = spec.split(",").map(Number);
      await in2.click(x, y, { wait: 10_000 });
      await shot(`${L}-A9-activity-${x}x${y}`);
      log(`A9 activity (${x},${y}):`, await top());
    }
    if (process.env.ANSWER) {
      await in2.typeFast(process.env.ANSWER, 60);
      await in2.key("enter", 1, 12_000);
      await shot(`${L}-B0-answered`);
      log("B0 after answer:", await top());
    }
  }
  ctx.metrics.final = await in2.stats();
  if (process.env.SNAP_SLOT) {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    ctx.metrics.snapMs = Date.now() - t;
    log(`snapshot ${process.env.SNAP_SLOT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 170), `${Date.now() - t} ms`);
  }
}
