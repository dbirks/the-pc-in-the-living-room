/*
 * Scenario N46 — pick a display driver off the Update Driver Wizard's Models list by
 * CLICK, restart through Windows, and verify the change in the registry, not in a photo.
 *
 * Two corrections this run is built on, both measured by n38/n41/n44/n45:
 *
 * 1. The device the Device Manager opens is the *primary* display, and the guest's own
 *    registry (n38, read over the floppy) says that is the ISA-visible `*PNP0900` — key
 *    Services\Class\Display\0000, MSDISP.INF [VGA], DEFAULT\drv=vga.drv, DEFAULT\Mode=
 *    4,640,480. 16 colours. The PCI key (0001, Anapa VBE Miniport, Mode 8,640,480) is a
 *    second instance that owns no desktop, which is why ADR 0016's `[Qemu]` pick — a PCI
 *    model offered to an ISA device — could never be the closer match.
 * 2. `boot-v86.html`'s titleBars() reports the wizard's *navy selected list row* as a
 *    title bar (measured: {x:140,y:210,w:219,h:1}, exactly the 15-px row, while the real
 *    caption is {x:127,y:89,w:435,h:18}). Any "is a modal up" test built on the bar COUNT
 *    therefore lies, and Enter kept answering the wizard's own default button. So this
 *    file clicks the row it wants and never trusts a bar count.
 *
 * Geometry, calibrated against shots/n45-08-yes-0.png (canvas = CSS px, 1:1, at CSS
 * (0,31)): the Models list rows sit at guest y = bar.y + 123 (row 1), +138 (row 2),
 * +153 (row 3), and the list spans x = bar.x + 15 … bar.x + 425.
 *
 *   node drive.mjs scenarios/n46-pickrow.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native ROW=2 SNAP_SLOT=drv46 FDA_URL=<driver floppy> VERIFY=1
 *
 * RESULT of the run this file was written for (n46, ROW=2, DESK=1): the caption was found
 * ({x:149,y:89,w:435,h:18}), the row was clicked, Alt+Y was pressed, and the exported
 * Class\Display\0000 came back byte-identical to the one taken before (42,673 B both
 * times, InfPath=MSDISP.INF, DEFAULT\Mode=4,640,480). The wizard therefore accepted none of
 * it: four independent walks (n41 Enter-only, n44 Enter-on-warning, n45 Alt+Y, n46
 * click-row-then-Alt+Y) all failed to change the first display key. STOP RULE HIT — the
 * wizard is not the route. n47-dosfix.mjs does it by file copy + .reg import instead, which
 * is what this registry export was for.
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n46";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });
const num = (k, d) => Number(process.env[k] ?? d);
const ROW_Y = [0, 123, 138, 153, 168, 183];

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const ROW = num("ROW", 2);
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | on-screen colours=${c.colors}`);
    return v;
  };
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const bars = async () => await ev(() => window.__spike.titleBars());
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
  const waitDiskQuiet = async (tag, maxSec = 300) => {
    const t0 = Date.now(); let last = -1, stable = 0;
    while ((Date.now() - t0) / 1000 < maxSec) {
      await ctx.page().waitForTimeout(4000);
      const m = await ev(() => window.__spike.memInfo());
      const dirty = (m.disks ?? []).reduce((a, d) => a + (d.dirty > 0 ? d.dirty : 0), 0);
      if (dirty === last) stable++; else stable = 0;
      last = dirty;
      if ((Date.now() - t0) / 1000 > 25 && stable >= 4) {
        log(`${tag}: disk quiet after ${((Date.now() - t0) / 1000).toFixed(0)} s (dirty=${dirty})`); return dirty;
      }
    }
    log(`${tag}: disk never quiet (dirty=${last})`); return last;
  };
  const pullFloppy = async (tag) => {
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer`);
    const buf = Buffer.from(arr);
    writeFileSync(`${OUT}/fda-${tag}.ima`, buf);
    const r = readDir(buf);
    const out = {};
    for (const e of r.entries) out[e.name.toUpperCase()] = e;
    const e = out["DISP.REG"];
    if (!e) { log(`${tag}: no DISP.REG on A:\\ (${r.entries.map((x) => x.name).join(" ")})`); return null; }
    const text = r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
    writeFileSync(`${OUT}/DISP-${tag}.reg`, text, "latin1");
    const parts = text.split(/\r?\n/);
    const K0 = String.raw`[HKEY_LOCAL_MACHINE\System\CurrentControlSet\Services\Class\Display\0000]`;
    const K1 = K0 + String.raw`\DEFAULT`;
    const k0 = parts.findIndex((x) => x.trim() === K0);
    const k1 = parts.findIndex((x) => x.trim() === K1);
    log(`${tag}: DISP.REG ${e.size} B; key 0000 at line ${k0}`);
    if (k0 >= 0) log("  0000: " + parts.slice(k0 + 1, k0 + 12).filter(Boolean).join(" | ").slice(0, 400));
    if (k1 >= 0) log("  0000\\DEFAULT: " + parts.slice(k1 + 1, k1 + 10).filter(Boolean).join(" | ").slice(0, 400));
    ctx.metrics["disp-" + tag] = { bytes: e.size, key0000: k0 >= 0 ? parts.slice(k0 + 1, k0 + 12).filter(Boolean) : null };
    return text;
  };
  const windowsRestart = async () => {
    await runCmd("rundll32.exe user.exe,ExitWindowsExec", 9000);
    await shot(`${L}-30-shutdowndlg`);
    await in2.key("r", 1, 3000);
    await in2.key("enter", 1, 20000);
  };

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();
  await waitGui();
  await wake();
  await mode("before");
  await ev((u) => window.__spike.insertFloppy(u), FDA);
  if (process.env.VERIFY !== "0") { await runCmd("command.com /k regedit /e a:\\disp.reg HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", 25000); await pullFloppy("before"); }

  // 1. to the Models list
  await runCmd("control sysdm.cpl,,1", 14000);
  await in2.key("tab", 1, 1600);
  for (let i = 0; i < 3; i++) await in2.key("down", 1, 1400);
  await in2.key("right", 1, 2500);
  await in2.key("down", 1, 2000);
  await in2.key("tab", 1, 1500);
  await in2.key("enter", 1, 13000);
  await in2.chord(["ctrl"], "tab", 120);
  await ctx.page().waitForTimeout(3500);
  await in2.key("tab", 1, 1800);
  await in2.key("enter", 1, 13000);                          // Update Driver…
  await in2.key("enter", 1, 10000);                          // Next
  await in2.key("down", 1, 2500);                            // "Display a list…"
  await in2.key("enter", 1, 11000);
  await shot(`${L}-00-models`);
  let b = await bars();
  log("bars on the Models page", JSON.stringify(b));
  const cap = b.sort((p, q) => p.y - q.y)[0];                // the caption is the TOP bar
  if (!cap) throw new Error("no wizard caption on screen");

  // 2. click the wanted row, then Alt+Y for the warning, then Next / Finish
  await in2.click(cap.x + 150, cap.y + (ROW_Y[ROW] ?? 138), { wait: 2500 });
  await shot(`${L}-01-row${ROW}`);
  await in2.chord(["alt"], "y", 150);                        // Yes if the warning is up
  await ctx.page().waitForTimeout(3500);
  await shot(`${L}-02-after-yes`);
  await in2.key("enter", 1, 12000);                          // Next
  await shot(`${L}-03-next`);
  await in2.chord(["alt"], "y", 150);
  await ctx.page().waitForTimeout(2000);
  await in2.key("enter", 1, 25000);                          // Finish -> copy (if any)
  await shot(`${L}-04-finished`);
  await waitDiskQuiet("install");
  await mode("pre-restart");
  if (process.env.VERIFY !== "0") {
    await runCmd("command.com /k regedit /e a:\\disp.reg HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", 25000);
    await pullFloppy("installed");
  }
  for (let i = 0; i < 4; i++) {                              // any leftover dialog
    if (!(await bars()).length) break;
    await in2.key("enter", 1, 8000);
  }
  await windowsRestart();

  // 3. back up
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
  await shot(`${L}-10-rebooted`);
  ctx.metrics.after = await mode("rebooted");
  if (process.env.VERIFY !== "0") {
    await runCmd("command.com /k regedit /e a:\\disp.reg HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", 25000);
    await pullFloppy("rebooted");
  }
  if (process.env.DESK !== "0") {
    await runCmd("control desk.cpl", 14000);
    await in2.chord(["alt"], "s", 120);
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-11-settings`);
    await mode("settings-tab");
    const bb = (await bars()).sort((p, q) => p.y - q.y)[0];
    if (bb) {
      await in2.click(bb.x + 300, bb.y + 190, { wait: 3000 });
      await shot(`${L}-12-palette`);
      await mode("palette-open");
      await in2.key("esc", 1, 2000);
      await in2.key("enter", 1, 5000);
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
  }
  await ev(() => window.__spike.ejectFloppy());
}
