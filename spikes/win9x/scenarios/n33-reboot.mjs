/*
 * Scenario N33 — restart the guest from a saved slot and measure what the display became.
 *
 * `emulator.restart()` resets the CPU, so Windows boots again from the *same* hard-disk
 * state — including the dirty hda blocks that live in the browser (v86 has no writable
 * server side), which is exactly what save_state() captured. That is the honest version of
 * "the driver survives a restart": the files, the registry and the INF are all in the slot.
 *
 *   node drive.mjs scenarios/n33-reboot.mjs --port 9733 --profile .p-n9x
 *     SLOT=drv SNAP_SLOT=drv2 SET_MODE=1      SET_MODE opens desk.cpl and picks the palette
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n33";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "drv";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} vram=${v.vramBytes} | on-screen colours=${c.colors}`);
    return v;
  };
  const runCmd = async (cmd, waitMs) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };

  await launch({ page: "boot-v86.html" });
  await ev(() => {
    try {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    } catch {}
  });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 40; i++) {
    const s = await in2.stats();
    if (s.mode === "graphical") break;
    await ctx.page().waitForTimeout(2000);
  }
  await shot(`${L}-00-restored`);
  await mode("restored");

  if (process.env.DO_RESTART !== "0") {
    const t = Date.now();
    await ev(() => window.emulator.restart());
    // Win98 SE on this image: text-mode boot, then the desktop. Poll for a graphical mode.
    let up = null;
    for (let i = 0; i < 90; i++) {
      await ctx.page().waitForTimeout(3000);
      const s = await in2.stats();
      const v = await ev(() => window.__spike.vgaInfo());
      if (s.mode === "graphical" && (v.enabled || s.mean > 90)) { up = { s, v, i }; break; }
    }
    ctx.metrics.bootMs = Date.now() - t;
    log(`booted in ${ctx.metrics.bootMs} ms`, JSON.stringify(up?.s?.top ?? []).slice(0, 130));
    await shot(`${L}-01-desktop`);
    await mode("after-reboot");
    await ev(() => {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    });
    await runCmd("control desk.cpl,,4", 14000);           // Display Properties
    await shot(`${L}-02-desk`);
    await mode("desk-tab");
    if (process.env.SET_MODE !== "0") {                   // Settings tab: 640x480 + palette
      await in2.chord(["alt"], "a", 120);                 // Advanced
      await ctx.page().waitForTimeout(9000);
      await shot(`${L}-03-advanced`);
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 150));
  }
}
