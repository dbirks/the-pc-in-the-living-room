/*
 * Scenario N36 — finish the driver install across a restart, with the floppy present.
 *
 * Measured on the way here (shots n12-05, n13-05): `emulator.restart()` while a driver copy
 * is still pending leaves the registry half-written, and the next boot answers with
 * "Microsoft Registry Checker — You Have Restored a Good Registry", i.e. the install is
 * rolled back. And the boot-time PnP dialog that asks for the source disk takes the
 * keystrokes a scenario would otherwise send to Win+R, so anything typed lands in its
 * "Copy files from" box (shot n11-04: `|control desk.cpl,,4`). Both are avoided here: the
 * floppy goes in BEFORE the restart, and the only key ever pressed is Enter, which is OK on
 * every one of those dialogs.
 *
 *   node drive.mjs scenarios/n36-complete.mjs --port 9733 --profile .p-n9x
 *     SLOT=drv SNAP_SLOT=drv4 FDA_URL=/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n36";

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
        `distinct colours=${c.colors} canvases=${JSON.stringify(c.canvases)}`);
    return { v, c };
  };
  const bars = async () => await ev(() => window.__spike.titleBars());
  const waitDesktop = async (n = 45) => {
    for (let i = 0; i < n; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && (s.tealPct > 12 || s.mean > 60)) return s;
      await ctx.page().waitForTimeout(4000);
    }
    return await in2.stats();
  };

  await launch({ page: "boot-v86.html" });
  const wake = () => ev(() => {
    try {
      const d = window.emulator && window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
      return !!d;
    } catch (e) { return String(e); }
  });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitDesktop();
  await wake();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`);
  await ev((u) => window.__spike.insertFloppy(u), FDA);
  await mode("restored");
  await shot(`${L}-00-restored`);

  const t = Date.now();
  await ev(() => window.emulator.restart());
  log("restart issued");
  await ctx.page().waitForTimeout(35000);
  // PnP finishes the install during the first boot; every dialog it raises has OK as its
  // default button and the floppy is in the drive, so Enter is the whole conversation.
  for (let i = 0; i < 18; i++) {
    await ctx.page().waitForTimeout(7000);
    const b = await bars();
    if (b.length) { log(`dialog up (${JSON.stringify(b[b.length - 1])}) -> Enter`); await in2.key("enter", 1, 4000); }
    const s = await in2.stats();
    if (s.mode === "graphical" && (s.tealPct > 12 || s.mean > 60) && !(await bars()).length) break;
  }
  ctx.metrics.bootMs = Date.now() - t;
  await wake();
  log(`back up after ${ctx.metrics.bootMs} ms`);
  await shot(`${L}-01-booted`);
  const { v } = await mode("booted");
  ctx.metrics.after = v;

  if (process.env.DESK !== "0") {
    await wake();
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type("control desk.cpl", 40);
    await in2.key("enter", 1, 14000);
    await shot(`${L}-02-desk`);
    await in2.chord(["alt"], "s", 120);                     // Settings tab
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-03-settings`);
    const b = await bars();
    if (b.length) {
      const o = b[b.length - 1];
      await in2.click(o.x + 300, o.y + 200, { wait: 2600 });   // palette dropdown
      await shot(`${L}-04-palette`);
      await mode("palette-open");
      await in2.key("esc", 1, 1500);
      await in2.key("enter", 1, 6000);                        // Cancel/Close
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
  }
}
