'use strict';
class PadModeGesture {
  constructor(){this.pads=new Map();}
  reset(){this.pads.clear();}
  update(input,now=Date.now()){
    if(!input.active){this.pads.delete(input.index);return {toggle:false,consume:false};}
    let pad=this.pads.get(input.index);
    if(!pad||now-pad.at>250){pad={armed:false,since:null,fired:false};this.pads.set(input.index,pad);}
    pad.at=now;
    const lt=Number.isFinite(input.lt)?input.lt:0,rt=Number.isFinite(input.rt)?input.rt:0;
    if(lt<.2&&rt<.2){pad.armed=true;pad.since=null;pad.fired=false;return {toggle:false,consume:false};}
    const both=lt>.8&&rt>.8;
    if(!both){pad.since=null;return {toggle:false,consume:pad.fired};}
    if(!pad.armed||pad.fired)return {toggle:false,consume:true};
    if(pad.since===null)pad.since=now;
    if(now-pad.since<450)return {toggle:false,consume:true};
    pad.fired=true;return {toggle:true,consume:true};
  }
}
class PadInputSource {
  constructor(){this.owner=null;this.at=0;}
  accept(source,hasPads,focusedSource,now=Date.now()){
    if(focusedSource){
      if(source!==focusedSource)return false;
      this.owner=source;this.at=now;return true;
    }
    if(this.owner&&source!==this.owner&&now-this.at<250)return false;
    if(hasPads){this.owner=source;this.at=now;}
    else if(source===this.owner){this.owner=null;this.at=0;}
    return true;
  }
}
module.exports={PadModeGesture,PadInputSource};
