// Scenario AD: double-click the CD by its measured coordinates, then type-select
// SETUP.EXE inside the disc window and Enter. Wizard advanced with Enter.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-4-6/MB_46.iso",
               size: Number(process.env.CD_SIZE ?? 90447872) };
  const STEP = Number(process.env.STEP ?? 10);
  const DX = Number(process.env.DX ?? 313), DY = Number(process.env.DY ?? 82);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  const st0 = await ev(() => window.__spike.stats());
  if ((st0.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
    await ctx.click(320, 432);
    await ctx.page().waitForTimeout(5000);
  }
  await ctx.click(39, 47);                            // select My Computer
  await ctx.key("enter", 1, 9000);                    // open it (keyboard!)
  await shot("ad0-mycomputer");
  await ctx.key("tab", 1, 1500);                      // focus the contents view
  await ctx.type("mb_46", 150);                       // type-select the CD
  await ctx.page().waitForTimeout(2000);
  await ctx.key("enter", 1, 15_000);                  // open the disc
  await shot("ad1-cd");
  await ctx.click(DX, DY, { dbl: true });              // double-click the CD icon (fallback)
  await ctx.page().waitForTimeout(15_000);
  await shot("ad2-cd-window");
  await ctx.type("setup", 150);                       // type-select SETUP.EXE
  await ctx.page().waitForTimeout(2000);
  await ctx.key("enter", 1, 40_000);                  // run it
  await shot("ad3-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`ad4-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 140));
    await ctx.key("enter", 1, 3500);
  }
  await ctx.page().waitForTimeout(45_000);
  await shot("ad5-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap).slice(0, 320));
}
