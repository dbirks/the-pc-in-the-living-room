/*
 * Scenario N31 — give the Win98 SE guest a 256-colour (or better) display (ADR 0016).
 *
 * ADR 0012 ended with both titles refusing to play: Mega Math Blaster's setup says
 * "This program requires 256 colors or greater to run" and the game says "Microsoft
 * DirectDraw — You must be running in 256 color mode or higher", because the guest
 * carries only "Standard PCI Graphics Adapter (VGA)" (16 colours at 640x480).
 *
 * v86's display device *is* a Bochs-VBE card: src/vga.js pci_space[0..3] = 34 12 11 11
 * (PCI 1234:1111, "QEMU std vga"), DISPI ports 1CE/1CF implemented, bpp 8/15/16/24/32
 * asserted, and vga_memory_size is already 8 MB in this spike. So the guest needs a
 * driver, not more memory. Chosen driver: JHRobotics **vmdisp9x** (MIT, licence.txt in
 * the zip; [Mfg.VM] maps %QemuStd.DeviceDesc%=Qemu, PCI\VEN_1234&DEV_1111), 2D release
 * v1.2025.0.119b, because DirectDraw support is exactly what the titles check.
 *
 * Delivery: a FAT12 floppy in drive A: (v86 set_fda), built by ../fat.mjs from the MIT
 * zip plus a 3-line INSTALL.BAT that copies everything to C:\VMX — the wizard's copy
 * step must not depend on the floppy's volume label (the INF asks for a label a FAT
 * volume cannot carry). Install path: Device Manager ▸ Display adapters ▸ Properties ▸
 * Driver tab ▸ Update Driver ▸ "Display a list" ▸ Have Disk ▸ c:\vmx\vmdisp9x.inf.
 * Everything is accelerator/keyboard driven, like ADR 0012's installer walk.
 *
 *   node drive.mjs scenarios/n31-driver.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native SNAP_SLOT=drv FDA_URL=/media/... STOP_AT=6 SKIP_INSTALL=1
 */
import { makeInput } from "../input.mjs";

const num = (k, d) => Number(process.env[k] ?? d);
const L = process.env.LABEL ?? "n31";

