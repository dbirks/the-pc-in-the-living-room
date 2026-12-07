/*
 * Scenario N24: what is a Win9x save slot actually made of?
 * save_state() serialises every device buffer, and the ATAPI CD is one of them:
 * the state captured with a 409,544,704-byte disc mounted was 478,890,984 bytes,
 * 85.9% of which is one buffer of exactly the ISO size. This scenario measures the
 * same slot with the disc inserted and with it ejected, so the app can be told to
 * eject before snapshotting (the builder ships the ISO separately anyway).
 * Env: SLOT LABEL CD_URL CD_SIZE
 */
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  const in2 = makeInput(ctx);
  const CD = { url: process.env.CD_URL ?? "/media/math-blaster-6-9/MEGAMB.iso",
               size: Number(process.env.CD_SIZE ?? 409544704) };
  const SLOT = process.env.SLOT ?? "m69";
  const L = process.env.LABEL ?? "sz";
  await launch({ page: "boot-v86.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o), { mem: 128, stateOpfs: `${SLOT}/state.bin` });
  for (let i = 0; i < 60; i++) {
    await in2.geometry();
    const s0 = await in2.stats();
    if (s0.mode === "graphical" && s0.mean > 30) break;
    await ctx.page().waitForTimeout(2500);
  }
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(6000);
  ctx.metrics.withCd = await ev((p) => window.__spike.snapshot(p), `${L}-withcd`);
  log("with CD:", JSON.stringify({ bytes: ctx.metrics.withCd.stateBytes, ms: ctx.metrics.withCd.saveMs }));
  await ev(() => { window.emulator.eject_cdrom(); return true; });
  await ctx.page().waitForTimeout(4000);
  ctx.metrics.withoutCd = await ev((p) => window.__spike.snapshot(p), `${L}-nocd`);
  log("after eject:", JSON.stringify({ bytes: ctx.metrics.withoutCd.stateBytes, ms: ctx.metrics.withoutCd.saveMs }));
  ctx.metrics.deltaBytes = ctx.metrics.withCd.stateBytes - ctx.metrics.withoutCd.stateBytes;
  log("state delta caused by the mounted disc:", ctx.metrics.deltaBytes, "vs ISO size", CD.size);
  await shot(`${L}-D0-ejected`);
  // put the disc back and re-check that the game still sees D:
  await ev((o) => window.emulator.set_cdrom(o), CD);
  await ctx.page().waitForTimeout(10_000);
  await shot(`${L}-D1-reinserted`);
}
