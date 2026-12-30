const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateTransform,PositionGuard}=require('../position-guard');
test('real terrain transforms pass while weak and distorted matches fail',()=>{
  assert.equal(validateTransform([.755,.004,731,.002,.747,477],34,46,150,140),true);
  assert.equal(validateTransform([.755,.004,731,.002,.747,477],5,46,150,140),false);
  assert.equal(validateTransform([1,1,0,0,1,0],25,30,150,140),false);
  assert.equal(validateTransform([-1,0,0,0,1,0],25,30,150,140),false);
  assert.equal(validateTransform([1,0,0,0,1,0],25,30,8,10),false);
});

test('map scale limits follow atlas resolution without weakening minimap or match confidence',()=>{
  const wide={minScale:1/24,maxScale:2.5};
  assert.equal(validateTransform([.1,0,0,0,.1,0],140,180,240,220),false);
  assert.equal(validateTransform([.1,0,0,0,.1,0],140,180,240,220,wide),true);
  assert.equal(validateTransform([.03,0,0,0,.03,0],140,180,240,220,wide),false);
  assert.equal(validateTransform([.1,0,0,0,.1,0],5,180,240,220,wide),false);
  assert.equal(validateTransform([5,0,0,0,5,0],140,180,240,220,{minScale:1/6,maxScale:10}),true);
});
test('first fix needs confirmation; movement is tracked without introducing a fake position',()=>{
  const guard=new PositionGuard();
  assert.equal(guard.accept({x:100,y:200},1000),null);
  assert.equal(guard.accept({x:102,y:202},1800).x,102);
  assert.equal(guard.accept({x:113,y:205},2600).x,113);
});
test('single false jump is rejected, consistently reacquired position is accepted',()=>{
  const guard=new PositionGuard();
  guard.accept({x:100,y:200},1000);guard.accept({x:100,y:200},1800);
  assert.equal(guard.accept({x:2000,y:3000},2600),null);
  assert.equal(guard.accept({x:110,y:200},3400).x,110);
  assert.equal(guard.accept({x:2000,y:3000},4200),null);
  assert.equal(guard.accept({x:2001,y:3000},5000),null);
  assert.equal(guard.accept({x:2003,y:3001},5800).x,2003);
});
test('old fix requires reacquisition, invalid coordinates never propagate',()=>{
  const guard=new PositionGuard();
  guard.accept({x:100,y:200},1000);guard.accept({x:100,y:200},1800);
  assert.equal(guard.accept({x:NaN,y:1},1900),null);
  assert.equal(guard.accept({x:100,y:200},15000),null);
  assert.equal(guard.accept({x:100,y:200},15800),null);
  assert.equal(guard.accept({x:100,y:200},16600).x,100);
});
