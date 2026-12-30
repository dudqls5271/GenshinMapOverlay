'use strict';
class SceneGuard {
  constructor(){this.current='unknown';this.candidate='unknown';this.count=0;this.lastConfirmed=0;this.lastSampleAt=-Infinity;this.candidateSince=null;this.confirmed=false;}
  update(scene,now=Date.now(),sampleAt){
    if(sampleAt!==undefined){
      if(!Number.isFinite(sampleAt)||sampleAt<=this.lastSampleAt||sampleAt>now||now-sampleAt>1500)return null;
      this.lastSampleAt=sampleAt;
    }
    if(!['map','gameplay','unknown'].includes(scene))scene='unknown';
    if(scene===this.candidate)this.count++;else{this.candidate=scene;this.count=1;this.candidateSince=now;}
    if(this.candidateSince===null)this.candidateSince=now;
    if(scene!=='unknown')this.lastConfirmed=now;
    const required=scene==='unknown'?4:2;
    // Missing HUD during a map animation or capture transition is not evidence
    // of gameplay. Require sustained uncertainty, independent of capture FPS.
    if(scene==='unknown'&&now-this.candidateSince<2000)return null;
    if(this.count>=required&&(!this.confirmed||scene!==this.current)){this.current=scene;this.confirmed=true;return scene;}
    return null;
  }
}
module.exports={SceneGuard};
