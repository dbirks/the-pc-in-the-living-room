/*
 * Scenario N41 — install vmdisp9x and finish it *properly*: restart through Windows.
 *
 * ADR 0016 §13.4 got the Device Manager walk as far as "Copying Files…" twice and lost the
 * install both times, because the reboot was done with `emulator.restart()`, which resets
 * the CPU while the registry is mid-update and Win98 answers by restoring its registry
 * backup. This scenario changes exactly one thing: after the copy it waits for the copy
 * dialog to disappear, answers the restart prompt, and lets **Windows** reboot itself
 * (Start ▸ Shut Down ▸ Restart via Ctrl+Esc/End/Enter, with Alt+F4 on the desktop as the
 * fallback), and only then measures and snapshots.
 *
 * The INF on the floppy is the rebuilt one: the hardware ID now carries REV_02, the value
 * the guest's own registry reports (n38), not the REV_00 that ADR 0016 inferred from
 * v86's source.
 *
 *   node drive.mjs scenarios/n41-driver.mjs --port 9733 --profile .p-n9x
 *     SLOT=m69-native SNAP_SLOT=drv FDA_URL=/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima
 *     SHOW_ALL=0 (default: take the INF's own *PNP0900 VESA match) STOP_AT=99 DESK=1
 */
import { makeInput } from "../input.mjs";

