// Scenario Z: type-select + Enter (the folder view swallows keystrokes as
// type-ahead, which is exactly what we want).
// My Computer -> "Mb_46" -> Enter -> "setup" -> Enter -> wizard with Enter.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-4-6/MB_46.iso",
               size: Number(process.env.CD_SIZE ?? 90447872) };
  const STEP = Number(process.env.STEP ?? 10);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  const st0 = await ev(() => window.__spike.stats());
  if ((st0.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
    await ctx.click(320, 432);                     // Found Hardware dialog -> Cancel
    await ctx.page().waitForTimeout(5000);
  }
  await ctx.click(39, 47, { dbl: true });           // My Computer
  await ctx.page().waitForTimeout(6000);
  await ctx.type("Mb_46", 120);                     // type-select the CD
  await ctx.page().waitForTimeout(1500);
  await shot("z0-selected-cd");
  await ctx.key("enter", 1, 10_000);                // open it
  await shot("z1-cd-open");
  await ctx.type("setup", 140);                     // type-select SETUP.EXE
  await ctx.page().waitForTimeout(1500);
  await shot("z2-selected-setup");
  await ctx.key("enter", 1, 30_000);                // run it
  await shot("z3-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`z4-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 140));
    await ctx.key("enter", 1, 3500);
  }
  await ctx.page().waitForTimeout(45_000);
  await shot("z5-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap).slice(0, 300));
}
