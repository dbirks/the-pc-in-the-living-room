/*
 * Scenario N16: the titles in this milestone check for 256 colours and refuse to
 * run on the stock guest (640x480 16-colour "Standard PCI Graphics Adapter (VGA)").
 * Look at what Display Properties ▸ Settings actually offers, through the desktop
 * context menu (right-click), and try to raise the palette.
 * Env: SLOT LABEL RC_X RC_Y TAB_X TAB_Y PAL_X PAL_Y APPLY_X APPLY_Y
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69-play";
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
  await in2.key("enter", 1, 2500);              // dismiss "requires 256 colours"
  await in2.key("esc", 2, 1200);
  await shot(`${LABEL}-0-start`);
  // desktop context menu -> Properties
  await in2.rightClick(Number(process.env.RC_X ?? 560), Number(process.env.RC_Y ?? 300), { wait: 2000 });
  await shot(`${LABEL}-1-contextmenu`);
  await in2.type("p");
  await ctx.page().waitForTimeout(6000);
  await shot(`${LABEL}-2-display-properties`);
  log("dialog:", JSON.stringify((await in2.stats()).top).slice(0, 140));
  // Settings tab
  await in2.click(Number(process.env.TAB_X ?? 419), Number(process.env.TAB_Y ?? 66), { wait: 3000 });
  await shot(`${LABEL}-3-settings-tab`);
  // colour palette dropdown, then 256 colours, Apply
  if (process.env.PAL_X) {
    await in2.click(Number(process.env.PAL_X), Number(process.env.PAL_Y), { wait: 2000 });
    await shot(`${LABEL}-4-palette-open`);
    await in2.key("up", 1, 800);                // one step up = 256 colours if 16 is current
    await in2.key("enter", 1, 2000);
    await shot(`${LABEL}-5-palette-set`);
  }
  if (process.env.APPLY_X) {
    await in2.click(Number(process.env.APPLY_X), Number(process.env.APPLY_Y), { wait: 6000 });
    await in2.key("enter", 1, 6000);            // "Keep all settings"
    await shot(`${LABEL}-6-applied`);
  }
  await in2.key("esc", 1, 2000);
  await shot(`${LABEL}-7-after`);
  ctx.metrics.final = await in2.stats();
  if (process.env.SNAP !== "0") {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? "m69-disp");
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 200));
  }
}
