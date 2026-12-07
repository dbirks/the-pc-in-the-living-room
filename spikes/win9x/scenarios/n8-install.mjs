/*
 * Scenario N8: install a Win9x title in the browser, end to end, and capture the
 * installed state as a slot.
 *
 *   restore upstream factory state -> Ctrl+Esc probe (keyboard-only shell access?)
 *   -> hot-plug the title's data-only ISO -> Win98 Autoplay runs the disc launcher
 *   -> click [Install] -> walk the InstallShield wizard with Enter -> snapshot.
 *
 * Env: CD_URL CD_SIZE LABEL INS_X INS_Y ENTS WAIT STEPWAIT MAXSTEP SNAP(0/1)
 *      INSTALL_CMD (optional: what to put in C:\WINDOWS\WINSTART.BAT instead of
 *      clicking, used when the title has no Autorun entry)
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const LABEL = process.env.LABEL ?? "m69";
  const t0 = Date.now();
  const el = () => ev(() => window.__spike.text());
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await in2.geometry();
  ctx.metrics.desktopMs = Date.now() - t0;

  // 0. keyboard-only shell access: Ctrl+Esc must open the Start menu
  await in2.chord(["ctrl"], "esc");
  await ctx.page().waitForTimeout(2500);
  const menuRegion = await in2.region(2, 250, 170, 200);
  ctx.metrics.ctrlEsc = menuRegion;
  await shot(`${LABEL}-0-ctrlesc`);
  log("Ctrl+Esc -> region(2,250,170,200):", JSON.stringify(menuRegion).slice(0, 180));
  await in2.key("esc", 1, 1200);

  // 1. the disc: hot-plug and let Autoplay bring up the vendor launcher
  await ev((o) => window.emulator.set_cdrom(o), CD);
  const tCd = Date.now();
  let st = await in2.waitChange((s) => s.tealPct < 60, Number(process.env.WAIT ?? 60_000), 3000);
  ctx.metrics.autoplayMs = st.timeout ? null : Date.now() - tCd;
  log(`autoplay visible after ${Date.now() - tCd} ms`, JSON.stringify(st.s.top).slice(0, 130));
  await shot(`${LABEL}-1-autoplay`);

  // 2. start the installer: click the launcher's [Install]
  const IX = Number(process.env.INS_X ?? 171), IY = Number(process.env.INS_Y ?? 425);
  const aim = await in2.click(IX, IY, { wait: 4000 });
  ctx.metrics.installClickAim = aim;
  await ctx.page().waitForTimeout(Number(process.env.STEPWAIT ?? 20_000));
  await shot(`${LABEL}-2-after-click`);
  st = await in2.stats();
  log(`after click(${IX},${IY}) pointer at (${aim.x},${aim.y})`, JSON.stringify(st.top).slice(0, 130));

  // 3. walk the wizard with Enter (default button), screenshotting every page.
  //    Enter is only sent once the picture is *stable*, so we never skip a page
  //    that was still being painted or a progress bar that is still copying.
  const stable = async (maxMs = Number(process.env.STABLE_MS ?? 150_000)) => {
    let prev = null, same = 0, t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      const s = await in2.stats();
      const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
      same = sig === prev ? same + 1 : 0; prev = sig;
      if (same >= 3) return { stable: true, ms: Date.now() - t0 };
      await ctx.page().waitForTimeout(4000);
    }
    return { stable: false, ms: Date.now() - t0 };
  };
  ctx.metrics.stable = [];
  const steps = [];
  for (let i = 0; i < Number(process.env.MAXSTEP ?? 12); i++) {
    ctx.metrics.stable.push(await stable());
    await in2.key("enter", 1, 600);
    await ctx.page().waitForTimeout(Number(process.env.STEPWAIT ?? 18_000));
    const s = await in2.stats();
    steps.push({ i, teal: s.tealPct, top: s.top.slice(0, 4), mean: s.mean });
    await shot(`${LABEL}-3-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(s.top).slice(0, 150));
    const text = await el();
    if (i % 3 === 0) log(`   text: ${text.split("\n").filter(Boolean).slice(-3).join(" | ").slice(0, 200)}`);
  }
  ctx.metrics.steps = steps;
  ctx.metrics.installMs = Date.now() - t0;
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  await shot(`${LABEL}-4-final`);

  // 4. save the installed machine as a slot
  if (process.env.SNAP !== "0") {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), LABEL);
    ctx.metrics.snapMs = Date.now() - t;
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 300), `in ${Date.now() - t} ms`);
  }
}
