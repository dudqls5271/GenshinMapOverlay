'use strict';
const {MapFlowRecovery}=require('./map-flow-recovery');
const identity=()=>[1,0,0,0,1,0];
function compose(a,b){return [a[0]*b[0]+a[1]*b[3],a[0]*b[1]+a[1]*b[4],a[0]*b[2]+a[1]*b[5]+a[2],a[3]*b[0]+a[4]*b[3],a[3]*b[1]+a[4]*b[4],a[3]*b[2]+a[4]*b[5]+a[5]];}
function inverse(m){
  const det=m[0]*m[4]-m[1]*m[3];
  if(!m.every(Number.isFinite)||Math.abs(det)<1e-8)return null;
  return [m[4]/det,-m[1]/det,(m[1]*m[5]-m[4]*m[2])/det,-m[3]/det,m[0]/det,(m[3]*m[2]-m[0]*m[5])/det];
}
class FlowAlignment {
  constructor(){this.reset();}
  reset(){this.pose=identity();this.history=new Map();this.world=null;this.anchorAt=0;this.latest=null;}
  frame(frame,transform){
    if(!this.latest||!transform||frame.epoch!==this.latest.epoch||frame.width!==this.latest.width||frame.height!==this.latest.height||frame.capturedAt-this.latest.capturedAt>500)this.reset();
    else{
      const back=inverse(transform);
      if(!back)this.reset();else this.pose=compose(this.pose,back);
    }
    this.latest={id:frame.id,epoch:frame.epoch,width:frame.width,height:frame.height,capturedAt:frame.capturedAt};
    this.history.set(frame.id,{...this.latest,pose:this.pose.slice()});
    while(this.history.size>360)this.history.delete(this.history.keys().next().value);
    return this.viewport();
  }
  anchor(message){
    const old=this.history.get(message.id),v=message.viewport;
    if(!old||!v||old.epoch!==message.epoch||v.width!==old.width||v.height!==old.height||message.capturedAt<this.anchorAt||this.latest.capturedAt-message.capturedAt>6000)return false;
    const back=inverse(old.pose);
    if(!back||!Array.isArray(v.matrix)||v.matrix.length!==6||!v.matrix.every(Number.isFinite))return false;
    // Rebase at the captured frame, then apply all movement since it. A slow
    // terrain match must never pull the viewport back to an old screen position.
    let world=compose(v.matrix,back);
    if(this.world&&this.latest.capturedAt-this.anchorAt<=6000){
      const before=compose(this.world,this.pose),after=compose(world,this.pose);
      const unit=(Math.hypot(before[0],before[3])+Math.hypot(before[1],before[4]))/2;
      const error=Math.max(...[[0,0],[this.latest.width,0],[0,this.latest.height],[this.latest.width,this.latest.height]].map(([x,y])=>
        Math.hypot((after[0]-before[0])*x+(after[1]-before[1])*y+after[2]-before[2],(after[3]-before[3])*x+(after[4]-before[4])*y+after[5]-before[5])/unit));
      // Only blend small terrain re-localization corrections. Optical flow
      // (actual dragging/zooming) and large recovery corrections stay immediate.
      if(error<=4)world=world.map((n,i)=>this.world[i]+.3*(n-this.world[i]));
    }
    this.world=world;this.anchorAt=message.capturedAt;return true;
  }
  recover(frame,reference,transform){
    const old=reference.frame,view=reference.viewport,back=inverse(transform);
    if(!back||!view||frame.epoch!==old.epoch||frame.width!==old.width||frame.height!==old.height||frame.capturedAt<old.capturedAt||frame.capturedAt-old.capturedAt>1200||frame.capturedAt-view.anchorAt>6000)return null;
    this.reset();this.frame(frame,null);
    this.world=compose(view.matrix,back);this.anchorAt=view.anchorAt;
    return this.viewport();
  }
  viewport(){
    if(!this.world||!this.latest||this.latest.capturedAt-this.anchorAt>6000)return null;
    return {matrix:compose(this.world,this.pose),width:this.latest.width,height:this.latest.height,at:this.latest.capturedAt,fast:true,anchorAt:this.anchorAt};
  }
}
class MapFlow {
  constructor(cv){this.cv=cv;this.previous=null;this.previousFrame=null;this.alignment=new FlowAlignment();this.recovery=new MapFlowRecovery(cv);}
  reset(){if(this.previous)this.previous.delete();this.previous=null;this.previousFrame=null;this.alignment.reset();this.recovery.reset();}
  process(frame){
    const cv=this.cv,garbage=[],keep=v=>{garbage.push(v);return v;};
    const rgba=keep(cv.matFromImageData({width:frame.pixelWidth||frame.width,height:frame.pixelHeight||frame.height,data:new Uint8Array(frame.data)}));
    const full=keep(new cv.Mat()),gray=new cv.Mat();
    try{
      if(this.previous&&this.previousFrame?.id===this.alignment.latest?.id)this.recovery.remember(this.previous,this.previousFrame,this.alignment.viewport());
      cv.cvtColor(rgba,full,cv.COLOR_BGRA2GRAY);
      const width=640,height=Math.round(frame.height/frame.width*width);
      cv.resize(full,gray,new cv.Size(width,height),0,0,cv.INTER_AREA);
      let transform=null,inliers=0;
      if(this.previous&&this.previous.cols===gray.cols&&this.previous.rows===gray.rows){
        const mask=keep(cv.Mat.zeros(height,width,cv.CV_8UC1));
        cv.rectangle(mask,new cv.Point(Math.round(width*.22),Math.round(height*.18)),new cv.Point(Math.round(width*.87),Math.round(height*.82)),new cv.Scalar(255),-1);
        cv.circle(mask,new cv.Point(width/2,height/2),14,new cv.Scalar(0),-1);
        const detector=keep(new cv.GFTTDetector(240,.015,9,5,false,.04)),keys=keep(new cv.KeyPointVector());
        detector.detect(this.previous,keys,mask);
        const coords=[];for(let i=0;i<keys.size();i++){const p=keys.get(i).pt;coords.push(p.x,p.y);}
        const points=keep(cv.matFromArray(coords.length/2,1,cv.CV_32FC2,coords)),next=keep(new cv.Mat()),status=keep(new cv.Mat()),error=keep(new cv.Mat());
        if(points.rows>=40){
          const criteria=new cv.TermCriteria(cv.TermCriteria_COUNT+cv.TermCriteria_EPS,20,.02);
          cv.calcOpticalFlowPyrLK(this.previous,gray,points,next,status,error,new cv.Size(21,21),3,criteria);
          const back=keep(new cv.Mat()),backStatus=keep(new cv.Mat()),backError=keep(new cv.Mat());
          cv.calcOpticalFlowPyrLK(gray,this.previous,next,back,backStatus,backError,new cv.Size(21,21),3,criteria);
          const pairs=[];
          for(let i=0;i<points.rows;i++){
            const j=i*2,x=points.data32F[j],y=points.data32F[j+1],nx=next.data32F[j],ny=next.data32F[j+1];
            if(status.data[i]&&backStatus.data[i]&&error.data32F[i]<18&&Math.hypot(back.data32F[j]-x,back.data32F[j+1]-y)<.8&&nx>15&&nx<width-15&&ny>15&&ny<height-15)pairs.push({x,y,nx,ny});
          }
          if(pairs.length>=35&&pairs.length/points.rows>.55){
            const a=keep(cv.matFromArray(pairs.length,1,cv.CV_32FC2,pairs.flatMap(p=>[p.x,p.y])));
            const b=keep(cv.matFromArray(pairs.length,1,cv.CV_32FC2,pairs.flatMap(p=>[p.nx,p.ny])));
            const good=keep(new cv.Mat()),affine=keep(cv.estimateAffine2D(a,b,good,cv.RANSAC,1.2,500,.99,5));
            if(!affine.empty()){
              const m=Array.from(affine.data64F),matched=pairs.filter((_p,i)=>good.data[i]);
              inliers=matched.length;
              const xs=matched.map(p=>p.x),ys=matched.map(p=>p.y),s=(m[0]+m[4])/2;
              const cells=new Set(matched.map(p=>`${Math.floor(p.x/width*4)},${Math.floor(p.y/height*4)}`));
              if(inliers>=30&&inliers/pairs.length>.72&&cells.size>=6&&Math.max(...xs)-Math.min(...xs)>width*.32&&Math.max(...ys)-Math.min(...ys)>height*.3&&s>.8&&s<1.25&&Math.abs(m[1])<.006&&Math.abs(m[3])<.006&&Math.abs(m[0]-m[4])<.008){
                const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
                transform=[s,0,median(matched.map(p=>p.nx-s*p.x))*frame.width/width,0,s,median(matched.map(p=>p.ny-s*p.y))*frame.height/height];
              }
            }
          }
        }
      }
      let viewport=null,recovered=false;
      if(!transform||!this.alignment.viewport()){
        const match=this.recovery.match(gray,frame);
        if(match){viewport=this.alignment.recover(frame,match.reference,match.transform);if(viewport){recovered=true;inliers=match.inliers;}}
      }
      if(!recovered)viewport=this.alignment.frame(frame,transform);
      if(this.previous)this.previous.delete();this.previous=gray;
      this.previousFrame={id:frame.id,epoch:frame.epoch,width:frame.width,height:frame.height,capturedAt:frame.capturedAt};
      return {viewport,tracked:Boolean(transform)||recovered,recovered,inliers};
    }catch(error){gray.delete();this.reset();throw error;}
    finally{for(const value of garbage.reverse())value.delete();}
  }
}
module.exports={compose,inverse,FlowAlignment,MapFlow};
