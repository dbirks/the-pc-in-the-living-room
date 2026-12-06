// Scenario AG: prove guest disk writes survive a full browser restart via
// save_state()/OPFS/restore — and that they do NOT reach the served image.
// Probe = the Sheep.exe desktop icon: type-select 's', Delete, confirm.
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
      const isTeal = Math.abs(gg - b) < 28 && gg > 105 && gg < 195 && r < 120 && gg - r > 35;
      const isBlue = b > 90 && b - r > 60 && gg < 90;            // selection highlight
      if (isTeal) teal++; else if (isBlue) { } else ink++;
    }
    return { ink, teal, blue: w * h - ink - teal };
  }, [70, 160, 64, 64]);
  const dismiss = async () => {
    const st = await ev(() => window.__spike.stats());
    if ((st.top.find((t) => t.rgb === "192,192,192")?.pct ?? 0) > 4) {
      await ctx.click(320, 432); await ctx.page().waitForTimeout(5000);
    }
    await ctx.key("esc", 2, 700);
  };
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(25_000);
  await dismiss();
  ctx.metrics.probeBefore = await probe();
  await ctx.type("s", 200);                     // type-select Sheep.exe
  await ctx.page().waitForTimeout(1500);
  await shot("ag0-selected");
  ctx.metrics.probeSelected = await probe();
  await ctx.key("del", 1, 4000);                // Delete -> confirmation dialog
  await shot("ag1-confirm");
  await ctx.key("enter", 1, 6000);
  ctx.metrics.probeAfterDelete = await probe();
  await shot("ag2-deleted");
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "w98del");
  log("probe before/selected/after:", JSON.stringify(ctx.metrics.probeBefore),
      JSON.stringify(ctx.metrics.probeSelected), JSON.stringify(ctx.metrics.probeAfterDelete));
  log("snapshot:", JSON.stringify({ bytes: ctx.metrics.snap.stateBytes, ms: ctx.metrics.snap.saveMs,
      dirty: ctx.metrics.snap.disks?.[0]?.dirty }));
  await ctx.close();

  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: "w98del/state.bin" });
  await waitDesktop(150_000, 2000);
  await ctx.page().waitForTimeout(6000);
  await shot("ag3-restored-after-restart");
  ctx.metrics.probeRestored = await probe();
  await ctx.close();

  await launch({ page: "boot-v86.html" });
  ctx.metrics.bootInit = await ev((o) => window.__spike.boot(o), { mem: 128, ...CD });
  ctx.metrics.cold = await waitDesktop(480_000);
  await dismiss();
  await shot("ag4-cold-boot");
  ctx.metrics.probeCold = await probe();
  log("restored:", JSON.stringify(ctx.metrics.probeRestored), "cold:", JSON.stringify(ctx.metrics.probeCold));
}
