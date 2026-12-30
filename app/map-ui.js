'use strict';
const mapUiMasks=new WeakMap();
function mapUiMask(t){
  let cached=mapUiMasks.get(t);
  if(cached)return cached;
  const mask=new Uint8Array(t.width*t.height),near=new Uint8Array(mask.length);let count=0;
  for(let y=0;y<t.height;y++)for(let x=0;x<t.width;x++)if(t.rows[y][x]==='1'){
    const p=y*t.width+x;mask[p]=1;count++;near[p]=1;
    if(x>0)near[p-1]=1;if(x+1<t.width)near[p+1]=1;
    if(y>0)near[p-t.width]=1;if(y+1<t.height)near[p+t.width]=1;
  }
  cached={mask,near,count};mapUiMasks.set(t,cached);return cached;
}
function detectMapUi(frame,templates){
  const {data,width,height}=frame;
  if(!data||width<600||height<300)return false;
  // Footer action labels shift the control group horizontally (e.g. select vs pin).
  // Still require both distant controls; search nearest offsets first.
  const scale=height/720;
  const offsets=limit=>[0,...Array.from({length:limit},(_,i)=>[-i-1,i+1]).flat()];
  const horizontal=offsets(12),vertical=offsets(4);
  return templates.every((t,index)=>{
    const left=index===0?t.x*scale:width-(1280-t.x)*scale;
    const top=t.y*scale;
    const expected=mapUiMask(t),stride=t.width+26,rows=t.height+10;
    const observed=new Uint8Array(stride*rows),near=new Uint8Array(observed.length);
    for(let y=0;y<rows;y++)for(let x=0;x<stride;x++){
      const xx=Math.round(left+(x-13)*scale),yy=Math.round(top+(y-5)*scale);
      if(xx<0||yy<0||xx>=width||yy>=height)continue;
      const p=(yy*width+xx)*4,a=data[p],b=data[p+1],c=data[p+2];
      if(Math.min(a,b,c)>185&&Math.max(a,b,c)-Math.min(a,b,c)<60){
        const q=y*stride+x;observed[q]=1;near[q]=1;
        if(x>0)near[q-1]=1;if(x+1<stride)near[q+1]=1;
        if(y>0)near[q-stride]=1;if(y+1<rows)near[q+stride]=1;
      }
    }
    for(const dy of vertical)for(const dx of horizontal){
      let actual=0,intersection=0;
      for(let y=0;y<t.height;y++)for(let x=0;x<t.width;x++){
        const bright=observed[(y+dy+5)*stride+x+dx+13];
        actual+=bright;intersection+=expected.mask[y*t.width+x]*bright;
      }
      const recall=intersection/expected.count,precision=intersection/Math.max(actual,1);
      if(expected.count>40&&recall>.78&&precision>.72)return true;
      // Antialiasing changes thin glyph edges after capture is resized. Allow
      // one neighboring pixel, but retain density and two-way shape agreement.
      if(expected.count<=40||recall<.58||precision<.58||actual/expected.count<.65||actual/expected.count>1.4)continue;
      let recallHits=0,precisionHits=0;
      for(let y=0;y<t.height;y++)for(let x=0;x<t.width;x++){
        const p=y*t.width+x,q=(y+dy+5)*stride+x+dx+13;
        recallHits+=expected.mask[p]*near[q];precisionHits+=expected.near[p]*observed[q];
      }
      if(recallHits/expected.count>.88&&precisionHits/actual>.9)return true;
    }
    return false;
  });
}
if(typeof module!=='undefined')module.exports={detectMapUi};else globalThis.detectMapUi=detectMapUi;
