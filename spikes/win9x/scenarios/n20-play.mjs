/*
 * Scenario N20: play the installed title past its guards.
 *
 * The Finish page of the installer launches the game, and the game opens with
 *   Microsoft DirectDraw — "You must be running in 256 color mode or higher."
 * (shot m69-61-title.png). The guest boots in 640x480x16 (ADR 0009, evidence shot
 * 11-w98-desktop.png: the only display device is "Standard PCI Graphics Adapter
 * (VGA)"), so 256 colours has to be selected — and, if the stock driver cannot,
 * that is a hard builder requirement (ADR 0009 recipe line "set 640x480x256").
 *
 * This run: restore -> start the title -> dismiss the DirectDraw nag -> screenshot
 * whatever the game shows -> optionally raise the colour depth through
 * Display Properties -> create a player (the title's own Passport save) -> snapshot.
 *
 * Env: SLOT LABEL CD_URL CD_SIZE OK_X OK_Y FINISH_X FINISH_Y NP_X NP_Y PLAYER
 *      ACTIVITY SNAP_SLOT DEPTH(0/1) TAB_X TAB_Y PAL_X APPLY_X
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
  await shot(`${L}-80-start`);
  // dismiss whatever the Autoplay launcher put on top of the folder window
  for (const spec of (process.env.PRE_CLICKS ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 5000 });
    log(`pre-click (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 120));
  }
  log("start:", JSON.stringify((await in2.stats()).top).slice(0, 130));

  if (process.env.DEPTH !== "0") {
    // Display Properties -> Settings tab, then read the palette control from the shot
    await in2.rightClick(num("RC_X", 560), num("RC_Y", 330), { wait: 2500 });
    await shot(`${L}-81-ctxmenu`);
    await in2.type("p");
    await ctx.page().waitForTimeout(7000);
    await shot(`${L}-82-display-properties`);
    log("after Properties:", JSON.stringify((await in2.stats()).top).slice(0, 130));
    for (let i = 0; i < 4; i++) await in2.chord(["ctrl"], "tab", 80);
    await ctx.page().waitForTimeout(2500);
    await shot(`${L}-83-settings-tab`);
    if (process.env.PAL_X) {                            // open the palette combo
      await in2.click(num("PAL_X"), num("PAL_Y", 215), { wait: 2500 });
      await shot(`${L}-84-palette-open`);
      await in2.key("up", 1, 1000);
      await in2.key("enter", 1, 2500);
      await in2.click(num("APPLY_X", 470), num("APPLY_Y", 437), { wait: 9000 });
      await shot(`${L}-85-applied`);
      await in2.key("enter", 1, 9000);                   // Keep all settings?
      await shot(`${L}-86-kept`);
      log("after depth change:", JSON.stringify((await in2.stats()).top).slice(0, 130));
    }
    await in2.key("esc", 1, 2000);
  }

  // start the title from the installer's folder window: select, then Enter
  await in2.click(num("ICON_X", 237), num("ICON_Y", 158), { wait: 2500 });
  await in2.key("enter", 1, num("LAUNCH_WAIT", 55_000));
  await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 12_000 });   // DirectDraw nag
  await shot(`${L}-87-after-nag`);
  log("after nag:", JSON.stringify((await in2.stats()).top).slice(0, 140));
  let prev = null, same = 0;
  for (let i = 0; i < num("SHOTS", 8); i++) {
    await ctx.page().waitForTimeout(7000);
    const s = await in2.stats();
    await shot(`${L}-88-screen-${i}`);
    log(`screen ${i}`, JSON.stringify(s.top).slice(0, 130));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 2) break; } else same = 0;
    prev = sig;
  }
  if (process.env.PLAYER) {
    await in2.click(num("NP_X", 77), num("NP_Y", 155), { wait: 9000 });
    await shot(`${L}-89-newplayer`);
    await in2.typeFast(process.env.PLAYER, 45);
    await ctx.page().waitForTimeout(2500);
    await in2.key("enter", 1, 15_000);
    await shot(`${L}-90-player-created`);
    log("after player:", JSON.stringify((await in2.stats()).top).slice(0, 140));
    for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
      const [x, y] = spec.split(",").map(Number);
      await in2.click(x, y, { wait: 10_000 });
      await shot(`${L}-91-activity-${x}x${y}`);
      log(`activity (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
    }
    await in2.typeFast(process.env.ANSWER ?? "", 45);
    if (process.env.ANSWER) { await in2.key("enter", 1, 12_000); await shot(`${L}-92-answered`); }
  }
  ctx.metrics.final = await in2.stats();
  if (process.env.SNAP_SLOT) {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    ctx.metrics.snapMs = Date.now() - t;
    log(`snapshot ${process.env.SNAP_SLOT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 180), `${Date.now() - t} ms`);
  }
}
