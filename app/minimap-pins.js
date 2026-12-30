'use strict';
// Read-only adapter, evaluated in the GameDot page without Node access.
function readMinimapPins(frame){
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.minimap(frame);
  if(typeof MAPS_Type==='undefined'||MAPS_Type!=='teyvat'||typeof MAPS_Target==='undefined'||String(MAPS_Target).includes('b1f')||typeof MAPS_PinLoad==='undefined')return [];
  if(!frame?.matrix?.every(Number.isFinite)||frame.matrix.length!==6||!Number.isFinite(frame.width)||!Number.isFinite(frame.height))return [];
  const [a,b,tx,c,d,ty]=frame.matrix;
  const cx=a*frame.width/2+b*frame.height/2+tx,cy=c*frame.width/2+d*frame.height/2+ty;
  const radius=(Math.hypot(a,c)*frame.width+Math.hypot(b,d)*frame.height)/2;
  const result=[];
  for(const pin of MAPS_PinLoad){
    if(!pin||pin.hide===true||pin.maps!==MAPS_Type||!/(상자|chest)/i.test(String(pin.name))||!Array.isArray(pin.mapData))continue;
    for(const point of pin.mapData){
      if(point.state||point.tag?.includes('지하')||!Number.isFinite(point.x)||!Number.isFinite(point.y))continue;
      const x=point.x+MAPS_RelativeX,y=point.y+MAPS_RelativeY;
      if(Math.hypot(x-cx,y-cy)<=radius)result.push({x,y});
    }
  }
  return result;
}
function projectMinimap(frame,pins,now=Date.now()){
  if(!frame||!Number.isFinite(frame.at)||now-frame.at>1200||now<frame.at||!Array.isArray(frame.matrix)||frame.matrix.length!==6||!frame.matrix.every(Number.isFinite))return [];
  const {width,height}=frame;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<50||height<50)return [];
  const [a,b,tx,c,d,ty]=frame.matrix,det=a*d-b*c;
  if(det<=1e-6)return [];
  const radius=Math.min(width,height)*.43;
  return pins.flatMap(p=>{
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y))return [];
    const x=(d*(p.x-tx)-b*(p.y-ty))/det,y=(-c*(p.x-tx)+a*(p.y-ty))/det;
    const distance=Math.hypot(x-width/2,y-height/2);
    return distance<radius&&distance>9?[{key:`${p.x}:${p.y}`,x:x/width,y:y/height,distance}]:[];
  }).sort((a,b)=>a.distance-b.distance).slice(0,80);
}
module.exports={readMinimapPins,projectMinimap};
