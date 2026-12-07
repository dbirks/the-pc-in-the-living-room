/*
 * Scenario N54 — reach the Settings tab without geometry, read the palette dropdown, set
 * the deepest offered mode, and measure what the VGA device became.
 *
 * Why: three runs aimed at the Settings *tab* by coordinates (chord alt+s twice did nothing
 * at all, and the click offsets depend on where the property sheet cascaded — captions at
 * guest (3,8) in n48 and (69,22) in n47b/n53). A Win98 property sheet moves the selected tab
 * with Ctrl+Tab / Ctrl+Shift+Tab and wraps, so one chord from the Background tab lands on
 * Settings. From there Tab walks to the "Color quality" combo, which opens on Alt+Down.
 *
 *   node drive.mjs scenarios/n54-settings.mjs --port 9733 --profile .p-n9x
 *     SLOT=vesamit TABS=-1 CB_TABS=2 PICK=DOWN SNAP_SLOT=set256 APPLY=ok
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n54";
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "vesamit";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | distinct on-screen colours=${c.colors}`);
    return { v, c };
  };
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const bars = async () => (await ev(() => window.__spike.titleBars())).sort((p, q) => p.y - q.y);
  const runCmd = async (cmd, waitMs = 20000) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const isDesktop = (s) => s.mode === "graphical" && s.tealPct > 12;

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();
  for (let i = 0; i < 24; i++) {
    const s = await in2.stats();
    if (s.mode === "graphical" && s.mean > 25) break;
    await ctx.page().waitForTimeout(2500);
  }
  await wake();
  await mode("restored");
  // Close the windows the saved state left open, so the property sheet is the only thing
  // with focus and the first Tab lands where this file thinks it does.
  await runCmd("control desk.cpl", 15000);
  if (!(await bars()).length) throw new Error("Display Properties did not open");

  const tabs = num("TABS", -1);
  for (let i = 0; i < Math.abs(tabs); i++) {
    await in2.chord(tabs < 0 ? ["ctrl", "shift"] : ["ctrl"], "tab", 150);
    await ctx.page().waitForTimeout(1500);
  }
  await shot(`${L}-00-tab${tabs}`);
  await mode("after-tabs");

  // Walk to the Color quality combo. Tab stops on the Settings tab: the monitor preview is
  // not a tab stop, so it is Screen-area list -> Color quality combo -> (Advanced) etc.
  for (let i = 0; i < num("CB_TABS", 2); i++) await in2.key("tab", 1, 1200);
  await in2.chord(["alt"], "down", 150);                       // open the combo
  await ctx.page().waitForTimeout(2500);
  await shot(`${L}-01-combo-open`);
  await mode("combo-open");
  for (let i = 0; i < num("PICK_STEPS", 1); i++) await in2.key(process.env.PICK ?? "down", 1, 1200);
  await shot(`${L}-02-combo-picked`);
  await in2.key("enter", 1, 3000);                             // close the combo
  await mode("combo-chosen");
  await shot(`${L}-03-chosen`);

  if (process.env.APPLY === "ok") {
    await in2.key("enter", 1, 12000);                           // OK (applies and closes)
  } else {
    await in2.chord(["alt"], "a", 150);                         // Apply
    await ctx.page().waitForTimeout(8000);
  }
  await shot(`${L}-04-applied`);
  await mode("applied");
  await ctx.page().waitForTimeout(3000);
  await shot(`${L}-05-keep-prompt`);
  await in2.key("enter", 1, 12000);                             // Yes/Keep
  await shot(`${L}-06-kept`);
  ctx.metrics.kept = await mode("kept");

  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 130));
  }
  if (process.env.REBOOT === "1") {
    await runCmd("rundll32.exe user.exe,ExitWindowsExec", 9000);
    await in2.key("r", 1, 3000);
    await in2.key("enter", 1, 20000);
    const t = Date.now();
    await ctx.page().waitForTimeout(30000);
    for (let i = 0; i < 26; i++) {
      await ctx.page().waitForTimeout(6000);
      await wake();
      if ((await bars()).length) await in2.key("enter", 1, 5000);
      if (isDesktop(await in2.stats())) break;
    }
    ctx.metrics.rebootMs = Date.now() - t;
    await wake();
    await shot(`${L}-07-rebooted`);
    ctx.metrics.afterReboot = await mode("rebooted");
    if (process.env.SNAP_SLOT2) {
      ctx.metrics.snap2 = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT2);
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 130));
    }
  }
}
