'use strict';
class LootGuard {
  constructor(){this.reset();this.last=null;}
  reset(){this.hits=0;this.firstAt=0;this.lastAt=0;}
  sample(detected,position,now=Date.now()){
    if(!detected||!position||position.stale||!Number.isFinite(position.x)||!Number.isFinite(position.y)||!Number.isFinite(position.at)||now-position.at>2500||now<position.at){this.reset();return null;}
    if(now-this.lastAt>1000){this.hits=0;this.firstAt=now;}
    this.lastAt=now;this.hits++;
    if(this.hits<2||now-this.firstAt<200)return null;
    if(this.last&&now-this.last.at<60000&&Math.hypot(position.x-this.last.x,position.y-this.last.y)<80)return null;
    this.last={x:position.x,y:position.y,at:now};this.reset();return {...this.last};
  }
}
module.exports={LootGuard};
