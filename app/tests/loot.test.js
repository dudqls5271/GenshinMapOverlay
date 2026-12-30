'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {LootGuard}=require('../loot-guard');
const {lootAdapter}=require('../loot-adapter');
const {detectLootUi}=require('../loot-detector'),template=require('../loot-template');
test('reward suggestions require repeated detection, fresh location and a spatial cooldown',()=>{
  const g=new LootGuard(),p={x:10,y:20,at:10000};
  assert.equal(g.sample(true,p,10000),null);
  assert.deepEqual(g.sample(true,p,10300),{x:10,y:20,at:10300});
  g.sample(true,p,10600);assert.equal(g.sample(true,p,10900),null);
  g.sample(true,{...p,x:200,at:12000},12000);assert.equal(g.sample(true,{...p,x:200,at:12000},12300).x,200);
});
test('stale or invalid locations and interrupted detections cannot generate a suggestion',()=>{
  for(const p of [null,{x:0,y:0,at:5000},{x:0,y:0,at:11000},{x:NaN,y:0,at:10000},{x:0,y:0,at:10000,stale:true}]){
    const g=new LootGuard();g.sample(true,p,10000);assert.equal(g.sample(true,p,10300),null);
  }
  const g=new LootGuard(),p={x:1,y:2,at:10000};g.sample(true,p,10000);g.sample(false,p,10300);assert.equal(g.sample(true,p,10600),null);
});
test('blank, bright, and reward-header-only frames never count as chest evidence',()=>{
  const data=new Uint8Array(1280*720*4),frame={data,width:1280,height:720};
  assert.equal(detectLootUi(frame,template),false);data.fill(255);assert.equal(detectLootUi(frame,template),false);data.fill(0);
  for(let y=0;y<template.height;y++)for(let x=0;x<template.width;x++)if(template.rows[y][x]==='1'){
    const p=((template.y+y)*1280+template.x+x)*4;data[p]=data[p+1]=data[p+2]=230;
  }
  assert.equal(detectLootUi(frame,template),false);
});
function fixture(){
  const calls=[],point={id:'p1',x:10,y:20,state:false};
  const pin={name:'평범한 보물상자',maps:'teyvat',server:'s1',group:'g1',mapData:[point]};
  const ctx={MAPS_Type:'teyvat',MAPS_Target:'260815',MAPS_PinLoad:[pin],MAPS_PinGroup:{source:{g1:{primary:'r1'}}},MAPS_RelativeX:100,MAPS_RelativeY:200,userState:1,setTimeout,clearTimeout,
    CLS_MAPS_API:{setPointState(...args){calls.push(args.slice(0,4));args[4]({state:true,time:100});}}};
  const run=(action,expected)=>vm.runInNewContext(`(${lootAdapter.toString()})(${JSON.stringify(action)},{x:110,y:220},${JSON.stringify(expected)})`,ctx);
  return {ctx,point,pin,calls,run};
}
test('candidate reads never write and include nearby enabled seelie entries but not completed or underground points',async()=>{
  const f=fixture();f.ctx.MAPS_PinLoad.push({...f.pin,name:'선령',server:'s2'}, {...f.pin,hide:true});
  f.pin.mapData.push({id:'done',x:10,y:20,state:true},{id:'below',x:10,y:20,tag:['지하']},{id:'far',x:900,y:900});
  const r=await f.run('list',null);assert.equal(r.candidates.length,2);assert.equal(f.calls.length,0);
});
test('confirm writes true to exactly the approved stable key, never toggles a completed pin',async()=>{
  const f=fixture(),target=(await f.run('list',null)).candidates[0];
  const r=await f.run('confirm',target);assert.equal(r.ok,true);assert.equal(f.point.state,true);
  assert.deepEqual(f.calls,[['s1','p1','r1',true]]);
  const again=await f.run('confirm',target);assert.equal(again.changed,false);assert.equal(f.calls.length,1);
});
test('changed identity, position, group, login or hidden map scope cannot write',async()=>{
  for(const mutate of [f=>f.point.id='other',f=>f.point.x++,f=>f.ctx.MAPS_PinGroup.source.g1.primary='other',f=>f.ctx.userState=0,f=>f.pin.hide=true,f=>f.ctx.MAPS_Target='260815_b1f']){
    const f=fixture(),target=(await f.run('list',null)).candidates[0];mutate(f);
    assert.equal((await f.run('confirm',target)).ok,false);assert.equal(f.calls.length,0);
  }
});
test('failed or ambiguous server responses do not claim local completion',async()=>{
  for(const state of [false,undefined]){
    const f=fixture(),target=(await f.run('list',null)).candidates[0];
    f.ctx.CLS_MAPS_API.setPointState=(...args)=>args[4]({state});
    assert.equal((await f.run('confirm',target)).ok,false);assert.equal(f.point.state,false);
  }
});
