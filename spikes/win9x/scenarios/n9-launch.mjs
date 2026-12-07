/*
 * Scenario N9: launch an *installed* Win9x title from a saved slot and play it.
 *
 *   restore OPFS slot -> hot-plug the disc (Davidson setups leave D:\ paths in the
 *   INI, so the media must be mounted) -> double-click the shortcut the installer
 *   left in the Start Menu folder window -> screenshots of every screen transition
 *   -> optionally: create a player, play, snapshot.
 *
 * Env: SLOT LABEL CD_URL CD_SIZE ICON_X ICON_Y SHOTS-after-launch ACTIVITY KEYS
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const LABEL = process.env.LABEL ?? "m69";
  const t0 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  ctx.metrics.restoreMs = Date.now() - t0;
  // NOTE: not waitDesktop() — the saved slot can hold a maximised-ish Explorer
  // window, so "teal > 15%" is the wrong assertion after a restore. Graphical mode
  // plus a stable, bright-enough picture is what "the GUI came back" means.
  for (let i = 0; i < 60; i++) {
    const s0 = await in2.geometry().then(() => in2.stats());
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(8000);
  await in2.geometry();
  await shot(`${LABEL}-10-restored`);
  log(`restored ${ctx.metrics.restore.stateBytes} B in ${ctx.metrics.restoreMs} ms`);

  const pct = (s, k) => s.top.find((t) => t.rgb === k)?.pct ?? 0;
  ctx.metrics.beforeLaunch = await in2.stats();
  // the installer's own Explorer window is open on the Start Menu group; the first
  // icon ("Mega Math Blaster") sits at the position below
  await in2.click(Number(process.env.ICON_X ?? 237), Number(process.env.ICON_Y ?? 163),
    { dbl: true, wait: Number(process.env.LAUNCH_WAIT ?? 45_000) });
  let s = await in2.stats();
  await shot(`${LABEL}-11-launched`);
  log("after double-click:", JSON.stringify(s.top).slice(0, 160));

  // screen transitions: shoot until the picture stops changing
  const frames = [];
  let prev = null, same = 0;
  for (let i = 0; i < Number(process.env.SHOTS ?? 10); i++) {
    await ctx.page().waitForTimeout(7000);
    s = await in2.stats();
    const sig = JSON.stringify([Math.round(s.mean * 10), s.tealPct, s.top.slice(0, 3)]);
    frames.push({ i, sig, top: s.top.slice(0, 3) });
    await shot(`${LABEL}-12-frame-${i}`);
    if (sig === prev) { if (++same >= 2) break; } else same = 0;
    prev = sig;
    log(`frame ${i}`, JSON.stringify(s.top).slice(0, 130));
  }
  ctx.metrics.frames = frames;

  // click an activity if the caller gave coordinates, then a few key presses
  for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 6000 });
    await shot(`${LABEL}-13-click-${x}x${y}`);
    log(`clicked (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  for (const k of (process.env.KEYS ?? "").split(",").filter(Boolean)) {
    await in2.key(k, 1, 4000);
    await shot(`${LABEL}-14-key-${k}`);
    log(`key ${k}`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  ctx.metrics.final = await in2.stats();
  if (process.env.SNAP !== "0") {
    const t = Date.now();
    ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), process.env.SNAP_SLOT ?? `${LABEL}-play`);
    ctx.metrics.snapMs = Date.now() - t;
    log("snapshot", JSON.stringify(ctx.metrics.snap).slice(0, 220));
  }
}
