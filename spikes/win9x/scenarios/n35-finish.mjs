/*
 * Scenario N35 — answer the boot-time "New Hardware Found / Copying Files" dialog so the
 * driver files land, then restart and measure the display (ADR 0016).
 *
 * After the Device Manager walk (n32) the registry points at vmdisp9x's [Qemu] section, so
 * the first boot asks PnP to copy the driver again. The floppy is NOT part of the saved
 * state's drive contents, so that dialog always says "cannot be found" until the floppy is
 * re-inserted (measured: shots n9-00-restored, n11-04-palette-open). This scenario inserts
 * it, fixes the "Copy files from" field, presses OK, and reports what the display became.
 *
 *   node drive.mjs scenarios/n35-finish.mjs --port 9733 --profile .p-n9x
 *     SLOT=drv FDA_URL=/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima COPY_FROM='A:\'
 *     RESTART=1 SNAP_SLOT=drv3
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n35";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "drv";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} canvas=${v.canvas?.w}x${v.canvas?.h} | ` +
        `distinct colours=${c.colors} of ${c.canvases?.[0] ?? "?"}`);
    return { v, c };
  };
  const bar = async () => {
    const b = await ev(() => window.__spike.titleBars());
    return b.length ? b[b.length - 1] : null;
  };
  const runCmd = async (cmd, waitMs) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const waitDesktop = async (n = 60) => {
    for (let i = 0; i < n; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && s.tealPct > 12) return s;
      await ctx.page().waitForTimeout(4000);
    }
    return await in2.stats();
  };

  await launch({ page: "boot-v86.html" });
  await ev(() => {
    try {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    } catch {}
  });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitDesktop();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`);
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", JSON.stringify(f).slice(0, 120));
  await mode("restored");
  await shot(`${L}-00-restored`);

  // 1. the pending copy dialog: fix the path field, press OK (offsets measured off the
  //    dialog's own detected title bar: combo at +163/+173, OK at +292/+39)
  for (let i = 0; i < 3; i++) {
    const b = await bar();
    if (!b) break;
    log("dialog bar", JSON.stringify(b));
    await in2.click(b.x + 149, b.y + 174, { wait: 1200 });
    await in2.key("end", 1, 600);
    await in2.key("backspace", 30, 200);
    await in2.type(process.env.COPY_FROM ?? "A:\\", 45);
    await shot(`${L}-01-path`);
    await in2.click(b.x + 292, b.y + 39, { wait: 14000 });        // OK
    await shot(`${L}-02-after-ok`);
  }
  await mode("after-copy");
  // dismiss anything still up (Skip File / Cancel / the PnP wizard's last page)
  for (let i = 0; i < 4; i++) { await in2.key("enter", 1, 5000); }
  await shot(`${L}-03-settled`);

  // 2. files on the hard disk are what the builder will bake in; prove them from a DOS box
  await runCmd("command.com /k dir c:\\windows\\system\\qemumini.*", 14000);
  await shot(`${L}-04-dir-system`);
  await in2.type("exit", 50); await in2.key("enter", 1, 4000);

  // 3. restart and measure
  if (process.env.RESTART === "1") {
    const t = Date.now();
    await ev(() => window.emulator.restart());
    await ctx.page().waitForTimeout(40000);
    await waitDesktop();
    ctx.metrics.bootMs = Date.now() - t;
    await ev(() => {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    });
    log(`booted in ${ctx.metrics.bootMs} ms`);
    await shot(`${L}-05-booted`);
    await mode("booted");
    await runCmd("control desk.cpl,,4", 14000);
    await in2.chord(["alt"], "s", 120);                   // Settings tab
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-06-settings`);
    const b = await bar();
    if (b) {
      await in2.click(b.x + 300, b.y + 200, { wait: 2500 });     // palette dropdown
      await shot(`${L}-07-palette`);
      await in2.key("esc", 1, 2000);
    }
    await mode("settings");
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
  }
}
