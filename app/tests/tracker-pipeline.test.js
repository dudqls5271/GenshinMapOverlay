'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {EventEmitter}=require('node:events');
function fixture(options={}){
  let now=10000,enabled=true,kind='map',mapUi=false,stops=0,starts=0,fail=false,resolveStart;
  const timers=new Set();let timerId=0;
  const workers=[],requests=[];
  class Worker extends EventEmitter{constructor(){super();this.messages=[];workers.push(this);}postMessage(m){this.messages.push(m);}terminate(){this.stopped=true;}}
  class ScreenStream{async start(){starts++;if(fail)throw Error('unavailable');if(resolveStart===null)await new Promise(resolve=>resolveStart=resolve);}async next(options){requests.push(options);return {width:1280,height:720,pixelWidth:options.detail?1280:640,pixelHeight:options.detail?720:360,kind,mapUi,data:new Uint8Array(4),capturedAt:now};}stop(){stops++;}}
  const context=vm.createContext({module:{exports:{}},Date:{now:()=>now},Uint8Array,console,__dirname:path.join(__dirname,'..'),setInterval(){const id=++timerId;timers.add(id);return id;},clearInterval(id){timers.delete(id);},require:name=>name==='node:worker_threads'?{Worker}:name==='electron'?{desktopCapturer:{}}:name==='node:fs'?{writeFileSync(){}}:name==='./screen-stream'?{ScreenStream}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name)});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../position-tracker.js'),'utf8'),context);
  const tracker=new context.module.exports.PositionTracker({dataDir:'/tmp',seed:{x:0,y:0},version:'1',enabled:()=>enabled,displayId:()=>1,...options});
  tracker.start();workers.forEach(w=>w.emit('message',{type:'ready'}));
  return {tracker,requests,timers,workers,slow:workers[0],flow:workers[1],advance:ms=>now+=ms,disable:()=>enabled=false,setKind:value=>kind=value,setMapUi:value=>mapUi=value,fail:()=>fail=true,recover:()=>fail=false,deferStart:()=>resolveStart=null,finishStart:()=>resolveStart(),get stops(){return stops;},get starts(){return starts;}};
}

test('scene-only mode detects maps without terrain workers and pauses outside the game',async()=>{
  const f=fixture({sceneOnly:true}),scenes=[];f.tracker.on('scene',scene=>scenes.push(scene));
  f.setMapUi(true);await f.tracker.capture();
  f.advance(125);f.setMapUi(false);f.setKind('mini');await f.tracker.capture();
  assert.deepEqual(scenes,['map','gameplay']);assert.equal(f.workers.length,0);
  assert.equal(f.requests[0].detail,false);assert.equal(f.tracker.seed({x:1,y:2}),false);
  f.tracker.pause(true);f.advance(2000);await f.tracker.capture();assert.equal(f.requests.length,2);
  f.tracker.pause(false);await f.tracker.capture();assert.equal(f.starts,2);
  assert.equal(f.workers.length,0);f.tracker.stop();assert.equal(f.timers.size,0);
});

test('scene-only capture failure retries without starting unavailable terrain services',async()=>{
  const f=fixture({sceneOnly:true});f.fail();await f.tracker.capture();
  assert.equal(f.tracker.streamUnavailable,true);
  let legacy=0;f.tracker.captureLegacy=async()=>legacy++;
  f.advance(200);await f.tracker.capture();assert.equal(legacy,1);
  f.recover();f.advance(1100);await f.tracker.capture();
  assert.equal(f.tracker.streamUnavailable,false);assert.equal(f.workers.length,0);f.tracker.stop();
});

