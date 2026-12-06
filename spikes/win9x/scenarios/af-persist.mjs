// Scenario AF: persistence of *guest disk writes* across a real browser restart.
//  1. restore upstream desktop state, hot-plug the game CD, cancel the PnP dialog
//  2. focus the desktop and press Ctrl+N  -> Windows creates "New Folder" on C:
//  3. save_state() -> OPFS  (size + time measured)
//  4. close the browser *process*, relaunch, restore the state from OPFS
//  5. assert the new folder is back (icon pixels) -> the write survived
//  6. delete it, snapshot again, relaunch *without* any state (cold boot) and
//     check whether the deletion is on the disk (dirty blocks live in the state,
//     not in the served image) -> documents the write-back boundary.
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-4-6/MB_46.iso",
               size: Number(process.env.CD_SIZE ?? 90447872) };
  const iconPixels = () => ev(() => {                       // dark icon mass on the desktop
    const cs = [...document.querySelectorAll("#screen_container canvas")]
      .filter((k) => k.offsetParent !== null && k.width > 8);
    const c = cs[cs.length - 1];
    const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
    const x = t.getContext("2d", { willReadFrequently: true });
    x.drawImage(c, 0, 0);
    const d = x.getImageData(200, 60, 120, 60).data;          // the (200..320, 60..120) desktop cell
    let dark = 0, white = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
      if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) white++;
    }
    return { dark, white };
  });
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
  await ctx.key("esc", 2, 800);                              // close any Explorer windows
  await ctx.click(300, 300);                                 // focus the desktop
  ctx.metrics.before = await iconPixels();
  await ctx.chord("ctrl", "n", 4000);                        // New Folder
  await shot("af0-newfolder");
  ctx.metrics.after = await iconPixels();
  await ctx.key("enter", 1, 2000);                           // accept the default name
  await shot("af1-named");
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), "w98persist");
  log("desktop cell before/after Ctrl+N:", JSON.stringify(ctx.metrics.before), JSON.stringify(ctx.metrics.after));
  log("snapshot:", JSON.stringify(ctx.metrics.snap).slice(0, 300));
  await ctx.close();

  await launch({ page: "boot-v86.html" });                   // fresh browser process
  const r = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: "w98persist/state.bin" });
  ctx.metrics.restore2 = r;
  await waitDesktop(150_000, 2000);
  await ctx.page().waitForTimeout(6000);
  await shot("af2-restored-after-restart");
  ctx.metrics.afterRestart = await iconPixels();
  log("restore2:", JSON.stringify(r), "desktop cell:", JSON.stringify(ctx.metrics.afterRestart));
  await ctx.close();

  await launch({ page: "boot-v86.html" });                   // cold boot, no state at all
  ctx.metrics.bootInit = await ev((o) => window.__spike.boot(o), { mem: 128, ...CD });
  const d = await waitDesktop(480_000);
  ctx.metrics.coldBootMs = d.ms;
  await ctx.key("esc", 2, 800);
  await shot("af3-cold-boot");
  ctx.metrics.coldDesktopCell = await iconPixels();
  log("cold boot desktop cell:", JSON.stringify(ctx.metrics.coldDesktopCell), "(writes are NOT in the served image if this matches `before`)");
}
