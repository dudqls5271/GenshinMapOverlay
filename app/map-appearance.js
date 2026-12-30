'use strict';
function applyMapAppearance(terrain,pins,positionScale=.75){
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.appearance(terrain,pins,positionScale);
  if(!Number.isFinite(terrain)||!Number.isFinite(pins))return false;
  // Inserting CSS alone is not success when a redesign removed its targets.
  if(!document.getElementById('mapsLayerBackground')||!document.getElementById('mapsLayerPoint'))return false;
  window.__overlayPositionScale=Number.isFinite(positionScale)?Math.max(.4,Math.min(1.2,positionScale)):.75;
  window.__overlayPositionSizing?.update(window.__overlayMotion?.current?.scale);
  let style=document.getElementById('overlay-layer-opacity');
  if(!style){style=document.createElement('style');style.id='overlay-layer-opacity';document.head.appendChild(style);}
  style.textContent=`html,body,#mapsViewer,#mapsLayer{background:transparent!important;}#mapsLayerBackground{opacity:${Math.max(0,Math.min(1,terrain))}!important;}#mapsLayerPoint{opacity:${Math.max(0,Math.min(1,pins))}!important;}`;
  if(!window.__overlayPinSizing&&typeof drawMapsScale==='function'&&typeof drawPinObject==='function'&&typeof objectLayerPin!=='undefined'){
    const tracked=new WeakMap();
    let currentScale=MAPS_Scale,lastZoom=0;
    function sizePin(pin,base,zoom){
      const size=Math.max(16,Math.min(40,base*.7*Math.sqrt(zoom)));
      pin.style.transform=pin.style.transform.replace(/scale\([^)]*\)/gi,`scale(${size/base/zoom})`);
    }
    function register(pin){
      if(!pin||pin.classList.contains('text')||pin.classList.contains('group'))return;
      const base=parseFloat(pin.style.width);
      if(!Number.isFinite(base)||base<=0)return;
      tracked.set(pin,base);
      sizePin(pin,base,currentScale/100*(window.__overlaySurfaceZoom||1));
    }
    function update(scale=MAPS_Scale){
      currentScale=scale;
      const zoom=scale/100*(window.__overlaySurfaceZoom||1);
      window.__overlayPositionSizing?.update(scale);
      if(!Number.isFinite(zoom)||zoom<=0||zoom===lastZoom)return;
      lastZoom=zoom;
      // Only icon transforms change; world coordinates and the parent map remain untouched.
      // Enumerate live pins only; detached DOM nodes are not strongly retained.
      for(const pin of objectLayerPin.getElementsByClassName('maps-point')){
        const base=tracked.get(pin);
        if(!pin.isConnected||!base)continue;
        sizePin(pin,base,zoom);
      }
    }
    function normalizePins(){
      MAPS_PointScale=1;
      update();
      for(const pin of objectLayerPin.getElementsByClassName('maps-point')){
        register(pin);
      }
    }
    const originalPin=drawPinObject;
    drawPinObject=function(...args){const pin=originalPin.apply(this,args);if(!args[0])register(pin);return pin;};
    const original=drawMapsScale;
    drawMapsScale=function(...args){
      const callback=args[1];
      if(typeof callback==='function')args[1]=function(...values){normalizePins();return callback.apply(this,values);};
      const result=original.apply(this,args);
      normalizePins();
      return result;
    };
    window.__overlayPinSizing={update};
    normalizePins();
  }
  return true;
}
module.exports={applyMapAppearance};
