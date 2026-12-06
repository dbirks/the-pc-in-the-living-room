// Scenario B: full browser restart -> restore the Win98 desktop state from OPFS
// (proves exact-resume across a real process exit) -> launch the Math Blaster
// Ages 4-6 installer from the CD via Start/Run and screenshot the wizard.
export default async function (ctx) {
  const { launch, shot, metrics, log, ev, key, chord, type, waitDesktop } = ctx;
  const CD = { cdrom: "/media/math-blaster-4-6/MB_46.iso", cdromSize: 90447872 };
  await launch({ page: "boot-v86.html", blank: false });
  // --- exact resume of the desktop state captured by scenario A ---
  const r = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: "w98desktop/state.bin", ...CD });
  metrics.restore = r;
  log("restore", JSON.stringify(r));
  const st = await waitDesktop(90_000, 2000);
  metrics.restoredTeal = st.tealPct;
  metrics.restoredMs = st.ms;
  await shot("20-w98-restored-desktop");
  metrics.memRestored = await ev(() => window.__spike.memInfo());
  log("mem after restore", JSON.stringify(metrics.memRestored));

  // --- Start / Run -> d:\setup.exe ---
  await ctx.page().waitForTimeout(4000);           // let the shell settle
  await chord("win", "r");                          // Win+R
  await shot("21-run-dialog");
  const s1 = await ev(() => window.__spike.stats());
  log("after win+r", JSON.stringify(s1).slice(0, 200));
  await type("d:\\setup.exe", 55);
  await shot("22-run-dialog-typed");
  await key("enter");
  for (let i = 0; i < 12; i++) {
    await ctx.page().waitForTimeout(15_000);
    await shot(`23-installer-${String(i).padStart(2, "0")}`);
    log(`installer poll ${i}`, JSON.stringify(await ev(() => window.__spike.stats())).slice(0, 160));
  }
}
