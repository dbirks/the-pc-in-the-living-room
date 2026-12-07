import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import pngjs from 'pngjs';
const { PNG } = pngjs;
const b = await chromium.launch({ headless: true, args: ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
p.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
p.on('console', (m) => { if (m.type() === 'error') console.log('[c-err]', m.text().slice(0,200)); });
await p.goto('http://127.0.0.1:9613/spikes/jsdos-mouse/player.html?bundle=%2Fspikes%2Fjsdos-mouse%2Fout%2Fmouse.jsdos&capture=false&kiosk=true&backend=dosbox');
await p.waitForFunction(() => window.__ready === true || typeof window.__error === 'string', null, { timeout: 180000 });
for (let round = 0; round < 10; round++) {
  await p.waitForTimeout(3000);
  const out = await p.evaluate(async () => {
    try {
      const img = await window.__ci.screenshot();
      const { width: w, height: h, data } = img;
      let sum = 0, red = 0, green = 0, yellow = 0, white = 0;
      const at = (x, y) => { const i = (y * w + x) * 4; return [data[i], data[i+1], data[i+2]]; };
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const c = at(x, y);
        sum += c[0]+c[1]+c[2];
        if (c[0] > 130 && c[1] < 60 && c[2] < 60) red++;
        if (c[0] < 60 && c[1] > 130 && c[2] < 60) green++;
        if (c[0] > 130 && c[1] > 130 && c[2] < 60) yellow++;
        if (c[0] > 200 && c[1] > 200 && c[2] > 200) white++;
      }
      return { w, h, mean: +(sum/(w*h*3)).toFixed(1), red, green, yellow, white, at7: at(7,7), at100: at(100,100), audio: window.__audio.created.map(c=>c.state) };
    } catch (e) { return { err: String(e) }; }
  });
  console.log(round, JSON.stringify(out));
  if (out.w) {
    const img = await p.evaluate(async () => { const i = await window.__ci.screenshot(); return { w: i.width, h: i.height, d: Array.from(i.data) }; });
    const png = new PNG({ width: img.w, height: img.h });
    png.data = Buffer.from(img.d);
    writeFileSync('spikes/jsdos-mouse/out/probe.png', PNG.sync.write(png));
    if (out.green || out.red) break;
  }
}
await b.close();
