// Scenario AB: keyboard-only after one click, using Explorer type-select + Enter.
//  click My Computer icon -> Enter -> type "mb_46" -> Enter -> type "setup" -> Enter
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
    await ctx.click(320, 432);
    await ctx.page().waitForTimeout(5000);
  }
  await ctx.click(39, 47);                          // select My Computer
  await ctx.key("enter", 1, 8000);
  await shot("ab0-mycomputer");
  await ctx.type("mb_46", 140);                     // type-select the CD row
  await ctx.page().waitForTimeout(1500);
  await ctx.key("enter", 1, 12_000);                // open the disc
  await shot("ab1-cd");
  await ctx.type("setup", 140);                     // type-select SETUP.EXE
  await ctx.page().waitForTimeout(1500);
  await ctx.key("enter", 1, 30_000);                // run it
  await shot("ab2-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`ab3-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 140));
    await ctx.key("enter", 1, 3500);
  }
  await ctx.page().waitForTimeout(45_000);
  await shot("ab4-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap).slice(0, 320));
}
