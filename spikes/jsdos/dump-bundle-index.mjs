/*
 * Read the central directory of an installed .jsdos bundle through the app's own
 * /opfs/ service-worker route, using HTTP Range requests: 300 KB out of 354 MB.
 * Doubles as the range test for src/sw.ts and as the evidence behind ADR 0007
 * ("what does a real Archive zip look like once the builder has packed it").
 *
 *   node spikes/jsdos/dump-bundle-index.mjs <opfs path> [out file]
 */
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const path = process.argv[2];
const out = process.argv[3] ?? '/tmp/bundle-index.zip';
const BASE = process.env.BASE ?? 'http://localhost:4173';
if (!path) {
  console.error('usage: dump-bundle-index.mjs <opfs-relative-path> [out]');
  process.exit(2);
}
const context = await chromium.launchPersistentContext(process.env.HOME + '/.cache/rl-busytown', {
  headless: true,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
});
const page = context.pages()[0] ?? (await context.newPage());
await page.goto(BASE + '/');
const dump = await page.evaluate(async (target) => {
  const url = `/opfs/${target}`;
  const head = await fetch(url, { headers: { Range: 'bytes=0-3' } });
  const size = Number((head.headers.get('content-range') ?? '').split('/')[1] ?? 0);
  if (!size) return { error: `no content-range (status ${head.status})` };
  const tailStart = Math.max(0, size - 66000);
  const tail = await fetch(url, { headers: { Range: `bytes=${tailStart}-${size - 1}` } });
  const buf = await tail.arrayBuffer();
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = dv.byteLength - 22; i >= 0; i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return { error: 'no EOCD in the last 64 KB' };
  let entries = dv.getUint16(eocd + 10, true);
  let cdSize = dv.getUint32(eocd + 12, true);
  let cdOffset = dv.getUint32(eocd + 16, true);
  const loc = eocd - 20;
  if (loc >= 0 && dv.getUint32(loc, true) === 0x07064b50) {
    const z64 = dv.getBigUint64(loc - 12, true);
    const view = new DataView(buf, Number(z64) - tailStart, 56);
    entries = Number(view.getBigUint64(32, true));
    cdSize = Number(view.getBigUint64(40, true));
    cdOffset = Number(view.getBigUint64(48, true));
  }
  const cd = await fetch(url, { headers: { Range: `bytes=${cdOffset}-${cdOffset + cdSize - 1}` } });
  const cdBytes = new Uint8Array(await cd.arrayBuffer());
  let str = '';
  for (const b of cdBytes) str += String.fromCharCode(b);
  return { size, entries, cdSize, cdOffset, cd: btoa(str), status: cd.status, headStatus: head.status };
}, path);
if (dump.error) { console.log(dump.error); process.exit(1); }
console.log(`[index] ${path}: ${dump.size} bytes, ${dump.entries} entries, cd=${dump.cdSize}@${dump.cdOffset}, range status ${dump.headStatus}/${dump.status}`);
// A central-directory-only "zip": python zipfile can list it.
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(dump.entries, 8);
eocd.writeUInt16LE(dump.entries, 10);
eocd.writeUInt32LE(dump.cdSize, 12);
eocd.writeUInt32LE(0, 16);
writeFileSync(out, Buffer.concat([Buffer.from(dump.cd, 'base64'), eocd]));
console.log(`[index] wrote ${out}`);
await context.close();
