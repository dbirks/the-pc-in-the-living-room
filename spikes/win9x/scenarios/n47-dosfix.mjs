/*
 * Scenario N47 — 256 colours without the wizard: file copy + .reg import, then restart
 * through Windows and verify by re-exporting the key.
 *
 * ADR 0016 §13.4 left the instruction "export the key from the guest first, then retry the
 * no-dialog route". n38 did the export, four wizard runs (n41/n44/n45/n46) failed to change
 * `Services\Class\Display\0000` at all, so this file does the same edit the class installer
 * would have made, from the exported shape:
 *
 *   0000            InfPath/InfSection/ProviderName/DriverDesc  ← the driver to load
 *   0000\DEFAULT    Mode="8,640,480", drv, vdd="*vdd,*vflatd", minivdd
 *   0000\MODES\bpp\W,H  one empty key per offered mode  (this is what fills the
 *                                                   Display Properties palette dropdown)
 *
 * Two drivers, selected by FIX= :
 *   vesa   (default) copies vmdisp9x's [VESA] miniport (MIT) from A: into C:\WINDOWS\SYSTEM
 *          and imports VESA0.REG — the shippable recipe. `*PNP0900` is the ID of the device
 *          that owns the desktop, and the INF's own line `%VESAISA.DeviceDesc%=VESA,
 *          *PNP0900` is written for it.
 *   vbemp  imports VBEMP0.REG only — the Anapa VBE Miniport is *already inside the upstream
 *          guest image* (C:\WINDOWS\SYSTEM\VBEMP.DRV 18,464 B dated 02-14-14, plus the
 *          class key 0001 with Mode 8,640,480), so this needs no copy and no download.
 *          Licence: VBEMP is "free for non-commercial use", so it is evidence here and a
 *          fallback for a parent's own image, never a file this product ships.
 *
 * Every phase is verified from the guest, not from a photo: the key is exported to A: before
 * and after, and pulled back through the FDC buffer.
 *
 *   node drive.mjs scenarios/n47-dosfix.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native FIX=vesa SNAP_SLOT=vesa8 FDA_URL=<~/.cache/…>/fixdisp.ima SECOND=1
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n47";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });
const FIX = process.env.FIX ?? "vesa";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? `${OUT}/fixdisp.ima`;
  // VBEMP1.BAT, not FIXVBEMP1.BAT: the longer name truncates to FIXVBEMP.BAT in 8.3 and the
  // image then holds two entries with one name — which voided the n57 ExtModeSwitch=1 run.
  const BAT = { vbemp: "a:\\fixvbemp.bat", vesa: "a:\\fixvesa.bat", vbemp1: "a:\\vbemp1.bat",
            bind: "a:\\fixbind.bat", qemu: "a:\\fixqemu.bat" }[FIX] ?? "a:\\fixvesa.bat";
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
  const bars = async () => await ev(() => window.__spike.titleBars());
  const runCmd = async (cmd, waitMs = 20000) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const exportEnumRoot = async (tag) => {
    await runCmd("command.com /k regedit /e a:\\enum2.reg HKEY_LOCAL_MACHINE\\Enum\\Root", 25000);
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer for Enum\\Root`);
    const r = readDir(Buffer.from(arr));
    const e = r.entries.find((x) => x.name.toUpperCase() === "ENUM2.REG");
    if (!e) return log(`${tag}: ENUM2.REG missing`);
    const t = r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
    writeFileSync(`${OUT}/EnumRoot-${tag}.reg`, t, "latin1");
    const m = t.match(/\[HKEY_LOCAL_MACHINE\\Enum\\Root\\\*PNP0900\\0000\][\s\S]*?"Driver"="([^"]*)"/);
    log(`${tag}: the device that owns the desktop (*PNP0900) is bound to ${m?.[1] ?? "?"}`);
    ctx.metrics["pnp0900." + tag] = m?.[1] ?? null;
  };
  const exportDisp = async (tag) => {
    await runCmd("command.com /k regedit /e a:\\disp.reg HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", 25000);
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer`);
    const r = readDir(Buffer.from(arr));
    const e = r.entries.find((x) => x.name.toUpperCase() === "DISP.REG");
    if (!e) return log(`${tag}: DISP.REG missing from A:`);
    const text = r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
    writeFileSync(`${OUT}/DISP-${tag}.reg`, text, "latin1");
    const m = text.match(/\[HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display\\0000\]\r?\n([\s\S]*?)(\r\n\r|$)/);
    const d = text.match(/\[HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display\\0000\\DEFAULT\]\r?\n([\s\S]*?)(\r\n\r|$)/);
    const modes = [...text.matchAll(/Class\\Display\\0000\\MODES\\(\d+)\\([\d,]+\)])/g)].map((x) => `${x[1]}@${x[2]}`);
    const sum = { bytes: e.size, key: (m?.[1] ?? "").replace(/\r/g, " ").slice(0, 300),
                  def: (d?.[1] ?? "").replace(/\r/g, " ").slice(0, 300), modes: [...new Set(modes)] };
    log(`${tag}: 0000 = ${sum.key}`);
    log(`${tag}: 0000\\DEFAULT = ${sum.def}`);
    log(`${tag}: offered modes = ${sum.modes.join(" ") || "(none)"}`);
    ctx.metrics["disp." + tag] = sum;
    return sum;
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
  const windowsRestart = async () => {
    await runCmd("rundll32.exe user.exe,ExitWindowsExec", 9000);
    await shot(`${L}-30-shutdowndlg`);
    await in2.key("r", 1, 3000);                            // Restart the computer
    await in2.key("enter", 1, 20000);
  };
  const bootBack = async (tag) => {
    const t = Date.now();
    await ctx.page().waitForTimeout(30000);
    for (let i = 0; i < 26; i++) {
      await ctx.page().waitForTimeout(6000);
      await wake();
      if ((await bars()).length) await in2.key("enter", 1, 5000);
      if (isDesktop(await in2.stats())) break;
    }
    ctx.metrics[tag] = Date.now() - t;
    await wake();
    await shot(`${L}-10-${tag}`);
  };

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();
  await waitGui();
  await wake();
  await mode("before");
  // served by the spike server: /media/* -> $MEDIA_ROOT, so the image lives under
  // ~/retro-media (outside the repo, like every other artefact of this size)
  const f = await ev((u) => window.__spike.insertFloppy(u), process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/fixdisp.ima");
  log("floppy", JSON.stringify(f).slice(0, 150));
  await exportDisp("before");

  // 1. apply the fix
  await runCmd(`command.com /k ${BAT}`, 30000);
  await shot(`${L}-00-applied`);
  await mode("applied");
  await exportDisp("applied");
  await exportEnumRoot("applied");

  // 2. restart through Windows (never emulator.restart(): ADR 0016 §13.4)
  await windowsRestart();
  await bootBack("reboot1");
  const after = await mode("reboot1");
  await exportDisp("reboot1");
  await exportEnumRoot("reboot1");

  if (process.env.DESK !== "0") {
    await runCmd("control desk.cpl", 14000);
    await in2.chord(["alt"], "s", 120);                      // Settings tab
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-11-settings`);
    await mode("settings-tab");
    const bb = (await bars()).sort((p, q) => p.y - q.y)[0];
    if (bb) {
      await in2.click(bb.x + 300, bb.y + 190, { wait: 3000 });     // colour-quality combo
      await shot(`${L}-12-palette-open`);
      await mode("palette-open");
      await in2.key("esc", 1, 2000);
      await in2.key("enter", 1, 5000);                             // Close
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
  }
  if (process.env.SECOND === "1") {                          // "must survive a second reboot"
    await windowsRestart();
    await bootBack("reboot2");
    ctx.metrics.after2 = await mode("reboot2");
    await exportDisp("reboot2");
    if (process.env.SNAP_SLOT2) {
      ctx.metrics.snap2 = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT2);
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 140));
    }
  }
  await ev(() => window.__spike.ejectFloppy());
}
