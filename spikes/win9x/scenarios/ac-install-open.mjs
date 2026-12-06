// Scenario AC: click into the My Computer list, type-select the CD, Enter,
// then type-select SETUP and Enter (File > Open semantics via double-click).
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: "/media/math-blaster-4-6/MB_46.iso", size: 90447872 };
  const STEP = Number(process.env.STEP ?? 10);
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
  await ctx.click(39, 47, { dbl: true });            // My Computer window
  await ctx.page().waitForTimeout(7000);
  await shot("ac0-mycomputer");
  await ctx.click(313, 82);                          // single click on Mb_46 (D:)
  await ctx.page().waitForTimeout(2500);
  await shot("ac1-cd-selected");
  await ctx.key("enter", 1, 14_000);                 // open the disc
  await shot("ac2-cd-open");
  await ctx.click(300, 240);                         // click into the file list
  await ctx.page().waitForTimeout(1500);
  await ctx.type("setup.exe", 150);                  // type-select SETUP.EXE
  await ctx.page().waitForTimeout(2000);
  await shot("ac3-setup-selected");
  await ctx.key("enter", 1, 35_000);                 // run it
  await shot("ac4-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`ac5-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 140));
    await ctx.key("enter", 1, 3500);
  }
  await ctx.page().waitForTimeout(45_000);
  await shot("ac6-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap).slice(0, 320));
}