const L = process.env.LABEL ?? "n41";
const num = (k, d) => Number(process.env[k] ?? d);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const STOP_AT = num("STOP_AT", 99);
  const step = async (n) => { if (n > STOP_AT) throw new Error(`STOP_AT=${STOP_AT} (reached ${n - 1})`); };
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} dispi=0x${(v.dispi ?? 0).toString(16)} ` +
        `canvas=${v.canvas?.w}x${v.canvas?.h} | on-screen colours=${c.colors}`);
    return v;
  };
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
  /** Poll until the driver copy stops touching the disk: v86's dirty-hda block count is the
   *  only host-side evidence of a file copy, and the copy dialog cannot be told from a
   *  prompt by geometry. So: wait a floor of 20 s, then require the dirty count to stop
   *  growing for 4 polls. Never press a key while this is running — the "Copying Files…"
   *  dialog's default button is **Cancel**, which is how ADR 0016 lost the copy. */
  const waitCopyDone = async (tag, maxSec = 600) => {
    const t0 = Date.now();
    let last = -1, stable = 0, hist = [], peak = 0;
    while ((Date.now() - t0) / 1000 < maxSec) {
      await ctx.page().waitForTimeout(4000);
      const m = await ev(() => window.__spike.memInfo());
      const dirty = (m.disks ?? []).reduce((a, d) => a + (d.dirty > 0 ? d.dirty : 0), 0);
      const s = await in2.stats();
      hist.push({ t: Math.round((Date.now() - t0) / 1000), dirty, bars: (await bars()).length, mean: s.mean });
      if (dirty > peak) peak = dirty;
      if (dirty === last) stable++; else stable = 0;
      last = dirty;
      if ((Date.now() - t0) / 1000 > 20 && stable >= 4) {
        ctx.metrics.copyWait = { ms: Date.now() - t0, dirty, peak, hist: hist.slice(-10) };
        log(`${tag}: disk quiet after ${((Date.now() - t0) / 1000).toFixed(0)} s (dirty=${dirty}, peak=${peak})`);
        return true;
      }
    }
    ctx.metrics.copyWait = { ms: Date.now() - t0, dirty: last, peak, hist: hist.slice(-10), timeout: true };
    log(`${tag}: disk never went quiet (dirty=${last}, peak=${peak})`);
    return (Date.now() - t0) / 1000 < maxSec;
  };
  /** Only after the copy: answer whatever dialog is up. Enter is Finish/OK/Yes on all of
   *  them; the progress box is gone by now, so the Cancel trap cannot fire. */
  const answerDialogs = async (tag, rounds = 6) => {
    for (let i = 0; i < rounds; i++) {
      const b = await bars();
      if (!b.length) { await ctx.page().waitForTimeout(4000); const c = await bars(); if (!c.length) return i; }
      await shot(`${L}-1${i}-prompt-${i}`);
      log(`${tag}: dialog ${JSON.stringify((await bars()).slice(-1)[0])} -> Enter`);
      await in2.key("enter", 1, 9000);
    }
    return rounds;
  };
  /** Restart with Windows at the wheel. The Shut Down Windows dialog's default is
   *  "Shut down", so Restart must be selected explicitly (Alt+R). */
  const windowsRestart = async () => {
    await in2.key("esc", 1, 2000);                       // close any dialog we do not want
    await in2.chord(["ctrl"], "esc", 150);               // Start menu
    await ctx.page().waitForTimeout(1800);
    await in2.key("end", 1, 1500);                       // last item = Shut Down…
    await in2.key("enter", 1, 6000);                     // open the Shut Down Windows dialog
    await shot(`${L}-20-shutdown-dlg`);
    const b = await bars();
    log(`shut down dialog bars ${JSON.stringify(b)}`);
    await in2.chord(["alt"], "r", 150);                  // radio: Restart the computer
    await ctx.page().waitForTimeout(2000);
    await shot(`${L}-21-restart-selected`);
    await in2.key("enter", 1, 20000);                    // OK -> Windows flushes and reboots
  };

  await launch({ page: "boot-v86.html" });
  await wake();
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();                                          // AFTER the restore, not before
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
  await shot(`${L}-00-driver-tab`);
  await in2.key("tab", 1, 1800);                       // -> Update Driver…
  await in2.key("enter", 1, 13000);
  await shot(`${L}-01-page1`);

  // 2. wizard: intro -> "display a list" -> Have Disk (field left at A:\) -> Show all
  await in2.key("enter", 1, 10000);                    // Next
  await in2.key("down", 1, 2500);                      // second radio
  await in2.key("enter", 1, 11000);                    // Next
  await shot(`${L}-02-page3`);
  await step(1);
  await in2.chord(["alt"], "h", 120);                  // Have Disk…
  await ctx.page().waitForTimeout(9000);
  await in2.key("enter", 1, 17000);                    // OK, field left at "A:\"
  await shot(`${L}-03-selectdevice`);
  // ── the decision ADR 0016 got wrong ───────────────────────────────────────────────
  // The Select Device list offered "VESA ISA Adapter", and 13.2 read that as the INF
  // matching only through its class line, so the walk pressed on to "Show all devices" and
  // picked the [Qemu] model instead. But the INF's real match for this device is
  //   %VESAISA.DeviceDesc%=VESA, *PNP0900
  // and *PNP0900 IS this device: the guest registry (n38) shows the first/primary display
  // key Services\Class\Display\0000 as MatchingDeviceId=*PNP0900, MSDISP.INF\VGA,
  // DEFAULT\Mode=4,640,480, drv=vga.drv — the legacy ISA channel of v86's PCI VGA is what
  // owns the desktop, and the PCI key (0001) is bound to a second, unused instance.
  // So the QEMU model can never be the right answer for the device the wizard has open,
  // while [VESA] is written for exactly it: CopyFiles=vesamini.drv/vesamini.vxd +
  // vmhal*.dll, AddReg HKR,DEFAULT,drv=vesamini.drv, minivdd=vesamini.vxd,
  // Mode="16,640,480". Press Enter on the highlighted row instead of Show-all-devices.
  if (process.env.SHOW_ALL === "1") {
    await in2.key("down", 1, 2500);                      // radio: Show all devices
    await in2.key("enter", 1, 9000);                     // OK
    await shot(`${L}-04-allmodels`);
    await in2.chord(["shift"], "tab", 120);              // Model list -> Manufacturer list
    await ctx.page().waitForTimeout(1500);
    await in2.key(process.env.VENDOR_KEY ?? "j", 1, 3000);
    await shot(`${L}-05-vendor`);
    await in2.key("tab", 1, 2000);
    await in2.key(process.env.MODEL_KEY ?? "q", 1, 3000);   // QEMU STD VGA PCI Adapter
    await shot(`${L}-06-model`);
  } else {
    await in2.key("enter", 1, 11000);                    // OK on the highlighted VESA ISA Adapter
    await shot(`${L}-04-picked`);
  }
  await in2.key("enter", 1, 12000);                    // Next -> ready to install
  await shot(`${L}-07-ready`);
  // ── the reason ADR 0016 never installed a driver ──────────────────────────────────
  // The "Update Driver Warning" ("…your current driver may be a closer match… Are you
  // sure?") has **No** as its default button. An Enter there answers No, the wizard falls
  // back to the Models page, and nothing is ever copied — which is exactly what the n44
  // run reproduced (shots/n44-04-picked.png shows the warning; shots/n44-07-ready.png,
  // taken after one Enter, shows the wizard back on the Models page). ADR 0016's
  // Shift+Tab-then-Enter moved the focus ring to Yes, but the very next Enter went to the
  // wizard behind the box. Alt+Y presses the button by its accelerator and needs no focus
  // at all. Detect the box by the *second* title bar: the old `region(…).mean < 215` test
  // never fired, because the box is light grey (mean ≈ 219).
  let warned = 0;
  for (let i = 0; i < 3; i++) {
    if ((await bars()).length < 2) break;
    await in2.chord(["alt"], "y", 150);                     // Yes, by accelerator
    await ctx.page().waitForTimeout(5000);
    await shot(`${L}-08-yes-${i}`);
    warned++;
  }
  log(`Update Driver Warning answered Yes ${warned} time(s)`);
  ctx.metrics.warnYes = warned;
  // Yes -> the Models page again with the new row selected; Enter = Next -> "The wizard is
  // ready to install software for…" -> Enter = Finish -> the copy starts.
  await in2.key("enter", 1, 12000);
  await shot(`${L}-09a-next`);
  await in2.key("enter", 1, 30000);
  await shot(`${L}-09-finished`);
  await step(9);

  // 3. the part ADR 0016 never did: let the copy finish, then restart through Windows
  await waitCopyDone("install");
  await mode("pre-restart");
  await shot(`${L}-10-pre-restart`);
  await answerDialogs("finish");
  await ctx.page().waitForTimeout(8000);
  let s = await in2.stats();
  log(`after the prompts: ${JSON.stringify(s).slice(0, 120)}`);
  await shot(`${L}-11-after-prompts`);
  // Whether or not a prompt restarted it, drive the Shut Down dialog ourselves: if Windows
  // is already coming down this costs nothing, and if the Enter above hit Finish on a
  // "Yes, restart now" page the machine is already gone.
  const tDown = Date.now();
  for (let i = 0; i < 25; i++) {
    const st = await in2.stats();
    if (st.mode !== "graphical" || st.tealPct < 3) { log(`windows is coming down at +${Date.now() - tDown} ms`); break; }
    if ((await bars()).length) { await answerDialogs("stray", 1); }
    if (i === 2) await windowsRestart();
    await ctx.page().waitForTimeout(6000);
  }

  // 4. back up; the floppy is not part of the saved drive contents, so PnP may ask again
  const t = Date.now();
  await ctx.page().waitForTimeout(30000);
  for (let i = 0; i < 24; i++) {
    await ctx.page().waitForTimeout(6000);
    await wake();
    const b = await bars();
    if (b.length) { log(`boot dialog (${JSON.stringify(b[b.length - 1])}) -> Enter`); await in2.key("enter", 1, 5000); }
    const st = await in2.stats();
    if (isDesktop(st)) break;
  }
  ctx.metrics.rebootMs = Date.now() - t;
  await wake();
  await shot(`${L}-11-rebooted`);
  const v = await mode("rebooted");
  ctx.metrics.after = v;

  if (process.env.DESK !== "0") {
    await runCmd("control desk.cpl", 14000);
    await in2.chord(["alt"], "s", 120);                  // Settings tab
    await ctx.page().waitForTimeout(4000);
    await shot(`${L}-12-settings`);
    await mode("settings-tab");
    const b = await bars();
    if (b.length) {
      const o = b[b.length - 1];
      await in2.click(o.x + 300, o.y + 190, { wait: 3000 });   // palette dropdown
      await shot(`${L}-13-palette-open`);
      await mode("palette-open");
      await in2.key("down", 1, 1500);                    // one step up the quality list
      await in2.key("enter", 1, 2500);
      await in2.key("enter", 1, 8000);                   // Apply
      await ctx.page().waitForTimeout(6000);
      await shot(`${L}-14-after-apply`);                  // "keep changes?" 15-s countdown
      await in2.key("enter", 1, 8000);                   // Keep changes
      await ctx.page().waitForTimeout(6000);
      await shot(`${L}-15-kept`);
      await mode("after-keep");
      await in2.key("esc", 1, 2500);
    }
  }
  if (process.env.SNAP_SLOT) {
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}`, JSON.stringify(ctx.metrics.snap).slice(0, 160));
  }
  if (process.env.SECOND_REBOOT === "1") {               // "must survive a second reboot"
    await windowsRestart();
    const t2 = Date.now();
    await ctx.page().waitForTimeout(30000);
    for (let i = 0; i < 24; i++) {
      await ctx.page().waitForTimeout(6000);
      await wake();
      const b = await bars();
      if (b.length) await in2.key("enter", 1, 5000);
      const st = await in2.stats();
      if (isDesktop(st)) break;
    }
    ctx.metrics.reboot2Ms = Date.now() - t2;
    await wake();
    await shot(`${L}-16-second-reboot`);
    ctx.metrics.after2 = await mode("second-reboot");
    if (process.env.SNAP_SLOT2) {
      ctx.metrics.snap2 = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT2);
      log(`snapshot ${process.env.SNAP_SLOT2}`, JSON.stringify(ctx.metrics.snap2).slice(0, 160));
    }
  }
}
