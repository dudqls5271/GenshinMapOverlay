'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');

test('real worker reseed handler retains the previous atlas on failure, accepts frames, and can retry',async()=>{
  let handler;const messages=[];
  const context=vm.createContext({Uint8Array,Buffer,performance,console,
    require:name=>name==='node:worker_threads'?{parentPort:{on(_event,callback){handler=callback;},postMessage:value=>messages.push(value)},workerData:{}}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name)});
  const source=fs.readFileSync(path.join(__dirname,'../vision-worker.js'),'utf8').replace(/^initialize\(\)\.catch.*$/m,'');
  vm.runInContext(source,context);
  vm.runInContext(`reference={name:'old',keys:{delete(){}},desc:{delete(){}}};var originalReference=reference;
    loadReference=async()=>{throw Error('temporary download failure');};`,context);
  await handler({type:'seed',seed:{x:100,y:200}});
  assert.equal(messages.at(-1).type,'error');assert.equal(messages.at(-1).operation,'seed');assert.equal(messages.at(-1).recoverable,true);
  assert.equal(vm.runInContext('reference===originalReference',context),true);
  vm.runInContext(`track=()=>({ok:true,x:10,y:20});`,context);
  await handler({type:'frame',epoch:1,id:2,kind:'mini',capturedAt:100});
  assert.equal(messages.at(-1).type,'position');assert.equal(messages.at(-1).ok,true);
  vm.runInContext(`loadReference=async()=>({name:'new',keys:{delete(){}},desc:{delete(){}},x:0,y:0,size:1280,worldPerPixel:2});`,context);
  await handler({type:'seed',seed:{x:100,y:200}});
  assert.equal(messages.at(-1).type,'ready');assert.equal(vm.runInContext('reference.name',context),'new');
});

test('regional loading is cancellable while busy and retains the previous atlas on failure',async()=>{
  let handler,finish;const messages=[];
  const context=vm.createContext({Uint8Array,Buffer,performance,console,AbortController,
    require:name=>name==='node:worker_threads'?{parentPort:{on(_event,callback){handler=callback;},postMessage:value=>messages.push(value)},workerData:{}}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name)});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../vision-worker.js'),'utf8').replace(/^initialize\(\)\.catch.*$/m,''),context);
  context.loader=(_seed,_resolution,_side,signal)=>new Promise((resolve,reject)=>{finish=resolve;signal.addEventListener('abort',()=>reject(signal.reason));});
  vm.runInContext(`reference={};recoveryQueue=[{x:1,y:2},{x:3,y:4}];recoveryReference={old:true};loadReference=loader;`,context);
  const pending=handler({type:'recover'});
  await handler({type:'cancel-recovery'});await pending;
  assert.equal(messages.at(-1).cancelled,true);assert.equal(messages.at(-1).recoverable,true);
  assert.equal(vm.runInContext('recoveryReference.old',context),true);
  assert.equal(vm.runInContext('recoveryIndex',context),0,'cancellation does not skip the pending region');
  const next=handler({type:'recover'});finish({name:'new'});await next;
  assert.equal(messages.at(-1).type,'ready');assert.equal(messages.at(-1).operation,'recover');
  assert.equal(vm.runInContext('recoveryReference.name',context),'new');
  assert.equal(vm.runInContext('recoveryIndex',context),1);
  vm.runInContext(`loadReference=async()=>{throw Error('missing regional tile');};`,context);
  await handler({type:'recover'});
  assert.equal(messages.at(-1).cancelled,false);
  assert.equal(vm.runInContext('recoveryReference.name',context),'new');
  assert.equal(vm.runInContext('recoveryIndex',context),0,'a broken region cannot block the rest of the search');
});
