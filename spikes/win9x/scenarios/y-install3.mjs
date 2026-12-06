// Scenario Y: finish the install with the (now working) mouse.
// restore -> hot-plug CD -> Cancel dialog -> My Computer -> Mb_46 (D:) ->
// Alt+D address bar -> d:\setup.exe -> Enter -> wizard advanced with Enter/Space.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-4-6/MB_46.iso",
               size: Number(process.env.CD_SIZE ?? 90447872) };
  const STEP = Number(process.env.STEP ?? 8);
  const CMD = process.env.CMD ?? "d:\\setup.exe";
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
  await shot("y0-mycomputer");
  await ctx.click(Number(process.env.CDX ?? 313), Number(process.env.CDY ?? 82), { dbl: true });   // Mb_46 (D:)
  await ctx.page().waitForTimeout(9000);
  await shot("y1-cd-open");
  await ctx.chord("alt", "d", 1200);                // focus + select the address bar
  await ctx.type(CMD, 120);
  await shot("y2-address-typed");
  await ctx.key("enter", 1, 30_000);
  await shot("y3-installer");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`y4-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 150));
    await ctx.key("enter", 1, 3500);                // default button
  }
  await ctx.page().waitForTimeout(40_000);
  await shot("y5-final");
  ctx.metrics.mem = await ev(() => window.__spike.memInfo());
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "installed");
  log("snap", JSON.stringify(ctx.metrics.snap).slice(0, 300));
}
