/*
 * Scenario N28 — a script of clicks/keys/screenshots, so a screen learned from one
 * run can be driven in the next without writing a new scenario each time.
 *
 *   node drive.mjs scenarios/n28-script.mjs --port N --profile .p-x
 *     SLOT=<opfs slot> LABEL=<shot prefix> SCRIPT="cd;click 320,257 4000;key enter 20000;shot name"
 *     SNAP_SLOT=<write a slot after the script>   RESTART=1  (then run SCRIPT2 after restore)
 *
 * Script verbs (semicolon separated):
 *   cdrom                 hot-plug CD_URL/CD_SIZE
 *   eject                 eject_cdrom()
 *   click x,y[,waitMs]    single click at guest px
 *   dbl   x,y[,waitMs]    double click
 *   rclick x,y[,waitMs]   right click
 *   key   name[,count][,waitMs]
 *   text  STRING          keyboard_send_text
 *   shot  [name]          screenshot
 *   wait  ms
 *   log                   print the current pixel signature
 *   close                 Alt+F4
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const L = process.env.LABEL ?? "sc";
  const num = (k, d) => Number(process.env[k] ?? d);
  const top = async () => JSON.stringify((await in2.stats()).top).slice(0, 130);
  const waitGui = async () => {
    for (let i = 0; i < 80; i++) {
      await in2.geometry();
      const s0 = await in2.stats();
      if (s0.mode === "graphical" && s0.mean > num("MIN_MEAN", 20)) return;
      await ctx.page().waitForTimeout(2500);
    }
  };
  async function runScript(src, tag) {
    let n = 0;
    for (const raw of src.split(";").map((s) => s.trim()).filter(Boolean)) {
      const [verb, ...rest] = raw.split(/\s+/);
      const arg = rest.join(" ");
      const t0 = Date.now();
      switch (verb) {
        case "cdrom": await ev((o) => window.emulator.set_cdrom(o), CD); log(`${tag} cdrom inserted`); break;
        case "eject": await ev(() => { window.emulator.eject_cdrom(); return true; }); log(`${tag} ejected`); break;
        case "park": await in2.park(); break;
        case "click": case "dbl": case "rclick": {
          const ns = arg.split(/[\s,]+/).map(Number).filter((v) => !Number.isNaN(v));
          const [x, y, w] = ns;
          const a = await (verb === "dbl" ? in2.click(x, y, { dbl: true, wait: w ?? 8000 })
            : verb === "rclick" ? in2.rightClick(x, y, { wait: w ?? 2000 })
            : in2.click(x, y, { wait: w ?? 8000 }));
          log(`${tag} ${verb} (${x},${y}) aimed (${a.x},${a.y})`, await top());
          break;
        }
        case "key": {
          const [name, count, w] = arg.split(/[\s,]+/);
          await in2.key(name, Number(count ?? 1), Number(w ?? 3000));
          log(`${tag} key ${name}`, await top());
          break;
        }
        case "chord": {
          const [mod, name, w] = arg.split(/[\s,]+/);
          await in2.chord([mod], name, Number(w ?? 120));
          log(`${tag} chord ${mod}+${name}`, await top());
          break;
        }
        case "text": await in2.typeFast(arg, 45); log(`${tag} text "${arg}"`, await top()); break;
        case "wait": await ctx.page().waitForTimeout(Number(arg)); break;
        case "log": log(`${tag} log`, await top()); break;
        case "shot": await shot(`${L}-${tag}-${arg || ++n}`); break;
        default: log(`${tag} UNKNOWN verb ${raw}`);
      }
    }
  }
  await launch({ page: "boot-v86.html" });
  const t = Date.now();
  // 8042 wake: a restored state never re-sends the keyboard "enable data reporting"
  // command, so v86's Pc.enable_keyboard_stream stays false and every scancode sent
  // through the bus is dropped (verified in this build's i8042 code:
  // kbd_send_code = enable_keyboard_stream && push). The flag lives in the restored
  // device, so it can be set from the page; ADR 0009's mouse trap has the same shape.
  await ev(() => {
    try {
      const d = window.emulator.v86.cpu.devices.ps2 ?? window.emulator.v86.devices?.ps2;
      if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
      return !!d;
    } catch (e) { return String(e); }
  });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: num("MEM", 128), stateOpfs: `${process.env.SLOT ?? "m69"}/state.bin` });
  ctx.metrics.restoreMs = Date.now() - t;
  await waitGui();
  log(`restore ${ctx.metrics.restore.stateBytes} B in ${ctx.metrics.restoreMs} ms:`, await top());
  await runScript(process.env.SCRIPT ?? "shot", "A");
  ctx.metrics.afterScript = await in2.stats();
  if (process.env.SNAP_SLOT) {
    const t2 = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT);
    log(`snapshot ${process.env.SNAP_SLOT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 150), `${Date.now() - t2} ms`);
  }
  if (process.env.RESTART === "1") {
    await ctx.close();
    const t3 = Date.now();
    await launch({ page: "boot-v86.html" });
    ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o),
      { mem: num("MEM", 128), stateOpfs: `${process.env.SNAP_SLOT}/state.bin` });
    ctx.metrics.restore2Ms = Date.now() - t3;
    await waitGui();
    log(`restore2 ${ctx.metrics.restore2.stateBytes} B in ${ctx.metrics.restore2Ms} ms:`, await top());
    if (process.env.SCRIPT2) await runScript(process.env.SCRIPT2, "B");
  }
}
