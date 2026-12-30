'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createSessionPersistence}=require('../session-persistence');
function fixture(){
  const cookies=new EventEmitter(),timers=new Map(),calls=[];let id=0,fail=false;
  cookies.flushStore=async()=>{calls.push('cookies');if(fail)throw Error('failed');};
  const store=createSessionPersistence({cookies,flushStorageData:()=>calls.push('storage')},{schedule:fn=>{timers.set(++id,fn);return id;},cancel:id=>timers.delete(id)});
  return {cookies,timers,calls,store,fail:value=>fail=value};
}
test('login updates and logout deletions schedule a store flush without reading or changing tokens',async()=>{
  const f=fixture();
  for(const removed of [false,true]){
    f.cookies.emit('changed',{}, {domain:'.gamedot.org'},removed?'explicit':'inserted',removed);
    assert.equal(f.timers.size,1);await f.store.flush();assert.equal(f.timers.size,0);
  }
  assert.deepEqual(f.calls,['storage','cookies','storage','cookies']);f.store.dispose();
});
test('only GameDot changes trigger writes and bursts are coalesced',async()=>{
  const f=fixture();
  for(const domain of ['example.org','gamedot.org.evil.test','notgamedot.org'])f.cookies.emit('changed',{}, {domain});
  assert.equal(f.timers.size,0);
  for(const domain of ['members.gamedot.org','.gamedot.org','genshin.gamedot.org'])f.cookies.emit('changed',{}, {domain});
  assert.equal(f.timers.size,1);await f.store.flush();assert.deepEqual(f.calls,['storage','cookies']);f.store.dispose();
});
test('flush waits for cookie durability, reports failure and permits a later retry',async()=>{
  const f=fixture();f.fail(true);await assert.rejects(f.store.flush());
  f.fail(false);await f.store.flush();assert.equal(f.calls.length,4);f.store.dispose();
});
test('dispose removes listeners and pending callbacks',()=>{
  const f=fixture();f.cookies.emit('changed',{}, {domain:'gamedot.org'});f.store.dispose();
  assert.equal(f.timers.size,0);assert.equal(f.cookies.listenerCount('changed'),0);
});
