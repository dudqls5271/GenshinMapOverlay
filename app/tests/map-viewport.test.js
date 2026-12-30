'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {viewportTransform,projectViewport,ViewportGuard,applyMapViewport}=require('../map-viewport');
test('crop affine becomes a full-frame world projection',()=>{
  assert.deepEqual(viewportTransform([1,0,20,0,1,40],{x:18000,y:9000},{left:300,top:100,fullWidth:1280,fullHeight:720}),{matrix:[2,0,17440,0,2,8880],width:1280,height:720});
});
const sample={matrix:[2,0,17440,0,2,8880],width:1280,height:720};
test('aligns same screen pixels with toolbar, window offset and HiDPI',()=>{
  const target=projectViewport(sample,{x:0,y:0,width:2560,height:1440},{x:24,y:24},{x:0,y:96,width:2512,height:1248});
  assert.deepEqual(target,{x:18720,y:9624,scale:100});
  const shifted=projectViewport(sample,{x:-2560,y:0,width:2560,height:1440},{x:-2536,y:24},{x:0,y:96,width:2512,height:1248},2);
  assert.deepEqual(shifted,{...target,scale:50});
});
test('rejects rotation, distortion and unsupported scales',()=>{
  assert.equal(viewportTransform([1,.1,0,0,1,0],{},{}),null);
  assert.equal(projectViewport({...sample,matrix:[.1,0,0,0,.1,0]},{width:2560,height:1440},{x:0,y:0},{x:0,y:0,width:200,height:200}),null);
});
test('viewport requires consecutive consistent frames, including after gaps',()=>{
  const guard=new ViewportGuard();
  assert.equal(guard.accept(sample,100),null);
  assert.ok(guard.accept(sample,950));
  const changed={...sample,matrix:[3,0,24000,0,3,15000]};
  assert.equal(guard.accept(changed,1800),null);
  assert.ok(guard.accept(changed,2650));
  guard.accept(null,3000);
  assert.equal(guard.accept(changed,3500),null);
  assert.ok(guard.accept(changed,7000));
  assert.equal(guard.accept(changed,14000),null);
});
test('web viewport follows exact scale and center but respects manual navigation',()=>{
  const context={MAPS_Type:'teyvat',MAPS_Target:260815,MAPS_Scale:60,objectViewer:{style:{},clientWidth:1000,clientHeight:600},document:{getElementById:()=>null},window:{__overlayPanUntil:0},Date};
  context.drawMapsScale=s=>context.MAPS_Scale=s;context.drawMapsLayer=()=>{};
  vm.createContext(context);
  const run=(force,interactive=true)=>vm.runInContext(`(${applyMapViewport.toString()})({x:19000,y:10500,scale:88.125},${force},${interactive})`,context);
  assert.equal(run(false).scale,88.125);
  assert.equal(context.objectViewer.scrollLeft,19000*.88125-500);
  context.window.__overlayPanUntil=Date.now()+10000;
  assert.equal(run(false).paused,true);
  assert.equal(run(true).paused,undefined);
  assert.equal(run(false,false).paused,undefined);
  context.document.getElementById=()=>({getAttribute:()=>'open'});
  assert.equal(run(false).paused,true);
  assert.equal(run(false,false).paused,undefined);
});
test('detailed atlas coordinates retain their original world scale',()=>{
  assert.deepEqual(viewportTransform([1,0,20,0,1,40],{x:18000,y:9000,worldPerPixel:1},{left:300,top:100,fullWidth:1280,fullHeight:720}),{matrix:[1,0,17720,0,1,8940],width:1280,height:720});
});
test('zoom above the website limit scales only the map surface, and restores normal size on zoom out',()=>{
  const context={MAPS_Type:'teyvat',MAPS_Target:260815,MAPS_Scale:60,objectViewer:{style:{},clientWidth:500,clientHeight:300},document:{getElementById:()=>null},window:{},Date};
  context.drawMapsScale=s=>{assert.ok(s>=20&&s<=300);context.MAPS_Scale=s;};context.drawMapsLayer=()=>{};
  vm.createContext(context);
  const run=scale=>vm.runInContext(`(${applyMapViewport.toString()})({x:18500,y:12200,scale:${scale}},false,false)`,context);
  run(312);assert.equal(context.MAPS_Scale,156);assert.equal(context.objectViewer.style.zoom,'2');assert.equal(context.objectViewer.style.width,'50vw');
  run(299);assert.equal(context.MAPS_Scale,149.5);assert.equal(context.objectViewer.style.zoom,'2');
  run(620);assert.equal(context.MAPS_Scale,155);assert.equal(context.objectViewer.style.zoom,'4');
  run(100);assert.equal(context.MAPS_Scale,100);assert.equal(context.objectViewer.style.zoom,'1');assert.equal(context.objectViewer.style.width,'100vw');
});
test('continuous in-game panning does not wait for the map to stop',()=>{
  const guard=new ViewportGuard();
  for(let i=0;i<5;i++){
    const value={...sample,matrix:[1.26,0,18500+i*300,0,1.26,9800+i*100]};
    assert.equal(Boolean(guard.accept(value,i*1700)),i>0);
  }
});
test('continuous zoom follows a stable world center despite a moving affine origin',()=>{
  const guard=new ViewportGuard();
  for(let i=0;i<5;i++){
    const scale=2*1.2**i;
    const value={...sample,matrix:[scale,0,19500-scale*640,0,scale,10500-scale*360]};
    assert.equal(Boolean(guard.accept(value,i*1700)),i>0);
  }
});
test('a single unrelated region or implausible scale jump is not followed',()=>{
  const guard=new ViewportGuard();guard.accept(sample,0);guard.accept(sample,1700);
  assert.equal(guard.accept({...sample,matrix:[2,0,5000,0,2,3000]},3400),null);
  assert.equal(guard.accept(sample,5100),null);
  assert.ok(guard.accept(sample,6800));
  assert.equal(guard.accept({...sample,matrix:[.2,0,17440,0,.2,8880]},8500),null);
});

test('strong distributed terrain evidence reacquires immediately after a large zoom',()=>{
  const evidence={inliers:240,matches:300,coverageX:.6,coverageY:.5,cells:10};
  const guard=new ViewportGuard();
  assert.ok(guard.accept(sample,100,evidence));
  const zoomed={...sample,matrix:[.5,0,19000,0,.5,9300]};
  assert.ok(guard.accept(zoomed,700,evidence));
  guard.accept(null,800);
  assert.ok(guard.accept(sample,900,evidence));
});

test('weak or clustered evidence cannot bypass confirmation after a zoom',()=>{
  const strong={inliers:240,matches:300,coverageX:.6,coverageY:.5,cells:10};
  for(const change of [{inliers:30},{matches:900},{coverageX:.2},{coverageY:.2},{cells:3}]){
    assert.equal(new ViewportGuard().accept(sample,100,{...strong,...change}),null);
  }
  assert.equal(new ViewportGuard().accept({...sample,matrix:[1,.4,0,0,1,0]},100,strong),null);
});
