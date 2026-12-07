// Scenario N2: install a Win9x title with no shell automation at all.
// restore upstream factory state -> hot-plug the title's data-only ISO -> Win98
// Autoplay runs the disc's own launcher, whose [Install] button starts SETUP.EXE
// -> click it, then walk the InstallShield wizard with screenshots + Enter.
// Env: CD_URL CD_SIZE INS_X INS_Y SHOTS ENTERS LOOP WAIT LABEL
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const IX = Number(process.env.INS_X ?? 168), IY = Number(process.env.INS_Y ?? 426);
  const LABEL = process.env.LABEL ?? "n2";
  const t0 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  const tCd = Date.now();
  await ctx.page().waitForTimeout(Number(process.env.WAIT ?? 30_000));
  await shot(`${LABEL}-0-autorun`);
  log(`cdrom hot-plug -> autorun window in ${Date.now() - tCd} ms`);
  if (Number(process.env.CLICK ?? 1) === 1) {
    await ctx.click(IX, IY);                          // [Install]
    log(`clicked Install at (${IX},${IY})`);
  }
  await shot(`${LABEL}-1-after-install-click`);
  if (Number(process.env.ENTER0 ?? 1)) { await ctx.key("enter", 1, 25_000); await shot(`${LABEL}-1b-enter`); }
  const STEPS = Number(process.env.LOOP ?? 10), ENTERS = Number(process.env.ENTER ?? 1);
  for (let i = 0; i < STEPS; i++) {
    await ctx.page().waitForTimeout(Number(process.env.STEPWAIT ?? 20_000));
    const st = await ev(() => window.__spike.stats());
    log(`step ${i}`, JSON.stringify(st).slice(0, 130));
    await shot(`${LABEL}-2-step-${i}`);
    for (let e = 0; e < ENTERS; e++) {
      await ctx.key("enter", 1, 1500);
      await ctx.page().waitForTimeout(Number(process.env.WAIT_AFTER_ENTER ?? 8000));
    }
    await shot(`${LABEL}-3-after-enter-${i}`);
  }
  ctx.metrics.installMs = Date.now() - t0;
  ctx.metrics.stats = await ev(() => window.__spike.stats());
}
