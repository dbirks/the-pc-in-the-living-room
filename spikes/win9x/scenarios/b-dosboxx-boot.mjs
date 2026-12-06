// Scenario B(js-dos): boot the raw Win98 image under js-dos 8.5.4 backend=dosboxX.
// Measures: boot progress screenshots, the size of the changes archive that
// props.save() writes with a 300 MiB mounted hdd image (ADR 0002 predicted the
// whole image would be re-archived), tab heap and OPFS usage.
import { writeFileSync } from "node:fs";
export default async function (ctx) {
  const { launch, shot, ev, log } = ctx;
  await launch({ page: "boot-dosboxx.html" });
  const t0 = Date.now();
  await ev(() => true);
  for (let i = 0; i < 7; i++) {
    await ctx.page().waitForTimeout(20_000);
    const st = await ev(() => ({ log: window.__log.slice(-4), err: window.__spike.errors.slice(-3),
      ci: !!window.__spike.ci }));
    log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, JSON.stringify(st).slice(0, 240));
    await shot(`bx-${String(i).padStart(2, "0")}`);
    if (st.err.length) break;
  }
  ctx.metrics.log = await ev(() => window.__log);
  ctx.errors = await ev(() => window.__spike.errors);
  ctx.metrics.errors = ctx.errors;
  try {
    const s = await ev(() => window.__spike.save());
    ctx.metrics.save = s;
    log("save:", JSON.stringify({ ok: s.ok, ms: s.ms, bytes: s.bytes, entries: s.entries?.slice(0, 6),
      entryTotal: s.entryTotal }));
  } catch (e) { log("save failed:", String(e).slice(0, 200)); ctx.metrics.saveErr = String(e).slice(0, 300); }
  ctx.metrics.mem = await ev(() => window.__spike.mem());
  ctx.metrics.est = await ev(() => window.__spike.estimate());
  log("mem", JSON.stringify(ctx.metrics.mem), "opfs", JSON.stringify(ctx.metrics.est));
  writeFileSync("/tmp/jsdos-log.json", JSON.stringify(ctx.metrics, null, 1));
}