test('only repeated failures on a visible map trigger one bounded regional recovery',async()=>{
  const f=fixture();f.setMapUi(true);await f.tracker.capture();
  const miss={type:'position',ok:false,epoch:0,kind:'map',capturedAt:10000};
  for(let i=0;i<3;i++){
    f.slow.emit('message',miss);f.advance(350);await f.tracker.capture();
  }
  assert.equal(f.slow.messages.filter(m=>m.type==='recover').length,1);
  assert.equal(f.tracker.recovering,true);
  f.advance(11000);await f.tracker.capture();
  assert.equal(f.tracker.worker,f.slow,'loading regional terrain has its own deadline');
  assert.equal(f.slow.messages.filter(m=>m.type==='recover').length,1);
  f.setMapUi(false);f.setKind('mini');f.advance(200);await f.tracker.capture();
  assert.ok(f.slow.messages.some(m=>m.type==='cancel-recovery'));
  assert.equal(f.tracker.mapMisses,0);f.tracker.stop();
});

test('regional download failure keeps the tracker alive and uses a retry backoff',async()=>{
  const f=fixture();f.setMapUi(true);await f.tracker.capture();
  f.slow.emit('message',{type:'error',operation:'recover',recoverable:true,text:'offline'});
  assert.equal(f.tracker.ready,true);assert.equal(f.tracker.worker,f.slow);
  assert.equal(f.tracker.regionRetryAt,11000);
  f.tracker.pause(true);f.advance(2000);await f.tracker.capture();
  assert.equal(f.slow.messages.filter(m=>m.type==='recover').length,0);
  f.slow.emit('message',{type:'ready',operation:'recover',retryAfter:30000});
  assert.equal(f.tracker.regionRetryAt,42000);
  assert.equal(f.tracker.recovering,false);f.tracker.stop();
});

test('unrecognized screens never start region searches, and pause cancels downloads',async()=>{
  const f=fixture();await f.tracker.capture();
  f.slow.emit('message',{type:'position',ok:false,epoch:0,kind:'map'});
  f.tracker.mapMisses=10;f.advance(400);await f.tracker.capture();
  assert.equal(f.slow.messages.filter(m=>m.type==='recover').length,0);
  f.tracker.recovering=true;f.tracker.pause(true);
  assert.ok(f.slow.messages.some(m=>m.type==='cancel-recovery'));f.tracker.stop();
});

test('regional viewport needs confirmation before reseeding, and is not a player location',async()=>{
  const f=fixture(),positions=[];f.setMapUi(true);f.tracker.on('position',p=>positions.push(p));await f.tracker.capture();
  const viewport={matrix:[1,0,21000,0,1,15000],width:1280,height:720};
  const result={type:'position',kind:'map',epoch:0,capturedAt:10000,ok:true,x:21640,y:15360,hasPlayer:false,recovery:true,referenceResolution:25,edge:true,viewport};
  f.slow.emit('message',result);
  assert.equal(f.slow.messages.filter(m=>m.type==='seed').length,0);
  f.slow.emit('message',{...result,capturedAt:10400});
  assert.equal(f.slow.messages.filter(m=>m.type==='seed').length,1);
  assert.equal(positions.length,0);f.tracker.stop();
});

test('diagnostic file failure does not interrupt accepted positions',async()=>{
  const f=fixture();f.setKind('mini');await f.tracker.capture();
  // Exercise the real guarded writer rather than replacing the result handler.
  f.tracker.options.dataDir={};
  const points=[];f.tracker.on('position',p=>points.push(p));
  const m={type:'position',kind:'mini',epoch:0,ok:true,x:100,y:200,capturedAt:10000};
  assert.doesNotThrow(()=>f.slow.emit('message',m));
  assert.doesNotThrow(()=>f.slow.emit('message',{...m,capturedAt:10400}));
  assert.equal(points.length,1);assert.ok(f.tracker.diagnosticError);f.tracker.stop();
});

test('gameplay scene polling is faster without increasing terrain scan frequency',async()=>{
  const f=fixture(),scenes=[];f.setKind('mini');f.tracker.on('scene',value=>scenes.push(value));
  await f.tracker.capture();
  f.slow.emit('message',{type:'position',epoch:0,kind:'mini',ok:false,capturedAt:10000});
  for(let i=0;i<2;i++){f.advance(125);await f.tracker.capture();}
  assert.equal(scenes.length,3);assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,1);
  f.advance(125);await f.tracker.capture();
  assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,2);
  f.setKind('map');f.setMapUi(true);f.advance(125);await f.tracker.capture();
  assert.equal(scenes.at(-1),'map','opening is detected while terrain calculation is in flight');
  f.tracker.stop();
});

