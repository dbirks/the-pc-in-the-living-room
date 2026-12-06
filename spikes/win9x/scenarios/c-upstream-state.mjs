// Scenario C: restore the *upstream* Win98 state (shipped as .bin.zst, served from
// our own origin) with no CD in the construction options, then hot-plug the Math
// Blaster CD via set_cdrom(). Also answers "is the shell/taskbar up?" — the
// upstream state is what a builder would capture.
export default async function (ctx) {
  const { launch, shot, metrics, log, ev, waitDesktop } = ctx;
  await launch({ page: "boot-v86.html" });
  const r = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  metrics.restoreUpstream = r;
  log("restore(upstream state)", JSON.stringify(r));
  const st = await waitDesktop(120_000, 2000);
  metrics.teal = st.tealPct;
  await ctx.page().waitForTimeout(8000);
  await shot("30-upstream-state-desktop");
  metrics.stats = await ev(() => window.__spike.stats());
  // taskbar present? bottom band should be ~192,192,192 grey
  metrics.bottomBand = await ev(() => {
    const c = [...document.querySelectorAll("#screen_container canvas")].pop();
    const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
    const x = t.getContext("2d", { willReadFrequently: true });
    x.drawImage(c, 0, 0);
    const row = x.getImageData(0, c.height - 12, c.width, 1).data;
    const hist = new Map();
    for (let i = 0; i < row.length; i += 4) {
      const k = `${row[i]},${row[i + 1]},${row[i + 2]}`;
      hist.set(k, (hist.get(k) || 0) + 1);
    }
    return [...hist.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  });
  log("bottom row", JSON.stringify(metrics.bottomBand));

  // hot-plug the CD
  const t0 = Date.now();
  const cd = await ev(async (o) => {
    await window.emulator.set_cdrom({ url: o.url, size: o.size });
    return { ok: true, ms: 0 };
  }, { url: "/media/math-blaster-4-6/MB_46.iso", size: 90447872 });
  metrics.cdInsertMs = Date.now() - t0;
  log("set_cdrom", JSON.stringify(cd), "in", metrics.cdInsertMs, "ms");
  await ctx.page().waitForTimeout(15_000);
  await shot("31-after-cd-insert");
  await ctx.key("enter");                    // dismiss any PnP bubble
  await ctx.page().waitForTimeout(5000);
  await shot("32-after-enter");
  await ctx.chord("win", "r");
  await ctx.page().waitForTimeout(3000);
  await shot("33-run-dialog");
  metrics.afterWinR = await ev(() => window.__spike.stats());
  await ctx.type("d:\\setup.exe", 60);
  await shot("34-run-typed");
  await ctx.key("enter");
  for (let i = 0; i < 10; i++) {
    await ctx.page().waitForTimeout(15_000);
    await shot(`35-installer-${String(i).padStart(2, "0")}`);
    log(`poll ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 170));
  }
}
