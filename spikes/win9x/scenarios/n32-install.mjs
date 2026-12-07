/*
 * Scenario N32 — install vmdisp9x in the Win98 SE guest, keyboard first (ADR 0016).
 *
 * What the last three hours of screenshots (shots/n1…, n2…, n3…, zc…, zi…, zj…, zk…, zl…,
 * zm…, n1-…n3-) established, in the order the wizard exposes them:
 *
 *  1. v86's display device is PCI 1234:1111 (src/vga.js pci_space[0..3] = 34 12 11 11),
 *     i.e. "QEMU std vga" with Bochs VBE (DISPI) — the card vmdisp9x's [Qemu] section is
 *     written for. Windows still boots it with the stock vga.drv (16 colours):
 *     Driver File Details says C:\WINDOWS\SYSTEM\vga.drv, Microsoft, 4.10.1998.
 *  2. The Update Driver wizard is keyboard-driven (Enter on the default button, Down on a
 *     radio group, Alt+H for Have Disk), but its *cascade position moves between runs*, so
 *     the clicks in this file are computed from the detected title bar
 *     (window.__spike.titleBars) instead of screenshot coordinates.
 *  3. Have Disk on the floppy works only when the field is left at its pre-filled "A:\"
 *     (typing a path there yields "A:a:\vmdisp9x.inf" and the wizard answers
 *     "The specified location does not contain information about your hardware").
 *  4. The published INF matches only through its class line: a Win9x PCI *compatible ID*
 *     list is VEN/DEV/SUBSYS/REV + VEN/DEV/CC_*, never a bare VEN&DEV, so the [Qemu]
 *     entry is invisible to the compatible filter and PCI\CC_0300 (VESA) is not. The
 *     filtered list therefore offers "VESA ISA Adapter"; "Show all devices" + the model's
 *     letter picks the driver explicitly.
 *
 *   node drive.mjs scenarios/n32-install.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native SNAP_SLOT=drv FDA_URL=/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima
 *     MODEL_KEY=q  SHOW_ALL=1  NO_REBOOT=1  STOP_AT=19
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n32";
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const STOP_AT = num("STOP_AT", 99);
  const step = async (n) => { if (n > STOP_AT) throw new Error(`STOP_AT=${STOP_AT} (reached ${n - 1})`); };
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} vram=${v.vramBytes} | on-screen colours=${c.colors}`);
    return v;
  };
  const bar = async () => {
    const b = await ev(() => window.__spike.titleBars());
    if (!b.length) throw new Error("no active title bar on screen");
    return b[b.length - 1];
  };
  const waitGui = async (min = 20) => {
    for (let i = 0; i < 100; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && s.mean > min) return s;
      await ctx.page().waitForTimeout(2500);
    }
    return await in2.stats();
  };
  const runCmd = async (cmd, waitMs) => {
    await in2.chord(["win"], "r", 150);                 // Win+R: deterministic Run dialog
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };

  await launch({ page: "boot-v86.html" });
  await ev(() => {                                     // 8042 wake after a restore (ADR 0012 §3)
    try {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
      return !!d;
    } catch (e) { return String(e); }
  });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitGui();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`);
  await mode("before");
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", FDA, JSON.stringify(f).slice(0, 170));
  if (!f?.drives?.[0]?.hasBuffer) throw new Error("floppy not accepted by the FDC");

  // 1. Device Manager -> the adapter -> Driver tab -> Update Driver
  await runCmd("control sysdm.cpl,,1", 14000);
  await in2.key("tab", 1, 1600);                       // radio group -> device tree
  for (let i = 0; i < 3; i++) await in2.key("down", 1, 1400);   // -> Display adapters
  await in2.key("right", 1, 2500);                     // expand
  await in2.key("down", 1, 2000);                      // -> the adapter itself
  await in2.key("tab", 1, 1500);                       // -> Properties
  await in2.key("enter", 1, 13000);
  await in2.chord(["ctrl"], "tab", 120);               // General -> Driver
  await ctx.page().waitForTimeout(3500);
  await in2.key("tab", 1, 1800);                       // -> Update Driver…
  await in2.key("enter", 1, 13000);
  await shot(`${L}-00-page1`);
  await log?.("page1", JSON.stringify(await bar()));

  // 2. wizard pages: intro -> "display a list" -> manufacturer/model -> Have Disk
  await in2.key("enter", 1, 10000);                    // Next
  await in2.key("down", 1, 2500);                      // second radio
  await in2.key("enter", 1, 11000);                    // Next
  await shot(`${L}-01-page3`);
  await step(1);
  await in2.chord(["alt"], "h", 120);                  // Have Disk…
  await ctx.page().waitForTimeout(9000);
  await in2.key("enter", 1, 17000);                    // OK, field left at "A:\"
  await shot(`${L}-02-selectdevice`);
  if (process.env.SHOW_ALL !== "0") {
    await in2.key("down", 1, 2500);                    // radio: Show all devices
    await in2.key("enter", 1, 9000);                   // OK
    await shot(`${L}-03-allmodels`);
    // The Manufacturer column drives the Model column, and the INF's %Mfg% is
    // "JHRobotics": jump the manufacturer list to it, Tab to the models, pick the QEMU
    // entry. (Pressing the model's letter without doing this leaves the selection on
    // "(Standard display types)" -> "your current driver may be a closer match".)
    await in2.key(process.env.VENDOR_KEY ?? "j", 1, 3000);
    await shot(`${L}-03b-vendor`);
    await in2.key("tab", 1, 2000);
    await in2.key(process.env.MODEL_KEY ?? "q", 1, 3000);   // QEMU STD VGA PCI Adapter
    await shot(`${L}-03c-model`);
    await in2.key("enter", 1, 9000);                   // OK / Next
  } else {
    await in2.key("enter", 1, 9000);                   // OK with the compatible model
  }
  // The Manufacturer column drives the Model column, so select JHRobotics first, then the
  // QEMU model. Shift+Tab steps back from the Model list to the Manufacturer list; the
  // "Update Driver Warning" that follows is answered with Shift+Tab (No -> Yes) + Enter,
  // because the default button is No.
  await in2.chord(["shift"], "tab", 120);
  await ctx.page().waitForTimeout(1500);
  await in2.key(process.env.VENDOR_KEY ?? "j", 1, 3000);
  await shot(`${L}-04-vendor`);
  await in2.key("tab", 1, 2000);
  await in2.key(process.env.MODEL_KEY ?? "q", 1, 3000);
  await shot(`${L}-05-model`);
  await in2.key("enter", 1, 12000);                    // Next -> ready to install
  await shot(`${L}-06-ready`);
  const warn = await in2.region(180, 200, 300, 60);
  if (warn.mean < 215) {                               // a modal box is on screen
    await in2.chord(["shift"], "tab", 120);            // No -> Yes
    await ctx.page().waitForTimeout(1200);
    await in2.key("enter", 1, 12000);
    await shot(`${L}-06b-after-warning`);
  }
  await in2.key("enter", 1, 35000);                    // Finish -> copies from A:\
  await shot(`${L}-07-finished`);
  await in2.key("enter", 1, 10000);
  await mode("installed");
  await shot(`${L}-08-sheet-after`);
  await step(8);

  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 150));
  }
  if (process.env.NO_REBOOT !== "1") {                 // warm restart: keeps the dirty hda cache
    await runCmd("rundll32.exe user.exe,ExitWindowsExec", 6000);
    await shot(`${L}-09-shutdowndlg`);
    await in2.key("r", 1, 2500);                       // Restart the computer
    await in2.key("enter", 1, 95000);
    const t = Date.now();
    await waitGui(15);
    ctx.metrics.rebootMs = Date.now() - t;
    log(`reboot ${ctx.metrics.rebootMs} ms`);
    await shot(`${L}-10-rebooted`);
    ctx.metrics.after = await mode("rebooted");
    if (process.env.SNAP_SLOT2) {
      ctx.metrics.snap2 = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT2);
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 150));
    }
  }
}