test('temporary capture failure retries with backoff and restores live motion frames',async()=>{
  const f=fixture();f.fail();await f.tracker.capture();assert.equal(f.starts,1);
  let legacy=0;f.tracker.captureLegacy=async()=>legacy++;
  f.advance(200);await f.tracker.capture();assert.equal(legacy,1);assert.equal(f.starts,1);
  f.advance(900);await f.tracker.capture();assert.equal(f.starts,2);
  f.advance(900);await f.tracker.capture();assert.equal(f.starts,2);
  f.recover();f.advance(1200);await f.tracker.capture();
  assert.equal(f.starts,3);assert.equal(f.tracker.streamUnavailable,false);assert.equal(f.requests.length,1);
  assert.ok(f.flow.messages.some(m=>m.type==='frame'));f.tracker.stop();
});

test('capture retry is suspended outside the game and resumes immediately on return',async()=>{
  const f=fixture();f.fail();await f.tracker.capture();f.tracker.pause(true);f.advance(60000);f.recover();
  await f.tracker.capture();assert.equal(f.starts,1);
  f.tracker.pause(false);await f.tracker.capture();assert.equal(f.starts,2);assert.equal(f.tracker.streamUnavailable,false);f.tracker.stop();
});

test('worker exit schedules one replacement and ignores messages from the dead worker',async()=>{
  const f=fixture();f.slow.emit('error',Error('test'));f.slow.emit('exit',1);
  assert.equal(f.tracker.failures.worker,1);assert.equal(f.tracker.worker,null);assert.equal(f.slow.stopped,true);
  f.slow.emit('message',{type:'ready'});assert.equal(f.tracker.ready,false);
  f.advance(1100);await f.tracker.capture();
  const replacement=f.tracker.worker;assert.notEqual(replacement,f.slow);
  replacement.emit('message',{type:'ready'});f.advance(400);await f.tracker.capture();
  assert.ok(replacement.messages.some(m=>m.type==='frame'));f.tracker.stop();
});

test('failed initial terrain load retries; pause and stop cannot revive workers',async()=>{
  const f=fixture();f.slow.emit('message',{type:'error',text:'download failed'});
  f.tracker.pause(true);f.advance(2000);await f.tracker.capture();assert.equal(f.workers.length,2);
  f.tracker.pause(false);await f.tracker.capture();assert.equal(f.workers.length,3);
  f.tracker.stop();f.advance(60000);await f.tracker.capture();assert.equal(f.workers.length,3);
});

test('failed reseed keeps the previous atlas available and retries the requested region later',async()=>{
  const f=fixture();assert.equal(f.tracker.seed({x:100,y:200}),true);
  f.slow.emit('message',{type:'status',text:'loading'});
  f.slow.emit('message',{type:'error',operation:'seed',recoverable:true,text:'download failed'});
  assert.equal(f.tracker.ready,true);assert.equal(f.tracker.worker,f.slow);
  f.advance(300);await f.tracker.capture();assert.ok(f.slow.messages.some(m=>m.type==='frame'));
  f.slow.emit('message',{type:'position',epoch:0,kind:'map',ok:false});
  f.flow.emit('message',{type:'flow',epoch:0});f.advance(1000);await f.tracker.capture();
  assert.equal(f.slow.messages.filter(m=>m.type==='seed').length,2);
  assert.equal(f.slow.messages.at(-1).seed.x,100);f.tracker.stop();
});

