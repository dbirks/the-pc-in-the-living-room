// Scenario N6-cal2: measure the host->guest pointer gain with a *diff* locator
// (no cursor template): park, freeze pixels, walk to a target, and report the two
// changed boxes — where the arrow left and where it landed.
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx, { gain: Number(process.env.GAIN ?? 0.5) });
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await in2.geometry();
  const hopSize = Number(process.env.HOP ?? 8);
  const targets = [[40, 40], [120, 90], [300, 200], [60, 420], [520, 300]];
  const rows = [];
  for (const [x, y] of targets) {
    await in2.park();
    await in2.snap();
    await in2.hop(in2.box.x + x * in2.gain, in2.box.y + y * in2.gain);   // raw, no fixups
    const d = await in2.diffBoxes(8, 8);
    const tpl = await in2.arrow(x, y, 40);
    rows.push({ want: [x, y], boxes: (d.boxes ?? []).map((b) => [b.x0, b.y0, b.x1, b.y1, b.n]), tpl: tpl ? [tpl.x, tpl.y] : null });
    log(`want (${x},${y}) -> boxes ${JSON.stringify(rows.at(-1).boxes)} template ${JSON.stringify(rows.at(-1).tpl)}`);
  }
  ctx.metrics.gainRows = rows;
  await shot("n6cal2-final");
  // derive the gain from the farthest changed box centre per row
  const est = rows.filter((r) => r.boxes.length).map((r) => {
    const b = r.boxes.map((b) => ({ cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, n: b[4] }))
      .sort((p, q) => Math.hypot(q.cx - r.want[0], q.cy - r.want[1]) - Math.hypot(p.cx - r.want[0], p.cy - r.want[1]))[0];
    return { want: r.want, nearestBox: [Math.round(b.cx), Math.round(b.cy)],
             gx: r.want[0] ? +(b.cx / r.want[0]).toFixed(2) : null, gy: r.want[1] ? +(b.cy / r.want[1]).toFixed(2) : null };
  });
  ctx.metrics.gainEstimate = est;
  log("gain estimate", JSON.stringify(est));
}
