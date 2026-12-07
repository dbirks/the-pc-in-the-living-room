// Scenario N7-cal3: closed-loop pointer placement using the *diff* locator
// (snapshot -> walk -> compare), then prove a click lands by double-clicking
// My Computer and asserting that an Explorer window opened.
import { makeInput } from "../input.mjs";
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  const in2 = makeInput(ctx);
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  await in2.geometry();
  const rows = [];
  for (const [x, y] of [[40, 40], [300, 200], [520, 300], [60, 420], [168, 428]]) {
    const a = await in2.moveTo(x, y, { fixups: 3 });
    rows.push({ want: [x, y], got: a ? [a.x, a.y] : null, gain: in2.gain });
    log(`moveTo(${x},${y}) -> ${JSON.stringify(a)} gain now ${in2.gain.toFixed(2)}`);
  }
  ctx.metrics.placement = rows;
  await shot("n7-0-placement");
  const pct = (s, k) => s.top.find((t) => t.rgb === k)?.pct ?? 0;
  const before = await in2.stats();
  await in2.click(31, 20, { dbl: true, wait: 5000 });
  const after = await in2.stats();
  ctx.metrics.windowOpened = pct(after, "192,192,192") - pct(before, "192,192,192") > 4 ||
    pct(after, "240,240,240") - pct(before, "240,240,240") > 4;
  log("double-click My Computer: gray", pct(before, "192,192,192"), "->", pct(after, "192,192,192),"), "white", pct(before, "240,240,240"), "->", pct(after, "240,240,240"), "=> windowOpened", ctx.metrics.windowOpened);
  await shot("n7-1-after-dblclick");
}
