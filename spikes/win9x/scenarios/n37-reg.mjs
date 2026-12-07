/*
 * Scenario N37 — install vmdisp9x without any dialog at all (the builder's route, ADR 0016).
 *
 * The Device Manager walk works (n32 reaches Have Disk and copies the files) but it is a
 * cascade of position-dependent dialogs whose source path then lives in the registry, and a
 * half-finished copy is what produced the "Microsoft Registry Checker — You Have Restored a
 * Good Registry" rollback in shots n12-05/n13-05. For a *build* step the deterministic
 * equivalent is two DOS command lines, which is also exactly what the app's builder will run
 * once, offline:
 *
 *   copy a:\qemumini.drv+a:\qemumini.vxd+a:\vmdisp9x.dll+a:\vmhal486.dll+a:\vmhal9x.dll c:\windows\system\
 *   regedit /s a:\vm.reg            (vm.reg = [Qemu.AddReg] + [VM.AddReg] of the MIT INF,
 *                                    written out against Services\Class\Display\0000)
 *
 * The registry part mirrors the INF by hand: HKR in a class-install INF is the device's
 * driver key, and on Win98 that is HKLM\System\CurrentControlSet\Services\Class\Display\NNNN
 * — the same key the stock driver occupies (Driver File Details read C:\WINDOWS\SYSTEM\vga.drv,
 * shot zc-A-q3-page3), so overwriting its InstalledDisplayDrivers/DEFAULT/MODES values is the
 * in-place update the wizard would have performed.
 *
 *   node drive.mjs scenarios/n37-reg.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native SNAP_SLOT=vminst RESTART=1 DESK=1
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n37";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const mode = async (tag) => {
    for (let i = 0; i < 8; i++) {                      // the canvas can be mid-swap
      const have = await ev(() => !!window.emulator);
      if (have) break;
      await ctx.page().waitForTimeout(3000);
    }
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} canvas=${v.canvas?.w}x${v.canvas?.h} | ` +
        `distinct colours=${c.colors} of ${c.canvases?.[0] ?? "?"}`);
    return { v, c };
  };
  const bars = async () => await ev(() => window.__spike.titleBars());
  const wake = () => ev(() => {
    try {
      const d = window.emulator && window.emulator.v86.cpu.devices.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
      return !!d;
    } catch (e) { return String(e); }
  });
  const waitDesktop = async (n = 50) => {
    for (let i = 0; i < n; i++) {
      const s = await in2.stats();
      if (s.mode === "graphical" && (s.tealPct > 12 || s.mean > 60)) return s;
      await ctx.page().waitForTimeout(4000);
    }
    return await in2.stats();
  };
  const runCmd = async (cmd, waitMs, label) => {
    await wake();
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 35);
    await ctx.page().waitForTimeout(600);
    await shot(`${L}-${label}-typed`);
    await in2.key("enter", 1, waitMs);
  };

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await waitDesktop();
  await wake();
  log(`restored ${SLOT} (${ctx.metrics.restore.stateBytes} B)`);
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", JSON.stringify(f).slice(0, 110));
  await mode("before");
  await shot(`${L}-00-before`);

  // 1. driver files -> C:\WINDOWS\SYSTEM, shown on screen by the /k window
  // Two wildcard copies, not one "+" list: in DOS `copy a+b c:` *concatenates*, it does not
  // copy two files, so the "+" form would have written a merged file.
  // One batch on the floppy does the whole job; typing the copy wildcards through the Run
  // dialog is what produced "Invalid directory" in shot n15-02-copy-v-typed.
  await runCmd("command.com /k a:\\inf_sys.bat", 22000, "01-infsys");
  await shot(`${L}-02-copied`);
  // 2. the registry half of the install
  await runCmd("command.com /k dir c:\\vmx", 14000, "03-dir");
  await shot(`${L}-04-reg`);
  await in2.type("exit", 50);
  await in2.key("enter", 1, 4000);
  await mode("installed");
  if (process.env.SNAP_PRE) {
    ctx.metrics.snapPre = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_PRE);
    log(`snapshot ${process.env.SNAP_PRE}`, JSON.stringify(ctx.metrics.snapPre).slice(0, 120));
  }

  // 3. restart the guest (the dirty hda blocks stay in the running emulator)
  if (process.env.RESTART === "1") {
    const t = Date.now();
    await ev(() => window.emulator.restart());
    log("restart issued");
    await ctx.page().waitForTimeout(35000);
    for (let i = 0; i < 20; i++) {
      await ctx.page().waitForTimeout(7000);
      const b = await bars();
      if (b.length) { log(`dialog ${JSON.stringify(b[b.length - 1])} -> Enter`); await in2.key("enter", 1, 5000); }
      const s = await in2.stats();
      if (s.mode === "graphical" && (s.tealPct > 12 || s.mean > 60) && !(await bars()).length) break;
    }
    ctx.metrics.bootMs = Date.now() - t;
    await wake();
    log(`back after ${ctx.metrics.bootMs} ms`);
    await shot(`${L}-05-booted`);
    ctx.metrics.after = (await mode("booted")).v;
    if (process.env.DESK !== "0") {
      await runCmd("control desk.cpl", 14000, "06-desk");
      await in2.chord(["alt"], "s", 120);
      await ctx.page().waitForTimeout(4500);
      await shot(`${L}-07-settings`);
      const b = await bars();
      if (b.length) {
        const o = b[b.length - 1];
        await in2.click(o.x + 300, o.y + 200, { wait: 2600 });
        await shot(`${L}-08-palette`);
        await mode("palette-open");
        await in2.key("down", 1, 1200);
        await in2.key("down", 1, 1200);
        await in2.key("enter", 1, 6000);                 // pick a deeper palette
        await shot(`${L}-09-picked`);
        await in2.chord(["alt"], "a", 120);              // Apply
        await ctx.page().waitForTimeout(9000);
        await shot(`${L}-10-applied`);
        await mode("after-apply");
        await in2.key("enter", 1, 6000);                 // Keep Changes
        await shot(`${L}-11-kept`);
        await mode("kept");
      }
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 140));
  }
}
