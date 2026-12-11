#!/usr/bin/env python3
"""shot.py — crop a page shot to the guest rect and scale it.  shot.py IN OUT [x0 y0 x1 y1] [scale] [gw gh]"""
import sys
from PIL import Image
argv=sys.argv[1:]
fl={}
a=[]
i=0
while i < len(argv):
    x=argv[i]
    if x.startswith('--'):
        if '=' in x:
            k,v=x[2:].split('=',1)
        else:
            k,v=x[2:],argv[i+1]; i+=1
        fl[k]=v
    else:
        a.append(x)
    i+=1
inp,outp=a[0],a[1]
reg=[int(v) for v in a[2:6]] if len(a)>=6 else None
scale=float(a[6]) if len(a)>=7 else (4 if reg else 2)
GW,GH=(int(x) for x in (fl.get('gw','640'),fl.get('gh','480')))
im=Image.open(inp); vw,vh=im.size
ar=GW/GH; w=vw; h=w/ar
if h>vh: h=vh; w=h*ar
ox,oy=(vw-w)/2,(vh-h)/2; sx,sy=w/GW,h/GH
if reg: box=[int(ox+reg[0]*sx),int(oy+reg[1]*sy),int(ox+reg[2]*sx),int(oy+reg[3]*sy)]
else:   box=[int(ox),int(oy),int(ox+w),int(oy+h)]
c=im.crop(tuple(box)).resize((int((box[2]-box[0])*scale),int((box[3]-box[1])*scale)),Image.LANCZOS)
c.save(outp)
print(f"{inp} -> {outp} box={box} out={c.size} guest={GW}x{GH} canvas_page=({int(ox)},{int(oy)},{int(w)}x{int(h)})")
