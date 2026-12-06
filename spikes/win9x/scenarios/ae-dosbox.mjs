// Scenario AE: get an MS-DOS window inside Windows by double-clicking a desktop
// batch file, then run the installer from that prompt. Keyboard-only afterwards.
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
  await ctx.click(39, 425, { dbl: true });            // networking.bat on the desktop
  await ctx.page().waitForTimeout(10_000);
  await shot("ae0-bat");
  await ctx.key("enter", 1, 6000);                    // dismiss "press any key" / MS-DOS box
  await shot("ae1-after-enter");
  await ctx.type("d:", 150);
  await ctx.key("enter", 1, 4000);
  await ctx.type("setup", 150);
  await ctx.key("enter", 1, 30_000);
  await shot("ae2-setup");
  for (let i = 0; i < STEP; i++) {
    await ctx.page().waitForTimeout(12_000);
    await shot(`ae3-wizard-${i}`);
    log(`wizard ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 140));
    await ctx.key("enter", 1, 3500);
  }
  await ctx.page().waitForTimeout(40_000);
  await shot("ae4-final");
}
