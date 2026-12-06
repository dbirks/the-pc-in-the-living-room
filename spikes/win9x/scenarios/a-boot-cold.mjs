// Scenario A: cold-boot the v86 Win98 SE guest from local partfiles, prove the
// desktop paints, dismiss the new-hardware wizard, then capture save_state() and
// measure its size (the ADR's "is a state file an acceptable persistence unit?"
// question at memory_size=128 MiB).
export default async function (ctx) {
  const { launch, shot, waitDesktop, metrics, log, key, ev, mem } = ctx;
  const CD = { cdrom: "/media/math-blaster-4-6/MB_46.iso", cdromSize: 90447872 };
  await launch({ page: "boot-v86.html" });
  metrics.bootInit = await ev((o) => window.__spike.boot(o), { mem: 128, ...CD });
  const d = await waitDesktop(480_000);
  metrics.coldBootDesktopMs = d.ms;
  metrics.desktop = d.stats;
  await shot("11-w98-desktop");
  // New-hardware wizard pops up on a cold boot of this image (VBE Miniport).
  for (let i = 0; i < 3; i++) { await key("esc"); }
  await ctx.page().waitForTimeout(3000);
  await shot("12-w98-desktop-dismissed");
  metrics.statsAfterEsc = await ev(() => window.__spike.stats());
  metrics.mem = await mem();
  log("desktop", d.ms, "ms teal", d.tealPct, "%");
  const snap = await ev((p) => window.__spike.snapshot(p), "w98desktop");
  metrics.snapshot = snap;
  log("snapshot", JSON.stringify(snap));
  await shot("13-w98-snapshotted");
}
