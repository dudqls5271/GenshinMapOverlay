'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {installMapMotion}=require('../map-motion');
function fixture(){
  let now=0,id=0,draws=0;
  const pending=new Map(),events=new Map();
  const context={MAPS_Type:'teyvat',MAPS_Target:260815,MAPS_Scale:100,window:{},
    objectLayer:{style:{transform:'',transformOrigin:'',willChange:''}},
    objectViewer:{clientWidth:1000,clientHeight:600,scrollLeft:500,scrollTop:700},
    document:{hidden:false,addEventListener:(name,fn)=>events.set(name,fn)},
    performance:{now:()=>now},requestAnimationFrame:fn=>{pending.set(++id,fn);return id;},cancelAnimationFrame:key=>pending.delete(key)};
  context.drawMapsScale=value=>context.MAPS_Scale=value;
  context.drawMapsLayer=()=>draws++;
  vm.createContext(context);vm.runInContext(`(${installMapMotion.toString()})()`,context);
  return {context,motion:context.window.__overlayMotion,events,pending,get draws(){return draws;},step(ms=16){now+=ms;const callbacks=[...pending.values()];pending.clear();for(const callback of callbacks)callback(now);}};
}
test('moves on animation frames instead of jumping, without overshooting',()=>{
  const f=fixture();f.motion.move({x:1300,y:1100,scale:100});
  assert.equal(f.context.objectViewer.scrollLeft,500);
  f.step();let last=f.motion.current.x;
  assert.ok(last>1000&&last<1300);
  for(let i=0;i<220;i++){f.step();const x=f.motion.current.x;assert.ok(x>=last-1e-7&&x<=1300);last=x;}
  assert.equal(f.motion.current.x,1300);assert.equal(f.pending.size,0);
  assert.equal(f.context.objectLayer.style.transform,'');
  assert.ok(f.motion.stats.frames>60);assert.ok(f.draws<25);
});
test('retargeting a moving map starts from the visible pose',()=>{
  const f=fixture();f.motion.move({x:1300,y:1000,scale:100});
  for(let i=0;i<20;i++)f.step();
  const before=f.motion.current.x;
  f.motion.move({x:1600,y:1000,scale:100});
  assert.equal(f.motion.current.x,before);f.step();
  assert.ok(f.motion.current.x>before&&f.motion.current.x-before<30);
});
test('pan and zoom share one transform with correct world-to-screen projection',()=>{
  const f=fixture();f.motion.move({x:1200,y:900,scale:140});f.step(32);
  const [x,y,k]=f.context.objectLayer.style.transform.match(/[-\d.]+/g).map(Number);
  const pose=f.motion.current,world={x:1234,y:987};
  const actualX=-f.context.objectViewer.scrollLeft+x+k*world.x*f.context.MAPS_Scale/100;
  const actualY=-f.context.objectViewer.scrollTop+y+k*world.y*f.context.MAPS_Scale/100;
  assert.ok(Math.abs(actualX-((world.x-pose.x)*pose.scale/100+500))<1e-7);
  assert.ok(Math.abs(actualY-((world.y-pose.y)*pose.scale/100+300))<1e-7);
});
test('manual input commits the visible pose and cancels all pending motion',()=>{
  const f=fixture();f.motion.move({x:1300,y:1100,scale:130});f.step(32);
  const pose=f.motion.current;
  f.events.get('pointerdown')({isTrusted:true});
  assert.equal(f.pending.size,0);assert.equal(f.motion.stats.active,false);
  assert.ok(Math.abs(f.motion.current.x-pose.x)<1e-7);
  const left=f.context.objectViewer.scrollLeft;f.step(1000);
  assert.equal(f.context.objectViewer.scrollLeft,left);
});
test('hidden or different world cancels instead of carrying an old target forward',()=>{
  for(const kind of ['hidden','world']){
    const f=fixture();f.motion.move({x:1300,y:1100,scale:130});
    if(kind==='hidden')f.context.document.hidden=true;else f.context.MAPS_Target='other';
    f.step();assert.equal(f.pending.size,0);assert.equal(f.motion.stats.active,false);assert.equal(f.context.objectLayer.style.transform,'');
  }
});
test('initial alignment is immediate and subpixel recognition noise does not animate',()=>{
  const f=fixture();f.motion.move({x:1300,y:1100,scale:125},true);
  assert.equal(f.context.MAPS_Scale,125);assert.equal(f.pending.size,0);
  f.motion.move({x:1300.2,y:1100.1,scale:125.01});assert.equal(f.pending.size,0);
});
test('fast motion is displayed promptly rather than using the slow terrain easing',()=>{
  const f=fixture();f.motion.move({x:1300,y:1000,scale:120,fast:true});
  for(let i=0;i<2;i++)f.step(16);
  assert.ok(f.motion.current.x>1294,'at least 98% of a new position is shown within 32 ms');
  assert.ok(f.motion.current.scale>118);
  assert.ok(f.motion.current.x<=1300);
});

test('continuous small fast moves keep exact visual poses without exceeding five redraws per second',()=>{
  const f=fixture();
  for(let i=1;i<=30;i++){
    f.motion.move({x:1000+i*3,y:1000,scale:100,fast:true});f.step();f.step();
    assert.ok(Math.abs(f.motion.current.x-(1000+i*3))<.35);
  }
  assert.ok(f.draws<=5,`redraws: ${f.draws}`);
  for(let i=0;i<15;i++)f.step();
  assert.equal(f.motion.current.x,1090);assert.equal(f.context.objectViewer.scrollLeft,590);
  assert.equal(f.pending.size,0);assert.equal(f.context.objectLayer.style.transform,'');
});

test('manual selection commits an exact pose while the final rate-limited commit is pending',()=>{
  const f=fixture();f.motion.move({x:1003,y:1000,scale:100,fast:true});f.step();f.step();
  assert.equal(f.draws,0);assert.equal(f.motion.current.x,1003);
  f.events.get('pointerdown')({isTrusted:true});
  assert.equal(f.draws,1);assert.equal(f.context.objectViewer.scrollLeft,503);assert.equal(f.pending.size,0);
});
