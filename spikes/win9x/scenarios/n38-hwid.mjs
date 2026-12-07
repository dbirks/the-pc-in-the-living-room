/*
 * Scenario N38 — read the hardware ID Win98 *actually* enumerates, out of the guest.
 *
 * ADR 0016 patched vmdisp9x's INF with a hardware ID inferred from v86's source
 * (`PCI\VEN_1234&DEV_1111&SUBSYS_11001AF4&REV_00`, from pci_space[0..3] + the subsystem
 * and revision bytes in src/vga.js). ADR 0016's own status line is that 256 colours was
 * never reached, so before trusting that string it must be confirmed against the guest's
 * own registry — and the Display class key exported at the same time, because the last
 * round's hand-written `vm.reg` guessed the driver-key index (0000 vs 0001) and was
 * rolled back by the Registry Checker.
 *
 * The guest→host direction is the new part. `set_fda({url})` gives drive A: a plain
 * ArrayBuffer backing store (libv86's `z` class, whose .set writes straight into .buffer),
 * so files the guest writes to A: stay in the page and are pulled out whole with
 * `floppyImage()` and parsed host-side by ../fat.mjs. No writable server side needed.
 *
 *   node drive.mjs scenarios/n38-hwid.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native OUT_DIR=~/.cache/rl-work/win9x-256
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n38";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} vram=${v.vramBytes} canvas=${v.canvas?.w}x${v.canvas?.h} | colours=${c.colors}`);
    return v;
  };
  const runCmd = async (cmd, waitMs) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  /** Pull the whole A: image out of the page and parse it with fat.mjs. */
  const pullFloppy = async (tag) => {
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) return log(`${tag}: no fda buffer`);
    const buf = Buffer.from(arr);
    writeFileSync(`${OUT}/fda-${tag}.ima`, buf);
    let r;
    try { r = readDir(buf); } catch (e) { return log(`${tag}: readDir failed ${e.message}`); }
    log(`${tag}: ${r.entries.length} entries ` +
        r.entries.map((e) => `${e.name}(${e.size})`).join(" "));
    ctx.metrics.floppy = { [tag]: r.entries.map((e) => `${e.name}:${e.size}`) };
    for (const e of r.entries.filter((x) => /\.(REG|TXT)$/i.test(x.name) && !x.dir)) {
      const data = r.clusterChain(e.cluster).subarray(0, e.size);
      const text = data.toString("latin1");
      writeFileSync(`${OUT}/${e.name}`, text, "latin1");
      log(`  ${OUT}/${e.name}: ${e.size} B`);
      const ids = [...new Set([...text.matchAll(/VEN_[0-9A-F]{4}&DEV_[0-9A-F]{4}(?:&[A-Z]+_[0-9A-F]{4,6})*/g)].map((m) => m[0]))];
      const keys = [...new Set([...text.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]))];
      if (ids.length) log(`    hardware IDs: ${JSON.stringify(ids)}`);
      if (keys.length) log(`    keys: ${JSON.stringify(keys).slice(0, 700)}`);
      ctx.metrics[e.name] = { ids, keys: keys.slice(0, 40), chars: text.length };
    }
    return buf;
  };

  await launch({ page: "boot-v86.html" });
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  // The 8042 wake goes AFTER the restore: restore_state() loads the saved device, whose
  // enable_keyboard_stream is false because the guest never re-sends the "enable data
  // reporting" command to a warm-restored controller. Waking it before the restore just
  // pokes the previous (or absent) emulator and every scancode is dropped — measured here:
  // two runCmd calls produced nothing and titleBars() then "found" a dialog that was really
  // the Explorer window already in the saved state.
  await wake();
  for (let i = 0; i < 30; i++) {
    const s = await in2.stats();
    if (s.mode === "graphical" && s.mean > 20) break;
    await ctx.page().waitForTimeout(2500);
  }
  await wake();
  await mode("before");
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", JSON.stringify(f).slice(0, 200));
  ctx.metrics.fdc = f;

  // 1. Export the keys. regedit /e pops no window, so run it in a DOS box whose prompt
  //    coming back is the proof it finished. One command per box, no `&`: the & is typed
  //    as a shifted 7 and DOS would split the line before regedit saw the key name.
  await runCmd("command.com /k regedit /e a:\\pci.reg HKEY_LOCAL_MACHINE\\Enum\\PCI", 30000);
  await shot(`${L}-00-pci-export`);
  await pullFloppy("after-pci");
  await runCmd("command.com /k regedit /e a:\\disp.reg HKEY_LOCAL_MACHINE\\System\\CurrentControlSet\\Services\\Class\\Display", 30000);
  await shot(`${L}-01-disp-export`);
  await pullFloppy("after-export");
  await pullFloppy("exported");

  // 2. Device Manager: what the guest calls the card, and its driver.
  await runCmd("control sysdm.cpl,,1", 14000);
  await in2.key("tab", 1, 1600);
  for (let i = 0; i < 3; i++) await in2.key("down", 1, 1400);
  await in2.key("right", 1, 2500);
  await in2.key("down", 1, 2000);
  await in2.key("tab", 1, 1500);
  await in2.key("enter", 1, 13000);
  await shot(`${L}-03-devprops`);
  const b = await ev(() => window.__spike.titleBars());
  log("devprops bars", JSON.stringify(b));
  if (b.length) {
    const bar = b[b.length - 1];
    await in2.click(bar.x + 200, bar.y + 60, { wait: 3000 });   // General tab body
    await in2.chord(["ctrl"], "tab", 150);                       // -> next tab (Driver)
    await ctx.page().waitForTimeout(3000);
    await shot(`${L}-04-driver-tab`);
    await in2.chord(["ctrl"], "tab", 150);                       // -> Details / Id Policies
    await ctx.page().waitForTimeout(3000);
    await shot(`${L}-05-more-tabs`);
  }
  await in2.key("esc", 1, 3000);
  await in2.key("esc", 1, 3000);
  await ev(() => window.__spike.ejectFloppy());
}
