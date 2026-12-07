/*
 * Scenario N16b: raise the guest to 640x480x256 from inside Windows — both titles
 * in this milestone check the colour depth and refuse to start ("Microsoft
 * DirectDraw: You must be running in 256 color mode or higher", shot
 * m69-61-title.png), and ADR 0009's builder recipe already lists 640x480x256 as a
 * build step. Route: right-click desktop -> Properties -> Settings tab -> Color
 * Palette -> Apply -> Keep. Screenshot after every step so the click coordinates
 * can be corrected from the images.
 * Env: SLOT LABEL RC_X RC_Y TAB_X TAB_Y PAL_X APPLY_X KEEP_SNAP
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69-saved";
  const LABEL = process.env.LABEL ?? "disp";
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
  await in2.key("enter", 2, 1500);                      // dismiss error/OK dialogs
  await in2.key("esc", 2, 1500);
  await shot(`${LABEL}-70-start`);
  await in2.rightClick(Number(process.env.RC_X ?? 560), Number(process.env.RC_Y ?? 330), { wait: 2500 });
  await shot(`${LABEL}-71-ctxmenu`);
  await in2.type("p");
  await ctx.page().waitForTimeout(7000);
  await shot(`${LABEL}-72-properties`);
  log("properties:", JSON.stringify((await in2.stats()).top).slice(0, 140));
  for (let i = 0; i < 4; i++) await in2.chord(["ctrl"], "tab", 90);
  await ctx.page().waitForTimeout(3000);
  await shot(`${LABEL}-73-settings-tab`);
  if (process.env.TAB_X) {
    await in2.click(Number(process.env.TAB_X), Number(process.env.TAB_Y ?? 66), { wait: 3000 });
    await shot(`${LABEL}-74-tab-clicked`);
  }
  if (process.env.PAL_X) {
    await in2.click(Number(process.env.PAL_X), Number(process.env.PAL_Y ?? 215), { wait: 2500 });
    await shot(`${LABEL}-75-palette-open`);
    await in2.key("up", 1, 900);                        // one notch up = more colours
    await in2.key("enter", 1, 2500);
    await shot(`${LABEL}-76-palette-set`);
  }
  if (process.env.APPLY_X) {
    await in2.click(Number(process.env.APPLY_X), Number(process.env.APPLY_Y ?? 437), { wait: 8000 });
    await shot(`${LABEL}-77-applied`);
    await in2.key("enter", 1, 8000);                    // "Keep all settings"
    await shot(`${LABEL}-78-kept`);
  }
  ctx.metrics.after = await in2.stats();
  log("final:", JSON.stringify(ctx.metrics.after.top).slice(0, 160));
  if (process.env.KEEP_SNAP) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.KEEP_SNAP);
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 160));
  }
}
