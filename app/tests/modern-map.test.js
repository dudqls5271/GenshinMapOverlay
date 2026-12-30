const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {installModernMap}=require('../modern-map');
const {tileSource,tileUrl,tileCacheKey}=require('../map-tiles');
function fixture(){
  const body={style:{background:'black'},parentElement:null};
  const children=[],panes=Object.fromEntries(['tilePane','markerPane','completedMarkerPane'].map(k=>[k,{style:{}}]));
  const element={style:{background:'black'},parentElement:body,addEventListener(){},querySelectorAll:()=>[],appendChild(e){children.push(e);},getBoundingClientRect:()=>({left:100,top:50,width:800,height:600,toJSON(){return this;}})};
  let center={lng:3000,lat:4000},zoom=2,showDetail=true,result={status:'idle'};
  const map={_loaded:true,options:{crs:{scale:z=>2**(z-2),zoom:s=>Math.log2(s)+2},minZoom:0,maxZoom:5},getContainer:()=>element,getCenter:()=>center,getZoom:()=>zoom,setView([lat,lng],z){center={lat,lng};zoom=z;},setZoom(z){zoom=z;},panBy([x,y]){center={lng:center.lng+x/this.options.crs.scale(zoom),lat:center.lat+y/this.options.crs.scale(zoom)};},getPane:n=>panes[n],stop(){},on(){},off(){},invalidateSize(){},latLngToContainerPoint([y,x]){const s=this.options.crs.scale(zoom);return {x:(x-center.lng)*s+400,y:(y-center.lat)*s+300};}};
  const point={id:'p',x:10,y:20,state:false,order:1},pin={server:'s',name:'보물상자',mapCode:'teyvat',points:[point]};
  const props={map:{code:'teyvat',size:27600,tileBlock:256,relativeX:1000,relativeY:2000,tileBaseUrl:'https://assets.gamedot.org/maps/teyvat/tiles',tileVersion:2},layerTarget:'260815',pins:[pin]};
  let cancelRestore=0,pendingLayer=null;
  const root={stateNode:{},memoizedProps:{'data-map-panel-open':'',onPointerDownCapture(){cancelRestore++;}}};root.stateNode.current=root;
  const header={__reactFiber$test:{memoizedProps:{map:props.map,onLayerChange(value){pendingLayer=value;}},return:root}};
  const f={memoizedProps:props,memoizedState:{memoizedState:{current:map}},return:root};element.__reactFiber$test={return:f};
  const observer={mutate(){},getCurrentResult:()=>result};
  const detailProps={pin,point,mapCode:'teyvat',authenticated:true,onStateChange(){}};
  const detailFiber={memoizedProps:detailProps,memoizedState:{memoizedState:observer},return:root};
  let clicks=0;
  const button={disabled:false,click(){clicks++;point.state=!point.state;result={status:'pending',variables:{pin:'s',point:'p',state:point.state}};},__reactFiber$test:{return:detailFiber}};
  props.onPointClick=()=>{showDetail=true;};
  const document={hidden:false,documentElement:body,querySelector:s=>s==='.leaflet-container'?element:s==='[data-tour="maps-head"]'?header:s==='[data-tour="maps-found"]'&&showDetail?button:null,elementFromPoint:()=>element,createElement:()=>({style:{},remove(){this.removed=true;}})};
  const ctx=vm.createContext({window:{},document,innerWidth:1000,innerHeight:800,MutationObserver:class{observe(){}disconnect(){}},requestAnimationFrame:()=>1,setTimeout,Date,console});
  const installed=vm.runInContext(`(${installModernMap.toString()})()`,ctx);
  return {api:ctx.window.__overlayModern,ctx,props,detailProps,map,panes,point,pin,body,children,f,root,installed,button,header,get cancelRestore(){return cancelRestore;},get pendingLayer(){return pendingLayer;},get clicks(){return clicks;},show(v){showDetail=v;},settle(status){result={...result,status};}};
}

