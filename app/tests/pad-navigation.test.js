const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {PadNavigation,panPadMap}=require('../pad-navigation');
const bounds={width:1000,height:700},point={x:500,y:300};
const input={index:0,active:true,buttons:0,lx:0,ly:0,rx:0,ry:0,lt:0,rt:0};
test('opening gesture must return to neutral before navigation',()=>{
  const nav=new PadNavigation();
  assert.equal(nav.update({...input,ry:1,buttons:0x100},bounds,point,1000),null);
  assert.equal(nav.update({...input,buttons:0x1000},bounds,point,1033),null);
  assert.equal(nav.update(input,bounds,point,1066),null);
  const click=nav.update({...input,buttons:0x1000},bounds,point,1099);
  assert.equal(click.click,true);
  assert.equal(nav.update({...input,buttons:0x1000},bounds,point,1132),null);
});
test('stick drift is ignored, movement is bounded and independent from map pan',()=>{
  const nav=new PadNavigation();nav.update(input,bounds,point,1000);
  assert.equal(nav.update({...input,lx:.1,ry:-.1},bounds,point,1033),null);
  const move=nav.update({...input,rx:1},bounds,{x:995,y:300},1066);
  assert.equal(move.point.x,996);assert.equal(move.panX,0);
  const pan=nav.update({...input,ly:1},bounds,point,1099);
  assert.deepEqual(pan.point,point);assert(pan.panY>0);
});
test('left stick pans without moving the selection cursor',()=>{
  const nav=new PadNavigation();nav.update(input,bounds,point,1000);
  const result=nav.update({...input,lx:-1,ly:1},bounds,point,1033);
  assert.deepEqual(result.point,point);assert(result.panX<0);assert(result.panY>0);
});
test('triggers are rate limited, B exits interaction and X locates without completing a pin',()=>{
  const nav=new PadNavigation();nav.update(input,bounds,point,1000);
  assert.equal(nav.update({...input,rt:1},bounds,point,1033).zoom,10);
  assert.equal(nav.update({...input,rt:1},bounds,point,1066),null);
  assert.equal(nav.update({...input,lt:1},bounds,point,1233).zoom,-10);
  assert.equal(nav.update({...input,buttons:0x4000},bounds,point,1266).locate,true);
  assert.deepEqual(nav.update({...input,buttons:0x2000},bounds,point,1299),{close:true});
});
test('Y completes once per press, requires initial neutral and does not combine with A',()=>{
  const nav=new PadNavigation();
  assert.equal(nav.update({...input,buttons:0x8000},bounds,point,1000),null);
  nav.update(input,bounds,point,1033);
  assert.deepEqual(nav.update({...input,buttons:0x8000},bounds,point,1066),{complete:true});
  assert.equal(nav.update({...input,buttons:0x8000},bounds,point,1099),null);
  nav.update(input,bounds,point,1132);
  assert.equal(nav.update({...input,buttons:0x9000},bounds,point,1165),null);
});
test('other controllers, lost focus, and invalid axes cannot issue stale clicks',()=>{
  const nav=new PadNavigation();nav.update(input,bounds,point,1000);
  assert.equal(nav.update({...input,index:1,buttons:0x1000},bounds,point,1033),null);
  assert.equal(nav.update({...input,active:false},bounds,point,1066),null);
  assert.equal(nav.update({...input,buttons:0x1000},bounds,point,1099),null);
  nav.update(input,bounds,point,1132);
  assert.equal(nav.update({...input,lx:NaN,ry:Infinity,lt:'1'},bounds,point,1165),null);
});
test('map pan pauses location following and clamps zoom',()=>{
  let scale,draws=0;
  const c=vm.createContext({window:{},objectViewer:{scrollLeft:100,scrollTop:200},MAPS_Scale:295,
    document:{elementFromPoint:()=>null,documentElement:{}},drawMapsScale:v=>{scale=v;},drawMapsLayer:()=>draws++});
  vm.runInContext(`(${panPadMap.toString()})({panX:10,panY:-20,zoom:10,x:500,y:300})`,c);
  assert.equal(c.objectViewer.scrollLeft,110);assert.equal(c.objectViewer.scrollTop,180);
  assert.equal(scale,300);assert.equal(draws,1);assert(c.window.__overlayPanUntil>Date.now());
  c.window.__overlaySurfaceZoom=2;
  vm.runInContext(`(${panPadMap.toString()})({panX:20,panY:10,zoom:0,x:500,y:300})`,c);
  assert.equal(c.objectViewer.scrollLeft,120);assert.equal(c.objectViewer.scrollTop,185);
});
