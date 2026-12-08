import { readFileSync } from 'node:fs';
import pngjs from 'pngjs';
const { PNG } = pngjs;
for (const f of process.argv.slice(2)) {
  const png = PNG.sync.read(readFileSync(f));
  const { width, height, data } = png;
  let minx=1e9,maxx=-1,miny=1e9,maxy=-1, n=0;
  for (let y=0;y<height;y+=1) for (let x=0;x<width;x+=1) {
    const i=(y*width+x)*4;
    if (data[i]>24||data[i+1]>24||data[i+2]>24){ if(x<150&&y<150)continue; if(x<minx)minx=x; if(x>maxx)maxx=x; if(y<miny)miny=y; if(y>maxy)maxy=y; n++; }
  }
  const w=maxx-minx+1,h=maxy-miny+1;
  console.log(`${f.split('/').pop()} ${width}x${height} box left=${minx} top=${miny} w=${w} h=${h} aspect=${(w/h).toFixed(4)} -> mode guess ${w/h>1.6?'720x400':(w/h>1.30?'640x480':'other')} (1.8=720x400, 1.333=640x480)`);
}
