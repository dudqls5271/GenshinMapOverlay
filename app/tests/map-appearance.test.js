'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {applyMapAppearance}=require('../map-appearance');

function fixture(ready=true){
  const make=(scale=1)=>({style:{width:'40px',transform:`translate(18500px, 12200px) scale(${scale})`},isConnected:true,classList:{contains:()=>false}});
  const styles=new Map(),pins=[make(.45)],labels=[];
  const context={window:{},MAPS_Scale:100,MAPS_PointScale:.45,document:{
    getElementById:id=>id==='mapsLayerBackground'||id==='mapsLayerPoint'?{}:styles.get(id),createElement:()=>({}),head:{appendChild:e=>styles.set(e.id,e)},
    querySelectorAll:()=>labels}};
  let calls=0;
  const makePin=()=>context.drawPinObject(false);
  function setReady(){
    context.objectLayerPin={getElementsByClassName:()=>pins};
    context.drawPinObject=()=>make(context.MAPS_PointScale);
    context.drawMapsScale=function(scale,callback){
      calls++;
      if(scale<20||scale>300)return false;
      context.MAPS_Scale=scale;
      context.MAPS_PointScale=scale>=185?.45:scale>=130?(230-scale)/100:scale<=70?(120+(100-scale)*2)/100:1;
      for(const pin of [...pins,...labels])pin.style.transform=pin.style.transform.replace(/scale\([^)]*\)/g,`scale(${context.MAPS_PointScale})`);
      pins.push(makePin());
      callback?.call(this,true);
      return 'drawn';
    };
  }
  if(ready)setReady();
  vm.createContext(context);
  const apply=(terrain=.31,opacity=1)=>vm.runInContext(`(${applyMapAppearance.toString()})(${terrain},${opacity})`,context);
  return {context,pins,labels,styles,apply,makePin,setReady,get calls(){return calls;}};
}

const screenSize=(pin,zoom)=>40*Number(pin.style.transform.match(/scale\(([^)]+)\)/)[1])*zoom;
test('missing map layers report failure and never claim success from inserting ineffective CSS',()=>{
  const f=fixture();f.context.document.getElementById=()=>null;
  assert.equal(f.apply(.25,1),false);assert.equal(f.styles.size,0);
  assert.equal(f.context.window.__overlayPinSizing,undefined);
});
test('icons grow gently with zoom, remain bounded, and keep world coordinates',()=>{
  const f=fixture();f.apply();
  assert.equal(screenSize(f.pins[0],1),28);
  for(const scale of [20,50,70,100,130,175,185,300,100]){
    assert.equal(f.context.drawMapsScale(scale),'drawn');
    assert.equal(f.context.MAPS_PointScale,1);
    const expected=Math.max(16,Math.min(40,28*Math.sqrt(scale/100)));
    for(const pin of [...f.pins,f.makePin()]){
      assert.match(pin.style.transform,/^translate\(18500px, 12200px\)/);
      assert.ok(Math.abs(screenSize(pin,scale/100)-expected)<1e-8);
    }
  }
});
test('text and grouped markers retain their position-only transforms',()=>{
  const f=fixture();f.pins.push({style:{transform:'translate(42px, 24px)'},classList:{contains:()=>true}});f.apply();
  f.context.drawMapsScale(200);
  assert.equal(f.pins[1].style.transform,'translate(42px, 24px)');
});
test('repeated opacity changes do not stack wrappers or reset opacity',()=>{
  const f=fixture();f.apply();const wrapper=f.context.drawMapsScale;
  f.apply(.2,.6);f.apply(.4,.8);
  assert.equal(f.context.drawMapsScale,wrapper);assert.equal(f.styles.size,1);
  assert.match(f.styles.get('overlay-layer-opacity').textContent,/#mapsLayerPoint\{opacity:0.8/);
  f.context.drawMapsScale(100);assert.equal(f.calls,1);
});
test('callback observes corrected icons, receives its context, and invalid zoom stays rejected',()=>{
  const f=fixture();f.apply();const owner={};let called=false;
  f.context.drawMapsScale.call(owner,200,function(ok){assert.equal(this,owner);assert.equal(ok,true);assert.equal(f.context.MAPS_PointScale,1);called=true;});
  assert.equal(called,true);assert.equal(f.context.drawMapsScale(301),false);
});
test('installation retries when the map becomes ready and invalid opacity is ignored',()=>{
  const f=fixture(false);f.apply();assert.equal(f.context.window.__overlayPinSizing,undefined);
  f.setReady();f.apply();assert.ok(f.context.window.__overlayPinSizing);
  const before=f.styles.get('overlay-layer-opacity').textContent;
  assert.equal(f.apply(NaN),false);assert.equal(f.styles.get('overlay-layer-opacity').textContent,before);
});
test('surface zoom and intermediate animation scales are included in the cap',()=>{
  const f=fixture();f.apply();
  for(const [native,surface] of [[299,1],[150,2],[155,4],[300,4],[90,1]]){
    f.context.window.__overlaySurfaceZoom=surface;
    f.context.drawMapsScale(native);
    for(const animated of [native,native*.95,native*1.04]){
      f.context.window.__overlayPinSizing.update(animated);
      const width=screenSize(f.pins[0],animated/100*surface);
      assert.ok(width>=16-1e-8&&width<=40+1e-8,String(width));
    }
  }
});
test('detached pins stop receiving frame updates',()=>{
  const f=fixture();f.apply();const pin=f.pins[0];pin.isConnected=false;
  const before=pin.style.transform;
  f.context.window.__overlayPinSizing.update(200);
  assert.equal(pin.style.transform,before);
});

test('native zoom and compositor frames also resize the player marker, even at an unchanged zoom',()=>{
  const f=fixture(),scales=[];f.apply();
  f.context.window.__overlayPositionSizing={update:scale=>scales.push(scale)};
  f.context.drawMapsScale(200);
  f.context.window.__overlayPinSizing.update(210);
  f.context.window.__overlayPinSizing.update(210);
  assert.deepEqual(scales,[200,210,210]);
});

test('fixed-zoom pin churn uses weak keys and zoom only traverses currently attached pins',()=>{
  const f=fixture();let weakKeys=0;
  f.context.WeakMap=class extends WeakMap{set(key,value){weakKeys++;return super.set(key,value);}};
  f.apply();
  for(let i=0;i<1000;i++){
    const old=f.makePin();old.isConnected=false;
    Object.defineProperty(old.style,'transform',{get(){throw Error('detached pin revisited');}});
    f.context.window.__overlayPinSizing.update(100);
  }
  assert.equal(weakKeys,1001);
  f.context.window.__overlayPinSizing.update(110);
  assert.ok(screenSize(f.pins[0],1.1)>28);
});
