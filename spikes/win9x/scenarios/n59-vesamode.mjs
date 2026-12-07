/*
 * Scenario N59 — is v86 + a Win9x VBE driver capable of 256 colours AT ALL? Decouple the
 * question from Windows' display plumbing by running the driver's own mode-setter inside the
 * guest and reading v86's VGA device after each try.
 *
 * Why this matters: n47/n52/n53/n57/n58 wrote four different drivers into the first display
 * key (Anapa vbemp.drv already in the image, vmdisp9x's [VESA] vesamini.drv, its [Qemu]
 * qemumini.drv, and a re-bind of the ISA device to the PCI key), every one of them surviving
 * two Windows-driven restarts, and `svga_enabled` never once went true. Either (a) Windows'
 * VDD never asks the driver to switch, or (b) v86's VBE path cannot be driven from Win9x at
 * all. `vesamode.exe` is vmdisp9x's own tool and calls INT 10h AX=4F02 from inside the guest,
 * so it settles (b) without Windows in the way.
 *
 *   node drive.mjs scenarios/n59-vesamode.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native LABEL=n59 MODES="101 105 112"
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n59";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/fixdisp.ima";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | distinct on-screen colours=${c.colors}`);
    return v;
  };
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const runCmd = async (cmd, waitMs = 15000) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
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
  await mode("baseline");
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", JSON.stringify(f).slice(0, 120));

  // 1. what does the tool say about itself
  await runCmd("command.com /k a:\\vesamode.exe /?", 15000);
  await shot(`${L}-00-help`);
  await mode("after-help");
  // 2. VBE mode numbers: 0x101=640x480x16bpp? no: 100=800x600x8, 101=1024x768x8,
  //    102=1152x864x8, 103=1280x1024x8, 104=640x480x16, 105=800x600x16, 110=640x480x24,
  //    112=640x480x32. 0x100 (800x600x8) is the smallest 256-colour one worth trying.
  for (const m of (process.env.MODES ?? "100 101 105 112").split(/\s+/).filter(Boolean)) {
    await runCmd(`command.com /k a:\\vesamode.exe ${m}`, 14000);
    await shot(`${L}-mode-${m}`);
    await mode(`vbe-0x${m}`);
    await in2.key("esc", 1, 1500);                       // close the DOS box
  }
  // 3. and the Windows-side control panel, one more time, keyboard-only
  await runCmd("control desk.cpl", 14000);
  await in2.chord(["ctrl", "shift"], "tab", 150);        // property sheet: wrap to Settings
  await ctx.page().waitForTimeout(3000);
  await shot(`${L}-10-tab`);
  for (let i = 0; i < 6; i++) { await in2.key("tab", 1, 900); }
  await in2.key("space", 1, 2500);                       // open the focused combo
  await shot(`${L}-11-combo-space`);
  await mode("combo-space");
  await in2.key("down", 1, 1500);
  await in2.key("enter", 1, 3000);
  await shot(`${L}-12-combo-after-enter`);
  await mode("combo-enter");
  await in2.key("esc", 1, 2000);
  await ev(() => window.__spike.ejectFloppy());
}
