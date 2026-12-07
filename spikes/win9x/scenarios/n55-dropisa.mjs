/*
 * Scenario N55 — remove the ISA-visible display device from the hardware profile, so the
 * PCI device (which the guest's own registry says is already bound to a VBE miniport at
 * Mode 8,640,480) becomes the first and only display adapter.
 *
 * The reasoning, all from the guest's own exported registry (n38) and one screenshot
 * (shots/n38-03-devprops.png):
 *
 *  - `Enum\Root\*PNP0900\0000` — DeviceDesc "Standard Display Adapter (VGA)", InfName
 *    MSDISP.INF, Driver=Display\0000, ConfigFlags=0x00000004 — is the device whose
 *    Properties sheet is titled "Standard Display Adapter (VGA) Properties" and whose
 *    General tab says "This device is working properly". That is the desktop: 16 colours,
 *    DISPI never asserted (measured in every run since).
 *  - `Enum\PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_02\BUS_00&DEV_02&FUNC_00` —
 *    DeviceDesc "VBE Miniport - Standard PCI Graphics Adapter (VGA)", Driver=Display\0001,
 *    and `Class\Display\0001\DEFAULT` says Mode="8,640,480", drv=vbemp.drv,
 *    minivdd=vbe.vxd, with 201 MODES subkeys. Installed, configured for 256 colours, and
 *    not the first adapter, so it owns nothing.
 *  - Four Update Driver walks on the ISA device (n41/n44/n45/n46) changed
 *    `Class\Display\0000` not at all, and writing that key by hand (n47/n52/n53) changed
 *    what Windows *says* the adapter is but not what the VGA hardware is doing: DISPI stayed
 *    dark and the screen kept its 16 colours. The wizard offers PCI models to an ISA device,
 *    and a class-key rewrite is not a re-bind.
 *
 * So: unplug the device that owns the desktop, in the one place Win98 lets you — the
 * "Remove from this hardware profile" checkbox on its General tab — and let Windows restart
 * with only the PCI adapter left. Coordinates come from shots/n38-03-devprops.png with the
 * caption reported by titleBars(): the checkbox is at caption +(40,350), OK at +(253,403).
 *
 *   node drive.mjs scenarios/n55-dropisa.mjs --port 9733 --profile .p-n9x
 *     SLOT=vesamit SNAP_SLOT=dropisa VERIFY=1
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n55";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "vesamit";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/fixdisp.ima";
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
  const exportReg = async (tag, key, file) => {
    await runCmd(`command.com /k regedit /e a:\\${file} ${key}`, 25000);
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer`);
    const r = readDir(Buffer.from(arr));
    const e = r.entries.find((x) => x.name.toUpperCase() === file.toUpperCase());
    if (!e) return log(`${tag}: ${file} not on A:`);
    const t = r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
    writeFileSync(`${OUT}/${file}-${tag}.reg`, t, "latin1");
    const bound = [...new Set([...t.matchAll(/"Driver"="([^"]*)"/g)].map((m) => m[1]))];
    const first = [...new Set([...t.matchAll(/"InfPath"="([^"]*)"/g)].map((m) => m[1]))];
    log(`${tag}: ${file} ${e.size} B; Driver values ${JSON.stringify(bound)}; InfPath ${JSON.stringify(first)}`);
    ctx.metrics[`${file}.${tag}`] = { bound, first };
    return t;
  };
  const isDesktop = (s) => s.mode === "graphical" && s.tealPct > 12;
  const bootBack = async (tag) => {
    const t = Date.now();
    await ctx.page().waitForTimeout(30000);
    for (let i = 0; i < 26; i++) {
      await ctx.page().waitForTimeout(6000);
      await wake();
      for (let k = 0; k < 3 && (await bars()).length; k++) await in2.key("enter", 1, 5000);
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
  for (let i = 0; i < 24; i++) {
    const s = await in2.stats();
    if (s.mode === "graphical" && s.mean > 25) break;
    await ctx.page().waitForTimeout(2500);
  }
  await wake();
  await mode("before");
  await ev((u) => window.__spike.insertFloppy(u), FDA);
  if (process.env.VERIFY !== "0") await exportReg("before", "HKEY_LOCAL_MACHINE\\Enum\\Root", "enumroot");

  // 1. Device Manager -> the display adapter -> its General tab
  await runCmd("control sysdm.cpl,,1", 15000);
  await in2.key("tab", 1, 1600);
  for (let i = 0; i < 3; i++) await in2.key("down", 1, 1400);
  await in2.key("right", 1, 2500);
  await in2.key("down", 1, 2000);
  await in2.key("tab", 1, 1500);
  await in2.key("enter", 1, 13000);
  const cap = (await bars())[0];
  log("properties caption", JSON.stringify(cap));
  await shot(`${L}-00-general`);
  if (!cap) throw new Error("device Properties did not open");

  // 2. tick "Remove from this hardware profile", then OK
  await in2.click(cap.x + num("CHKX", 40), cap.y + num("CHKY", 350), { wait: 3000 });
  await shot(`${L}-01-checkbox`);
  await in2.click(cap.x + num("OKX", 253), cap.y + num("OKY", 403), { wait: 6000 });
  await shot(`${L}-02-after-ok`);
  // Windows asks for a restart to apply a hardware-profile change; answer every dialog.
  for (let i = 0; i < 4; i++) {
    if (!(await bars()).length) break;
    await in2.key("enter", 1, 8000);
  }
  await shot(`${L}-03-dialogs-cleared`);
  await mode("pre-restart");
  if (process.env.VERIFY !== "0") await exportReg("applied", "HKEY_LOCAL_MACHINE\\Enum\\Root", "enumroot");

  // 3. restart through Windows (never emulator.restart(): ADR 0016 §13.4)
  await runCmd("rundll32.exe user.exe,ExitWindowsExec", 9000);
  await in2.key("r", 1, 3000);
  await in2.key("enter", 1, 20000);
  await bootBack("reboot1");
  ctx.metrics.after = await mode("reboot1");
  if (process.env.VERIFY !== "0") {
    await exportReg("reboot1", "HKEY_LOCAL_MACHINE\\Enum\\Root", "enumroot");
    await exportReg("reboot1", "HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", "disp");
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 130));
  }
  await ev(() => window.__spike.ejectFloppy());
}
