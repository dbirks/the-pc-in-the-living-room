import { chromium } from '@playwright/test';
import { inflateRawSync } from 'node:zlib';
const context = await chromium.launchPersistentContext(process.env.HOME + '/.cache/rl-busytown', { headless: true, args: ['--use-gl=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage'] });
const page = context.pages()[0] ?? await context.newPage();
await page.goto('http://localhost:4173/');
const path = 'games/ia-msdos-richard-scarrys-busytown-1993/bundle/game.jsdos';
for (const [label, start, len] of [['c/dosbox.conf', 371422049, 285 + 30 + 60], ['c/Busytown/IAFIX.BAT', 371422377, 220 + 90], ['c/Busytown/BUSYCD/BUSYCD.BAT', 213, 35 + 90], ['.jsdos/dosbox.conf', 371422684, 856 + 30]]) {
  const data = await page.evaluate(async ([p, a, b]) => {
    const r = await fetch(`/opfs/${p}`, { headers: { Range: `bytes=${a}-${a + b}` } });
    return { status: r.status, bytes: Array.from(new Uint8Array(await r.arrayBuffer())) };
  }, [path, start, len]);
  const buf = Buffer.from(data.bytes);
  const sig = buf.readUInt32LE(0);
  if (sig !== 0x04034b50) { console.log(`--- ${label}: bad local sig ${sig.toString(16)} status ${data.status}`); continue; }
  const method = buf.readUInt16LE(8), nameLen = buf.readUInt16LE(26), extraLen = buf.readUInt16LE(28), csize = buf.readUInt32LE(18);
  const payload = buf.subarray(30 + nameLen + extraLen, 30 + nameLen + extraLen + csize);
  const text = method === 8 ? inflateRawSync(payload).toString('latin1') : payload.toString('latin1');
  console.log(`--- ${label} (method ${method}, ${csize} bytes, status ${data.status})\n${text}\n`);
}
await context.close();