test('flow exit and stalled replies cannot block normal terrain capture',async()=>{
  for(const mode of ['exit','timeout']){
    const f=fixture();await f.tracker.capture();
    f.slow.emit('message',{type:'position',epoch:0,kind:'map',ok:false});
    if(mode==='exit')f.flow.emit('exit',1);
    f.advance(mode==='timeout'?2600:400);await f.tracker.capture();
    assert.equal(f.tracker.flowBusy,false,mode);assert.equal(f.flow.stopped,true,mode);
    assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,2,mode);
    f.advance(1100);await f.tracker.capture();assert.notEqual(f.tracker.flow,f.flow,mode);f.tracker.stop();
  }
});

test('busy flow can coexist with a new independent terrain scan without accumulating flow frames',async()=>{
  const f=fixture();await f.tracker.capture();
  f.slow.emit('message',{type:'position',epoch:0,kind:'map',ok:false});f.advance(400);await f.tracker.capture();
  assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,2);
  assert.equal(f.flow.messages.filter(m=>m.type==='frame').length,1);f.tracker.stop();
});

test('terrain response timeout restarts only the unresponsive worker',async()=>{
  const f=fixture();await f.tracker.capture();f.flow.emit('message',{type:'flow',epoch:0});
  f.advance(11000);await f.tracker.capture();
  assert.equal(f.tracker.worker,null);assert.equal(f.tracker.flow,f.flow);
  f.advance(1100);await f.tracker.capture();assert.notEqual(f.tracker.worker,f.slow);f.tracker.stop();
});

test('minimap transform is released only with a confirmed position and cleared on uncertainty',async()=>{
  const f=fixture(),frames=[];f.setKind('mini');
  f.tracker.on('minimap',value=>frames.push(value));await f.tracker.capture();
  const minimap={matrix:[2,0,100,0,2,200],width:200,height:200,crop:{x:.1,y:.1,width:.2,height:.2}};
  const message={type:'position',ok:true,kind:'mini',scene:'gameplay',epoch:0,capturedAt:10000,x:300,y:400,minimap};
  f.slow.emit('message',message);assert.equal(frames.at(-1),null);
  f.slow.emit('message',{...message,capturedAt:10300});assert.equal(frames.at(-1).at,10300);
  assert.deepEqual(frames.at(-1).matrix,minimap.matrix);
  f.slow.emit('message',{...message,ok:false,capturedAt:10600});assert.equal(frames.at(-1),null);
  f.tracker.pause(true);const count=frames.length;
  f.slow.emit('message',{...message,capturedAt:10900});assert.equal(frames.length,count);
  f.tracker.stop();
});

test('map UI opens the overlay even when terrain is outside the cached region, without inventing coordinates',async()=>{
  const f=fixture(),scenes=[],views=[];
  f.tracker.on('scene',s=>scenes.push(s));f.tracker.on('viewport',v=>views.push(v));
  f.setMapUi(true);await f.tracker.capture();assert.equal(scenes.at(-1),'map');
  f.slow.emit('message',{type:'position',ok:false,epoch:0,kind:'map',scene:'unknown',capturedAt:10000});
  assert.equal(scenes.at(-1),'map');assert.equal(views.length,0);
  f.flow.emit('message',{type:'flow',epoch:0});
  f.advance(400);f.setMapUi(false);f.setKind('mini');await f.tracker.capture();
  assert.equal(scenes.at(-1),'gameplay');f.tracker.stop();
});
test('scene capture stays live while terrain and flow workers are initializing or busy',async()=>{
  const f=fixture(),scenes=[];f.tracker.on('scene',(scene,at)=>scenes.push({scene,at}));
  f.tracker.ready=false;f.tracker.flowReady=false;f.setMapUi(true);await f.tracker.capture();
  assert.deepEqual(scenes,[{scene:'map',at:10000}]);
  assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,0);
  f.tracker.busy=true;f.tracker.flowBusy=true;f.advance(300);f.setMapUi(false);f.setKind('mini');await f.tracker.capture();
  assert.deepEqual(scenes.at(-1),{scene:'gameplay',at:10300});f.tracker.stop();
});

