'use strict';
// Serialized into the site's main world. No Node, Electron, credentials or API
// transport are exposed. Leaflet and React remain owned by the site's page.
function installModernMap(){
  if(window.__overlayModern?.version===2)return Boolean(window.__overlayModern.context());
  function committed(f){let r=f;while(r?.return)r=r.return;return r?.stateNode?.current&&r.stateNode.current!==r?(f.alternate||f):f;}
  function ancestors(element){
    const result=[];let f=element?.[Object.keys(element).find(k=>k.startsWith('__reactFiber$'))];
    for(let i=0;f&&i<35;i++,f=f.return)result.push(committed(f));
    return result;
  }
  function hooks(f){const result=[];let h=f?.memoizedState;for(let i=0;h&&i<120;i++,h=h.next)result.push(h.memoizedState);return result;}
  function resolve(){
    const element=document.querySelector('.leaflet-container');if(!element)return null;
    for(const f of ancestors(element)){
      const props=f.memoizedProps;
      if(!props?.map?.tileBaseUrl||!Array.isArray(props.pins))continue;
      const map=hooks(f).map(v=>v?.current).find(v=>typeof v?.getCenter==='function'&&typeof v.setView==='function'&&v.getContainer()===element);
      if(map&&map._loaded)return {element,map,props};
    }
    return null;
  }
  const initializedMaps=new WeakSet();
  function initializeLayer(c){
    if(initializedMaps.has(c.map))return true;
    // The site's restore effect focuses the first saved pin, including its
    // underground layer. Cancel that effect using its own interaction handler.
    const owner=ancestors(c.element).map(f=>f.memoizedProps).find(p=>p&&Object.hasOwn(p,'data-map-panel-open')&&typeof p.onPointerDownCapture==='function');
    owner?.onPointerDownCapture();
    const ground=c.props.map.layers?.find(l=>l.code==='ground');
    if(ground&&ground.target!==c.props.layerTarget){
      const header=document.querySelector('[data-tour="maps-head"]');
      const control=ancestors(header).map(f=>f.memoizedProps).find(p=>p?.map?.code===c.props.map.code&&typeof p.onLayerChange==='function');
      if(!control)return false;
      control.onLayerChange(ground.target);
      // Wait for React to commit before exposing a terrain source to tracking.
      return false;
    }
    if(ground&&!owner)return false;
    initializedMaps.add(c.map);
    return true;
  }
  function context(){
    const c=resolve();if(!c)return null;
    if(!initializeLayer(c))return null;
    const {map,props:p}=c,m=p.map,center=map.getCenter();
    if(!Number.isFinite(m.relativeX)||!Number.isFinite(m.relativeY)||m.tileBlock!==256)return null;
    return {modern:true,type:m.code,target:p.layerTarget,x:center.lng,y:center.lat,tileBaseUrl:m.tileBaseUrl,tileVersion:m.tileVersion||0,mapSize:m.size,
      regionSeeds:(m.regions||[]).filter(r=>Number.isFinite(r.x)&&Number.isFinite(r.y)).map(r=>({x:r.x+m.relativeX,y:r.y+m.relativeY}))};
  }
  let appearance=null,bound=null,dot=null,position=null,positionMap=null,observer=null,frame=0;
  const backgrounds=new WeakMap(),pinSizes=new WeakMap();
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  function decorate(){
    frame=0;const c=resolve();if(!c||!appearance)return;
    for(let e=c.element;e;e=e.parentElement){if(!backgrounds.has(e))backgrounds.set(e,e.style.background);e.style.background='transparent';}
    for(const name of ['tilePane','markerPane','completedMarkerPane']){
      const pane=c.map.getPane(name);if(pane)pane.style.opacity=String(name==='tilePane'?appearance.terrain:appearance.pins);
    }
    const scale=c.map.options.crs.scale(c.map.getZoom());
    for(const pin of c.element.querySelectorAll('.leaflet-marker-icon[role="button"]')){
      const base=pinSizes.get(pin)??parseFloat(pin.style.width),child=pin.firstElementChild;
      if(!child||!Number.isFinite(base)||base<=0)continue;
      pinSizes.set(pin,base);
      const size=clamp(base*.7*Math.sqrt(scale),16,40),ratio=size/base;
      pin.style.width=pin.style.height=size+'px';pin.style.marginLeft=pin.style.marginTop=(-size/2)+'px';
      child.style.transform=`scale(${ratio})`;child.style.transformOrigin='top left';
    }
    drawPosition(c);
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(decorate);}
  function bind(c){
    if(bound===c.map)return;
    if(bound)bound.off('move zoom resize',schedule);
    observer?.disconnect();dot?.remove();dot=null;position=null;
    bound=c.map;bound.on('move zoom resize',schedule);
    observer=new MutationObserver(schedule);observer.observe(c.element,{childList:true,subtree:true});
    for(const event of ['pointerdown','wheel'])c.element.addEventListener(event,e=>{if(e.isTrusted)window.__overlayPanUntil=Date.now()+10000;},{passive:true});
    // Fractional scale is necessary to align with the game's smooth map zoom.
    c.map.options.zoomSnap=0;c.map.options.minZoom=Math.min(c.map.options.minZoom,Math.log2(.2)+2);c.map.options.maxZoom=Math.max(c.map.options.maxZoom,Math.log2(12)+2);
    window.__overlayMotion={cancel:()=>bound?.stop()};
  }
  function prepare(){const c=resolve();if(!c)return {ok:false};bind(c);c.map.invalidateSize({pan:false});decorate();return {ok:true,scale:c.map.options.crs.scale(c.map.getZoom())*100};}
  function applyAppearance(terrain,pins,positionScale=.75){
    if(!Number.isFinite(terrain)||!Number.isFinite(pins))return false;
    appearance={terrain:clamp(terrain,0,1),pins:clamp(pins,0,1),positionScale:Number.isFinite(positionScale)?clamp(positionScale,.4,1.2):.75};
    const c=resolve();if(!c)return false;bind(c);decorate();return true;
  }
  function paused(force,interactive=true){return interactive&&!force&&(window.__overlayPanUntil>Date.now()||Boolean(document.querySelector('[data-tour="maps-found"]')));}
  function sameMap(c,value){return (!value?.mapCode||value.mapCode===c.props.map.code)&&(!value?.mapTarget||String(value.mapTarget)===String(c.props.layerTarget));}
  function viewport(target,force=false,interactive=true){
    const c=resolve();if(!c||!sameMap(c,target)||![target?.x,target?.y,target?.scale].every(Number.isFinite)||target.scale<20||target.scale>1200)return {ok:false};
    bind(c);if(paused(force,interactive)){c.map.stop();return {ok:true,paused:true};}
    const rect=c.element.getBoundingClientRect(),currentScale=c.map.options.crs.scale(c.map.getZoom()),current=c.map.getCenter();
    // Compare against the displayed pose, not the previous measurement. This
    // rejects subpixel noise without swallowing a series of slow real moves.
    const zoomError=Math.abs(target.scale/100/currentScale-1)*Math.hypot(rect.width,rect.height)/2;
    const scale=!force&&zoomError<1.5?currentScale:target.scale/100;
    // Tracker targets the WebContents center; Leaflet may occupy only part of it.
    let x=target.x+(rect.left+rect.width/2-innerWidth/2)/scale;
    let y=target.y+(rect.top+rect.height/2-innerHeight/2)/scale;
    if(!force&&Math.hypot(x-current.lng,y-current.lat)*scale<1.5){x=current.lng;y=current.lat;}
    const stabilized=x===current.lng&&y===current.lat&&scale===currentScale;
    if(!stabilized){c.map.stop();c.map.setView([y,x],c.map.options.crs.zoom(scale),{animate:false});decorate();}
    const center=c.map.getCenter();return {ok:true,stabilized,scale:c.map.options.crs.scale(c.map.getZoom())*100,center:{x:center.lng,y:center.lat}};
  }
  function drawPosition(c){
    if(!position||positionMap!==`${c.props.map.code}:${c.props.layerTarget}`){dot?.remove();dot=null;return;}
    if(!dot){dot=document.createElement('div');dot.id='overlay-current-position';dot.title='현재 위치';dot.style.cssText='position:absolute;z-index:650;pointer-events:none;box-sizing:border-box;border:2px solid white;border-radius:50%;background:#04bdd6;transform:translate(-50%,-50%);';c.element.appendChild(dot);}
    const p=c.map.latLngToContainerPoint([position.y,position.x]);
    const size=clamp(28*Math.sqrt(c.map.options.crs.scale(c.map.getZoom())),16,40)*(appearance?.positionScale??.75);
    dot.style.left=p.x+'px';dot.style.top=p.y+'px';dot.style.width=dot.style.height=size+'px';dot.style.opacity=position.stale?'.4':'1';
  }
  function updatePosition(value,follow,force=false){
    const c=resolve();if(!c||!sameMap(c,value)||![value?.x,value?.y].every(Number.isFinite))return {ok:false};bind(c);
    position=value;positionMap=`${c.props.map.code}:${c.props.layerTarget}`;const hold=paused(force);
    if(follow&&!hold&&!value.stale)c.map.setView([value.y,value.x],c.map.getZoom(),{animate:false});
    drawPosition(c);const p=c.map.getCenter();return {ok:true,paused:hold,center:{x:p.lng,y:p.lat},marker:{x:value.x,y:value.y}};
  }
  function pan(command){
    const c=resolve();if(!c)return false;bind(c);c.map.stop();window.__overlayPanUntil=Date.now()+10000;
    if(command.zoom){const scale=clamp(c.map.options.crs.scale(c.map.getZoom())*100+command.zoom,25,1200);c.map.setZoom(c.map.options.crs.zoom(scale),{animate:false});}
    if(command.panX||command.panY){
      let e=document.elementFromPoint(command.x,command.y),scroll=null;
      while(e&&e!==document.documentElement&&e!==c.element){const s=getComputedStyle(e);if((/auto|scroll/.test(s.overflowY)&&e.scrollHeight>e.clientHeight)||(/auto|scroll/.test(s.overflowX)&&e.scrollWidth>e.clientWidth)){scroll=e;break;}e=e.parentElement;}
      if(scroll){scroll.scrollLeft+=command.panX||0;scroll.scrollTop+=command.panY||0;}else c.map.panBy([command.panX||0,command.panY||0],{animate:false});
    }
    decorate();return true;
  }
  const key=(code,pin,point)=>JSON.stringify([String(code),String(pin.server),String(point.id)]);
  function points(pattern){
    const c=resolve();if(!c||c.props.editMode||c.props.selectMode)return [];
    const result=[],m=c.props.map,underground=m.layers?.find(l=>l.target===c.props.layerTarget)?.code==='underground'||String(c.props.layerTarget).includes('b1f');
    for(const pin of c.props.pins){
      if(pin.referenceOnly||pin.mapCode!==m.code||!pin.server||!pattern.test(`${pin.name} ${pin.wikiGroup?.name||''}`))continue;
      for(const [index,point] of (pin.points||[]).entries()){
        if(!point.id||Boolean(point.tag?.includes('지하'))!==underground||![point.x,point.y].every(Number.isFinite))continue;
        result.push({key:key(m.code,pin,point),name:pin.name,number:point.order??index+1,x:point.x+m.relativeX,y:point.y+m.relativeY,done:Boolean(point.state),server:pin.server,id:point.id});
      }
    }
    return result;
  }
  function minimap(frame){
    const cxt=resolve();if(!cxt||!sameMap(cxt,frame))return [];
    if(!frame?.matrix||frame.matrix.length!==6||!frame.matrix.every(Number.isFinite)||![frame.width,frame.height].every(Number.isFinite))return [];
    const [a,b,tx,c,d,ty]=frame.matrix,cx=a*frame.width/2+b*frame.height/2+tx,cy=c*frame.width/2+d*frame.height/2+ty;
    const radius=(Math.hypot(a,c)*frame.width+Math.hypot(b,d)*frame.height)/2;
    return points(/상자|chest/i).filter(p=>!p.done&&Math.hypot(p.x-cx,p.y-cy)<=radius).map(({x,y})=>({x,y}));
  }
  function detail(){
    const button=document.querySelector('[data-tour="maps-found"]');if(!button)return null;
    for(const f of ancestors(button))if(f.memoizedProps?.pin&&f.memoizedProps?.point&&typeof f.memoizedProps.onStateChange==='function')return {button,f,props:f.memoizedProps};
    return null;
  }
  const fail=message=>({ok:false,message});
  async function adapter(action,expected,desired=true){
    const c=resolve(),d=detail();if(!c||c.props.editMode||c.props.selectMode)return fail('지도 편집 중에는 사용할 수 없어요.');
    if(!d)return fail('지도에서 상자 핀을 먼저 선택해 주세요.');
    const {pin,point,mapCode,authenticated}=d.props;
    if(pin.referenceOnly||mapCode!==c.props.map.code)return fail('지원하지 않는 핀이에요.');
    const target={key:key(mapCode,pin,point),name:String(pin.name).slice(0,180),done:Boolean(point.state)};
    if(action==='select')return {ok:true,target};
    if(action!=='complete'||typeof desired!=='boolean'||expected?.key!==target.key)return fail('선택한 핀이 바뀌었어요. 대상을 다시 지정해 주세요.');
    if(!authenticated)return fail('게임닷 로그인이 필요해요.');
    if(target.done===desired)return {ok:true,changed:false,target};
    if(d.button.disabled)return fail('이전 저장이 진행 중이에요.');
    const observers=hooks(d.f).filter(v=>typeof v?.getCurrentResult==='function'&&typeof v?.mutate==='function');
    if(!observers.length)return fail('게임닷 저장 결과 연결을 확인하지 못했어요.');
    const before=observers.map(o=>o.getCurrentResult());
    // Use the site's own authenticated mutation; never treat optimistic UI as a save.
    d.button.click();const deadline=Date.now()+9000;
    while(Date.now()<deadline){
      for(const [i,o] of observers.entries()){
        const r=o.getCurrentResult(),v=r.variables;
        if(r===before[i]||String(v?.pin)!==String(pin.server)||String(v?.point)!==String(point.id)||v.state!==desired)continue;
        if(r.status==='success')return {ok:true,changed:true,target:{...target,done:desired}};
        if(r.status==='error')return fail('게임닷에서 완료 저장을 거절했어요. 로그인과 연결 상태를 확인해 주세요.');
      }
      await new Promise(r=>setTimeout(r,100));
    }
    return fail('저장 결과를 확인하지 못했어요. 지도에서 상태를 확인해 주세요.');
  }
  async function loot(action,pos,expected){
    const cxt=resolve();if(!cxt||!sameMap(cxt,pos))return fail('지도가 바뀌었어요. 위치를 다시 확인해 주세요.');
    if(![pos?.x,pos?.y].every(Number.isFinite))return fail('획득 위치를 확인하지 못했어요.');
    const candidates=points(/상자|선령|chest|seelie/i).map(p=>({...p,distance:Math.hypot(p.x-pos.x,p.y-pos.y)})).filter(p=>p.distance<=80).sort((a,b)=>a.distance-b.distance);
    if(action==='list')return {ok:true,candidates:candidates.filter(p=>!p.done).slice(0,5)};
    const matches=candidates.filter(p=>p.key===expected?.key);
    if(action!=='confirm'||matches.length!==1)return fail('대상이 바뀌었어요. 지도에서 다시 확인해 주세요.');
    const target=matches[0];if(target.x!==expected.x||target.y!==expected.y)return fail('상자 위치가 변경됐어요.');
    if(target.done)return {ok:true,changed:false,target};
    resolve().props.onPointClick(target.server,target.id);
    const deadline=Date.now()+1500;
    while(Date.now()<deadline){const d=detail();if(d&&key(d.props.mapCode,d.props.pin,d.props.point)===target.key){const result=await adapter('complete',target,true);return result.ok?{...result,target:{...target,done:true}}:result;}await new Promise(r=>setTimeout(r,50));}
    return fail('상자 상세 화면을 열지 못했어요.');
  }
  function diagnostics(){const c=resolve();return c?{...context(),scale:c.map.options.crs.scale(c.map.getZoom())*100,viewer:c.element.getBoundingClientRect().toJSON(),inner:[innerWidth,innerHeight],hidden:document.hidden}:null;}
  window.__overlayModern={version:2,context,prepare,appearance:applyAppearance,viewport,position:updatePosition,pan,minimap,adapter,loot,diagnostics};
  return Boolean(context());
}
module.exports={installModernMap};
