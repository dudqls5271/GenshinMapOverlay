'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
function fixture(extra={}){
  const context=vm.createContext({Uint8Array,Buffer,...extra,require:name=>name==='node:worker_threads'?{parentPort:{},workerData:{}}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name)});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../vision-worker.js'),'utf8').split("parentPort.on('message'")[0],context);
  return code=>vm.runInContext(code,context);
}
test('map fallback tries each detailed sample only once and remembers a successful sample',()=>{
  const run=fixture();
  run(`reference={name:'base'};detailReference={name:'detail'};wideReference={name:'wide'};var calls=[];
    trackAtResolution=(frame,atlas,features,sample=1)=>{calls.push(atlas.name+':'+sample);return {ok:atlas===detailReference&&sample===.5};};`);
  assert.equal(run(`searchFrame({kind:'map'},new Map()).ok`),true);
  assert.equal(run('calls.join()'),'base:1,detail:1,wide:1,detail:0.5');
  run('calls=[];');
  assert.equal(run(`searchFrame({kind:'map'},new Map()).ok`),true);
  assert.equal(run('calls.join()'),'detail:0.5');
});
test('failed preferred sample retries full detail and never resamples minimaps',()=>{
  const run=fixture();
  run(`reference={name:'base'};detailReference={name:'detail'};wideReference=null;preferDetail=true;preferredMapSample=.5;var calls=[];
    trackAtResolution=(frame,atlas,features,sample=1)=>{calls.push(atlas.name+':'+sample);return {ok:false};};`);
  assert.equal(run(`searchFrame({kind:'map'},new Map()).ok`),false);
  assert.equal(run('calls.join()'),'detail:0.5,base:1,detail:1,detail:0.25');
  run('calls=[];');
  assert.equal(run(`searchFrame({kind:'mini'},new Map()).ok`),false);
  assert.equal(run('calls.join()'),'detail:1,base:1');
});

test('a new recovery region is checked first so slow failed local scans cannot expire confirmation',()=>{
  const run=fixture();
  run(`reference={name:'base'};recoveryReference={name:'region'};preferRecovery=true;var calls=[];
    trackAtResolution=(frame,atlas)=>{calls.push(atlas.name);return {ok:atlas===recoveryReference,hasPlayer:false};};`);
  assert.equal(run(`searchFrame({kind:'map',mapUi:true},new Map()).recovery`),true);
  assert.equal(run(`searchFrame({kind:'map',mapUi:true},new Map()).hasPlayer`),false);
  assert.equal(run('calls.join()'),'region,region');
  run('calls=[];');
  run(`searchFrame({kind:'mini'},new Map())`);
  assert.equal(run('calls.join()'),'base');
  run('calls=[];');run(`searchFrame({kind:'map',mapUi:false},new Map())`);
  assert.equal(run('calls.join()'),'base');
});
function texture(width,height){
  const data=new Uint8Array(width*height*4);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const cell=(Math.floor(x/5)*92837111^Math.floor(y/5)*689287499^42)>>>0;
    const v=((cell^(cell>>>13))*1274126177>>>0)&255,i=(y*width+x)*4;
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;
  }
  return data;
}
test('real OpenCV close-up fitting restores original crop coordinates and rejects blank terrain',async()=>{
  const cv=await require('@techstark/opencv-js');
  const width=768,height=768,source=texture(width,height),mat=cv.matFromImageData({width,height,data:source}),gray=new cv.Mat(),none=new cv.Mat(),keys=new cv.KeyPointVector(),desc=new cv.Mat();
  let atlasOrb;
  try{
    cv.cvtColor(mat,gray,cv.COLOR_BGRA2GRAY);
    atlasOrb=new cv.ORB(15000,1.2,12,12,0,2,cv.ORB_HARRIS_SCORE,31,7);atlasOrb.detectAndCompute(gray,none,keys,desc);
    const atlas={keys,desc,x:1000,y:2000,size:width,worldPerPixel:.64},cropWidth=920,cropHeight=490,zoom=4;
    const data=new Uint8Array(cropWidth*cropHeight*4);
    for(let y=0;y<cropHeight;y++)for(let x=0;x<cropWidth;x++){
      const sx=Math.round((x-cropWidth/2)/zoom+width/2),sy=Math.round((y-cropHeight/2)/zoom+height/2),p=(sy*width+sx)*4;
      data.set(source.subarray(p,p+4),(y*cropWidth+x)*4);
    }
    const frame={kind:'map-crop',width:cropWidth,height:cropHeight,data,left:230,top:115,fullWidth:1280,fullHeight:720,hasPlayer:false};
    const contextValues={frame,atlas};
    // Transfer native OpenCV objects into the worker's isolated evaluation context.
    const fit=fixture({cvValue:cv,values:contextValues});
    fit(`cv=cvValue;frameOrb=new cv.ORB(3000,1.2,12,12,0,2,cv.ORB_HARRIS_SCORE,31,7);matcher=new cv.BFMatcher(cv.NORM_HAMMING,false);
      var cache=new Map();`);
    try{
      for(const sample of [1,.5,.25]){
        const result=fit(`matchFrame(values.frame,values.frame.data,460,245,values.atlas,cache,${sample})`);
        assert.equal(result.ok,true,JSON.stringify({sample,...result}));
        assert.equal(result.hasPlayer,false);
        const m=result.viewport.matrix;
        assert.ok(Math.abs(m[0]-.16)<.003,JSON.stringify(m));
        const x=m[0]*690+m[1]*360+m[2],y=m[3]*690+m[4]*360+m[5];
        assert.ok(Math.hypot(x-(1000+384*.64),y-(2000+384*.64))<2);
        assert.equal(result.viewport.width,1280);assert.equal(result.viewport.height,720);
      }
      frame.data=new Uint8Array(data.length);
      fit(`for(const p of cache.values())dispose([p.keys,p.desc]);cache.clear();`);
      assert.equal(fit(`matchFrame(values.frame,values.frame.data,460,245,values.atlas,cache,.5).ok`),false);
    }finally{fit(`for(const p of cache.values())dispose([p.keys,p.desc]);dispose([frameOrb,matcher]);`);}
  }finally{
    for(const obj of [mat,gray,none,keys,desc,atlasOrb])if(obj)obj.delete();
  }
});