test('late terrain and motion results cannot masquerade as current map screen evidence',async()=>{
  const f=fixture(),scenes=[];f.tracker.on('scene',s=>scenes.push(s));await f.tracker.capture();
  assert.deepEqual(scenes,['unknown']);
  f.slow.emit('message',{type:'position',ok:false,epoch:0,kind:'map',scene:'map',capturedAt:9000});
  f.flow.emit('message',{type:'flow-anchor',epoch:0,viewport:{at:10000}});
  assert.deepEqual(scenes,['unknown']);f.tracker.stop();
});

test('failed fallback capture cannot release a busy worker or publish after suspension',async()=>{
  const f=fixture(),scenes=[];f.tracker.on('scene',s=>scenes.push(s));
  f.tracker.busy=true;await f.tracker.captureLegacy();
  assert.equal(f.tracker.busy,true);assert.deepEqual(scenes,['unknown']);
  f.tracker.pause(true);await f.tracker.captureLegacy();
  assert.deepEqual(scenes,['unknown']);f.tracker.stop();
});

test('capture and flow continue while the terrain worker is busy; there is no frame backlog',async()=>{
  const f=fixture();await f.tracker.capture();
  assert.equal(f.tracker.busy,true);assert.equal(f.slow.messages.length,1);assert.equal(f.flow.messages.filter(m=>m.type==='frame').length,1);
  f.advance(60);await f.tracker.capture();assert.equal(f.flow.messages.filter(m=>m.type==='frame').length,1,'only one flow frame can be in flight');
  for(let id=1;id<5;id++){
    f.flow.emit('message',{type:'flow',epoch:0,id,capturedAt:10000+(id-1)*60});f.advance(60);await f.tracker.capture();
  }
  assert.equal(f.slow.messages.length,1);assert.equal(f.flow.messages.filter(m=>m.type==='frame').length,5);
  assert.equal(f.requests[0].detail,true);assert.ok(f.requests.slice(1).every(r=>r.detail===false));
  assert.equal(f.slow.messages[0].pixelWidth,1280);
  assert.equal(f.flow.messages.at(-1).pixelWidth,640);
  assert.equal(f.flow.messages.at(-1).width,1280,'small frames retain the full map coordinate space');f.tracker.stop();
});
test('delayed terrain anchors go through motion rebasing, never directly to the display',async()=>{
  const f=fixture(),views=[];f.tracker.on('viewport',v=>views.push(v));await f.tracker.capture();
  const viewport={width:1280,height:720,matrix:[2,0,1000,0,2,2000]};
  const message={type:'position',ok:true,kind:'map',scene:'map',hasPlayer:false,epoch:0,id:1,capturedAt:10000,viewport};
  f.slow.emit('message',message);f.slow.emit('message',{...message,id:2,capturedAt:10100});
  assert.equal(views.length,0);assert.equal(f.flow.messages.at(-1).type,'anchor');
  f.flow.emit('message',{type:'flow-anchor',epoch:0,viewport:{...viewport,at:10200,fast:true}});
  assert.equal(views.length,1);assert.equal(views[0].at,10200);f.tracker.stop();
});
test('screenshot pause and gameplay transitions discard old map results',async()=>{
  const f=fixture(),views=[];f.tracker.on('viewport',v=>views.push(v));await f.tracker.capture();
  f.tracker.pause(true);
  f.flow.emit('message',{type:'flow',epoch:0,viewport:{at:10000}});assert.equal(views.length,0);assert.equal(f.tracker.flowBusy,false);
  f.tracker.pause(false);f.setKind('mini');f.advance(500);await f.tracker.capture();
  f.flow.emit('message',{type:'flow-anchor',epoch:2,viewport:{at:10500}});assert.equal(views.length,0);
  f.disable();await f.tracker.capture();assert.equal(f.stops,2);f.tracker.stop();
  assert.equal(f.slow.stopped,true);assert.equal(f.flow.stopped,true);
});
test('failed video capture falls back to the existing thumbnail tracker',async()=>{
  const f=fixture();f.fail();await f.tracker.capture();
  assert.equal(f.tracker.streamUnavailable,true);assert.equal(f.tracker.captureBusy,false);assert.equal(f.stops,1);
  f.tracker.stop();
});

