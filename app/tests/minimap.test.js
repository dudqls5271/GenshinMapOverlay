'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {readMinimapPins,projectMinimap}=require('../minimap-pins');
const {MinimapOverlay}=require('../minimap-overlay');
const frame={matrix:[2,0,1000,0,2,2000],width:200,height:200,at:1000,crop:{x:.1,y:.05,width:.1,height:.2}};
test('minimap projection handles rotation, zoom, translation and circular clipping',()=>{
  for(const angle of [0,.7,-2])for(const scale of [.5,2,5]){
    const a=Math.cos(angle)*scale,b=-Math.sin(angle)*scale,c=-b,d=a;
    const f={...frame,matrix:[a,b,1000,c,d,2000]};
    const world=(x,y)=>({x:a*x+b*y+1000,y:c*x+d*y+2000});
    const pins=projectMinimap(f,[world(125,100),world(100,100),world(190,100)],1100);
    assert.equal(pins.length,1);assert.ok(Math.abs(pins[0].x-.625)<1e-8);assert.ok(Math.abs(pins[0].y-.5)<1e-8);
  }
});
test('stale, future, malformed and reflected transforms never produce pins',()=>{
  for(const f of [{...frame,at:-500},{...frame,at:2000},{...frame,matrix:[0,0,0,0,0,0]},{...frame,matrix:[1,0,0,0,-1,0]},{...frame,matrix:[NaN,0,0,0,1,0]}])assert.equal(projectMinimap(f,[{x:1250,y:2200}],1100).length,0);
});
test('only enabled, uncompleted surface chests from current map are read using relative coordinates',()=>{
  const point={x:250,y:200,state:false};
  const pin={name:'정교한 상자',maps:'teyvat',mapData:[point,{...point,state:true},{...point,tag:['지하']},{x:9000,y:9000},{x:NaN,y:0}]};
  const context={MAPS_Type:'teyvat',MAPS_Target:'260815',MAPS_RelativeX:1000,MAPS_RelativeY:2000,MAPS_PinLoad:[pin,{...pin,hide:true},{...pin,maps:'other'},{...pin,name:'워프 포인트'}]};
  const run=()=>vm.runInNewContext(`(${readMinimapPins.toString()})(${JSON.stringify(frame)})`,context);
  assert.deepEqual(JSON.parse(JSON.stringify(run())),[{x:1250,y:2200}]);
  context.MAPS_PinLoad[0].mapData[0].state=true;assert.equal(run().length,0);
  context.MAPS_Target='260815_b1f';assert.equal(run().length,0);
});
function overlay(options){
  const o=new MinimapOverlay(options),writes=[];
  o.window={isDestroyed:()=>false,setOpacity:v=>writes.push(['opacity',v]),setAlwaysOnTop:v=>writes.push(['topmost',v]),setBounds:v=>writes.push(['bounds',v]),webContents:{send:(_channel,v)=>writes.push(['frame',v])},destroy(){writes.push(['destroy']);}};
  return {o,writes};
}
test('minimap placement uses selected display DIP bounds including negative origins',async()=>{
  const {o,writes}=overlay(),f={...frame,at:Date.now()};
  await o.update(f,async()=>[{x:1250,y:2200}],{bounds:{x:-1920,y:0,width:1920,height:1080}});
  assert.equal(o.visible,true);
  assert.deepEqual(writes.find(v=>v[0]==='bounds')[1],{x:-1728,y:54,width:192,height:216});
  o.clear();assert.equal(o.visible,false);
});
test('late web results cannot revive markers after Alt-Tab, a scene change or shutdown',async()=>{
  for(const stop of [false,true]){
    const {o,writes}=overlay();let resolve;
    const pending=o.update({...frame,at:Date.now()},()=>new Promise(r=>resolve=r),{bounds:{x:0,y:0,width:1920,height:1080}});
    stop?o.stop():o.clear();resolve([{x:1250,y:2200}]);await pending;
    assert.equal(writes.some(v=>v[0]==='opacity'&&v[1]===1),false);
  }
});
test('one failed or delayed sample holds a recent fix without extending its expiry',async()=>{
  let now=10000;
  const {o,writes}=overlay({now:()=>now}),display={bounds:{x:0,y:0,width:1920,height:1080}};
  await o.update({...frame,at:now},async()=>[{x:1250,y:2200}],display);
  now+=1400;o.miss();assert.equal(o.visible,true);assert.equal(o.expiresAt,12500);
  await o.update({...frame,at:10000},async()=>[{x:1250,y:2200}],display);
  assert.equal(o.visible,true);assert.equal(o.expiresAt,12500);
  assert.equal(writes.filter(v=>v[0]==='frame').length,1,'misses cannot refresh renderer deadlines');
  now=12499;o.miss();assert.equal(o.visible,true);
  now=12500;o.expire();assert.equal(o.visible,false);
});

test('valid recovery never blanks the window or rewrites unchanged bounds',async()=>{
  let now=10000;const {o,writes}=overlay({now:()=>now});
  const display={bounds:{x:0,y:0,width:1920,height:1080}};
  await o.update({...frame,at:now},async()=>[{x:1250,y:2200}],display);
  now+=1000;o.miss();
  now+=500;await o.update({...frame,at:now},async()=>[{x:1252,y:2200}],display);
  assert.equal(o.expiresAt,14000);assert.equal(o.visible,true);
  assert.equal(writes.filter(v=>v[0]==='bounds').length,1);
  assert.deepEqual(writes.filter(v=>v[0]==='opacity'),[['opacity',1]]);
  await o.update({...frame,at:now},async()=>[],display);
  assert.equal(o.visible,false,'a real empty/finished pin list is not a tracking miss');
});

test('a soft miss invalidates an older pending read and hard dismissal is immediate',async()=>{
  let now=10000;const {o}=overlay({now:()=>now});let release;
  const display={bounds:{x:0,y:0,width:1920,height:1080}};
  await o.update({...frame,at:now},async()=>[{x:1250,y:2200}],display);
  const pending=o.update({...frame,at:now+100},()=>new Promise(r=>release=r),display);
  o.miss();release([{x:1250,y:2200}]);await pending;
  assert.equal(o.expiresAt,12500);o.clear();assert.equal(o.visible,false);assert.equal(o.expiresAt,0);
});
