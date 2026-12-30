'use strict';
const axis=value=>Number.isFinite(value)?Math.max(-1,Math.min(1,value)):0;
function stick(value){value=axis(value);return Math.abs(value)<.22?0:Math.sign(value)*((Math.abs(value)-.22)/.78)**1.4;}
class PadNavigation {
  constructor(){this.reset();}
  reset(){this.owner=null;this.armed=false;this.buttons=0;this.at=0;this.zoomAt=-Infinity;}
  update(input,bounds,point,now=Date.now()){
    if(!input.active){this.reset();return null;}
    if(this.owner!==null&&this.owner!==input.index)return null;
    const buttons=input.buttons&0xffff,lx=stick(input.lx),ly=stick(input.ly),rx=stick(input.rx),ry=stick(input.ry),lt=Math.max(0,axis(input.lt)),rt=Math.max(0,axis(input.rt));
    if(this.owner===null)this.owner=input.index;
    if(!this.armed){this.buttons=buttons;this.at=now;if(!buttons&&!lx&&!ly&&!rx&&!ry&&lt<.2&&rt<.2)this.armed=true;return null;}
    const dt=Math.max(0,Math.min(60,now-this.at))/1000;
    this.at=now;
    const pressed=buttons&~this.buttons;this.buttons=buttons;
    if(pressed&0x2000)return {close:true};
    if(pressed&0x8000)return buttons&0x1000?null:{complete:true};
    const dx=(rx+((buttons&8)?1:0)-((buttons&4)?1:0))*700*dt;
    const dy=(ry+((buttons&2)?1:0)-((buttons&1)?1:0))*700*dt;
    let zoom=0;
    if(Math.abs(rt-lt)>.35&&now-this.zoomAt>=180){zoom=rt>lt?10:-10;this.zoomAt=now;}
    const result={point:{x:Math.max(2,Math.min(bounds.width-4,point.x+dx)),y:Math.max(2,Math.min(bounds.height-4,point.y+dy))},panX:lx*850*dt,panY:ly*850*dt,zoom,click:Boolean(pressed&0x1000),locate:Boolean(pressed&0x4000)};
    return dx||dy||lx||ly||zoom||result.click||result.locate?result:null;
  }
}
function panPadMap(command){
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.pan(command);
  if(typeof objectViewer==='undefined'||!objectViewer)return false;
  window.__overlayMotion?.cancel();
  window.__overlayPanUntil=Date.now()+10000;
  if(command.zoom&&typeof drawMapsScale==='function')drawMapsScale(Math.max(20,Math.min(300,MAPS_Scale+command.zoom)));
  if(command.panX||command.panY){
    let element=document.elementFromPoint(command.x,command.y),scroller=null;
    while(element&&element!==document.documentElement&&element!==objectViewer){
      const css=getComputedStyle(element);
      if((/auto|scroll/.test(css.overflowY)&&element.scrollHeight>element.clientHeight)||(/auto|scroll/.test(css.overflowX)&&element.scrollWidth>element.clientWidth)){scroller=element;break;}
      element=element.parentElement;
    }
    const target=scroller||objectViewer;
    const surfaceZoom=target===objectViewer?(window.__overlaySurfaceZoom||1):1;
    target.scrollLeft+=command.panX/surfaceZoom;target.scrollTop+=command.panY/surfaceZoom;
  }
  if(typeof drawMapsLayer==='function')drawMapsLayer(false);
  return true;
}
module.exports={PadNavigation,panPadMap};
