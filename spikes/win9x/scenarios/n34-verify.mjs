/*
 * Scenario N34 — verify the display after the driver install, and read the palette
 * dropdown that ADR 0012 could not reach.
 *
 *   node drive.mjs scenarios/n34-verify.mjs --port 9733 --profile .p-n9x
 *     SLOT=drv DESK=1 SNAP_SLOT=drv2
 * Waits for the desktop, logs v86's own DISPI state (the ground truth for colour depth),
 * screenshots, then opens Display Properties on the Settings tab and opens the palette
 * dropdown so the offered depths are on film.
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n34";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "drv";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | distinct on-screen colours=${c.colors}`);
    return { v, c };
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
  log(`restored ${SLOT} ${ctx.metrics.restore.stateBytes} B in ${ctx.metrics.restore.totalMs} ms`);
  await shot(`${L}-00-restored`);
  await mode("restored");

  if (process.env.RESTART === "1") {
    const t = Date.now();
    await ev(() => window.emulator.restart());
    log("restart() issued");
    await ctx.page().waitForTimeout(45000);
    let s;
    for (let i = 0; i < 40; i++) {
      s = await in2.stats();
      // Wait for the *teal desktop*, not for the boot bitmap (which is graphical too and
      // appears after ~15 s).
      if (s.mode === "graphical" && s.tealPct > 12) break;
      await ctx.page().waitForTimeout(5000);
    }
    ctx.metrics.bootMs = Date.now() - t;
    log(`back at the desktop after ${ctx.metrics.bootMs} ms`, JSON.stringify(s?.top ?? []).slice(0, 120));
    await ev(() => {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    });
    await shot(`${L}-01-booted`);
    await mode("booted");
    // PnP may still be finishing: Enter clears "New Hardware Found" / "Insert Disk" boxes.
    for (let i = 0; i < 3; i++) { await in2.key("enter", 1, 6000); }
    await shot(`${L}-01b-after-enter`);
  }

  if (process.env.DESK !== "0") {
    await runCmd("control desk.cpl,,4", 14000);          // Display Properties (tab index 4 = Settings here)
    await shot(`${L}-02-desk-default`);
    await mode("desk-tab");
    await in2.chord(["alt"], "s", 120);                  // Settings tab, by accelerator
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-03-settings`);
    // The palette combo sits under the "Color quality"/"Palette" label on the right of the
    // monitor preview; the screen-area list is on the left. Both are ~40 px tall targets.
    const o = await ev(() => window.__spike.titleBars());
    log("desk.cpl bars", JSON.stringify(o));
    if (o.length) {
      const b = o[o.length - 1];
      await in2.click(b.x + 300, b.y + 200, { wait: 2500 });   // open the palette dropdown
      await shot(`${L}-04-palette-open`);
      await mode("palette-open");
      await in2.key("esc", 1, 2000);
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 150));
  }
}
