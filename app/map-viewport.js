'use strict';
function viewportTransform(matrix, origin, frame) {
  const [a,b,tx,c,d,ty]=matrix;
  // Full maps are north-up. Do not turn a rotated minimap match into a viewport.
  if(a<=0||d<=0||Math.abs(b/a)>.025||Math.abs(c/d)>.025||Math.abs(a/d-1)>.04)return null;
  const scale=origin.worldPerPixel??2;
  return {matrix:[scale*a,scale*b,origin.x+scale*(tx-a*frame.left-b*frame.top),scale*c,scale*d,origin.y+scale*(ty-c*frame.left-d*frame.top)],width:frame.fullWidth,height:frame.fullHeight};
}
function projectViewport(viewport, display, windowBounds, view, zoom=1) {
  if(!viewport||!Array.isArray(viewport.matrix)||viewport.matrix.length!==6)return null;
  const m=viewport.matrix;
  if(m.some(v=>!Number.isFinite(v))||viewport.width<=0||viewport.height<=0||display.width<=0||display.height<=0||zoom<=0)return null;
  const px=viewport.width/display.width,py=viewport.height/display.height;
  const sx=m[0]*px,sy=m[4]*py;
  if(sx<=0||sy<=0||Math.abs(sx/sy-1)>.04)return null;
  const x=(windowBounds.x+view.x+view.width/2-display.x)*px;
  const y=(windowBounds.y+view.y+view.height/2-display.y)*py;
  const scale=100/((sx+sy)/2*zoom);
  if(scale<20||scale>1200)return null;
  const target={x:m[0]*x+m[1]*y+m[2],y:m[3]*x+m[4]*y+m[5],scale};
  if(viewport.fast)target.fast=true;
  return target;
}
class ViewportGuard {
  constructor(){this.previous=null;}
  accept(value,at=Date.now(),evidence=null){
    const previous=this.previous;
    this.previous=value?{value,at}:null;
    const m=value?.matrix;
    const strong=evidence&&evidence.inliers>=120&&evidence.matches>=evidence.inliers&&evidence.inliers/evidence.matches>=.65&&evidence.coverageX>=.4&&evidence.coverageY>=.4&&evidence.cells>=8;
    // A well-distributed terrain match can reacquire after a large zoom without
    // waiting for a second expensive scan; weak matches still require confirmation.
    if(strong&&Array.isArray(m)&&m.length===6&&m.every(Number.isFinite)&&m[0]>0&&m[4]>0&&Math.abs(m[1]/m[0])<.025&&Math.abs(m[3]/m[4])<.025&&Math.abs(m[0]/m[4]-1)<.04)return {...value,at};
    if(!value||!previous||at-previous.at>6500)return null;
    const a=value.matrix,b=previous.value.matrix;
    if(value.width!==previous.value.width||value.height!==previous.value.height)return null;
    const ratioX=a[0]/b[0],ratioY=a[4]/b[4];
    if(ratioX<.5||ratioX>2||ratioY<.5||ratioY>2)return null;
    // Map motion is not player motion: compare visible world regions, not a
    // fixed player-sized displacement or the affine origin (which moves on zoom).
    const region=m=>({x:m[0]*value.width/2+m[1]*value.height/2+m[2],y:m[3]*value.width/2+m[4]*value.height/2+m[5],span:Math.hypot(value.width*Math.hypot(m[0],m[3]),value.height*Math.hypot(m[1],m[4]))});
    const current=region(a),last=region(b);
    if(Math.hypot(current.x-last.x,current.y-last.y)>Math.min(current.span,last.span)*.65)return null;
    return {...value,at};
  }
}
function applyMapViewport(target,force=false,interactive=true){
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.viewport(target,force,interactive);
  if(!target||typeof MAPS_Type==='undefined'||MAPS_Type!=='teyvat'||String(MAPS_Target).includes('b1f')||typeof objectViewer==='undefined')return {ok:false};
  const panel=document.getElementById('mapsPointPanel');
  if(interactive&&!force&&(window.__overlayPanUntil>Date.now()||panel?.getAttribute('data-view')==='open')){window.__overlayMotion?.cancel();return {ok:true,paused:true};}
  if(!Number.isFinite(target.scale)||target.scale<20||target.scale>1200)return {ok:false};
  // Keep GameDot's native 20..300 scale while extending only its map surface.
  // The surrounding panels and controller pointer stay at their normal size.
  let surfaceZoom=window.__overlaySurfaceZoom||1;
  while(target.scale/surfaceZoom>300)surfaceZoom*=2;
  while(surfaceZoom>1&&target.scale/(surfaceZoom/2)<270)surfaceZoom/=2;
  if((window.__overlaySurfaceZoom||1)!==surfaceZoom){
    window.__overlayMotion?.cancel();
    objectViewer.style.zoom=String(surfaceZoom);
    objectViewer.style.width=`${100/surfaceZoom}vw`;
    objectViewer.style.height=`${100/surfaceZoom}vh`;
    window.__overlaySurfaceZoom=surfaceZoom;
    window.__overlayPinSizing?.update(MAPS_Scale);
    force=true;
  }
  target={...target,scale:target.scale/surfaceZoom};
  if(window.__overlayMotion)return window.__overlayMotion.move(target,force);
  if(Math.abs(MAPS_Scale-target.scale)>.08)drawMapsScale(target.scale);
  objectViewer.scrollLeft=target.x*(MAPS_Scale/100)-objectViewer.clientWidth/2;
  objectViewer.scrollTop=target.y*(MAPS_Scale/100)-objectViewer.clientHeight/2;
  drawMapsLayer(false);
  return {ok:true,scale:MAPS_Scale,center:{x:(objectViewer.scrollLeft+objectViewer.clientWidth/2)/(MAPS_Scale/100),y:(objectViewer.scrollTop+objectViewer.clientHeight/2)/(MAPS_Scale/100)}};
}
module.exports={viewportTransform,projectViewport,ViewportGuard,applyMapViewport};
