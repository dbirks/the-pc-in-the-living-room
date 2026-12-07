/*
 * Scenario N25: play the installed title, let it save *itself*, quit, and prove
 * the installation + the title's own save come back after a real browser restart.
 *
 * Flow learned from the screenshots of this spike:
 *   desktop shortcut "Mega Math Blaster" at (223,31) (the installer also made a
 *   Start Menu group) -> DirectDraw "256 color mode or higher" nag, OK at
 *   (320,257) -> the game's own player screen, yellow shapes on black at 16-bit
 *   colour, "New Player" blob at ~(77,155), name field + Enter.
 * Quit, then eject_cdrom() *before* save_state(): scenario n24 measured that a
 * mounted disc is copied into the slot byte for byte (478 MB vs 69 MB), and the
 * builder ships the ISO separately anyway.
 *
 * Env: SLOT LABEL CD_URL CD_SIZE ICON_X ICON_Y OK_X OK_Y NP_X NP_Y PLAYER ANSWER
 *      ACTIVITY SNAP_SLOT VERIFY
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
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 140);
  const waitGui = async () => {
    for (let i = 0; i < 60; i++) {
      await in2.geometry();
      const s0 = await in2.stats();
      if (s0.mode === "graphical" && s0.mean > 30) return;
      await ctx.page().waitForTimeout(2500);
    }
  };
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitGui();
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(8000);
  await in2.park();
  await shot(`${L}-E0-start`);
  log("E0:", await top());
  for (let i = 0; i < 4; i++) { await in2.chord(["alt"], "f4", 120); await ctx.page().waitForTimeout(3000); }
  await in2.key("enter", 1, 2000);
  await shot(`${L}-E1-desktop`);
  log("E1 desktop:", await top());

  if (process.env.VERIFY === "1") {
    // just look at the player screen and stop
    await in2.click(num("ICON_X", 223), num("ICON_Y", 31), { dbl: true, wait: num("LAUNCH_WAIT", 50_000) });
    await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 20_000 });
    await shot(`${L}-E2-verify-screen`);
    log("E2 verify:", await top());
    ctx.metrics.done = "verify-only";
    return;
  }

  // start the title from its desktop shortcut
  await in2.click(num("ICON_X", 223), num("ICON_Y", 31), { dbl: true, wait: num("LAUNCH_WAIT", 50_000) });
  await shot(`${L}-E3-launched`);
  log("E3 after launch:", await top());
  await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 20_000 });     // DirectDraw nag
  await shot(`${L}-E4-nag-dismissed`);
  log("E4:", await top());

  // the player screen: create a profile with the title's own mechanism
  await in2.click(num("NP_X", 77), num("NP_Y", 155), { wait: 12_000 });
  await shot(`${L}-E5-newplayer`);
  log("E5:", await top());
  await in2.typeFast(process.env.PLAYER ?? "PILOT", 45);
  await ctx.page().waitForTimeout(3000);
  await shot(`${L}-E6-named`);
  await in2.key("enter", 1, 18_000);
  await shot(`${L}-E7-created`);
  log("E7 after create:", await top());
  for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 12_000 });
    await shot(`${L}-E8-activity-${x}x${y}`);
    log(`E8 activity (${x},${y}):`, await top());
  }
  if (process.env.ANSWER) {
    await in2.typeFast(process.env.ANSWER, 60);
    await in2.key("enter", 1, 14_000);
    await shot(`${L}-E9-answered`);
    log("E9 after answer:", await top());
  }
  // quit the game so its own save is flushed, then eject before snapshotting
  await in2.key("esc", 2, 3000);
  await in2.chord(["alt"], "f4", 150);
  await ctx.page().waitForTimeout(15_000);
  await in2.key("enter", 1, 6000);                      // "are you sure?" -> Yes
  await shot(`${L}-F0-quit`);
  log("F0 after quit:", await top());
  await ev(() => { window.emulator.eject_cdrom(); return true; });
  await ctx.page().waitForTimeout(4000);
  const t = Date.now();
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? `${L}-saved`);
  ctx.metrics.snapMs = Date.now() - t;
  log(`F1 snapshot ${process.env.SNAP_SLOT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 170),
    `${Date.now() - t} ms`);

  // full browser restart
  await ctx.close();
  const t2 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateOpfs: `${process.env.SNAP_SLOT ?? `${L}-saved`}/state.bin` });
  ctx.metrics.restore2Ms = Date.now() - t2;
  await waitGui();
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(8000);
  await shot(`${L}-F2-restored-after-restart`);
  log(`F2 restore2 ${ctx.metrics.restore2.stateBytes} B / ${ctx.metrics.restore2Ms} ms:`, await top());
  // relaunch and photograph the player screen: is the profile still there?
  await in2.park();
  for (let i = 0; i < 3; i++) { await in2.chord(["alt"], "f4", 120); await ctx.page().waitForTimeout(3000); }
  await in2.click(num("ICON_X", 223), num("ICON_Y", 31), { dbl: true, wait: num("LAUNCH_WAIT", 50_000) });
  await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 20_000 });
  await shot(`${L}-F3-profile-after-restart`);
  log("F3 profile screen after restart:", await top());
}
