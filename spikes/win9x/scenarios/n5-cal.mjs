// Scenario N5: calibrate the browser-pixel -> guest-pixel gain on a PLAIN desktop
// (no artwork for the template matcher to fall for), then prove a click lands by
// double-clicking My Computer and checking that a window opened.
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx);
  await launch({ page: "boot-v86s.html" });
  ctx.metrics.restore = await ev((o) => window.__spike.restore(o),
    { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await in2.geometry();
  log("canvas", JSON.stringify(in2.box));
  await in2.park();
  const p0 = await in2.arrow(0, 0, 30);
  log("arrow after park (expect ~0,0):", JSON.stringify(p0));
  await shot("n5-0-parked");
  const probes = [[100, 100], [300, 200], [60, 420], [520, 300]];
  const samples = [];
  for (const [x, y] of probes) {
    const a = await in2.moveTo(x, y, { fixups: 0 });
    samples.push({ want: [x, y], got: a ? [a.x, a.y] : null });
    log(`open-loop moveTo(${x},${y}) -> arrow ${JSON.stringify(a)}`);
  }
  ctx.metrics.openLoop = samples;
  // closed loop: does it converge at gain 1?
  const closed = [];
  for (const [x, y] of probes) {
    const a = await in2.moveTo(x, y, { fixups: 3 });
    closed.push({ want: [x, y], got: a ? [a.x, a.y] : null, d: a?.d });
    log(`closed moveTo(${x},${y}) -> ${JSON.stringify(a)}`);
  }
  ctx.metrics.closed = closed;
  await shot("n5-1-closed");
  // click proof: double-click My Computer (guest ~ (31,20)) and look for a window
  const stBefore = await in2.stats();
  await in2.click(31, 20, { dbl: true, wait: 4000 });
  const stAfter = await in2.stats();
  await shot("n5-2-after-dblclick");
  ctx.metrics.dblclick = { before: stBefore.top, after: stAfter.top };
  log("dblclick My Computer:", JSON.stringify(stBefore.top).slice(0, 90), "->", JSON.stringify(stAfter.top).slice(0, 90));
  ctx.metrics.gainFit = samples.filter((s) => s.got).map((s) => ({
    x: +(s.got[0] / s.want[0]).toFixed(3), y: +(s.got[1] / s.want[1]).toFixed(3) }));
  log("apparent gain", JSON.stringify(ctx.metrics.gainFit));
}
