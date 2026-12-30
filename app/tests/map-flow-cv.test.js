'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {MapFlow}=require('../map-flow');
function texture(seed){
  const data=new Uint8Array(640*360*4);
  for(let y=0;y<360;y++)for(let x=0;x<640;x++){
    const cell=(Math.floor(x/5)*92837111^Math.floor(y/5)*689287499^seed)>>>0;
    const color=(cell^(cell>>>13))*1274126177>>>0,i=(y*640+x)*4;
    data[i]=color&255;data[i+1]=(color>>>8)&255;data[i+2]=(color>>>16)&255;data[i+3]=255;
  }
  return data;
}
function frame(source,id,dx,dy,scale){
  const data=new Uint8Array(source.length);
  for(let y=0;y<360;y++)for(let x=0;x<640;x++){
    const sx=Math.round((x-320-dx)/scale+320),sy=Math.round((y-180-dy)/scale+180),d=(y*640+x)*4;
    if(sx>=0&&sx<640&&sy>=0&&sy<360)data.set(source.subarray((sy*640+sx)*4,(sy*640+sx)*4+4),d);
    // A stationary crosshair and screen UI must not determine terrain movement.
    if((Math.abs(x-320)<2&&Math.abs(y-180)<12)||(Math.abs(y-180)<2&&Math.abs(x-320)<12)||y<30)data.fill(220,d,d+4);
  }
  return {id,epoch:0,width:640,height:360,data:data.buffer,capturedAt:id*50+10000};
}
test('real OpenCV tracks panning and zoom beneath stationary UI, and rejects a scene cut',async()=>{
  const cv=await require('@techstark/opencv-js'),flow=new MapFlow(cv),source=texture(42);
  try{
    const first=frame(source,0,0,0,1);flow.process(first);
    assert.equal(flow.alignment.anchor({...first,viewport:{width:640,height:360,matrix:[1,0,0,0,1,0]}}),true);
    for(let i=1;i<=24;i++){
      const scale=i<12?1:1.01**(i-11),result=flow.process(frame(source,i,i*3,-i,scale));
      assert.ok(result.viewport,`frame ${i} lost tracking`);
      assert.equal(result.recovered,false,'normal motion must stay on the inexpensive tracker');
      const m=result.viewport.matrix,error=Math.hypot(m[0]*320+m[2]-(320-i*3/scale),m[4]*180+m[5]-(180+i/scale));
      assert.ok(error<2,`frame ${i} drift ${error}`);
    }
    assert.equal(flow.process(frame(texture(987654),25,0,0,1)).viewport,null);
  }finally{flow.reset();}
});

test('abrupt zoom recovers from the last image and does not extend the terrain anchor',async()=>{
  const cv=await require('@techstark/opencv-js'),flow=new MapFlow(cv),source=texture(42);
  try{
    const first=frame(source,0,0,0,1);flow.process(first);
    flow.alignment.anchor({...first,viewport:{width:640,height:360,matrix:[1,0,0,0,1,0]}});
    for(const [i,scale] of [[1,.5],[2,1],[3,2],[4,1]]){
      const result=flow.process(frame(source,i,0,0,scale));
      assert.ok(result.viewport,JSON.stringify(flow.recovery.diagnostics));assert.equal(result.recovered,true);
      assert.equal(result.viewport.anchorAt,first.capturedAt);
      const m=result.viewport.matrix;
      assert.ok(Math.abs(m[0]*scale-1)<.03);
      assert.ok(Math.hypot(m[0]*320+m[2]-320,m[4]*180+m[5]-180)<3);
    }
    const cut=flow.process(frame(texture(987654),5,0,0,1));
    assert.equal(cut.viewport,null);assert.equal(cut.recovered,false);
    const fresh=frame(source,6,0,0,1);fresh.capturedAt+=200;
    assert.equal(flow.process(fresh).recovered,true,'brief bad capture can recover from last valid image');
    const expired=frame(source,7,0,0,2);expired.capturedAt+=1600;
    assert.equal(flow.process(expired).viewport,null);
    assert.equal(flow.recovery.reference,null);
  }finally{flow.reset();}
});
test('small motion frames and full terrain frames share one coordinate system without resetting',async()=>{
  const cv=await require('@techstark/opencv-js'),flow=new MapFlow(cv),source=texture(42);
  try{
    for(let id=0;id<=18;id++){
      const value=frame(source,id,id*3,-id,1),small=new Uint8Array(value.data);
      value.width=1280;value.height=720;
      if(id%6===0){
        const big=new Uint8Array(1280*720*4);
        for(let y=0;y<720;y++)for(let x=0;x<1280;x++){
          const s=(Math.floor(y/2)*640+Math.floor(x/2))*4;big.set(small.subarray(s,s+4),(y*1280+x)*4);
        }
        value.data=big.buffer;value.pixelWidth=1280;value.pixelHeight=720;
      }else{value.pixelWidth=640;value.pixelHeight=360;}
      const result=flow.process(value);
      if(id===0){flow.alignment.anchor({...value,viewport:{width:1280,height:720,matrix:[1,0,0,0,1,0]}});continue;}
      assert.ok(result.viewport,`resolution switch lost frame ${id}`);
      const m=result.viewport.matrix;
      assert.ok(Math.hypot(m[0]*640+m[2]-(640-id*6),m[4]*360+m[5]-(360+id*2))<1);
    }
  }finally{flow.reset();}
});
