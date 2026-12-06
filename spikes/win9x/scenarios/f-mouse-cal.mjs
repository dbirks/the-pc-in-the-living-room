// Scenario: measure how browser-pixel mouse deltas map to guest-cursor movement,
// and prove a click lands (double-click My Computer opens a window).
import { PNG } from "node:zlib";
export default async function (ctx) {
  const { launch, shot, ev, log, waitDesktop } = ctx;
  await launch({ page: "boot-v86.html" });
  await ev((o) => window.__spike.restore(o), { mem: 128, stateUrl: "/media/v86-win98/state.bin.zst" });
  await waitDesktop(120_000, 2000);
  await ctx.page().waitForTimeout(6000);

  // in-page cursor finder: standard Windows arrow = black outline w/ white core
  await ev(() => {
    window.__cursor = function () {
      const c = [...document.querySelectorAll("#screen_container canvas")].pop();
      const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const x = t.getContext("2d", { willReadFrequently: true });
      x.drawImage(c, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const px = (a, b) => { const i = (b * c.width + a) * 4; return [d[i], d[i + 1], d[i + 2]]; };
      const black = (a, b) => { const [r, g, bl] = px(a, b); return r < 60 && g < 60 && bl < 60; };
      const white = (a, b) => { const [r, g, bl] = px(a, b); return r > 190 && g > 190 && bl > 190; };
      // signature of the Win 9x arrow pointer at its (0,0) hotspot
      const needB = [[0, 0], [0, 4], [0, 8], [0, 12], [1, 1], [3, 3], [5, 5], [7, 7], [10, 8], [9, 9]];
      const needW = [[2, 3], [3, 5], [2, 6], [4, 7], [1, 2]];
      const hits = [];
      for (let y = 0; y < c.height - 16; y++) for (let xx = 0; xx < c.width - 12; xx++) {
        let ok = true;
        for (const [a, b] of needB) if (!black(xx + a, y + b)) { ok = false; break; }
        if (!ok) continue;
        let w = 0;
        for (const [a, b] of needW) if (white(xx + a, y + b)) w++;
        if (w >= 3) hits.push([xx, y, w]);
      }
      return hits;
    };
  });
  const box = await ev(() => {
    const c = [...document.querySelectorAll("#screen_container canvas")].pop();
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, cw: c.width, ch: c.height };
  });
  log("canvas", JSON.stringify(box));
  const cur = () => ev(() => window.__cursor());
  const page = ctx.page();
  const sweep = async (dx, dy) => {          // one big inside-container move
    await page.mouse.move(box.x + 600, box.y + 460, { steps: 4 });
    await page.waitForTimeout(120);
    await page.mouse.move(box.x + 8 + dx, box.y + 8 + dy, { steps: 4 });
    await page.waitForTimeout(120);
  };
  await sweep(0, 0); await sweep(0, 0);      // slam to (0,0)
  log("cursor after park", JSON.stringify(await cur()));
  for (const [dx, dy] of [[100, 0], [100, 100], [50, 25]]) {
    const before = await cur();
    await page.mouse.move(box.x + 8 + dx, box.y + 8 + dy, { steps: 12 });
    await page.waitForTimeout(400);
    log(`move ->browser(${dx},${dy})`, "cursor", JSON.stringify(await cur()), "before", JSON.stringify(before));
  }
  await shot("60-calibrated");
  // click test: aim at the My Computer icon (guest 46,55) and double-click
  await sweep(0, 0);
  await page.mouse.move(box.x + 46, box.y + 55, { steps: 25 });
  await page.waitForTimeout(300);
  log("aimed at icon, cursor =", JSON.stringify(await cur()));
  await page.mouse.dblclick(box.x + 46, box.y + 55);
  await page.waitForTimeout(4000);
  await shot("61-dblclick-my-computer");
}
