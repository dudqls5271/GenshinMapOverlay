'use strict';
function installMapMotion(){
  if(window.__overlayMotion)return true;
  if(typeof objectLayer==='undefined'||!objectLayer||typeof objectViewer==='undefined')return false;
  let frame=0,current=null,target=null,lastFrame=0,lastCommit=0,lastArrival=0,cadence=1100,identity=null;
  const original={transform:objectLayer.style.transform,transformOrigin:objectLayer.style.transformOrigin,willChange:objectLayer.style.willChange};
  const stats={frames:0,commits:0,active:false};
  const valid=()=>typeof MAPS_Type!=='undefined'&&MAPS_Type==='teyvat'&&String(MAPS_Target)===identity&&!document.hidden;
  const read=()=>({x:(objectViewer.scrollLeft+objectViewer.clientWidth/2)/(MAPS_Scale/100),y:(objectViewer.scrollTop+objectViewer.clientHeight/2)/(MAPS_Scale/100),scale:MAPS_Scale});
  function clearTransform(){Object.assign(objectLayer.style,original);window.__overlayPinSizing?.update(MAPS_Scale);}
  function commit(){
    if(!current)return;
    clearTransform();
    if(Math.abs(MAPS_Scale-current.scale)>.001)drawMapsScale(current.scale);
    objectViewer.scrollLeft=current.x*(MAPS_Scale/100)-objectViewer.clientWidth/2;
    objectViewer.scrollTop=current.y*(MAPS_Scale/100)-objectViewer.clientHeight/2;
    drawMapsLayer(false);stats.commits++;lastCommit=performance.now();
  }
  function cancel(settle=true){
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    if(settle&&current&&valid())commit();else clearTransform();
    current=null;target=null;stats.active=false;
  }
  function paint(){
    const scale=current.scale/100,k=current.scale/MAPS_Scale;
    const x=objectViewer.scrollLeft+objectViewer.clientWidth/2-current.x*scale;
    const y=objectViewer.scrollTop+objectViewer.clientHeight/2-current.y*scale;
    objectLayer.style.transformOrigin='0 0';objectLayer.style.willChange='transform';
    objectLayer.style.transform=`translate(${x}px,${y}px) scale(${k})`;
    window.__overlayPinSizing?.update(current.scale);
  }
  function tick(now){
    frame=0;
    if(!valid()||!target){cancel(false);return;}
    const dt=Math.max(0,Math.min(64,now-lastFrame));lastFrame=now;
    const alpha=1-Math.exp(-dt/(target.fast?8:Math.max(140,Math.min(420,cadence*.3))));
    current.x+=(target.x-current.x)*alpha;current.y+=(target.y-current.y)*alpha;
    current.scale=Math.exp(Math.log(current.scale)+(Math.log(target.scale)-Math.log(current.scale))*alpha);
    const distance=Math.hypot(target.x-current.x,target.y-current.y)*current.scale/100;
    const zoomDistance=Math.abs(target.scale/current.scale-1)*Math.hypot(objectViewer.clientWidth,objectViewer.clientHeight)/2;
    const done=distance<.35&&zoomDistance<.35;
    if(done)current={...target};
    // Only the compositor runs each frame; rebuild map tiles/pins at most 5 Hz.
    const committed=now-lastCommit>=200;
    if(committed)commit();
    paint();stats.frames++;
    // Keep the exact visible transform until the next permitted final commit.
    if(done&&committed){clearTransform();current=null;target=null;stats.active=false;return;}
    frame=requestAnimationFrame(tick);
  }
  function move(next,immediate=false){
    if(!next||![next.x,next.y,next.scale].every(Number.isFinite)||next.scale<20||next.scale>300)return {ok:false};
    if(identity!==String(MAPS_Target)){cancel(false);identity=String(MAPS_Target);}
    const now=performance.now();
    if(lastArrival&&now-lastArrival<5000)cadence=cadence*.7+Math.max(250,Math.min(2000,now-lastArrival))*.3;
    lastArrival=now;
    if(immediate){cancel(false);current={...next};commit();current=null;return {ok:true,animated:false,scale:MAPS_Scale,center:read()};}
    const from=current||read();
    const distance=Math.hypot(next.x-from.x,next.y-from.y)*from.scale/100;
    const zoomDistance=Math.abs(next.scale/from.scale-1)*Math.hypot(objectViewer.clientWidth,objectViewer.clientHeight)/2;
    if(!frame&&distance<1.5&&zoomDistance<1.5)return {ok:true,animated:false,settled:true};
    current=from;target={...next};stats.active=true;
    if(!frame){lastFrame=now;frame=requestAnimationFrame(tick);}
    return {ok:true,animated:true,target:{...target}};
  }
  // Commit the visible intermediate pose before a click or manual pan is handled.
  const manual=event=>{if(event.isTrusted)cancel();};
  document.addEventListener('pointerdown',manual,true);
  document.addEventListener('wheel',manual,{capture:true,passive:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel(false);});
  window.__overlayMotion={move,cancel,stats,get current(){return current?{...current}:read();}};
  return true;
}
module.exports={installMapMotion};
