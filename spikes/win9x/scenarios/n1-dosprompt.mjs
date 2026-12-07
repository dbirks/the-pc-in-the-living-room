// Scenario N1: reach a text input path that does not need the Run dialog:
// Start ▸ Programs ▸ MS-DOS Prompt, driven by clicks + arrow keys.
// Env: CD_URL CD_SIZE STARTX STARTY MENUX MENUY KEYS("down:6,enter") CMD
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SX = Number(process.env.STARTX ?? 23), SY = Number(process.env.STARTY ?? 468);
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  const st0 = await ev(() => window.__spike.stats());
  log("stats after cdrom", JSON.stringify(st0).slice(0, 200));
  if ((st0.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
    await ctx.click(320, 432);                        // Found New Hardware / Autoplay -> dismiss
    await ctx.page().waitForTimeout(5000);
    await shot("n1-0-dismissed");
  }
  await shot("n1-1-desktop");
  await ctx.click(SX, SY);                             // Start button
  await ctx.page().waitForTimeout(2500);
  await shot("n1-2-startmenu");
  if (process.env.MENUX) {
    await ctx.click(Number(process.env.MENUX), Number(process.env.MENUY));
    await ctx.page().waitForTimeout(2500);
    await shot("n1-3-programs");
  }
  if (process.env.SUBX) {
    await ctx.click(Number(process.env.SUBX), Number(process.env.SUBY));
    await ctx.page().waitForTimeout(4000);
    await shot("n1-4-doswin");
  }
  if (process.env.CMD) {
    await ctx.type(process.env.CMD, 90);
    await ctx.key("enter", 1, 12_000);
    await shot("n1-5-cmdout");
  }
  ctx.metrics.stats = await ev(() => window.__spike.stats());
}
