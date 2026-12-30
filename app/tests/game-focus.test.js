'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {focusGame}=require('../game-focus');
function fixture(options={}){
  let timeout,cancelled=false,args;
  const child=new EventEmitter();child.stdout=new PassThrough();child.kill=()=>child.killed=true;
  const result=focusGame({...options,ownerPid:42,launch:(...a)=>{args=a;return child;},schedule:fn=>{timeout=fn;return 1;},cancel:()=>cancelled=true});
  return {result,child,get args(){return args;},get cancelled(){return cancelled;},timeout:()=>timeout()};
}
test('game focus is a bounded hidden helper request, with success only after a confirmed activation',async()=>{
  const f=fixture();assert.match(f.args[0],/GameWindowFocus\.exe$/);assert.deepEqual(f.args[1],['42']);assert.equal(f.args[2].windowsHide,true);
  f.child.stdout.write('{"ok":true}');f.child.emit('close',0);
  assert.equal((await f.result).ok,true);assert.equal(f.cancelled,true);
});

test('fullscreen repair requests a non-activating helper mode and retains its outcome',async()=>{
  const f=fixture({fullscreenOnly:true});
  assert.deepEqual(f.args[1],['42','--fullscreen-only']);
  f.child.stdout.write('{"ok":true,"reason":"windowed"}');f.child.emit('close',0);
  assert.deepEqual(await f.result,{ok:true,reason:'windowed'});
});
test('focus failure, malformed output, timeout and process errors do not pretend activation succeeded',async()=>{
  for(const [output,code] of [['{"ok":false}',1],['{"ok":true}',1],['bad',0],['',0]]){
    const f=fixture();f.child.stdout.write(output);f.child.emit('close',code);assert.equal((await f.result).ok,false);
  }
  const stalled=fixture();stalled.timeout();assert.equal((await stalled.result).ok,false);assert.equal(stalled.child.killed,true);
  const failed=fixture();failed.child.emit('error',Error('missing'));assert.equal((await failed.result).ok,false);
});

test('fullscreen outcome reports the native transparent-window repair count',async()=>{
  const f=fixture({fullscreenOnly:true});f.child.stdout.write('{"ok":true,"reason":"fullscreen","parked":2}');f.child.emit('close',0);
  assert.deepEqual(await f.result,{ok:true,reason:'fullscreen',parked:2});
});
