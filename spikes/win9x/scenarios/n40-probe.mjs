/*
 * Scenario N40 — run one DOS command in the guest and bring its output back to the host.
 *
 * ADR 0016 left the next worker with a note: read the *real* registry key out of the guest
 * before hand-writing another vm.reg. That needs a guest→host channel, and there is one:
 * set_fda() gives drive A: a plain ArrayBuffer (libv86's `z` buffer, .set writes into it),
 * so whatever the guest writes to A: can be pulled out with __spike.floppyImage() and
 * parsed by fat.mjs. This scenario makes that a one-liner:
 *
 *   COMMAND='dir c:\windows\system\v*.*' node drive.mjs scenarios/n40-probe.mjs \
 *       --port 9733 --profile .p-n9x
 *     SLOT=m69-native OUT=dirv.txt FDA_URL=…            # FDA_URL is the *host* image to insert
 *
 * The command is wrapped as `command.com /k <cmd> > a:\OUT` (a box whose prompt returns is
 * the proof it finished), then the floppy is read back and the file printed.
 */
import { makeInput } from "../input.mjs";
import { writeFileSync, mkdirSync } from "node:fs";
import { readDir } from "../fat.mjs";

const L = process.env.LABEL ?? "n40";
const OUT = (process.env.OUT_DIR ?? "~/.cache/rl-work/win9x-256").replace(/^~/, process.env.HOME);
mkdirSync(OUT, { recursive: true });
const NAMES = (process.env.COMMANDS ?? process.env.COMMAND ?? "").split("||").filter(Boolean);

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const SLOT = process.env.SLOT ?? "m69-native";
  const FDA = process.env.FDA_URL ?? "/media/_drivers/vmdisp9x/vmdisp9x-2d-mk.ima";
  const runCmd = async (cmd, waitMs = 20000) => {
    await in2.chord(["win"], "r", 150);
    await ctx.page().waitForTimeout(2600);
    await in2.type(cmd, 40);
    await in2.key("enter", 1, waitMs);
  };
  const pull = async (tag) => {
    const arr = await ev(() => window.__spike.floppyImage());
    if (!arr) { log(`${tag}: no fda buffer`); return null; }
    const buf = Buffer.from(arr);
    writeFileSync(`${OUT}/fda-${tag}.ima`, buf);
    const r = readDir(buf);
    const out = {};
    for (const e of r.entries) out[e.name.toUpperCase()] = e;
    log(`${tag}: A:\\ ${r.entries.map((e) => e.name).join(" ")}`);
    return { r, out };
  };
  const mode = async (tag) => {
    const v = await ev(() => window.__spike.vgaInfo());
    const c = await ev(() => window.__spike.colorDepth());
    ctx.metrics.modes = (ctx.metrics.modes ?? []).concat([{ tag, vga: v, colors: c.colors }]);
    log(`MODE[${tag}] dispi enabled=${v.enabled} ${v.w}x${v.h}x${v.bpp} | colours=${c.colors}`);
    return v;
  };

  await launch({ page: "boot-v86.html" });
  const wake = () => ev(() => { try {
    const d = window.emulator.v86.cpu.devices.ps2;
    if (d) { d.enable_keyboard_stream = true; d.use_mouse = true; d.enable_mouse_stream = true; }
    return !!d; } catch (e) { return String(e); } });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  await wake();
  for (let i = 0; i < 30; i++) {
    const s = await in2.stats();
    if (s.mode === "graphical" && s.mean > 20) break;
    await ctx.page().waitForTimeout(2500);
  }
  await wake();
  await mode("before");
  const f = await ev((u) => window.__spike.insertFloppy(u), FDA);
  log("floppy", JSON.stringify(f.drives?.[0] ?? f).slice(0, 150));

  for (const [i, cmd] of NAMES.entries()) {
    const file = (process.env.OUT ?? "probe.txt").replace(/\.\w+$/, "") + (NAMES.length > 1 ? `-${i}` : "") + ".txt";
    log(`running: ${cmd}  -> a:\\${file}`);
    // No `& type` here: `command.com /k dir x > a:\f & type a:\f` makes DOS answer
    // "Too many parameters - &" and the file is left empty (measured, shots n40-0..3).
    await runCmd(`command.com /k ${cmd} > a:\\${file}`, 25000);
    await shot(`${L}-${i}-after`);
    const p = await pull(`probe-${i}`);
    const e = p?.out[file.toUpperCase()];
    if (!e) { log(`  a\\${file} not found on the floppy`); continue; }
    const text = p.r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
    writeFileSync(`${OUT}/${file}`, text, "latin1");
    log(`  --- ${file} (${e.size} B) ---\n` + text.replace(/\r/g, "").split("\n").slice(0, 60).join("\n"));
  }
  if (process.env.DEVMGR === "1") {
    await runCmd("control sysdm.cpl,,1", 15000);
    await in2.key("tab", 1, 1600);                        // focus the device tree
    await in2.key("right", 1, 2500);                      // expand the focused branch
    await shot(`${L}-10-devmgr-tree`);
    for (let i = 0; i < 6; i++) { await in2.key("down", 1, 900); }
    await shot(`${L}-11-devmgr-scrolled`);
    await in2.key("esc", 1, 3000);
  }
  if (process.env.REGKEY) {
    await runCmd(`regedit /e a:\\${process.env.REGFILE ?? "key.reg"} ${process.env.REGKEY}`, 25000);
    const p = await pull("regkey");
    const e = p?.out[(process.env.REGFILE ?? "key.reg").toUpperCase()];
    if (e) {
      const text = p.r.clusterChain(e.cluster).subarray(0, e.size).toString("latin1");
      writeFileSync(`${OUT}/${process.env.REGFILE ?? "key.reg"}`, text, "latin1");
      log(`exported ${process.env.REGKEY} -> ${e.size} B, ` +
          `${[...new Set([...text.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]))].length} keys`);
    } else log("  reg export not found on the floppy");
  }
  await ev(() => window.__spike.ejectFloppy());
}