test('foreground suspension releases screen capture and timers, then resumes with a fresh stream',async()=>{
  const f=fixture();await f.tracker.capture();
  const oldStream=f.tracker.stream;
  assert.equal(f.timers.size,1);
  f.tracker.pause(true);
  assert.equal(f.stops,1);assert.equal(f.tracker.stream,null);assert.equal(f.timers.size,0);
  const epoch=f.tracker.epoch,count=f.requests.length;
  f.tracker.pause(true);await f.tracker.capture();
  assert.equal(f.tracker.epoch,epoch);assert.equal(f.stops,1);assert.equal(f.requests.length,count);
  f.flow.emit('message',{type:'flow',epoch:0});f.slow.emit('message',{type:'position',epoch:0});
  f.tracker.pause(false);f.advance(300);await f.tracker.capture();
  assert.notEqual(f.tracker.stream,oldStream);assert.equal(f.timers.size,1);assert.equal(f.requests.length,count+1);
  f.tracker.stop();assert.equal(f.timers.size,0);
});

test('suspending a starting capture cannot revive the stream or switch to fallback',async()=>{
  const f=fixture();f.deferStart();const pending=f.tracker.capture();
  f.tracker.pause(true);f.finishStart();await pending;
  assert.equal(f.stops,1);assert.equal(f.tracker.stream,null);assert.equal(f.requests.length,0);
  assert.equal(f.tracker.streamUnavailable,undefined);assert.equal(f.tracker.captureBusy,false);assert.equal(f.timers.size,0);
  f.tracker.pause(false);await f.tracker.capture();assert.equal(f.requests.length,1);f.tracker.stop();
});

test('a lost fast zoom requests another terrain scan without waiting for the locked interval',async()=>{
  const f=fixture();await f.tracker.capture();
  f.tracker.busy=false;f.tracker.fastAt=10000;
  f.flow.emit('message',{type:'flow',epoch:0,tracked:false,capturedAt:10000});
  f.advance(350);await f.tracker.capture();
  assert.equal(f.requests.at(-1).detail,true);
  assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,2);f.tracker.stop();
});

test('wide recovery seeds detail search without inventing a player position',async()=>{
  const f=fixture(),positions=[];f.tracker.on('position',p=>positions.push(p));await f.tracker.capture();
  f.slow.emit('message',{type:'position',ok:true,epoch:0,kind:'map',scene:'map',hasPlayer:false,referenceResolution:25,edge:true,x:18000,y:13000,capturedAt:10000,
    viewport:{width:1280,height:720,matrix:[1,0,17000,0,1,12000]}});
  assert.equal(f.slow.messages.at(-1).type,'seed');
  assert.equal(f.slow.messages.at(-1).seed.x,18000);
  assert.equal(positions.length,0);assert.equal(f.tracker.ready,false);f.tracker.stop();
});

test('recovered zoom displays immediately and schedules independent precision correction',async()=>{
  const f=fixture(),views=[];f.tracker.on('viewport',v=>views.push(v));await f.tracker.capture();
  const viewport={at:10000,anchorAt:10000};
  f.flow.emit('message',{type:'flow',epoch:0,tracked:true,recovered:true,viewport,capturedAt:10000});
  assert.equal(views.length,1);assert.equal(f.tracker.recoveryScan,true);
  f.advance(350);await f.tracker.capture();
  assert.equal(f.requests.at(-1).detail,false,'busy terrain worker does not block small motion frames');
  f.flow.emit('message',{type:'flow',epoch:0,tracked:true,viewport,capturedAt:10350});
  f.tracker.busy=false;f.advance(50);await f.tracker.capture();
  assert.equal(f.requests.at(-1).detail,true);
  assert.equal(f.slow.messages.filter(m=>m.type==='frame').length,2);
  assert.equal(f.tracker.recoveryScan,false);f.tracker.stop();
});