/** Start ▸ Run ▸ <cmd> ▸ Enter, with the typed dialog screenshotted first. */
async function runDialog(in2, ctx, cmd, waitMs, label) {
  // Win+R is the deterministic way to the Run dialog: the Start menu's 'R' accelerator
  // proved flaky (in one run the menu stayed open and swallowed the typed command).
  await in2.chord(["win"], "r", 150);
  await ctx.page().waitForTimeout(2600);
  await in2.type(cmd, 40);
  await ctx.page().waitForTimeout(700);
  await ctx.metrics?.shots?.push?.(label);
  await in2.key("enter", 1, waitMs);
}

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const SNAP_SLOT = process.env.SNAP_SLOT ?? "";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  // The Have Disk combo arrives pre-filled with "A:\" — typing a path there produces
  // "A:a:\vmdisp9x.inf" and the wizard answers "The specified location does not contain
  // information about your hardware" (measured). So leave it alone and let Windows scan
  // A:\*.inf; only set INF_PATH when the files live in another directory.
  const INF_PATH = process.env.INF_PATH ?? "";
  const STOP_AT = num("STOP_AT", 99);
  const step = async (n) => { if (n > STOP_AT) throw new Error(`STOP_AT=${STOP_AT} (reached ${n - 1})`); };
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 120);
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} vram=${v.vramBytes} | on-screen colours=${c.colors}`);
    return v;
  };
  const waitGui = async (min = 20) => {
    for (let i = 0; i < 100; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && s.mean > min) return s;
      await ctx.page().waitForTimeout(2500);
    }
    return await in2.stats();
  };

  await launch({ page: "boot-v86.html" });
  await ev(() => {                                   // 8042 wake after a restore (ADR 0012 §3)
    try {
      const d = window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
      return !!d;
    } catch (e) { return String(e); }
  });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitGui();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`, await top());
  await mode("before");
  await shot(`${L}-00-before`);

  if (process.env.SKIP_INSTALL !== "1") {
    // --- 1. driver floppy -> C:\VMX ---------------------------------------
    const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
    log("floppy", FDA, JSON.stringify(f).slice(0, 200));
    if (!f?.drives?.[0]?.hasBuffer) throw new Error("floppy not accepted by the FDC");
    await runDialog(in2, ctx, "command.com /c a:\\install.bat", 20000);
    await shot(`${L}-01-after-copy`);
    await runDialog(in2, ctx, "command.com /k dir c:\\vmx", 15000);   // /k leaves the window open
    await shot(`${L}-02-dir-vmx`);                                    // proof the copy happened
    await step(2);
    await in2.type("exit", 60);
    await in2.key("enter", 1, 5000);

    // --- 2. Device Manager -> Display adapters -> Properties ---------------
    await runDialog(in2, ctx, "control sysdm.cpl,,1", 14000);
    await shot(`${L}-03-devmgr`);
    // Keyboard navigation of the tree is unreliable (letter-jump/Down do nothing until
    // the tree really owns focus), so click the rows and *prove* the selection with a
    // pixel test: a selected row is navy with white text, an unselected one is white.
    const selected = async (y) => {
      const r = await in2.region(76, y - 4, 150, 9);
      return r.mean < 150 && r.top.some((t) => t.rgb.startsWith("0,0,1"));
    };
    const pickRow = async (y, tries = [[0, 0], [0, -3], [0, 3], [0, -6], [0, 6]]) => {
      for (const [dx, dy] of tries) {
        await in2.click(140 + dx, y + dy, { wait: 1800 });
        if (await selected(y)) return true;
      }
      return false;
    };
    // keyboard walk: tree focus <- Tab from the dialog; Down lands on Display adapters,
    // Right expands, Down selects "Standard Display Adapter (VGA)", Tab moves to the
    // Properties button, Enter presses it. (All four verified in shots z6-04/05.)
    await in2.key("tab", 1, 1600);
    await in2.key("down", 1, 1500);
    await in2.key("down", 1, 1500);
    await in2.key("down", 1, 1500);
    await in2.key("right", 1, 2500);
    await in2.key("down", 1, 2000);
    await in2.key("tab", 1, 1500);
    await in2.key("enter", 1, 12000);
    await shot(`${L}-04-tree`);
    await step(4);
    await shot(`${L}-04b-after-props-keystroke`);
    await ctx.page().waitForTimeout(11000);
    await shot(`${L}-05-sheet`);
    await in2.chord(["ctrl"], "tab", 120);             // General -> Driver tab
    await ctx.page().waitForTimeout(3500);
    await shot(`${L}-06b-after-ctrltab`);
    await shot(`${L}-06-driver-tab`);
    await step(6);

    // --- 3. Update Driver -> Next -> "Display a list" -> Have Disk ---------
    // Page 1 of the wizard is an intro whose default button is Next; the focus ring
    // starts on Cancel, so Enter must not be used before a Down/Tab has moved it.
    // "Update Driver..." is the button right of "Driver File Details", which is where
    // the focus lands when the Driver tab opens: one Tab + Enter, no accelerators.
    await in2.key("tab", 1, 1800);
    await in2.key("enter", 1, 12000);
    await ctx.page().waitForTimeout(2000);
    await shot(`${L}-07-wizard1`);
    await in2.key("tab", 1, 1500);                     // Cancel -> Next
    await in2.key("enter", 1, 9000);                   // Next -> the choices page
    await shot(`${L}-08-wizard2`);
    await in2.key("down", 1, 2500);                    // second radio: show a list
    await in2.key("enter", 1, 10000);                  // Next
    await shot(`${L}-09-list`);
    await in2.chord(["alt"], "h", 120);                // Have Disk
    await ctx.page().waitForTimeout(9000);
    await shot(`${L}-10-havedisk`);
    await step(10);
    if (INF_PATH) {
      await in2.key("end", 1, 700);
      await in2.key("backspace", 15, 400);
      await in2.type(INF_PATH, 35);
    }
    await ctx.page().waitForTimeout(800);
    await shot(`${L}-11-infpath`);
    await in2.key("enter", 1, 13000);                  // OK -> scan A:\ for *.inf
    await shot(`${L}-12-models`);
    await in2.key("q", 1, 3000);                       // "QEMU STD VGA PCI Adapter"
    await shot(`${L}-13-picked`);
    await step(13);
    await in2.key("enter", 1, 12000);                  // OK
    await shot(`${L}-14-chosen`);
    await in2.key("enter", 1, 9000);                   // Next / Finish
    await shot(`${L}-15-finished`);
    await in2.key("enter", 1, 9000);                   // Close the property sheet
    await in2.key("enter", 1, 9000);                   // OK on System Properties
    await shot(`${L}-16-closed`);
    await step(15);

    // --- 4. reboot so the new .drv is the one Windows loads ----------------
    if (process.env.NO_REBOOT !== "1") {
      await runDialog(in2, ctx, "rundll32.exe user.exe,ExitWindowsExec", 5000);
      await shot(`${L}-16-shutdown-dialog`);
      await in2.key("r", 1, 2500);                     // "Restart the computer"
      await in2.key("enter", 1, 95000);
      const t = Date.now();
      await waitGui(15);
      ctx.metrics.rebootMs = Date.now() - t;
      log(`reboot took ${ctx.metrics.rebootMs} ms`);
      await shot(`${L}-17-after-reboot`);
    }
  }

  const after = await mode("after");
  await shot(`${L}-18-after`);
  ctx.metrics.after = after;
  if (SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), SNAP_SLOT);
    log(`snapshot ${SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 170));
  }
}
