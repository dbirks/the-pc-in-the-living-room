/*
 * Scenario N27: launch the installed title through the installer's own Finish page
 * ("Run Mega Math Blaster now" + Finish) — the desktop shortcut route is not needed
 * and the wizard's modal Finish page swallows Alt+F4 — then create a player with the
 * title's own Passport mechanism, quit, eject the disc (scenario n24: a mounted disc
 * is copied into save_state byte for byte) and snapshot.
 * Env: SLOT LABEL CD_URL CD_SIZE RADIO_X RADIO_Y FINISH_X FINISH_Y OK_X OK_Y
 *      NP_X NP_Y PLAYER ACTIVITY ANSWER SNAP_SLOT RESTART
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
      if (s0.mode === "graphical" && s0.mean > 20) return;
      await ctx.page().waitForTimeout(2500);
    }
  };
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitGui();
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(8000);
  await in2.park();
  await shot(`${L}-G0-start`);
  log("G0:", await top());
  for (let i = 0; i < 3; i++) {                     // Autoplay teaser / stray windows
    await in2.click(num("TEASER_X", 490), num("TEASER_Y", 44), { wait: 3000 });
  }
  await shot(`${L}-G1-teaser-closed`);
  // the installer's Finish page: choose "Run Mega Math Blaster now", then Finish
  await in2.click(num("RADIO_X", 167), num("RADIO_Y", 211), { wait: 2500 });
  await shot(`${L}-G2-radio`);
  await in2.click(num("FINISH_X", 320), num("FINISH_Y", 438), { wait: num("LAUNCH_WAIT", 60_000) });
  await shot(`${L}-G3-launched`);
  log("G3 after Finish:", await top());
  await in2.click(num("OK_X", 320), num("OK_Y", 257), { wait: 20_000 });        // DirectDraw nag
  await shot(`${L}-G4-nag`);
  log("G4:", await top());
  let prev = null, same = 0;
  for (let i = 0; i < num("SHOTS", 6); i++) {
    await ctx.page().waitForTimeout(8000);
    const s = await in2.stats();
    await shot(`${L}-G5-screen-${i}`);
    log(`G5 ${i}:`, JSON.stringify(s.top).slice(0, 120));
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    if (sig === prev) { if (++same >= 2) break; } else same = 0;
    prev = sig;
  }
  if (process.env.PLAYER) {
    await in2.click(num("NP_X", 77), num("NP_Y", 155), { wait: 12_000 });
    await shot(`${L}-G6-newplayer`);
    log("G6:", await top());
    await in2.typeFast(process.env.PLAYER, 50);
    await ctx.page().waitForTimeout(3000);
    await shot(`${L}-G7-named`);
    await in2.key("enter", 1, 20_000);
    await shot(`${L}-G8-created`);
    log("G8:", await top());
  }
  for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 12_000 });
    await shot(`${L}-G9-activity-${x}x${y}`);
    log(`G9 (${x},${y}):`, await top());
  }
  if (process.env.ANSWER) {
    await in2.typeFast(process.env.ANSWER, 60);
    await in2.key("enter", 1, 15_000);
    await shot(`${L}-H0-answered`);
    log("H0:", await top());
  }
  await in2.key("esc", 2, 3000);
  await shot(`${L}-H1-esc`);
  log("H1:", await top());
  await ev(() => { window.emulator.eject_cdrom(); return true; });
  await ctx.page().waitForTimeout(4000);
  const t = Date.now();
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? `${L}-saved`);
  ctx.metrics.snapMs = Date.now() - t;
  log(`H2 snapshot ${process.env.SNAP_SLOT} (disc ejected):`, JSON.stringify(ctx.metrics.snap).slice(0, 150), `${Date.now() - t} ms`);
  if (process.env.RESTART === "1") {
    await ctx.close();
    const t2 = Date.now();
    await launch({ page: "boot-v86.html" });
    ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o),
      { mem: 128, stateOpfs: `${process.env.SNAP_SLOT ?? `${L}-saved`}/state.bin` });
    ctx.metrics.restore2Ms = Date.now() - t2;
    await waitGui();
    await ev((o) => window.emulator.set_cdrom(o), CD);
    await ctx.page().waitForTimeout(8000);
    await shot(`${L}-H3-restored-after-restart`);
    log(`H3 restore2 ${ctx.metrics.restore2.stateBytes} B / ${ctx.metrics.restore2Ms} ms:`, await top());
  }
}
