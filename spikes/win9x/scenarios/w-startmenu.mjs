// Scenario W: verify what a Start-button click does (single click + screenshot).
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop, cursor } = ctx;
  const CD = { url: "/media/math-blaster-4-6/MB_46.iso", size: 90447872 };
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  const st0 = await ev(() => window.__spike.stats());
  if ((st0.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
    await ctx.click(320, 432);
    await ctx.page().waitForTimeout(5000);
  }
  log("cursor hits before:", JSON.stringify((await cursor()).slice(0, 6)));
  await ctx.guestMove(320, 240);
  log("cursor after move to (320,240):", JSON.stringify((await cursor()).slice(0, 6)));
  await shot("w0-move320");
  await ctx.guestMove(23, 468);
  log("cursor after move to Start:", JSON.stringify((await cursor()).slice(0, 6)));
  await shot("w1-aim-start");
  await ctx.page().mouse.down(); await ctx.page().waitForTimeout(120); await ctx.page().mouse.up();
  await ctx.page().waitForTimeout(3000);
  await shot("w2-start-clicked");
  log("stats after click", JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 220));
}
