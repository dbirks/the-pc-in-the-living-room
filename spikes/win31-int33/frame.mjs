/*
 * frame.mjs — the page-side instruments both spike scripts share.
 *
 * Everything here lives in the browser and reads the guest through
 * `CommandInterface`: the guest's own framebuffer is the only witness.
 *
 *   __grab()        photograph the frame as the reference for the next __moved()
 *   __moved(minPx)  the blobs that changed since __grab, each scored by the black
 *                   pixels it GAINED and LOST. The arrow is white with a black
 *                   outline: where it arrived is the blob that gained black, where
 *                   it left is the one that lost it. Without that split a white
 *                   client area is blind — over white the arrow's body is invisible
 *                   and only its outline remains (spikes/win31-pointer learned this
 *                   the hard way; its NOT FOUND rows are the same effect).
 *   __arrows()      the older white-blob-ring-in-black scan, kept because on the
 *                   grey desktop it also measures the arrow's *size*, which is how
 *                   we know a changed blob is the arrow and not a repainted icon.
 *   __abs(x,y)      the runtime's absolute route: CommandInterface.sendMouseMotion
 *                   with normalised 0..1 coordinates, pointer not locked.
 *   __tap()         sendMouseButton(0,true) + 70 ms + release, the same shape
 *                   docs/adr/0014-jsdos-mouse.md measured on a DOS guest.
 *   __hold(ms)      the same press held down, for a drag.
 */
export const INSTALL = () => {
  const w = window;
  w.__box = () => {
    const c = document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  w.__grab = async () => {
    w.__ref = await w.__ci.screenshot();
    return { w: w.__ref.width, h: w.__ref.height };
  };
  w.__mean = async () => {
    const img = await w.__ci.screenshot();
    let sum = 0;
    for (let i = 0; i < img.data.length; i += 148) sum += img.data[i] + img.data[i + 1] + img.data[i + 2];
    return Number((sum / (Math.ceil(img.data.length / 148) * 3)).toFixed(1));
  };
  const isBlack = (d, i) => d[i] < 70 && d[i + 1] < 70 && d[i + 2] < 70;
  const SCAN = (img, test) => {
    const wd = img.width;
    const ht = img.height;
    const at = (x, y) => {
      const i = (y * wd + x) * 4;
      return [img.data[i], img.data[i + 1], img.data[i + 2]];
    };
    const white = (x, y) => {
      const c = at(x, y);
      return c[0] > 190 && c[1] > 190 && c[2] > 190;
    };
    const black = (x, y) => {
      const c = at(x, y);
      return c[0] < 70 && c[1] < 70 && c[2] < 70;
    };
    const seen = new Uint8Array(wd * ht);
    const found = [];
    for (let y = 1; y < ht - 1; y += 1) {
      for (let x = 1; x < wd - 1; x += 1) {
        const start = y * wd + x;
        if (seen[start] || !white(x, y)) continue;
        let n = 0, minX = x, maxX = x, minY = y, maxY = y;
        const stack = [[x, y]];
        while (stack.length) {
          const [px, py] = stack.pop();
          if (px < 1 || py < 1 || px >= wd - 1 || py >= ht - 1) continue;
          const k = py * wd + px;
          if (seen[k] || !white(px, py)) { seen[k] = 1; continue; }
          seen[k] = 1;
          n += 1;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (n > 3000) break;
          stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
        }
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (!test(n, bw, bh)) continue;
        let edge = 0;
        for (let px = minX - 2; px <= maxX + 2; px += 1) {
          if (black(px, minY - 1) || black(px, minY - 2)) edge += 1;
          if (black(px, maxY + 1) || black(px, maxY + 2)) edge += 1;
        }
        for (let py = minY; py <= maxY; py += 1) {
          if (black(minX - 1, py) || black(minX - 2, py)) edge += 1;
          if (black(maxX + 1, py) || black(maxX + 2, py)) edge += 1;
        }
        found.push({ x: minX, y: minY, w: bw, h: bh, n, edge });
      }
    }
    return found;
  };
  w.__arrows = async () => {
    const img = await w.__ci.screenshot();
    const found = SCAN(img, (n, bw, bh) => n >= 12 && n <= 400 && bw >= 5 && bw <= 22 && bh >= 9 && bh <= 34)
      .filter((c) => c.edge >= 8)
      .sort((a, b) => b.edge - a.edge)
      .slice(0, 10);
    return { size: [img.width, img.height], found };
  };
  /** Changed blobs with the gained/lost-black score; `arrived` is the arrow's new home. */
  w.__moved = async (minPx) => {
    const ref = w.__ref;
    if (!ref) return null;
    const img = await w.__ci.screenshot();
    const wd = img.width;
    const ht = img.height;
    const changed = new Uint8Array(wd * ht);
    for (let p = 0; p < wd * ht; p += 1) {
      const i = p * 4;
      if (Math.abs(img.data[i] - ref.data[i]) + Math.abs(img.data[i + 1] - ref.data[i + 1]) + Math.abs(img.data[i + 2] - ref.data[i + 2]) > 40) changed[p] = 1;
    }
    const seen = new Uint8Array(wd * ht);
    const blobs = [];
    for (let y = 0; y < ht; y += 1) {
      for (let x = 0; x < wd; x += 1) {
        const start = y * wd + x;
        if (!changed[start] || seen[start]) continue;
        let n = 0, newBlack = 0, lostBlack = 0, minX = x, maxX = x, minY = y, maxY = y;
        const stack = [[x, y]];
        while (stack.length) {
          const [px, py] = stack.pop();
          if (px < 0 || py < 0 || px >= wd || py >= ht) continue;
          const k = py * wd + px;
          if (seen[k] || !changed[k]) { seen[k] = 1; continue; }
          seen[k] = 1;
          n += 1;
          const i = k * 4;
          const was = isBlack(ref.data, i);
          const now = isBlack(img.data, i);
          if (now && !was) newBlack += 1;
          if (was && !now) lostBlack += 1;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
        }
        if (n >= minPx) blobs.push({ n, newBlack, lostBlack, box: [minX, minY, maxX, maxY] });
      }
    }
    return {
      size: [wd, ht],
      pct: Number((100 * blobs.reduce((s, b) => s + b.n, 0) / (wd * ht)).toFixed(2)),
      blobs: blobs.sort((a, b) => b.n - a.n).slice(0, 10),
      arrived: blobs.slice().sort((a, b) => b.newBlack - a.newBlack || b.n - a.n)[0] ?? null,
    };
  };
  w.__abs = (nx, ny) => w.__ci.sendMouseMotion(nx, ny);
  w.__tap = (holdMs) => new Promise((r) => {
    w.__ci.sendMouseButton(0, true);
    setTimeout(() => {
      w.__ci.sendMouseButton(0, false);
      r(holdMs);
    }, holdMs ?? 70);
  });
  /** Where the arrow's hotspot is, from the white body, or null. */
  w.__where = async (offset) => {
    const a = await w.__arrows();
    const best = (a.found ?? []).filter((c) => c.n >= 40 && c.n <= 120 && c.edge >= 20)[0] ?? a.found?.[0];
    return best ? { at: [best.x - offset[0], best.y - offset[1]], white: best.n, edge: best.edge } : null;
  };
};
