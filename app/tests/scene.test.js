const test=require('node:test');
const assert=require('node:assert/strict');
const {SceneGuard}=require('../scene-guard');
test('map needs two observations, gameplay closes after two',()=>{
  const guard=new SceneGuard();
  assert.equal(guard.update('map'),null);
  assert.equal(guard.update('map'),'map');
  assert.equal(guard.update('map'),null);
  assert.equal(guard.update('gameplay'),null);
  assert.equal(guard.update('gameplay'),'gameplay');
});
test('transient unknown frame does not close map, sustained unknown does',()=>{
  const guard=new SceneGuard();guard.update('map',1000,1000);guard.update('map',1125,1125);
  for(let t=1250;t<3000;t+=125)assert.equal(guard.update('unknown',t,t),null);
  assert.equal(guard.current,'map');assert.equal(guard.update('map',3000,3000),null);
  for(let t=3125;t<5125;t+=125)assert.equal(guard.update('unknown',t,t),null);
  assert.equal(guard.update('unknown',5125,5125),'unknown');
});
test('unknown hysteresis is duration based, and a real gameplay confirmation still closes promptly',()=>{
  const guard=new SceneGuard();guard.update('map',1000,1000);guard.update('map',1125,1125);
  for(let t=1200;t<2800;t+=25)guard.update('unknown',t,t);
  assert.equal(guard.current,'map');
  assert.equal(guard.update('gameplay',2800,2800),null);
  assert.equal(guard.update('gameplay',2925,2925),'gameplay');
});
test('cached UI results cannot count as multiple independent observations',()=>{
  const guard=new SceneGuard();
  assert.equal(guard.update('map',1000,1000),null);
  assert.equal(guard.update('map',1100,1000),null);
  assert.equal(guard.count,1);
  assert.equal(guard.update('map',1300,1300),'map');
});
test('stale, out of order, future and invalid observations do not change a confirmed scene',()=>{
  const guard=new SceneGuard();guard.update('gameplay',3000,3000);guard.update('gameplay',3300,3300);
  for(const at of [1000,3200,3500,NaN])assert.equal(guard.update('map',3400,at),null);
  assert.equal(guard.current,'gameplay');assert.equal(guard.candidate,'gameplay');
  assert.equal(guard.update('map',3600,3600),null);
  assert.equal(guard.update('map',3900,3900),'map');
});
