/*
 * Scenario N48 — read the Display Properties Settings tab (the honest colour-depth probe)
 * and export the whole Enum tree to find out which device really owns the desktop.
 *
 * Why a click and not Alt+S: chord(["alt"],"s") left this property sheet on the Background
 * tab twice (n39, n47b), so the tab is clicked where it is drawn. `titleBars()` gives the
 * caption in guest px, and the tab row sits 23 px under it.
 *
 *   node drive.mjs scenarios/n48-readsettings.mjs --port 9733 --profile .p-n9x
 *     SLOT=vbemp8 REGS=HKEY_LOCAL_MACHINE\Enum
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n48";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "vbemp8";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/fixdisp.ima";
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const bars = async () => (await ev(() => window.__spike.titleBars())).sort((p, q) => p.y - q.y);
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} | distinct on-screen colours=${c.colors}`);
    return v;
  };
  const runCmd = async (cmd, waitMs = 20000) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const pull = async (tag, names) => {
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer`);
    const r = readDir(Buffer.from(arr));
    writeFileSync(`${OUT}/fda-${tag}.ima`, Buffer.from(arr));
    log(`${tag}: A:\\ ${r.entries.map((e) => `${e.name}(${e.size})`).join(" ")}`);
    for (const n of names) {
      const e = r.entries.find((x) => x.name.toUpperCase() === n.toUpperCase());
      if (!e) { log(`  ${n}: not on A:`); continue; }
      const t = r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
      writeFileSync(`${OUT}/${n}`, t, "latin1");
      log(`  ${OUT}/${n}: ${e.size} B, ${[...new Set([...t.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]))].length} keys`);
    }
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
  await mode("restored");
  await ev((u) => window.__spike.insertFloppy(u), FDA);

  await runCmd("control desk.cpl", 15000);
  let b = await bars();
  log("desk.cpl caption", JSON.stringify(b));
  if (!b.length) throw new Error("Display Properties never opened");
  const cap = b[0];
  await in2.click(cap.x + 346, cap.y + 23, { wait: 4000 });         // the Settings tab
  await shot(`${L}-00-settings-tab`);
  await mode("settings-tab");
  // The colour-quality combo sits under the monitor preview, right column. Screenshot the
  // open dropdown by clicking the arrow at the right edge of the combo.
  await in2.click(cap.x + 373, cap.y + 196, { wait: 3000 });
  await shot(`${L}-01-combo-clicked`);
  await mode("combo-clicked");
  await in2.key("esc", 1, 2000);
  await in2.key("esc", 1, 2000);

  // Which device is the first display? Enum holds the answer.
  const REGS = (process.env.REGS ?? "HKEY_LOCAL_MACHINE\\Enum").split("||");
  for (const [i, k] of REGS.entries()) {
    const file = `enum${i}.reg`;
    await runCmd(`command.com /k regedit /e a:\\${file} ${k}`, 30000);
    await pull(`enum${i}`, [file]);
  }
  await shot(`${L}-02-end`);
  await ev(() => window.__spike.ejectFloppy());
}
