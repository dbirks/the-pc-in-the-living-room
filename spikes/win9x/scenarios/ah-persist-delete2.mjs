// Scenario AH: prove guest disk writes survive a full browser restart, and that
// they live in the *state*, not in the served image.
// Artifact: the Sheep.exe desktop icon. Probe = ink pixels in its cell.
//   restore upstream state -> click the icon -> Delete -> confirm -> probe (0)
//   -> save_state -> OPFS -> close browser -> restore -> probe must still be 0
//   -> cold boot (no state) -> probe must be back (>0)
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
    let ink = 0, teal = 0, sel = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, gg, b] = [d[i], d[i + 1], d[i + 2]];
      if (Math.abs(gg - b) < 28 && gg > 105 && gg < 195 && r < 120 && gg - r > 35) teal++;
      else if (b > 90 && b - r > 60 && gg < 90) sel++;
      else ink++;
    }
    return { ink, teal, sel };
  }, [70, 158, 68, 70]);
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
  await ctx.click(105, 182);                        // Sheep.exe icon
  await ctx.page().waitForTimeout(2500);
  await shot("ah0-icon-clicked");
  ctx.metrics.pSelected = await probe();
  await ctx.key("del", 1, 6000);
  await shot("ah1-confirm-dialog");
  await ctx.key("enter", 1, 8000);
  ctx.metrics.p1 = await probe();
  await shot("ah2-after-delete");
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "w98sheep");
  log("probe idle/selected/deleted:", JSON.stringify(ctx.metrics.p0), JSON.stringify(ctx.metrics.pSelected), JSON.stringify(ctx.metrics.p1));
  log("snapshot:", JSON.stringify({ bytes: ctx.metrics.snap.stateBytes, ms: ctx.metrics.snap.saveMs,
      dirty: ctx.metrics.snap.disks?.[0]?.dirty, cached: ctx.metrics.snap.disks?.[0]?.cached }));
  await ctx.close();

  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: "w98sheep/state.bin" });
  await waitDesktop(150_000, 2000);
  await ctx.page().waitForTimeout(8000);
  ctx.metrics.p2 = await probe();
  await shot("ah3-restored-after-restart");
  log("after full browser restart + restore:", JSON.stringify(ctx.metrics.p2), "restore", JSON.stringify(ctx.metrics.restore2));
  await ctx.close();

  await launch({ page: "boot-v86.html" });
  ctx.metrics.bootInit = await ev((o) => window.__spike.boot(o), { mem: 128, ...CD });
  ctx.metrics.cold = await waitDesktop(480_000);
  await ctx.page().waitForTimeout(8000);
  ctx.metrics.p3 = await probe();
  await shot("ah4-cold-boot-no-state");
  log("cold boot (writes must be gone):", JSON.stringify(ctx.metrics.p3), "coldBootMs", ctx.metrics.cold.ms);
}
