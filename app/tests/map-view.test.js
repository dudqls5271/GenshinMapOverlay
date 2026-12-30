const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {prepareMapView,updateMapPosition}=require('../map-position');
function context(){
  const dot={style:{}};
  const c={window:{__overlayInitialized:true,__overlayPanUntil:0,__overlayPositionScale:1},MAPS_Type:'teyvat',MAPS_Target:'260815',MAPS_Scale:60,MAPS_RelativeX:19139,MAPS_RelativeY:10204,
    objectViewer:{scrollLeft:0,scrollTop:0,clientWidth:1200,clientHeight:700},objectLayerPin:{},objectLayerBase:{querySelectorAll:()=>[]},
    document:{getElementById:id=>id==='overlay-current-position'?dot:null},draws:0,focus:null,
    drawMapsScale(){},setResizeCheck(){}};
  c.drawMapsLayer=()=>c.draws++;
  c.setFocusPoint=(x,y)=>{c.focus={x,y};};
  return vm.createContext(c);
}
test('blank map origin is recovered even after delayed website initialization',()=>{
  const c=context();
  vm.runInContext(`(${prepareMapView.toString()})({x:19300,y:10284})`,c);
  assert.equal(c.objectViewer.scrollLeft,19300*.6-600);
  assert.equal(c.objectViewer.scrollTop,10284*.6-350);
  assert.equal(c.draws,1);
  c.objectViewer.scrollLeft=1234;
  vm.runInContext(`(${prepareMapView.toString()})({x:19300,y:10284})`,c);
  assert.equal(c.objectViewer.scrollLeft,1234);
});
test('position follow refreshes tiles, stale fix never moves the map',()=>{
  const c=context();
  vm.runInContext(`(${updateMapPosition.toString()})({x:19300,y:10284},true)`,c);
  assert.deepEqual(c.focus,{x:161,y:80});assert.equal(c.draws,1);
  c.focus=null;
  vm.runInContext(`(${updateMapPosition.toString()})({x:19400,y:10300,stale:true},true)`,c);
  assert.equal(c.focus,null);assert.equal(c.draws,1);
});

test('player marker matches chest pins including borders at all zoom levels',()=>{
  const c=context();
  vm.runInContext(`(${updateMapPosition.toString()})({x:19300,y:10284},false)`,c);
  const dot=c.document.getElementById('overlay-current-position');
  for(const [native,surface] of [[20,1],[60,1],[100,1],[300,1],[150,2],[300,4]]){
    c.MAPS_Scale=native;c.window.__overlaySurfaceZoom=surface;
    for(const animated of [native*.95,native,native*1.04]){
      c.window.__overlayPositionSizing.update(animated);
      const zoom=animated/100*surface,width=parseFloat(dot.style.width)*zoom;
      const expected=Math.max(16,Math.min(40,28*Math.sqrt(zoom)));
      assert.ok(Math.abs(width-expected)<1e-8);
      assert.equal(dot.style.boxShadow,'none','no outer halo exceeds the chest size');
      assert.ok(Math.abs(parseFloat(dot.style.borderWidth)*zoom-2)<1e-8);
      assert.equal(dot.style.boxSizing,'border-box');
      assert.equal(dot.style.left,'19300px');assert.equal(dot.style.top,'10284px');
    }
  }
  const before=dot.style.width;c.window.__overlayPositionSizing.update(NaN);
  assert.equal(dot.style.width,before);
});

test('player size preference is bounded and changes immediately without moving the map',()=>{
  const c=context();c.MAPS_Scale=100;
  vm.runInContext(`(${updateMapPosition.toString()})({x:19300,y:10284},false)`,c);
  const dot=c.document.getElementById('overlay-current-position');
  for(const [ratio,expected] of [[undefined,.75],[.4,.4],[.75,.75],[1.2,1.2],[9,1.2],[-1,.4],[NaN,.75]]){
    c.window.__overlayPositionScale=ratio;c.window.__overlayPositionSizing.update();
    assert.equal(parseFloat(dot.style.width),28*expected);
    assert.equal(c.focus,null);assert.equal(c.draws,0);
  }
});

test('a new location fix uses the visible animation scale without restoring an oversized marker',()=>{
  const c=context();c.window.__overlaySurfaceZoom=4;c.window.__overlayMotion={current:{scale:200}};
  vm.runInContext(`(${updateMapPosition.toString()})({x:19300,y:10284,stale:true},false)`,c);
  const dot=c.document.getElementById('overlay-current-position');
  assert.equal(parseFloat(dot.style.width)*8,40);assert.equal(dot.style.opacity,'.4');
});
