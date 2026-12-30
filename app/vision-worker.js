'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { validateTransform } = require('./position-guard');
const { viewportTransform } = require('./map-viewport');
const { recoveryRegions } = require('./region-search');
const { tileUrl,tileCacheKey } = require('./map-tiles');
let cv, webp, orb, frameOrb, matcher, reference, detailReference, wideReference, busy = false;
let preferDetail=false,preferWide=false,preferredMapSample=1;
let recoveryReference=null,recoveryQueue=[],recoveryIndex=0,recoveryController=null,preferRecovery=false;
function dispose(objects) { for (const object of objects) if (object && typeof object.delete === 'function') object.delete(); }
async function decode(buffer) {
  if (buffer[0]===255) return require('jpeg-js').decode(buffer,{useTArray:true});
  if (buffer[0]===137) return require('pngjs').PNG.sync.read(buffer);
  return webp.default(buffer);
}
async function buildReference(seed) {
  parentPort.postMessage({type:'status',text:'주변 지형 읽는 중'});
  const next=await loadReference(seed,50,5);
  let detail=null;
  try{detail=await loadReference(seed,100,6);}catch(error){parentPort.postMessage({type:'status',text:'상세 지형 연결 대기: '+error.message.slice(0,60)});}
  let wide=wideReference;
  const span=wide?wide.size*wide.worldPerPixel:0;
  if(!wide||Math.min(seed.x-wide.x,seed.y-wide.y,wide.x+span-seed.x,wide.y+span-seed.y)<1800){
    try{wide=await loadReference(seed,25,7);}catch(error){parentPort.postMessage({type:'status',text:'넓은 지형 연결 대기: '+error.message.slice(0,60)});}
  }
  if(reference)dispose([reference.keys,reference.desc]);
  if(detailReference)dispose([detailReference.keys,detailReference.desc]);
  if(wideReference&&wideReference!==wide)dispose([wideReference.keys,wideReference.desc]);
  reference=next;detailReference=detail;wideReference=wide;preferDetail=false;preferWide=false;preferredMapSample=1;
  dispose([recoveryReference?.keys,recoveryReference?.desc]);recoveryReference=null;
  preferRecovery=false;
  recoveryQueue=recoveryRegions(seed,workerData.mapSize,workerData.regionSeeds);recoveryIndex=0;
  parentPort.postMessage({type:'ready',reference:{x:reference.x,y:reference.y},detail:Boolean(detail)});
}
async function loadReference(seed,resolution,side,signal){
  const tileWorld=25600/resolution;
  side=Math.min(side,Math.ceil((workerData.mapSize||27600)/tileWorld));
  const size=side*256,limit=Math.ceil((workerData.mapSize||27600)/tileWorld)-side;
  const x0=Math.max(0,Math.min(limit,Math.floor(seed.x/tileWorld)-Math.floor(side/2)));
  const y0=Math.max(0,Math.min(limit,Math.floor(seed.y/tileWorld)-Math.floor(side/2)));
  const rgba = new Uint8Array(size*size*4);
  const tiles=[];
  for(let y=y0;y<y0+side;y++) for(let x=x0;x<x0+side;x++) tiles.push({x,y});
  let next=0;
  const download=async()=>{
    while(next<tiles.length){
      signal?.throwIfAborted();
      const {x,y}=tiles[next++];
      const file=path.join(workerData.cache,tileCacheKey(workerData,resolution,x,y));
      let buffer;
      if(fs.existsSync(file)) buffer=fs.readFileSync(file);
      else {
        const timeout=AbortSignal.timeout(12000);
        const response=await fetch(tileUrl(workerData,resolution,x,y),{signal:signal?AbortSignal.any([signal,timeout]):timeout});
        if(!response.ok) throw Error(`지도 이미지 연결 실패 (${response.status})`);
        buffer=Buffer.from(await response.arrayBuffer());
        if(buffer.length>2000000) throw Error('지도 이미지 크기 오류');
      }
      const tile=await decode(buffer);
      if(tile.width!==256||tile.height!==256) throw Error('지도 타일 형식 오류');
      if(!fs.existsSync(file)) fs.writeFileSync(file,buffer);
      for(let row=0;row<256;row++) rgba.set(tile.data.subarray(row*1024,(row+1)*1024),(((y-y0)*256+row)*size+(x-x0)*256)*4);
    }
  };
  const downloads=await Promise.allSettled([download(),download(),download()]);
  const failed=downloads.find(result=>result.status==='rejected');
  if(failed)throw failed.reason;
  signal?.throwIfAborted();
  const mat=cv.matFromImageData({width:size,height:size,data:rgba}), gray=new cv.Mat(), keys=new cv.KeyPointVector(), desc=new cv.Mat(), none=new cv.Mat();
  try { cv.cvtColor(mat,gray,cv.COLOR_RGBA2GRAY); orb.detectAndCompute(gray,none,keys,desc); }
  finally { dispose([mat,gray,none]); }
  return {keys,desc,x:x0*tileWorld,y:y0*tileWorld,size,worldPerPixel:100/resolution};
}
function mapPlayerCrop(frame) {
  const pixels=new Uint8Array(frame.data),mask=cv.Mat.zeros(frame.height,frame.width,cv.CV_8UC1);
  const labels=new cv.Mat(),stats=new cv.Mat(),centroids=new cv.Mat();
  try {
    for(let y=Math.round(frame.height*.14);y<frame.height*.88;y++)for(let x=Math.round(frame.width*.24);x<frame.width*.91;x++){
      const p=(y*frame.width+x)*4;
      if(pixels[p]>175&&pixels[p+1]>165&&pixels[p+2]<65&&pixels[p]-pixels[p+2]>120)mask.data[y*frame.width+x]=255;
    }
    const n=cv.connectedComponentsWithStats(mask,labels,stats,centroids,8,cv.CV_32S),candidates=[];
    for(let i=1;i<n;i++){
      const area=stats.intAt(i,cv.CC_STAT_AREA),w=stats.intAt(i,cv.CC_STAT_WIDTH),h=stats.intAt(i,cv.CC_STAT_HEIGHT);
      if(area>=35&&area<650&&w>=9&&h>=9&&w<45&&h<45&&w/h>.45&&w/h<2.2)candidates.push({x:centroids.doubleAt(i,0),y:centroids.doubleAt(i,1),area});
    }
    candidates.sort((a,b)=>b.area-a.area);
    if(!candidates.length||(candidates.length>1&&candidates[0].area<candidates[1].area*1.5))return null;
    const p=candidates[0],w=Math.min(520,frame.width),h=Math.min(520,frame.height);
    const left=Math.max(0,Math.min(frame.width-w,Math.round(p.x-w/2))),top=Math.max(0,Math.min(frame.height-h,Math.round(p.y-h/2)));
    const data=new Uint8Array(w*h*4);
    for(let y=0;y<h;y++)data.set(pixels.subarray(((top+y)*frame.width+left)*4,((top+y)*frame.width+left+w)*4),y*w*4);
    return {width:w,height:h,data,cx:p.x-left,cy:p.y-top,kind:'map-crop',left,top,fullWidth:frame.width,fullHeight:frame.height,hasPlayer:true};
  }finally{dispose([mask,labels,stats,centroids]);}
}
function track(frame) {
  const features=new Map();
  try{return searchFrame(frame,features);}
  finally{for(const value of features.values())dispose([value.keys,value.desc]);}
}
function searchFrame(frame,features) {
  let recoveryTried=false;
  const tryRecovery=()=>{
    if(frame.kind!=='map'||frame.mapUi!==true||!recoveryReference||recoveryTried)return null;
    recoveryTried=true;
    const recovered=trackAtResolution(frame,recoveryReference,features);
    if(recovered.ok){preferRecovery=true;return {...recovered,edge:true,recovery:true,referenceResolution:25};}
    preferRecovery=false;return null;
  };
  if(preferRecovery){const recovered=tryRecovery();if(recovered)return recovered;}
  const detailSamples=new Set();
  const tryDetail=sample=>{
    if(!detailReference||detailSamples.has(sample))return null;
    detailSamples.add(sample);
    const detail=trackAtResolution(frame,detailReference,features,sample);
    if(!detail.ok)return null;
    preferDetail=true;preferredMapSample=sample;
    return {...detail,referenceResolution:100};
  };
  // Small HUD terrain needs the detailed atlas too, especially in cities.
  if(frame.kind==='mini'&&detailReference){
    const detail=trackAtResolution(frame,detailReference,features);
    if(detail.ok)return {...detail,referenceResolution:100};
  }
  const wideResult=wide=>{
    const margin=400;
    const outside=wide.x<reference.x+margin||wide.y<reference.y+margin||wide.x>reference.x+reference.size*reference.worldPerPixel-margin||wide.y>reference.y+reference.size*reference.worldPerPixel-margin;
    return {...wide,edge:wide.edge||outside,referenceResolution:25};
  };
  if(preferWide&&wideReference){
    const wide=trackAtResolution(frame,wideReference,features);
    if(wide.ok)return wideResult(wide);
    preferWide=false;
  }
  if(frame.kind==='map'&&preferDetail&&detailReference){
    const detail=tryDetail(preferredMapSample);
    if(detail)return detail;
  }
  const initial=trackAtResolution(frame,reference,features);
  if(frame.kind!=='map'&&initial.ok)return initial;
  const closeUp=initial.viewport&&(initial.viewport.matrix[0]+initial.viewport.matrix[4])/2<1.6;
  if(initial.ok&&!closeUp){preferDetail=false;return initial;}
  if(frame.kind==='map'&&detailReference){
    const detail=tryDetail(1);
    if(detail)return detail;
  }
  if(initial.ok)return initial;
  if(wideReference){
    const wide=trackAtResolution(frame,wideReference,features);
    if(wide.ok){
      preferWide=true;
      // A broad match locates the next detailed search; never save its center as a player.
      return wideResult(wide);
    }
  }
  const recovered=tryRecovery();if(recovered)return recovered;
  // Match enlarged terrain at atlas-like feature sizes. Keep the affine fit
  // in original screen coordinates and cap retries to two detailed samples.
  if(frame.kind==='map')for(const sample of [.5,.25]){
    const detail=tryDetail(sample);
    if(detail)return detail;
  }
  return initial;
}
function trackAtResolution(frame,atlas,features,sample=1) {
  if(frame.kind==='map'){
    const full=frame;
    frame=mapPlayerCrop(full);
    if(frame){
      const local=matchFrame(frame,new Uint8Array(frame.data),frame.cx,frame.cy,atlas,features,sample);
      if(local.ok)return {...local,scene:'map'};
    }
    // A close-up or quest highlight can leave the player crop with too few
    // terrain features. Search a wider region without weakening confidence.
    const left=Math.round(full.width*.18),top=Math.round(full.height*.16),width=Math.round(full.width*.72),height=Math.round(full.height*.68);
    const source=new Uint8Array(full.data),data=new Uint8Array(width*height*4);
    for(let y=0;y<height;y++)data.set(source.subarray(((top+y)*full.width+left)*4,((top+y)*full.width+left+width)*4),y*width*4);
    frame={width,height,data,kind:'map-crop',left,top,fullWidth:full.width,fullHeight:full.height,hasPlayer:false};
  }
  const rgba = new Uint8Array(frame.data);
  const cx=frame.cx??frame.width/2,cy=frame.cy??frame.height/2;
  let cyan=0;
  for(let y=Math.floor(cy-16);y<cy+16;y++) for(let x=Math.floor(cx-16);x<cx+16;x++) {
    const i=(y*frame.width+x)*4;
    // NativeImage bitmaps use BGRA on Windows.
    if(rgba[i]>140&&rgba[i+1]>145&&rgba[i+2]<115&&rgba[i+1]-rgba[i+2]>70) cyan++;
  }
  if(cyan<24&&frame.kind!=='map-crop') return {ok:false,scene:'unknown',reason:'미니맵 대기'};
  const result=matchFrame(frame,rgba,cx,cy,atlas,features,sample);
  return {...result,scene:frame.kind==='map-crop'?(result.ok?'map':'unknown'):'gameplay'};
}
function matchFrame(frame,rgba,cx,cy,atlas,features,sample=1) {
  const garbage=[];
  const keep=value=>{garbage.push(value);return value;};
  try {
    const featureKey=[frame.kind,frame.width,frame.height,frame.left,frame.top,cx,cy,frame.hasPlayer,sample].join(':');
    let prepared=features.get(featureKey);
    if(!prepared){
    const mat=keep(cv.matFromImageData({width:frame.width,height:frame.height,data:rgba}));
    const gray=keep(new cv.Mat());cv.cvtColor(mat,gray,cv.COLOR_BGRA2GRAY);
    const mask=keep(cv.Mat.zeros(frame.height,frame.width,cv.CV_8UC1));
    if(frame.kind==='map-crop'&&!frame.hasPlayer)cv.rectangle(mask,new cv.Point(16,16),new cv.Point(frame.width-16,frame.height-16),new cv.Scalar(255),-1);
    else cv.circle(mask,new cv.Point(Math.round(cx),Math.round(cy)),Math.round(Math.min(cx,cy)*.88),new cv.Scalar(255),-1);
    cv.circle(mask,new cv.Point(Math.round(cx),Math.round(cy)),18,new cv.Scalar(0),-1);
    const keys=new cv.KeyPointVector(),desc=new cv.Mat();
    let featureGray=gray,featureMask=mask;
    if(sample!==1){
      const size=new cv.Size(Math.round(frame.width*sample),Math.round(frame.height*sample));
      featureGray=keep(new cv.Mat());featureMask=keep(new cv.Mat());
      cv.resize(gray,featureGray,size,0,0,cv.INTER_AREA);
      cv.resize(mask,featureMask,size,0,0,cv.INTER_NEAREST);
    }
    prepared={keys,desc,scaleX:featureGray.cols/frame.width,scaleY:featureGray.rows/frame.height};features.set(featureKey,prepared);
    frameOrb.detectAndCompute(featureGray,featureMask,keys,desc);
    }
    const {keys,desc}=prepared;
    if(desc.rows<30) return {ok:false,reason:'특징 부족'};
    const pairs=keep(new cv.DMatchVectorVector());matcher.knnMatch(desc,atlas.desc,pairs,2);
    const points=[];
    for(let i=0;i<pairs.size();i++) {
      const pair=pairs.get(i);
      try { if(pair.size()>=2){const a=pair.get(0),b=pair.get(1);if(a.distance<.78*b.distance){const p=keys.get(a.queryIdx).pt;points.push({a:{x:p.x/prepared.scaleX,y:p.y/prepared.scaleY},b:atlas.keys.get(a.trainIdx).pt});}} }
      finally { pair.delete(); }
    }
    if(points.length<12) return {ok:false,reason:'일치 지형 부족',matches:points.length};
    const src=keep(cv.matFromArray(points.length,1,cv.CV_32FC2,points.flatMap(p=>[p.a.x,p.a.y])));
    const dst=keep(cv.matFromArray(points.length,1,cv.CV_32FC2,points.flatMap(p=>[p.b.x,p.b.y])));
    const maskIn=keep(new cv.Mat());
    const transform=keep(cv.estimateAffine2D(src,dst,maskIn,cv.RANSAC,3,2000,.99,10));
    if(transform.empty()) return {ok:false,reason:'좌표 계산 실패'};
    const good=points.filter((_p,i)=>maskIn.data[i]);
    const xs=good.map(p=>p.a.x),ys=good.map(p=>p.a.y),m=Array.from(transform.data64F);
    const spreadX=Math.max(...xs)-Math.min(...xs),spreadY=Math.max(...ys)-Math.min(...ys);
    const limits=frame.kind==='map-crop'?{minScale:1/12/atlas.worldPerPixel,maxScale:10/atlas.worldPerPixel}:undefined;
    if(!validateTransform(m,good.length,points.length,spreadX,spreadY,limits)) return {ok:false,reason:'위치 불확실',inliers:good.length};
    const x=m[0]*cx+m[1]*cy+m[2],y=m[3]*cx+m[4]*cy+m[5];
    if(x<0||y<0||x>atlas.size||y>atlas.size) return {ok:false,reason:'검색 영역 밖'};
    const viewport=frame.kind==='map-crop'?viewportTransform(m,atlas,frame):null;
    if(frame.kind==='map-crop'&&(!viewport||good.length<30||good.length/points.length<.45))return {ok:false,reason:'지도 영역 확인 중',inliers:good.length,matches:points.length,matrix:m,viewportValid:Boolean(viewport)};
    const cells=new Set(good.map(p=>`${Math.floor(p.a.x/frame.width*4)},${Math.floor(p.a.y/frame.height*4)}`));
    const evidence={inliers:good.length,matches:points.length,coverageX:spreadX/frame.width,coverageY:spreadY/frame.height,cells:cells.size};
    const minimap=frame.kind==='mini'?{matrix:[m[0]*atlas.worldPerPixel,m[1]*atlas.worldPerPixel,atlas.x+m[2]*atlas.worldPerPixel,m[3]*atlas.worldPerPixel,m[4]*atlas.worldPerPixel,atlas.y+m[5]*atlas.worldPerPixel],width:frame.width,height:frame.height,crop:frame.crop}:null;
    return {ok:true,x:atlas.x+x*atlas.worldPerPixel,y:atlas.y+y*atlas.worldPerPixel,inliers:good.length,matches:points.length,evidence,edge:Math.min(x,y,atlas.size-x,atlas.size-y)*atlas.worldPerPixel<320,viewport,minimap,hasPlayer:frame.kind!=='map-crop'||frame.hasPlayer};
  } finally { dispose(garbage.reverse()); }
}
async function initialize() {
  fs.mkdirSync(workerData.cache,{recursive:true});
  cv=await require('@techstark/opencv-js');
  webp=await import(pathToFileURL(require.resolve('@jsquash/webp/decode.js')).href);
  await webp.init({wasmBinary:fs.readFileSync(path.join(path.dirname(require.resolve('@jsquash/webp/decode.js')),'codec/dec/webp_dec.wasm'))});
  orb=new cv.ORB(15000,1.2,12,12,0,2,cv.ORB_HARRIS_SCORE,31,7);
  frameOrb=new cv.ORB(3000,1.2,12,12,0,2,cv.ORB_HARRIS_SCORE,31,7);
  matcher=new cv.BFMatcher(cv.NORM_HAMMING,false);
  await buildReference(workerData.seed);
}
parentPort.on('message',async message=>{
  if(message.type==='cancel-recovery'){recoveryController?.abort();return;}
  if(busy||!reference) return;
  busy=true;
  try {
    if(message.type==='seed') await buildReference(message.seed);
    else if(message.type==='recover'){
      recoveryController=new AbortController();
      const next=await loadReference(recoveryQueue[recoveryIndex],25,7,recoveryController.signal);
      dispose([recoveryReference?.keys,recoveryReference?.desc]);recoveryReference=next;
      preferRecovery=true;
      recoveryIndex=(recoveryIndex+1)%recoveryQueue.length;
      parentPort.postMessage({type:'ready',operation:'recover',retryAfter:recoveryIndex===0?30000:2000});
    }
    else if(message.type==='frame') {const started=performance.now();const result=track(message);parentPort.postMessage({type:'position',...result,processingMs:performance.now()-started,capturedAt:message.capturedAt,epoch:message.epoch,id:message.id,kind:message.kind});}
  } catch(error) {
    const cancelled=message.type==='recover'&&Boolean(recoveryController?.signal.aborted);
    if(message.type==='recover'&&!cancelled)recoveryIndex=(recoveryIndex+1)%recoveryQueue.length;
    parentPort.postMessage({type:'error',operation:message.type,cancelled,recoverable:Boolean(reference),text:String(error.message||error).slice(0,200)});
  }
  finally { busy=false;recoveryController=null; }
});
initialize().catch(error=>parentPort.postMessage({type:'error',text:String(error.message||error).slice(0,200)}));
