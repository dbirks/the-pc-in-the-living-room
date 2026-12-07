/*
 * Scenario N22: can this guest reach 640x480x256 at all? Both titles check the
 * colour depth and stop at a guard dialog, so the answer decides whether a Win9x
 * title is playable on the stock guest.
 * No CD is mounted here (Autoplay would cover the desktop): close every window
 * with Alt+F4/Esc, right-click the *desktop*, open Properties, walk to the
 * Settings tab and photograph it.
 * Env: SLOT LABEL RC_X RC_Y TAB_X TAB_Y PAL_X PAL_Y APPLY_X APPLY_Y SNAP_SLOT
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const num = (k, d) => Number(process.env[k] ?? d);
  const L = process.env.LABEL ?? "dp";
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 130);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateOpfs: `${process.env.SLOT ?? "m69"}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await in2.park();
  await shot(`${L}-C0-start`);
  log("C0:", await top());
  for (let i = 0; i < 5; i++) { await in2.chord(["alt"], "f4", 120); await ctx.page().waitForTimeout(3500); }
  await in2.key("enter", 2, 1500);
  await shot(`${L}-C1-desktop`);
  log("C1 desktop after Alt+F4 x5:", await top());
  await in2.rightClick(num("RC_X", 560), num("RC_Y", 400), { wait: 2500 });
  await shot(`${L}-C2-ctxmenu`);
  if (process.env.MENU_X) await in2.click(num("MENU_X"), num("MENU_Y", 371), { wait: 6000 });
  else await in2.type("p");
  await ctx.page().waitForTimeout(8000);
  await shot(`${L}-C3-properties`);
  log("C3 properties:", await top());
  for (let i = 0; i < 4; i++) await in2.chord(["ctrl"], "tab", 90);
  await ctx.page().waitForTimeout(3000);
  await shot(`${L}-C4-settings-tab`);
  if (process.env.TAB_X) {
    await in2.click(num("TAB_X"), num("TAB_Y", 66), { wait: 3000 });
    await shot(`${L}-C5-tab-clicked`);
  }
  if (process.env.PAL_X) {
    await in2.click(num("PAL_X"), num("PAL_Y", 215), { wait: 2500 });
    await shot(`${L}-C6-palette-open`);
    await in2.key("up", 1, 1200);
    await in2.key("enter", 1, 2500);
    await in2.click(num("APPLY_X", 470), num("APPLY_Y", 437), { wait: 10_000 });
    await shot(`${L}-C7-applied`);
    await in2.key("enter", 1, 10_000);
    await shot(`${L}-C8-kept`);
    log("C8 after keep:", await top());
  }
  if (process.env.SNAP_SLOT) {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 160), `${Date.now() - t} ms`);
  }
}
