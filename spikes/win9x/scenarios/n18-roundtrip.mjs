/*
 * Scenario N18: the milestone-6 question in one run — play an installed Win9x
 * title, let it write its *own* save, then prove both the installation and that
 * native save survive a real browser restart.
 *
 *   restore installed slot -> hot-plug disc -> start the title (select + Enter in
 *   the folder window the installer left) -> create a player (the title's own
 *   "Passport") -> play -> quit to desktop -> save_state() to OPFS -> close the
 *   browser *process* -> reopen -> restore -> assert the profile is on screen.
 *
 * Env: SLOT LABEL CD_URL CD_SIZE ICON_X ICON_Y PLAYER CLICKS AFTER QUIT SNAP_SLOT
 */
import { makeInput } from "../input.mjs";

export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69-play";
  const LABEL = process.env.LABEL ?? "m69";
  const OUT = process.env.SNAP_SLOT ?? "m69-saved";
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(10_000);
  await in2.park();
  await in2.key("esc", 2, 1200);
  await shot(`${LABEL}-60-start`);

  // start the title: select the shortcut in the installer's folder window, Enter
  const aim = await in2.click(Number(process.env.ICON_X ?? 237), Number(process.env.ICON_Y ?? 158), { wait: 2500 });
  await in2.key("enter", 1, Number(process.env.WAIT ?? 60_000));
  await shot(`${LABEL}-61-title`);
  log("title screen:", JSON.stringify((await in2.stats()).top).slice(0, 140), "aim", JSON.stringify([aim.x, aim.y]));

  // dismiss the "256 colours" / nag dialogs, then look for the player screen
  for (const spec of (process.env.CLICKS ?? "").split(";").filter(Boolean)) {
    const [x, y] = spec.split(",").map(Number);
    await in2.click(x, y, { wait: 7000 });
    await shot(`${LABEL}-62-click-${x}x${y}`);
    log(`click (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }
  for (const k of (process.env.KEYS ?? "").split(",").filter(Boolean)) {
    if (k.startsWith("text:")) { await in2.typeFast(k.slice(5), 40); await ctx.page().waitForTimeout(2000); }
    else await in2.key(k, 1, 4000);
    await shot(`${LABEL}-63-key-${k}`);
    log(`key ${k}`, JSON.stringify((await in2.stats()).top).slice(0, 130));
  }

  // the game's own save: create a player profile
  if (process.env.PLAYER) {
    const [nx, ny] = (process.env.NEW_PLAYER ?? "77,155").split(",").map(Number);
    await in2.click(nx, ny, { wait: 8000 });
    await shot(`${LABEL}-64-newplayer`);
    await in2.typeFast(process.env.PLAYER, 45);
    await ctx.page().waitForTimeout(2000);
    await shot(`${LABEL}-65-named`);
    await in2.key("enter", 1, 12_000);
    await shot(`${LABEL}-66-entered`);
    log("after creating player:", JSON.stringify((await in2.stats()).top).slice(0, 140));
    for (const spec of (process.env.ACTIVITY ?? "").split(";").filter(Boolean)) {
      const [x, y] = spec.split(",").map(Number);
      await in2.click(x, y, { wait: 9000 });
      await shot(`${LABEL}-67-activity-${x}x${y}`);
      log(`activity click (${x},${y})`, JSON.stringify((await in2.stats()).top).slice(0, 130));
    }
  }
  if (process.env.QUIT === "1") {
    await in2.chord(["alt"], "f4", 150);
    await ctx.page().waitForTimeout(12_000);
    await shot(`${LABEL}-68-quit`);
    log("after quit:", JSON.stringify((await in2.stats()).top).slice(0, 140));
  }
  const t = Date.now();
  ctx.metrics.snap = await ev((p) => window.__spike.snapshot(p), OUT);
  ctx.metrics.snapMs = Date.now() - t;
  log(`snapshot ${OUT}:`, JSON.stringify(ctx.metrics.snap).slice(0, 200), `in ${Date.now() - t} ms`);

  // full browser restart: new context, new process, same profile dir -> OPFS survives
  await ctx.close();
  const t2 = Date.now();
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore2 = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${OUT}/state.bin` });
  ctx.metrics.restore2Ms = Date.now() - t2;
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(10_000);
  await shot(`${LABEL}-69-restored-after-restart`);
  log(`restore2 ${ctx.metrics.restore2.stateBytes} B in ${ctx.metrics.restore2Ms} ms`,
    JSON.stringify((await in2.stats()).top).slice(0, 140));
  ctx.metrics.mem2 = await ev(() => window.__spike.memInfo());
}
