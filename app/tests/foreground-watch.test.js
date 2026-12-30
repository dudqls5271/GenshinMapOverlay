'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {PassThrough}=require('node:stream');
const {parseForeground,watchForeground}=require('../foreground-watch');

function fixture(){
  let time=0,next=0,errors=0;
  const tasks=new Map(),children=[],values=[],launches=[];
  const watcher=watchForeground({ownerPid:42,now:()=>time,onChange:v=>values.push(v),onError:()=>errors++,
    schedule:(fn,delay)=>{const id=++next;tasks.set(id,{fn,delay});return id;},cancel:id=>tasks.delete(id),
    launch:(...args)=>{launches.push(args);const c=new EventEmitter();c.stdout=new PassThrough();c.kill=()=>{c.killed=true;c.emit('exit',0);};children.push(c);return c;}});
  return {watcher,children,values,launches,get errors(){return errors;},get tasks(){return tasks.size;},
    line:(value,index=children.length-1)=>children[index].stdout.write(JSON.stringify(value)+'\n'),
    advance:ms=>time+=ms,fire:delay=>{const entry=[...tasks].find(([,v])=>v.delay===delay);assert.ok(entry);tasks.delete(entry[0]);entry[1].fn();}};
}

test('only the foreground game or overlay process (including owned login windows) is allowed',()=>{
  assert.deepEqual(parseForeground('{"pid":42,"game":false}',42),{allowed:true,game:false});
  assert.deepEqual(parseForeground('{"pid":99,"game":true}',42),{allowed:true,game:true});
  assert.deepEqual(parseForeground('{"pid":99,"game":false}',42),{allowed:false,game:false});
  assert.deepEqual(parseForeground('{"pid":0,"game":false}',42),{allowed:false,game:false});
  for(const line of ['bad','null','{}','{"pid":-1,"game":true}','{"pid":"42","game":false}','{"pid":42,"game":"true"}'])assert.equal(parseForeground(line,42),null);
});

test('foreground helper is hidden and switches on live foreground identity, not game existence',()=>{
  const f=fixture();
  assert.equal(f.values.at(-1).allowed,false);
  assert.match(f.launches[0][0],/ForegroundWatch\.exe$/);assert.deepEqual(f.launches[0][1],['42']);assert.equal(f.launches[0][2].windowsHide,true);
  for(const value of [{pid:99,game:true},{pid:55,game:false},{pid:42,game:false},{pid:99,game:true}])f.line(value);
  assert.deepEqual(f.values.map(v=>v.allowed),[false,true,false,true,true]);
  f.watcher.stop();assert.equal(f.children[0].killed,true);assert.equal(f.tasks,0);assert.equal(f.errors,0);
});

test('stalled or invalid foreground samples hide the overlay and restart only the reader',()=>{
  const f=fixture();f.line({pid:99,game:true});f.advance(4500);f.line({bad:true});f.fire(1000);
  assert.equal(f.values.at(-1).allowed,false);assert.equal(f.errors,1);assert.equal(f.children[0].killed,true);
  f.fire(5000);assert.equal(f.children.length,2);
  f.line({pid:99,game:true},0);assert.equal(f.values.at(-1).allowed,false,'old child cannot restore visibility');
  f.line({pid:42,game:false});assert.equal(f.values.at(-1).allowed,true);
  f.watcher.stop();assert.equal(f.tasks,0);
});

test('helper exit fails closed and shutdown cancels retries without additional launches',()=>{
  const f=fixture();f.line({pid:42,game:false});f.children[0].emit('error',Error('unavailable'));
  assert.equal(f.values.at(-1).allowed,false);assert.equal(f.errors,1);
  f.watcher.stop();assert.equal(f.tasks,0);assert.equal(f.children.length,1);
});
