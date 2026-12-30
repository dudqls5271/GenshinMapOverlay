'use strict';
class MouseActivity {
  constructor(timeout=800){this.timeout=timeout;this.previous=null;this.lastMoved=-Infinity;}
  update(point,now){
    if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y))return false;
    if(this.previous&&(point.x!==this.previous.x||point.y!==this.previous.y))this.lastMoved=now;
    this.previous={x:point.x,y:point.y};
    return now-this.lastMoved<this.timeout;
  }
}
function cursorInView(point, windowBounds, viewBounds, zoom=1) {
  const x=point.x-windowBounds.x-viewBounds.x,y=point.y-windowBounds.y-viewBounds.y;
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(zoom)||zoom<=0||x<0||y<0||x>=viewBounds.width||y>=viewBounds.height)return null;
  return {x:x/zoom,y:y/zoom};
}
function drawOverlayCursor(point) {
  let cursor=document.getElementById('overlay-mouse-pointer');
  if(!point){if(cursor)cursor.remove();return;}
  if(!cursor){
    cursor=document.createElement('div');cursor.id='overlay-mouse-pointer';cursor.setAttribute('aria-hidden','true');
    cursor.style.cssText='position:fixed;left:0;top:0;width:23px;height:30px;z-index:2147483647;pointer-events:none;filter:drop-shadow(1px 0 0 #111) drop-shadow(-1px 0 0 #111) drop-shadow(0 1px 0 #111) drop-shadow(0 -1px 0 #111);';
    const arrow=document.createElement('div');
    arrow.style.cssText='width:100%;height:100%;background:#fff;clip-path:polygon(0 0,0 83%,25% 65%,45% 100%,62% 91%,43% 59%,83% 59%);pointer-events:none;';
    cursor.appendChild(arrow);document.documentElement.appendChild(cursor);
  }
  cursor.style.transform=`translate(${point.x}px,${point.y}px)`;
}
if(typeof module!=='undefined')module.exports={cursorInView,drawOverlayCursor,MouseActivity};
