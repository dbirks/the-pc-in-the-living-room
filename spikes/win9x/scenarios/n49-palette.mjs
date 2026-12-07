/*
 * Scenario N49 — set the palette to 256 colours from Display Properties, then verify it in
 * v86's own VGA device and make it survive a reboot.
 *
 * n47b proved the *driver* half: after pointing Services\Class\Display\0000 at the guest's
 * installed VBE Miniport, the Settings tab reads "Default Monitor on VBE Miniport - Standard
 * PCI Graphics Adapter (VGA)" and the key survived two Windows-driven restarts — but the
 * Colors combo still said "16 Colors" and DISPI was still dark, i.e. the mode was never
 * applied. So this run does what a parent would do: open the combo, pick 256 Colour, Apply,
 * and answer "Keep changes" inside the 15-second countdown, then re-read DISPI and the
 * distinct-colour count.
 *
 * Geometry, calibrated on shots/n48-00-settings-tab.png (guest = image/1.28 with the canvas
 * starting at CSS y=31, cross-checked against titleBars()): Settings tab = caption +356/+33
 * (worked: the tab switched), the Colors combo arrow = caption +99/+201. Both are env
 * overridable because the dialog cascades and the numbers come from a screenshot, not from
 * the widget.
 *
 *   node drive.mjs scenarios/n49-palette.mjs --port 9733 --profile .p-n9x
 *     SLOT=vbemp8 SNAP_SLOT=pal256 REBOOT=1
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n49";
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "vbemp8";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `| distinct on-screen colours=${c.colors} top8=${JSON.stringify(c.top?.slice(0, 4))}`);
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

  await runCmd("control desk.cpl", 15000);
  let b = await bars();
  if (!b.length) throw new Error("Display Properties never opened");
  const cap = b[0];
  await in2.click(cap.x + num("TABX", 356), cap.y + num("TABY", 33), { wait: 4000 });   // Settings
  await shot(`${L}-00-settings`);
  await mode("settings-tab");

  // open the Colors combo
  await in2.click(cap.x + num("CBX", 77), cap.y + num("CBY", 202), { wait: 2500 });
  await shot(`${L}-01-combo-open`);
  // Win98 lists 16 Colors, 256 Colour, High Colour, True Colour(24-bit), True Colour(32-bit)
  // top-down, with the current one highlighted; one Down lands on 256 Colour.
  const steps = num("STEPS", 1);
  for (let i = 0; i < steps; i++) await in2.key("down", 1, 1200);
  await shot(`${L}-02-combo-highlighted`);
  await in2.key("enter", 1, 3000);                       // close the combo with that choice
  await shot(`${L}-03-combo-chosen`);
  await mode("after-combo");
  await in2.click(cap.x + num("APX", 315), cap.y + num("APY", 335), { wait: 6000 });      // Apply
  await shot(`${L}-04-applied`);
  await mode("after-apply");
  // "Display Settings Changed — are you sure you want to keep this display setting?" has a
  // 15-second countdown and defaults to Yes; Enter answers it.
  await ctx.page().waitForTimeout(4000);
  await shot(`${L}-05-keep-prompt`);
  await in2.key("enter", 1, 12000);
  await shot(`${L}-06-kept`);
  ctx.metrics.kept = await mode("kept");

  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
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
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 140));
    }
  }
}
