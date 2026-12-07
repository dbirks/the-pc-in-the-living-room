/*
 * Scenario N11: launch an installed title from a saved slot, without the Autoplay
 * teaser in the way.
 *   restore slot -> hot-plug the disc (the installed game reads D:) -> close the
 *   vendor teaser (title-bar X) -> double-click the shortcut the installer left in
 *   the open Start-Menu folder window -> screenshot the game screens.
 * Env: SLOT LABEL CD_URL CD_SIZE X_CLOSE ICON_X ICON_Y WAIT SHOTS
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const LABEL = process.env.LABEL ?? "m69";
  const t0 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  ctx.metrics.restoreMs = Date.now() - t0;
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(14_000);
  await shot(`${LABEL}-30-restored`);
  log(`restored ${ctx.metrics.restore.stateBytes} B / ${ctx.metrics.restoreMs} ms`,
    JSON.stringify((await in2.stats()).top).slice(0, 120));
  // close the autoplay teaser window (title bar X)
  await in2.click(Number(process.env.X_CLOSE ?? 490), 44, { wait: 4000 });
  await shot(`${LABEL}-31-teaser-closed`);
  // double-click the shortcut in the installer's folder window
  await in2.click(Number(process.env.ICON_X ?? 75), Number(process.env.ICON_Y ?? 165),
    { dbl: true, wait: Number(process.env.WAIT ?? 60_000) });
  await shot(`${LABEL}-32-launched`);
  log("after shortcut:", JSON.stringify((await in2.stats()).top).slice(0, 150));
  const seen = [];
  let prev = null, same = 0;
  for (let i = 0; i < Number(process.env.SHOTS ?? 8); i++) {
    await ctx.page().waitForTimeout(8000);
    const s = await in2.stats();
    seen.push(s.top.slice(0, 3));
    await shot(`${LABEL}-33-screen-${i}`);
    log(`screen ${i}`, JSON.stringify(s.top).slice(0, 130));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 2) break; } else same = 0;
    prev = sig;
  }
  ctx.metrics.screens = seen;
  if (process.env.SNAP !== "0") {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SLOT_WRITE ?? `${LABEL}-play`);
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 240));
  }
}
