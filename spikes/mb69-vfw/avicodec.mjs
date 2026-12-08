import { readFileSync } from 'node:fs';
for (const f of process.argv.slice(2)) {
  const b = readFileSync(f);
  const rows = [];
  for (let i = 0; i + 8 <= Math.min(b.length, 4096); i += 1) {
    const id = b.subarray(i, i + 4).toString('latin1');
    if (id === 'strh') rows.push(`strh type=${JSON.stringify(b.subarray(i+8,i+12).toString('latin1'))} handler=${JSON.stringify(b.subarray(i+12,i+16).toString('latin1').replace(/\0/g,''))}`);
    if (id === 'strf') {
      const cb = b.readUInt32LE(i + 4);
      if (cb >= 40) rows.push(`  strf fourcc=${JSON.stringify(b.subarray(i+12,i+16).toString('latin1').replace(/\0/g,''))} ${b.readUInt32LE(i+16+16)}x${b.readUInt32LE(i+16+20)} planes=${b.readUInt16LE(i+16+24)} bpp=${b.readUInt16LE(i+16+26)} cb=${cb}`);
    }
  }
  console.log(`${f}: ${rows.join(' | ')}`);
}