test('startup cancels saved-pin autofocus and waits for ground layer commit without overriding later user choices',()=>{
  const f=fixture();
  // Model a new page with saved underground pins already restored.
  f.props.map.layers=[{code:'underground',target:'260815_b1f'},{code:'ground',target:'260815'}];
  f.props.map.regions=[{x:2840,y:5198},{x:NaN,y:2}];
  f.props.layerTarget='260815_b1f';delete f.ctx.window.__overlayModern;
  assert.equal(vm.runInContext(`(${installModernMap.toString()})()`,f.ctx),false);
  const api=f.ctx.window.__overlayModern;
  assert.equal(api.context(),null);assert.equal(f.pendingLayer,'260815');assert.ok(f.cancelRestore>0);
  f.props.layerTarget='260815';
  assert.equal(api.context().target,'260815');
  assert.deepEqual(JSON.parse(JSON.stringify(api.context().regionSeeds)),[{x:3840,y:7198}]);
  const calls=f.cancelRestore;
  f.props.layerTarget='260815_b1f';
  assert.equal(api.context().target,'260815_b1f','explicit underground choice after initialization is preserved');
  assert.equal(f.cancelRestore,calls,'health polling must not reinitialize the map');
});

test('missing layer control waits safely instead of starting underground terrain tracking',()=>{
  const f=fixture();f.props.map.layers=[{code:'ground',target:'260815'}];f.props.layerTarget='260815_b1f';
  delete f.header.__reactFiber$test.memoizedProps.onLayerChange;delete f.ctx.window.__overlayModern;
  assert.equal(vm.runInContext(`(${installModernMap.toString()})()`,f.ctx),false);
  assert.equal(f.ctx.window.__overlayModern.context(),null);
});
test('modern map resolves the committed React tree and reads the real tile source',()=>{
  const f=fixture();assert.equal(f.installed,true);assert.equal(f.api.context().tileVersion,2);
  f.root.stateNode.current={};f.f.alternate={memoizedProps:{...f.props,layerTarget:'new'},memoizedState:f.f.memoizedState};
  assert.equal(f.api.context().target,'new');
});
test('terrain and pin opacity are independent and position is projected into the viewport',()=>{
  const f=fixture();assert.equal(f.api.appearance(.2,.8,.75),true);assert.equal(f.panes.tilePane.style.opacity,'0.2');assert.equal(f.panes.markerPane.style.opacity,'0.8');assert.equal(f.body.style.background,'transparent');
  f.api.viewport({x:3000,y:4000,scale:83.7},true,false);
  assert.ok(Math.abs(f.map.getCenter().lat-(4000-50/.837))<1e-8);
  f.api.position({x:3000,y:4000},false);const dot=f.children.at(-1);assert.ok(Math.abs(parseFloat(dot.style.top)-350)<1e-6);assert.equal(dot.style.left,'400px');
  assert.ok(Math.abs(f.api.diagnostics().scale-83.7)<1e-8);
  f.api.viewport({x:3000,y:4000,scale:1200},true,false);assert.ok(f.map.getZoom()<=f.map.options.maxZoom);
  f.api.viewport({x:3000,y:4000,scale:20},true,false);assert.ok(f.map.getZoom()>=f.map.options.minZoom);
});
test('manual navigation pauses follow, with explicit force to resume',()=>{
  const f=fixture();f.show(false);f.api.pan({panX:40,panY:20,zoom:10,x:200,y:200});
  assert.equal(f.api.viewport({x:10,y:20,scale:100}).paused,true);
  assert.equal(f.api.position({x:10,y:20},true,true).paused,false);assert.equal(f.map.getCenter().lng,10);
});

