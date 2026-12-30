'use strict';
const layer=document.getElementById('pins');
let expires=0,fadeAt=0,timer;
const nodes=new Map();
function tick(){
  const now=Date.now();
  if(now>=expires){
    if(nodes.size){layer.replaceChildren();nodes.clear();}
    clearInterval(timer);timer=null;return;
  }
  layer.style.opacity=String(now<=fadeAt?1:Math.max(0,(expires-now)/(expires-fadeAt)));
}
window.minimap.onFrame(({pins,at,expiresAt=at+2500})=>{
  expires=pins.length?Math.min(expiresAt,at+2500):0;fadeAt=at+1200;
  const wanted=new Set();let added=false;
  for(const [index,point] of pins.entries()){
    const key=point.key??String(index);wanted.add(key);
    let pin=nodes.get(key);
    if(!pin){
      pin=document.createElement('div');pin.className='chest';
      const icon=document.createElement('i');icon.dataset.lucide='archive';pin.appendChild(icon);layer.appendChild(pin);nodes.set(key,pin);added=true;
    }
    const previous=pin.overlayPoint;
    const distance=previous?Math.hypot((point.x-previous.x)*layer.clientWidth,(point.y-previous.y)*layer.clientHeight):Infinity;
    // Hold tiny matching errors. Interpolate ordinary updates, but snap new
    // pins and large re-localizations instead of sweeping across the minimap.
    if(distance>=.75){
      pin.style.transition=distance<24?'left 120ms linear, top 120ms linear':'none';
      pin.style.left=(point.x*100)+'%';pin.style.top=(point.y*100)+'%';pin.overlayPoint={x:point.x,y:point.y};
    }
  }
  for(const [key,node] of nodes)if(!wanted.has(key)){node.remove();nodes.delete(key);}
  if(added)lucide.createIcons();tick();
  if(nodes.size&&!timer)timer=setInterval(tick,50);
});
