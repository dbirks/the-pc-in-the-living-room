// Scenario X: full install run with a working mouse.
// restore -> hot-plug CD -> Cancel Found Hardware -> My Computer -> MB_46 (D:) ->
// address bar -> d:\setup.exe -> InstallShield wizard advanced with Enter.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop, cursorNear } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-4-6/MB_46.iso",
               size: Number(process.env.CD_SIZE ?? 90447872) };
  const STEP = Number(process.env.STEP ?? 8);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  const st0 = await ev(() => window.__spike.stats());
  if ((st0.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
    const c = await ctx.click(320, 432);
    log("clicked Cancel ->", JSON.stringify(c));
    await ctx.page().waitForTimeout(5000);
  }
  await shot("x0-ready");
  await ctx.click(39, 47, { dbl: true });            // My Computer icon
  await ctx.page().waitForTimeout(6000);
  await shot("x1-mycomputer");
  const st1 = await ev(() => window.__spike.stats());
  log("after dblclick MC", JSON.stringify(st1).slice(0, 160));
  if (process.env.SUB < 2) return;
  await ctx.click(155, 305, { dbl: true });           // Mb_46 (D:)
  await ctx.page().waitForTimeout(8000);
  await shot("x2-cd-open");
  if (process.env.SUB < 3) return;
  await ctx.click(215, 170);                          // address bar combo
  await ctx.chord("ctrl", "a", 800);
  await ctx.type(process.env.CMD ?? "d:\\setup.exe", 110);
  await shot("x3-address-typed");
  await ctx.key("enter", 1, 25_000);
  await shot("x4-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`x5-wizard-${i}`);
    const s = await ev(() => window.__spike.stats());
    log(`wizard ${i}`, JSON.stringify(s).slice(0, 150));
    await ctx.key("enter", 1, 3000);
  }
  await ctx.page().waitForTimeout(30_000);
  await shot("x6-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap));
}
