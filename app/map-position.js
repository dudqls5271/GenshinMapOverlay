'use strict';
function updateMapPosition(position, follow, force = false) {
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.position(position,follow,force);
  if(typeof MAPS_Type==='undefined'||MAPS_Type!=='teyvat'||typeof MAPS_Target==='undefined'||String(MAPS_Target).includes('b1f')) return {ok:false,reason:'티바트 지상 지도에서 지원돼요.'};
  if(typeof objectViewer==='undefined'||typeof objectLayerPin==='undefined') return {ok:false};
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.y)) return {ok:false};
  let dot=document.getElementById('overlay-current-position');
  if(!dot) {
    dot=document.createElement('div');dot.id='overlay-current-position';dot.title='현재 위치';
    dot.style.cssText='position:absolute;z-index:100000;pointer-events:none;box-sizing:border-box;border:solid #fff;border-radius:50%;background:#04bdd6;transform:translate(-50%,-50%);';
    objectLayerPin.appendChild(dot);
  }
  dot.style.left=position.x+'px';dot.style.top=position.y+'px';
  if(!window.__overlayPositionSizing){
    window.__overlayPositionSizing={update(scale=MAPS_Scale){
      const marker=document.getElementById('overlay-current-position');
      const zoom=scale/100*(window.__overlaySurfaceZoom||1);
      if(!marker||!Number.isFinite(zoom)||zoom<=0)return;
      // Apply the user's size ratio after the chest-size zoom limits.
      const ratio=Number.isFinite(window.__overlayPositionScale)?Math.max(.4,Math.min(1.2,window.__overlayPositionScale)):.75;
      const size=Math.max(16,Math.min(40,28*Math.sqrt(zoom)))*ratio;
      marker.style.boxSizing='border-box';
      marker.style.width=marker.style.height=(size/zoom)+'px';
      marker.style.borderWidth=(Math.min(2,size/6)/zoom)+'px';
      marker.style.boxShadow='none';
    }};
  }
  window.__overlayPositionSizing.update(window.__overlayMotion?.current?.scale??MAPS_Scale);
  dot.style.opacity=position.stale?'.4':'1';
  const panel=document.getElementById('mapsPointPanel');
  const paused=!force&&(window.__overlayPanUntil>Date.now()||panel?.getAttribute('data-view')==='open');
  if(follow&&!paused&&!position.stale) {
    window.__overlayMotion?.cancel();
    setFocusPoint(position.x-MAPS_RelativeX,position.y-MAPS_RelativeY);
    drawMapsLayer(false);
  }
  return {ok:true,paused,center:{x:(objectViewer.scrollLeft+objectViewer.clientWidth/2)/(MAPS_Scale/100),y:(objectViewer.scrollTop+objectViewer.clientHeight/2)/(MAPS_Scale/100)},marker:{x:parseFloat(dot.style.left),y:parseFloat(dot.style.top)}};
}
function mapPositionContext() {
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.context();
  if(typeof MAPS_Type==='undefined'||typeof objectViewer==='undefined') return null;
  return {type:MAPS_Type,target:MAPS_Target,x:(objectViewer.scrollLeft+objectViewer.clientWidth/2)/(MAPS_Scale/100),y:(objectViewer.scrollTop+objectViewer.clientHeight/2)/(MAPS_Scale/100)};
}
function prepareMapView(seed) {
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.prepare(seed);
  if(typeof objectViewer==='undefined'||!objectViewer||typeof drawMapsScale!=='function')return {ok:false};
  if(!window.__overlayInitialized){
    window.__overlayPanUntil=0;
    objectViewer.addEventListener('pointerdown',e=>{if(e.isTrusted)window.__overlayPanUntil=Date.now()+10000;},{passive:true});
    objectViewer.addEventListener('wheel',e=>{if(e.isTrusted)window.__overlayPanUntil=Date.now()+10000;},{passive:true});
    drawMapsScale(60);
    if(MAPS_Type==='teyvat')setFocusPoint(seed.x-MAPS_RelativeX,seed.y-MAPS_RelativeY);
    window.__overlayInitialized=true;
  }
  if(objectViewer.scrollLeft===0&&objectViewer.scrollTop===0&&MAPS_Type==='teyvat'){
    objectViewer.scrollLeft=seed.x*(MAPS_Scale/100)-objectViewer.clientWidth/2;
    objectViewer.scrollTop=seed.y*(MAPS_Scale/100)-objectViewer.clientHeight/2;
  }
  if(typeof setResizeCheck==='function')setResizeCheck();
  drawMapsLayer(false);
  return {ok:true,scale:MAPS_Scale,tiles:objectLayerBase.querySelectorAll('img').length};
}
module.exports={updateMapPosition,mapPositionContext,prepareMapView};
