// Trace the mouse path: where does the guest pointer actually go?
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(150_000, 2000);
  const page = ctx.page();
  const box = await ev(() => {
    const c = [...document.querySelectorAll("#screen_container canvas")].pop();
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, cw: c.width, ch: c.height };
  });
  log("canvas", JSON.stringify(box));
  const cur = () => ctx.cursorNear(0, 0);
  log("raw hits @start", JSON.stringify(await ev(() => window.__spike.cursor().slice(0,8))));
  // one explicit delta: +23,-12 relative to wherever the browser pointer is now
  const p0 = { x: box.x + 320, y: box.y + 240 };
  await page.mouse.move(p0.x, p0.y, { steps: 8 });
  await page.waitForTimeout(400);
  let a = await cur();
  if (!a) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  if (!a) { await page.mouse.move(p0.x + 5, p0.y + 5, { steps: 4 }); await page.waitForTimeout(400); a = await cur(); }
  if (!a) { log("cursor still invisible; moving mouse into view from 0,0"); await page.mouse.move(box.x + 2, box.y + 2); await page.mouse.move(p0.x, p0.y, { steps: 12 }); await page.waitForTimeout(500); a = await cur(); }
  log("cursor after first move", JSON.stringify(a));
  await page.mouse.move(p0.x + 23, p0.y + 100);
  await page.waitForTimeout(300);
  const b = await cur();
  log(`browser delta (+23,+100) -> guest delta (${b.x - a.x},${b.y - a.y})`, "from", JSON.stringify(a), "to", JSON.stringify(b));
  for (let i = 1; i <= 25; i++) {                 // now walk 1 px at a time
    await page.mouse.move(p0.x + 23 + i, p0.y + 100 + i * 4);
    await page.waitForTimeout(30);
  }
  const c2 = await cur();
  log(`+25,+100 in 1 px steps -> guest (${c2.x - b.x},${c2.y - b.y})`);
  await shot("g0-mouse-trace");
  // click test at the traced position
  await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up();
  await page.waitForTimeout(1500);
  await shot("g1-after-click");
}
