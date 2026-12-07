/*
 * Scenario N12: start an installed title the way the *product* will — keyboard
 * navigation of the shell — then play and look for a native save.
 *   restore slot -> hot-plug disc -> Ctrl+Esc, 'p', Right, 'm', Enter, Enter
 *   (Start ▸ Programs ▸ <group> ▸ item) -> screenshots -> optional clicks/keys
 *   -> snapshot the slot.
 * Env: SLOT LABEL CD_URL CD_SIZE MENU_TYPE GROUP_KEY KEYS ACTIVITY SNAP SNAP_SLOT
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const LABEL = process.env.LABEL ?? "m69";
  const el = () => ev(() => window.__spike.text());
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(12_000);
  await in2.park();
  await in2.key("esc", 2, 1200);                     // drop the Autoplay launcher
  await ctx.page().waitForTimeout(2500);
  await shot(`${LABEL}-40-desktop`);
  log("desktop:", JSON.stringify((await in2.stats()).top).slice(0, 140));

  // Start ▸ Programs ▸ <group> ▸ <item>, typed
  await in2.chord(["ctrl"], "esc");
  await ctx.page().waitForTimeout(2000);
  await shot(`${LABEL}-41-startmenu`);
  log("start menu open:", JSON.stringify(await in2.region(2, 250, 170, 200)).slice(0, 120));
  await in2.type(process.env.MENU_TYPE ?? "p");
  await ctx.page().waitForTimeout(1200);
  await in2.key("right", 1, 1500);
  await shot(`${LABEL}-42-programs`);
  await in2.type(process.env.GROUP_KEY ?? "m");
  await ctx.page().waitForTimeout(1200);
  await in2.key("enter", 1, 2500);
  await shot(`${LABEL}-43-group`);
  await in2.key("enter", 1, Number(process.env.LAUNCH_WAIT ?? 45_000));
  let s = await in2.stats();
  await shot(`${LABEL}-44-launched`);
  log("after launch:", JSON.stringify(s.top).slice(0, 150), "text:", (await el()).slice(0, 60));

  // let the title/intro play out, screenshotting transitions
  let prev = null, same = 0;
  for (let i = 0; i < Number(process.env.SHOTS ?? 10); i++) {
    await ctx.page().waitForTimeout(8000);
    s = await in2.stats();
    await shot(`${LABEL}-45-screen-${i}`);
    log(`screen ${i}`, JSON.stringify(s.top).slice(0, 130));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 3) break; } else same = 0;
    prev = sig;
  }
  for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 8000 });
    await shot(`${LABEL}-46-click-${x}x${y}`);
    log(`click (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  for (const k of (process.env.KEYS ?? "").split(",").filter(Boolean)) {
    if (k.startsWith("text:")) { await in2.typeFast(k.slice(5), 40); await ctx.page().waitForTimeout(2500); }
    else await in2.key(k, 1, 5000);
    await shot(`${LABEL}-47-key-${k}`);
    log(`key ${k}`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  ctx.metrics.final = await in2.stats();
  await shot(`${LABEL}-48-final`);
  if (process.env.SNAP !== "0") {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? `${LABEL}-play`);
    ctx.metrics.snapMs = Date.now() - t;
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 240));
  }
}
