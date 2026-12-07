/*
 * Scenario N13: start the installed title from the folder window the installer left
 * open, by *select* + Enter (Win98's double-click timing is unreliable through a
 * relative PS/2 pointer: two clicks 180 ms apart are often not merged, and the
 * click+Enter route needs no double-click at all).
 * Env: SLOT LABEL CD_URL CD_SIZE ICON_X ICON_Y ACTIVITY KEYS SNAP SNAP_SLOT SHOTS
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69-play";
  const LABEL = process.env.LABEL ?? "m69";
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
  for (let i = 0; i < 4; i++) { await in2.key("esc", 1, 1200); await in2.chord(["alt"], "f4", 120); }
  await ctx.page().waitForTimeout(3000);
  await shot(`${LABEL}-50-clean`);
  log("clean desktop:", JSON.stringify((await in2.stats()).top).slice(0, 140));
  // select the shortcut, then Enter
  const aim = await in2.click(Number(process.env.ICON_X ?? 237), Number(process.env.ICON_Y ?? 158), { wait: 2500 });
  await shot(`${LABEL}-51-selected`);
  log("selected icon, pointer aimed at", JSON.stringify([aim.x, aim.y]));
  await in2.key("enter", 1, Number(process.env.WAIT ?? 50_000));
  await shot(`${LABEL}-52-launched`);
  log("after Enter:", JSON.stringify((await in2.stats()).top).slice(0, 150));
  let prev = null, same = 0;
  for (let i = 0; i < Number(process.env.SHOTS ?? 10); i++) {
    await ctx.page().waitForTimeout(8000);
    const s = await in2.stats();
    await shot(`${LABEL}-53-screen-${i}`);
    log(`screen ${i}`, JSON.stringify(s.top).slice(0, 130));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 3) break; } else same = 0;
    prev = sig;
  }
  for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 9000 });
    await shot(`${LABEL}-54-click-${x}x${y}`);
    log(`click (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  for (const k of (process.env.KEYS ?? "").split(",").filter(Boolean)) {
    if (k.startsWith("text:")) { await in2.typeFast(k.slice(5), 40); await ctx.page().waitForTimeout(2500); }
    else await in2.key(k, 1, 5000);
    await shot(`${LABEL}-55-key-${k}`);
    log(`key ${k}`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  await shot(`${LABEL}-56-final`);
  if (process.env.SNAP !== "0") {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? `${LABEL}-play`);
    ctx.metrics.snapMs = Date.now() - t;
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 240));
  }
}