test('viewport holds subpixel pan and zoom noise but follows accumulated motion and forced alignment',()=>{
  const f=fixture();f.show(false);
  f.api.viewport({x:3000,y:4000,scale:100},true,false);
  for(const sign of [-1,1,-1,1]){
    const r=f.api.viewport({x:3000+sign*.5,y:4000+sign*.5,scale:100+sign*.1},false,false);
    assert.equal(r.stabilized,true);assert.equal(f.map.getCenter().lng,3000);assert.equal(f.map.getZoom(),2);
  }
  for(const x of [3000.4,3000.8,3001.2])f.api.viewport({x,y:4000,scale:100},false,false);
  assert.equal(f.map.getCenter().lng,3000);
  f.api.viewport({x:3001.6,y:4000,scale:100},false,false);assert.equal(f.map.getCenter().lng,3001.6);
  f.api.viewport({x:3001.7,y:4000,scale:100.1},true,false);
  assert.equal(f.map.getCenter().lng,3001.7);assert.ok(f.map.getZoom()>2);
  f.api.viewport({x:3100,y:4100,scale:120},false,false);assert.equal(f.map.getCenter().lng,3100);
  assert.ok(Math.abs(f.api.diagnostics().scale-120)<1e-8);
});
test('results from a previous world or layer cannot move or paint the new map',()=>{
  const f=fixture();
  assert.equal(f.api.position({x:10,y:20,mapCode:'frost-moon'},true,true).ok,false);
  assert.equal(f.api.viewport({x:10,y:20,scale:100,mapCode:'teyvat',mapTarget:'260815_b1f'},true,false).ok,false);
  assert.equal(f.api.minimap({matrix:[1,0,960,0,1,1970],width:100,height:100,mapCode:'frost-moon'}).length,0);
  assert.equal(f.map.getCenter().lng,3000);
});
test('minimap uses map-relative positions and excludes completed, underground and reference pins',async()=>{
  const f=fixture();f.pin.points.push({...f.point,id:'done',state:true},{...f.point,id:'under',tag:['지하']});f.props.pins.push({...f.pin,referenceOnly:true});
  const pins=f.api.minimap({matrix:[1,0,960,0,1,1970],width:100,height:100});assert.equal(pins.length,1);assert.equal(pins[0].x,1010);assert.equal(pins[0].y,2020);
  const nearby=await f.api.loot('list',{x:1010,y:2020});assert.equal(nearby.candidates.length,1);
});
test('completion waits for server success, never accepts optimistic state, and supports undo',async()=>{
  const f=fixture(),selected=await f.api.adapter('select');let settled=false;
  const pending=f.api.adapter('complete',selected.target,true).then(r=>{settled=true;return r;});
  assert.equal(f.point.state,true);assert.equal(settled,false);f.settle('success');const saved=await pending;assert.equal(saved.ok,true);assert.equal(f.clicks,1);
  const undo=f.api.adapter('complete',saved.target,false);f.settle('success');assert.equal((await undo).target.done,false);assert.equal(f.clicks,2);
});
test('rejected saves and changed selections never report success or submit extra writes',async()=>{
  const f=fixture(),target=(await f.api.adapter('select')).target;
  assert.equal((await f.api.adapter('complete',{key:'other'})).ok,false);assert.equal(f.clicks,0);
  f.detailProps.authenticated=false;assert.equal((await f.api.adapter('complete',target)).ok,false);assert.equal(f.clicks,0);
  f.detailProps.authenticated=true;const pending=f.api.adapter('complete',target);f.settle('error');assert.equal((await pending).ok,false);assert.equal(f.clicks,1);
});
test('tile source accepts both new layouts, separates caches and rejects untrusted sources',()=>{
  const base={modern:true,type:'teyvat',target:'260815',tileBaseUrl:'https://assets.gamedot.org/maps/teyvat/tiles',tileVersion:2,mapSize:27600};
  const a=tileSource(base);assert.equal(tileUrl(a,100,71,39),'https://assets.gamedot.org/maps/teyvat/tiles/260815/genshin_100_71_39.jpeg?v=2');
  const b=tileSource({...base,type:'frost-moon',target:'20260705',tileBaseUrl:'https://assets.gamedot.org/legacy/maps/frost-moon',tileVersion:0,mapSize:12800});assert.ok(tileUrl(b,25,5,5).endsWith('/20260705/genshin_25_5_5.jpeg'));
  assert.notEqual(tileCacheKey(a,25,5,5),tileCacheKey({...a,tileVersion:3},25,5,5));
  for(const change of [{tileBaseUrl:'https://evil.example/maps/teyvat'},{target:'../../x'},{mapSize:NaN},{type:'../teyvat'}])assert.equal(tileSource({...base,...change}),null);
});
