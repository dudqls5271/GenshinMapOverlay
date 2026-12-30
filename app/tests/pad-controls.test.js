const test=require('node:test');
const assert=require('node:assert/strict');
const {PadModeGesture,PadInputSource}=require('../pad-controls');
const neutral={index:0,active:true,lt:0,rt:0};
const held={...neutral,lt:1,rt:1};
test('mode chord requires neutral and a sustained hold, then full release before repeating',()=>{
  const g=new PadModeGesture();
  for(let t=0;t<600;t+=100)assert.equal(g.update(held,t).toggle,false);
  g.update(neutral,600);
  for(let t=700;t<1200;t+=100)assert.deepEqual(g.update(held,t),{toggle:false,consume:true});
  assert.deepEqual(g.update(held,1200),{toggle:true,consume:true});
  assert.equal(g.update(held,1300).toggle,false);
  assert.equal(g.update({...held,lt:0},1400).consume,true);
  assert.equal(g.update(held,1500).toggle,false);
  g.update(neutral,1600);
  for(let t=1700;t<2200;t+=100)assert.equal(g.update(held,t).toggle,false);
  assert.equal(g.update(held,2200).toggle,true);
});
test('single triggers stay available and disconnected or stale holds cannot switch modes',()=>{
  const g=new PadModeGesture();g.update(neutral,0);
  assert.deepEqual(g.update({...neutral,rt:1},33),{toggle:false,consume:false});
  g.update(held,66);
  for(let t=400;t<1000;t+=100)assert.equal(g.update(held,t).toggle,false);
  g.update(neutral,1000);g.update(held,1100);g.update({...held,active:false},1200);
  for(let t=1300;t<2000;t+=100)assert.equal(g.update(held,t).toggle,false);
});
test('background reports have one owner and empty toolbar reports do not erase the map pad',()=>{
  const s=new PadInputSource();
  assert.equal(s.accept('map',true,null,0),true);
  assert.equal(s.accept('toolbar',false,null,33),false);
  assert.equal(s.accept('toolbar',true,null,66),false);
  assert.equal(s.accept('map',true,null,99),true);
  assert.equal(s.accept('map',true,'toolbar',120),false);
  assert.equal(s.accept('toolbar',true,'toolbar',120),true);
  assert.equal(s.accept('map',true,null,200),false);
  assert.equal(s.accept('map',true,null,400),true);
  assert.equal(s.accept('map',false,null,433),true);
  assert.equal(s.accept('toolbar',true,null,466),true);
});
