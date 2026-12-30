'use strict';
class MapFlowRecovery {
  constructor(cv){this.cv=cv;this.reference=null;this.lastAttempt=-Infinity;}
  reset(){
    if(this.reference)for(const item of [this.reference.gray,this.reference.keys,this.reference.desc])item?.delete();
    this.reference=null;this.lastAttempt=-Infinity;
  }
  remember(gray,frame,viewport){
    if(!viewport||!frame||this.reference?.frame.id===frame.id)return;
    this.reset();
    this.reference={gray:gray.clone(),frame:{id:frame.id,epoch:frame.epoch,width:frame.width,height:frame.height,capturedAt:frame.capturedAt},viewport};
  }
  match(gray,frame){
    const ref=this.reference,age=ref?frame.capturedAt-ref.frame.capturedAt:Infinity;
    if(!ref)return null;
    if(frame.epoch!==ref.frame.epoch||frame.width!==ref.frame.width||frame.height!==ref.frame.height||age<0||age>1200||frame.capturedAt-ref.viewport.anchorAt>6000){this.reset();return null;}
    if(frame.capturedAt-this.lastAttempt<150)return null;
    this.lastAttempt=frame.capturedAt;
    const cv=this.cv,garbage=[],keep=value=>{garbage.push(value);return value;};
    try{
      const width=gray.cols,height=gray.rows;
      const mask=keep(cv.Mat.zeros(height,width,cv.CV_8UC1));
      cv.rectangle(mask,new cv.Point(Math.round(width*.19),Math.round(height*.16)),new cv.Point(Math.round(width*.89),Math.round(height*.84)),new cv.Scalar(255),-1);
      cv.circle(mask,new cv.Point(width/2,height/2),16,new cv.Scalar(0),-1);
      const orb=keep(new cv.ORB(1200,1.2,12,12,0,2,cv.ORB_HARRIS_SCORE,31,7));
      if(!ref.desc){
        ref.keys=new cv.KeyPointVector();ref.desc=new cv.Mat();
        orb.detectAndCompute(ref.gray,mask,ref.keys,ref.desc);
      }
      const keys=keep(new cv.KeyPointVector()),desc=keep(new cv.Mat());orb.detectAndCompute(gray,mask,keys,desc);
      this.diagnostics={stage:'features',reference:ref.desc.rows,current:desc.rows};
      if(ref.desc.rows<60||desc.rows<60)return null;
      const matcher=keep(new cv.BFMatcher(cv.NORM_HAMMING,false)),matches=keep(new cv.DMatchVectorVector()),reverse=keep(new cv.DMatchVectorVector());
      matcher.knnMatch(desc,ref.desc,matches,2);
      matcher.knnMatch(ref.desc,desc,reverse,2);
      const mutual=new Map();
      for(let i=0;i<reverse.size();i++){
        const pair=reverse.get(i);
        try{if(pair.size()>=2){const a=pair.get(0),b=pair.get(1);if(a.distance<.72*b.distance)mutual.set(a.queryIdx,a.trainIdx);}}
        finally{pair.delete();}
      }
      const pairs=[];
      for(let i=0;i<matches.size();i++){
        const pair=matches.get(i);
        try{
          if(pair.size()<2)continue;
          const a=pair.get(0),b=pair.get(1);
          if(a.distance<.72*b.distance&&mutual.get(a.trainIdx)===a.queryIdx){
            pairs.push({from:ref.keys.get(a.trainIdx).pt,to:keys.get(a.queryIdx).pt});
          }
        }finally{pair.delete();}
      }
      this.diagnostics={stage:'pairs',pairs:pairs.length};
      if(pairs.length<30)return null;
      const a=keep(cv.matFromArray(pairs.length,1,cv.CV_32FC2,pairs.flatMap(p=>[p.from.x,p.from.y])));
      const b=keep(cv.matFromArray(pairs.length,1,cv.CV_32FC2,pairs.flatMap(p=>[p.to.x,p.to.y])));
      const inlierMask=keep(new cv.Mat()),initial=keep(cv.estimateAffine2D(a,b,inlierMask,cv.RANSAC,3,700,.995,10));
      if(initial.empty())return null;
      const roughScale=Math.hypot(initial.data64F[0],initial.data64F[3]);
      // Measure feature-localization error in the smaller of the two images.
      const affine=keep(cv.estimateAffine2D(a,b,inlierMask,cv.RANSAC,2*Math.max(1,roughScale),700,.995,10));
      if(affine.empty())return null;
      const m=Array.from(affine.data64F);let good=pairs.filter((_p,i)=>inlierMask.data[i]),scale=(m[0]+m[4])/2,tx=0,ty=0;
      this.diagnostics={stage:'affine',pairs:pairs.length,inliers:good.length,scale,matrix:m};
      if(good.length<28||scale<.24||scale>4.1||Math.abs(m[1]/scale)>.03||Math.abs(m[3]/scale)>.03||Math.abs(m[0]-m[4])/scale>.035)return null;
      // The map only pans and uniformly scales. Refit that constrained model,
      // then require the same strong consensus without shear or rotation.
      for(let pass=0;pass<2;pass++){
        const mean=key=>good.reduce((sum,p)=>({x:sum.x+p[key].x/good.length,y:sum.y+p[key].y/good.length}),{x:0,y:0});
        const from=mean('from'),to=mean('to');let numerator=0,denominator=0;
        for(const p of good){const x=p.from.x-from.x,y=p.from.y-from.y;numerator+=x*(p.to.x-to.x)+y*(p.to.y-to.y);denominator+=x*x+y*y;}
        if(denominator<=0)return null;
        scale=numerator/denominator;tx=to.x-scale*from.x;ty=to.y-scale*from.y;
        good=pairs.filter(p=>Math.hypot(scale*p.from.x+tx-p.to.x,scale*p.from.y+ty-p.to.y)<=2*Math.max(1,scale));
        this.diagnostics={stage:'uniform',pairs:pairs.length,inliers:good.length,scale};
        if(good.length<28||good.length/pairs.length<.68)return null;
      }
      // Large zooms shrink the overlap in one image. Require distributed matches
      // across that overlap in BOTH images, excluding fixed HUD and pointer pixels.
      for(const key of ['from','to']){
        const xs=good.map(p=>p[key].x),ys=good.map(p=>p[key].y),x=Math.min(...xs),y=Math.min(...ys),w=Math.max(...xs)-x,h=Math.max(...ys)-y;
        const overlap=key==='from'?Math.min(1,1/scale):Math.min(1,scale);
        this.diagnostics={stage:'spread',key,w,h,overlap};
        if(w<Math.max(45,width*overlap*.35)||h<Math.max(35,height*overlap*.3))return null;
        const cells=new Set(good.map(p=>`${Math.min(2,Math.floor((p[key].x-x)/w*3))},${Math.min(2,Math.floor((p[key].y-y)/h*3))}`));
        this.diagnostics={stage:'cells',key,count:cells.size};if(cells.size<6)return null;
      }
      const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
      tx=median(good.map(p=>p.to.x-scale*p.from.x));ty=median(good.map(p=>p.to.y-scale*p.from.y));
      const residual=good.map(p=>Math.hypot(scale*p.from.x+tx-p.to.x,scale*p.from.y+ty-p.to.y)).sort((a,b)=>a-b);
      this.diagnostics={stage:'residual',error:residual[Math.floor(residual.length*.9)]};if(residual[Math.floor(residual.length*.9)]>2.5*Math.max(1,scale))return null;
      return {reference:ref,transform:[scale,0,tx*frame.width/width,0,scale,ty*frame.height/height],inliers:good.length};
    }finally{for(const value of garbage.reverse())value.delete();}
  }
}
module.exports={MapFlowRecovery};
