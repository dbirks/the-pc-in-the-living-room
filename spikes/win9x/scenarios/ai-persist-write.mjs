// Scenario AI: persistence of a *visible* guest disk write across a browser restart.
// Write = create a folder on the desktop through the right-click context menu
// (New -> Folder), which is a real C:\WINDOWS\DESKTOP write.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: "/media/math-blaster-4-6/MB_46.iso", size: 90447872 };
  const probe = () => ev(([x, y, w, h]) => {
    const cs = [...document.querySelectorAll("#screen_container canvas")]
      .filter((k) => k.offsetParent !== null && k.width > 8);
    const c = cs[cs.length - 1];
    const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
    const g = t.getContext("2d", { willReadFrequently: true });
    g.drawImage(c, 0, 0);
    const d = g.getImageData(x, y, w, h).data;
    let ink = 0, teal = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, gg, b] = [d[i], d[i + 1], d[i + 2]];
      if (Math.abs(gg - b) < 28 && gg > 105 && gg < 195 && r < 120 && gg - r > 35) teal++;
      else ink++;
    }
    return { ink, teal };
  }, [130, 40, 80, 80]);                       // free desktop cell right of row 1
  const dismiss = async () => {
    const st = await ev(() => window.__spike.stats());
    if ((st.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
      await ctx.click(320, 432); await ctx.page().waitForTimeout(5000);
    }
  };
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  await dismiss();
  ctx.metrics.p0 = await probe();
  // right-click empty desktop -> context menu -> New -> Folder
  await ctx.page().mouse.click(400, 300, { button: "right" });
  await ctx.page().waitForTimeout(2500);
  await shot("ai0-context-menu");
  await ctx.click(452, 431);                          // "New" (measured from ai0)
  await ctx.page().waitForTimeout(2000);
  await shot("ai1-new-submenu");
  await ctx.click(560, 435);                          // "Folder"
  await ctx.page().waitForTimeout(4000);
  await ctx.key("enter", 1, 3000);                    // keep the default name
  ctx.metrics.p1 = await probe();
  await shot("ai2-folder-created");
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "w98folder");
  log("probe before/after write:", JSON.stringify(ctx.metrics.p0), JSON.stringify(ctx.metrics.p1));
  log("snapshot:", JSON.stringify({ bytes: ctx.metrics.snap.stateBytes, ms: ctx.metrics.snap.saveMs,
      dirty: ctx.metrics.snap.disks?.[0]?.dirty }));
  await ctx.close();
}
