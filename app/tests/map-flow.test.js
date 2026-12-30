'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {compose,inverse,FlowAlignment}=require('../map-flow');
const frame=(id,at=id*50,epoch=0)=>({id,capturedAt:at,epoch,width:1280,height:720});
const viewport={matrix:[2,0,18000,0,2,9000],width:1280,height:720};
test('affine inverse composes pan and zoom without changing world coordinates',()=>{
  const m=[1.03,.002,20,-.001,1.02,-8],unit=compose(m,inverse(m));
  for(let i=0;i<6;i++)assert.ok(Math.abs(unit[i]-[1,0,0,0,1,0][i])<1e-8);
  assert.equal(inverse([0,0,0,0,0,0]),null);
});
test('late terrain results rebase through newer motion instead of rolling back',()=>{
  const a=new FlowAlignment();a.frame(frame(1),null);
  a.frame(frame(2),[1,0,10,0,1,5]);a.frame(frame(3),[1,0,10,0,1,5]);
  assert.equal(a.anchor({...frame(1),viewport}),true);
  assert.deepEqual(a.viewport().matrix,[2,0,17960,0,2,8980]);
  assert.equal(a.viewport().at,150);assert.equal(a.viewport().fast,true);
  a.frame(frame(4),[2,0,0,0,2,0]);
  assert.deepEqual(a.viewport().matrix,[1,0,17960,0,1,8980]);
  assert.equal(a.anchor({...frame(3),viewport:{...viewport,matrix:[2,0,17961,0,2,8981]}}),true);
  assert.deepEqual(a.viewport().matrix,[1,0,17960.3,0,1,8980.3]);
  assert.equal(a.anchor({...frame(1),viewport}),false);
});

test('small alternating terrain errors are damped while actual dragging and recovery stay immediate',()=>{
  const a=new FlowAlignment();a.frame(frame(1),null);a.anchor({...frame(1),viewport});
  let rawMovement=0,filteredMovement=0,lastRaw=18000,lastFiltered=18000;
  for(let id=2;id<20;id++){
    a.frame(frame(id),[1,0,0,0,1,0]);
    const x=18000+(id%2?2:-2);
    a.anchor({...frame(id),viewport:{...viewport,matrix:[2,0,x,0,2,9000]}});
    const filtered=a.viewport().matrix[2];
    rawMovement+=Math.abs(x-lastRaw);filteredMovement+=Math.abs(filtered-lastFiltered);
    lastRaw=x;lastFiltered=filtered;
  }
  assert.ok(filteredMovement<rawMovement*.25);
  const before=a.viewport().matrix;
  a.frame(frame(20),[1,0,20,0,1,-10]);
  assert.equal(a.viewport().matrix[2],before[2]-40);
  assert.equal(a.viewport().matrix[5],before[5]+20);
  const recovered={...viewport,matrix:[2,0,19000,0,2,9500]};
  a.anchor({...frame(20),viewport:recovered});assert.deepEqual(a.viewport().matrix,recovered.matrix);
});
test('lost motion, capture pauses, changed resolution and scene changes invalidate anchors',()=>{
  for(const next of [{...frame(2),epoch:1},{...frame(2),width:640},frame(2,900)]){
    const a=new FlowAlignment();a.frame(frame(1),null);a.anchor({...frame(1),viewport});
    assert.equal(a.frame(next,[1,0,0,0,1,0]),null);
    assert.equal(a.anchor({...frame(1),viewport}),false);
  }
  const a=new FlowAlignment();a.frame(frame(1),null);a.anchor({...frame(1),viewport});
  assert.equal(a.frame(frame(2),null),null);assert.equal(a.anchor({...frame(1),viewport}),false);
});
test('unverified flow cannot keep following indefinitely',()=>{
  const a=new FlowAlignment();a.frame(frame(1),null);a.anchor({...frame(1),viewport});
  for(let id=2;id<=125;id++)a.frame(frame(id),[1,0,0,0,1,0]);
  assert.equal(a.viewport(),null);
  assert.equal(a.anchor({...frame(1),viewport}),false);
});

test('screen recovery preserves anchor age and drops pre-gap terrain results',()=>{
  const a=new FlowAlignment(),first=frame(1,10000);
  a.frame(first,null);a.anchor({...first,viewport});
  const reference={frame:first,viewport:a.viewport()};
  a.frame(frame(2,10100),null);
  const result=a.recover(frame(3,10200),reference,[2,0,20,0,2,10]);
  assert.deepEqual(result.matrix,[1,0,17980,0,1,8990]);
  assert.equal(result.anchorAt,10000);
  assert.equal(a.anchor({...first,viewport}),false);
  const current={frame:frame(3,10200),viewport:result};
  assert.equal(a.recover(frame(4,10300),current,[1,0,0,0,1,0]).anchorAt,10000);
  for(let at=10400;at<=16100;at+=100)a.frame(frame(at,at),[1,0,0,0,1,0]);
  assert.equal(a.viewport(),null);
});

test('screen recovery rejects expired references, scene changes and changed dimensions',()=>{
  const first=frame(1,10000),reference={frame:first,viewport:{...viewport,anchorAt:10000}};
  for(const next of [frame(2,9999),frame(2,11201),frame(2,10100,1),{...frame(2,10100),width:640},{...frame(2,10100),height:360}]){
    assert.equal(new FlowAlignment().recover(next,reference,[1,0,0,0,1,0]),null);
  }
  const expired={frame:frame(2,15900),viewport:{...viewport,anchorAt:10000}};
  assert.equal(new FlowAlignment().recover(frame(3,16001),expired,[1,0,0,0,1,0]),null);
  assert.equal(new FlowAlignment().recover(frame(2,10100),reference,[0,0,0,0,0,0]),null);
});
