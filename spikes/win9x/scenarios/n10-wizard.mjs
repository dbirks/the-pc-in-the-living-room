/*
 * Scenario N10: click through an InstallShield 3 wizard to completion.
 * Enter does not advance this wizard (measured, scenario n8: 12 Enters, picture
 * frozen on the Welcome page), so the bottom-right default button is clicked
 * instead, after waiting for the picture to go stable (= copy finished).
 * Env: SLOT LABEL CD_URL CD_SIZE NEXT_X NEXT_Y MAXCLICKS SNAP SLOT_WRITE
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const LABEL = process.env.LABEL ?? "m69";
  const NX = Number(process.env.NEXT_X ?? 390), NY = Number(process.env.NEXT_Y ?? 438);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(8000);
  await in2.park();
  await in2.key("esc", 3, 1200);                       // close the leftover windows
  await ctx.page().waitForTimeout(3000);
  await shot(`${LABEL}-20-start`);
  const stable = async (maxMs = 300_000, every = 5000) => {
    let prev = null, same = 0, t0 = Date.now();
    for (;;) {
      const s = await in2.stats();
      const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
      same = sig === prev ? same + 1 : 0; prev = sig;
      if (same >= 3) return { stable: true, ms: Date.now() - t0 };
      if (Date.now() - t0 > maxMs) return { stable: false, ms: Date.now() - t0 };
      await ctx.page().waitForTimeout(every);
    }
  };
  const clicks = [];
  for (let i = 0; i < Number(process.env.MAXCLICKS ?? 14); i++) {
    const st = await stable();
    const a = await in2.click(NX, NY, { wait: 6000 });
    const s = await in2.stats();
    clicks.push({ i, stable: st, aim: [a.x, a.y], top: s.top.slice(0, 3), mean: s.mean });
    await shot(`${LABEL}-21-next-${i}`);
    log(`click ${i} at (${NX},${NY}) aimed (${a.x},${a.y}) after ${st.ms} ms`, JSON.stringify(s.top).slice(0, 120));
  }
  ctx.metrics.clicks = clicks;
  await shot(`${LABEL}-22-final`);
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  if (process.env.SNAP !== "0") {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SLOT_WRITE ?? `${LABEL}-wiz`);
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 240));
  }
}
