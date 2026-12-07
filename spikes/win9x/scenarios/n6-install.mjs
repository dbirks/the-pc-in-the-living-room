/*
 * Scenario N6: install a Win9x title end to end with NO shell automation.
 *  restore upstream factory state -> hot-plug the data-only ISO -> Win98 Autoplay
 *  runs the disc's own launcher -> Enter/click [Install] -> walk the InstallShield
 *  wizard with Enter (default button), screenshotting every step.
 * Env: CD_URL CD_SIZE LABEL ENTER_KEY(1/0) INS_X INS_Y MAXSTEP
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx, { gain: Number(process.env.GAIN ?? 2) });
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const LABEL = process.env.LABEL ?? "n6";
  const t0 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(Number(process.env.WAIT ?? 30_000));
  await in2.geometry();
  const st = await in2.stats();
  const black = () => (st.top.find((t) => t.rgb === "0,0,0")?.pct ?? 0);
  log(`autorun up? teal=${st.tealPct}% black=${black()}% after ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  ctx.metrics.autoplay = { ms: Date.now() - t0, stats: st };
  await shot(`${LABEL}-0-autoplay`);
  const steps = [];
  const tryAdvance = async (how) => {
    if (how === "enter") await in2.key("enter", 1, 400);
    else await in2.click(Number(process.env.INS_X ?? 171), Number(process.env.INS_Y ?? 425), { wait: 2500 });
    await ctx.page().waitForTimeout(Number(process.env.STEPWAIT ?? 20_000));
    const s = await in2.stats();
    await shot(`${LABEL}-step-${steps.length}-${how}`);
    const b = s.top.find((t) => t.rgb === "0,0,0")?.pct ?? 0;
    steps.push({ how, teal: s.tealPct, black: b, gray: s.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0 });
    log(`step ${steps.length} via ${how}: teal=${s.tealPct} black=${b}`, JSON.stringify(s.top).slice(0, 120));
    return s;
  };
  // 1. the launcher: Enter = default [Install]; if the art is still there, click it
  let s = await tryAdvance(process.env.ENTER_KEY === "0" ? "click" : "enter");
  if ((s.top.find((t) => t.rgb === "0,0,0")?.pct ?? 0) > 12) s = await tryAdvance("click");
  // 2. wizard: press Enter until the teaser art is gone and the screen settles
  for (let i = 0; i < Number(process.env.MAXSTEP ?? 12); i++) {
    const b = s.top.find((t) => t.rgb === "0,0,0")?.pct ?? 0;
    if (b > 12) { log("launcher art still up; stop"); break; }
    s = await tryAdvance("enter");
  }
  ctx.metrics.steps = steps;
  ctx.metrics.installMs = Date.now() - t0;
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
}
