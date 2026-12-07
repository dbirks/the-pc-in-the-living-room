/*
 * Scenario N45 — 256 colours through the device that actually owns the desktop.
 *
 * What n38's registry export (read out of the guest over the floppy, not inferred from
 * v86's source) proved, and what ADR 0016 had backwards:
 *
 *   Services\Class\Display\0000   MatchingDeviceId = *PNP0900   ← FIRST/primary, and this
 *                                 is the desktop: MSDISP.INF [VGA], DEFAULT\drv=vga.drv,
 *                                 DEFAULT\Mode=4,640,480 → the measured 16 colours.
 *   Services\Class\Display\0001   the PCI instance (VEN_1234&DEV_1111&SUBSYS_11001AF4&
 *                                 REV_02), bound to Anapa's VBE Miniport, Mode=8,640,480.
 *   The PCI device's HardwareID really ends in REV_02, not the REV_00 ADR 0016 patched in.
 *
 * So the Update Driver wizard — which the Device Manager opens on the *primary* key, the
 * ISA-visible *PNP0900 — could never be satisfied by the [Qemu] PCI model ADR 0016 aimed
 * it at. Its own Models list says so, on screen: "Standard Display Adapter (VGA)
 * [4-23-1999]" and "VBE Miniport - Standard Graphics Adapter (VGA) [2-14-2014]"
 * (shots/n44-07-ready.png). Row 2 is a *compatible* offer, the driver files are already in
 * C:\WINDOWS\SYSTEM (dir: VBEMP.DRV 18,464 B 02-14-14, VBE.VXD 5,317 B — n42), and its
 * [PCIVID] DEFAULT wants Mode 8,640,480. This scenario selects row 2, restarts through
 * Windows, and measures DISPI.
 *
 * Licence note: VBEMP/Anapa is *not* the product driver (ADR 0016: no OSI licence text).
 * This run is the evidence that the ISA device can render 256 colours at all; the shippable
 * route is vmdisp9x's [VESA] section, whose INF line `%VESAISA.DeviceDesc%=VESA, *PNP0900`
 * is the same offer made by an MIT driver (Have Disk → A:\ → "VESA ISA Adapter").
 *
 *   node drive.mjs scenarios/n45-vbemp.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native SNAP_SLOT=vb8 ROW=2 DESK=1 SECOND_REBOOT=1
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n45";
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const ROW = num("ROW", 2);
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | on-screen colours=${c.colors}`);
    return v;
  };
  const bars = async () => await ev(() => window.__spike.titleBars());
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const runCmd = async (cmd, waitMs) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const isDesktop = (s) => s.mode === "graphical" && s.tealPct > 12;
  const waitGui = async (n = 60) => {
    for (let i = 0; i < n; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && s.mean > 25) return s;
      await ctx.page().waitForTimeout(2500);
    }
    return await in2.stats();
  };
  const waitDiskQuiet = async (tag, maxSec = 420) => {
    const t0 = Date.now(); let last = -1, stable = 0, peak = 0;
    while ((Date.now() - t0) / 1000 < maxSec) {
      await ctx.page().waitForTimeout(4000);
      const m = await ev(() => window.__spike.memInfo());
      const dirty = (m.disks ?? []).reduce((a, d) => a + (d.dirty > 0 ? d.dirty : 0), 0);
      if (dirty > peak) peak = dirty;
      if (dirty === last) stable++; else stable = 0;
      last = dirty;
      if ((Date.now() - t0) / 1000 > 25 && stable >= 4) {
        log(`${tag}: disk quiet after ${((Date.now() - t0) / 1000).toFixed(0)} s (dirty=${dirty})`); return true;
      }
    }
    log(`${tag}: disk never went quiet (dirty=${last})`); return false;
  };
  /** Restart with Windows at the wheel (never emulator.restart(): ADR 0016 §13.4 proved a
   *  CPU reset with a pending driver copy makes Win98 restore its registry backup). */
  const windowsRestart = async () => {
    await runCmd("rundll32.exe user.exe,ExitWindowsExec", 9000);   // the Shut Down dialog
    await shot(`${L}-20-shutdowndlg`);
    await in2.key("r", 1, 3000);                            // Restart the computer
    await in2.key("enter", 1, 20000);
  };

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();                                              // AFTER the restore
  await waitGui();
  await wake();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`);
  await mode("before");

  // 1. Device Manager -> adapter -> Driver tab -> Update Driver
  await runCmd("control sysdm.cpl,,1", 14000);
  await in2.key("tab", 1, 1600);
  for (let i = 0; i < 3; i++) await in2.key("down", 1, 1400);
  await in2.key("right", 1, 2500);
  await in2.key("down", 1, 2000);
  await in2.key("tab", 1, 1500);
  await in2.key("enter", 1, 13000);
  await in2.chord(["ctrl"], "tab", 120);                     // Driver tab
  await ctx.page().waitForTimeout(3500);
  await in2.key("tab", 1, 1800);
  await in2.key("enter", 1, 13000);                          // Update Driver…
  await shot(`${L}-00-wizard1`);
  await in2.key("enter", 1, 10000);                          // Next
  await in2.key("down", 1, 2500);                            // "Display a list…"
  await in2.key("enter", 1, 11000);
  await shot(`${L}-01-models`);
  const b0 = await bars();
  log("models page bars", JSON.stringify(b0));

  // 2. pick row `ROW` of the Models list by CLICK (the list is a child window; arrow keys
  //    from the wizard's default focus go to the radio buttons instead).
  if (b0.length) {
    const bar = b0[b0.length - 1];
    for (let r = 1; r < ROW; r++) {
      await in2.click(bar.x + 150, bar.y + 82 + r * 18, { wait: 1500 });   // row r (0-based)
    }
    await shot(`${L}-02-row-selected`);
  }
  await in2.key("enter", 1, 12000);                          // Next
  await shot(`${L}-03-after-next`);
  // The Update Driver Warning defaults to No: Shift+Tab lands on Yes.
  const w = await in2.region(180, 200, 300, 60);
  if (w.mean < 215) {
    await in2.chord(["shift"], "tab", 150);
    await ctx.page().waitForTimeout(1500);
    await in2.key("enter", 1, 15000);
    await shot(`${L}-04-yes`);
  }
  await in2.key("enter", 1, 20000);                          // Next / Finish
  await shot(`${L}-05-finished`);
  await waitDiskQuiet("install");
  await mode("pre-restart");
  await shot(`${L}-06-pre-restart`);
  // Answer any leftover dialog (Copy files from / New Hardware Found / restart prompt).
  for (let i = 0; i < 4; i++) {
    if (!(await bars()).length) { await ctx.page().waitForTimeout(3000); }
    if (!(await bars()).length) break;
    await in2.key("enter", 1, 9000);
  }
  await windowsRestart();

  // 3. come back up
  const t = Date.now();
  await ctx.page().waitForTimeout(30000);
  for (let i = 0; i < 24; i++) {
    await ctx.page().waitForTimeout(6000);
    await wake();
    if ((await bars()).length) { log(`boot dialog -> Enter`); await in2.key("enter", 1, 5000); }
    const st = await in2.stats();
    if (isDesktop(st)) break;
  }
  ctx.metrics.rebootMs = Date.now() - t;
  await wake();
  await shot(`${L}-10-rebooted`);
  ctx.metrics.after = await mode("rebooted");

  if (process.env.DESK !== "0") {
    await runCmd("control desk.cpl", 14000);
    await in2.chord(["alt"], "s", 120);                       // Settings tab
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-11-settings`);
    await mode("settings-tab");
    const bd = (await bars()).slice(-1)[0];
    if (bd) {
      await in2.click(bd.x + 300, bd.y + 190, { wait: 3000 });  // palette / colour-quality combo
      await shot(`${L}-12-palette-open`);
      await mode("palette-open");
      await in2.key("esc", 1, 2000);
      await in2.key("enter", 1, 6000);                         // Close
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 150));
  }
  if (process.env.SECOND_REBOOT === "1") {
    await windowsRestart();
    const t2 = Date.now();
    await ctx.page().waitForTimeout(30000);
    for (let i = 0; i < 24; i++) {
      await ctx.page().waitForTimeout(6000);
      await wake();
      if ((await bars()).length) await in2.key("enter", 1, 5000);
      const st = await in2.stats();
      if (isDesktop(st)) break;
    }
    ctx.metrics.reboot2Ms = Date.now() - t2;
    await wake();
    await shot(`${L}-13-second-reboot`);
    ctx.metrics.after2 = await mode("second-reboot");
    if (process.env.SNAP_SLOT2) {
      ctx.metrics.snap2 = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT2);
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 150));
    }
  }
}
