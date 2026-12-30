const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {cursorInView,drawOverlayCursor,MouseActivity}=require('../overlay-cursor');
test('passive mouse helper stays hidden until movement and expires while a pad is used',()=>{
  const activity=new MouseActivity();
  assert.equal(activity.update({x:20,y:30},0),false);
  assert.equal(activity.update({x:20,y:30},500),false);
  assert.equal(activity.update({x:21,y:30},600),true);
  assert.equal(activity.update({x:21,y:30},1399),true);
  assert.equal(activity.update({x:21,y:30},1400),false);
  assert.equal(activity.update({x:21,y:31},1500),true);
  assert.equal(activity.update({x:NaN,y:31},1600),false);
});
test('cursor uses DIP coordinates and accounts for toolbar, page zoom and negative monitors',()=>{
  const window={x:-1400,y:24},view={x:0,y:96,width:1200,height:700};
  assert.deepEqual(cursorInView({x:-1200,y:320},window,view,2),{x:100,y:100});
  assert.equal(cursorInView({x:-1200,y:100},window,view),null);
  assert.equal(cursorInView({x:-200,y:320},window,view),null);
  assert.equal(cursorInView({x:NaN,y:320},window,view),null);
});
test('passive pointer is non-interactive and disappears when native interaction resumes',()=>{
  let pointer=null;
  const context=vm.createContext({document:{getElementById:()=>pointer,
    createElement:()=>({style:{},setAttribute(){},appendChild(){},remove(){pointer=null;}}),
    documentElement:{appendChild(node){pointer=node;}}}});
  vm.runInContext(`(${drawOverlayCursor.toString()})({x:20,y:30})`,context);
  assert.match(pointer.style.cssText,/pointer-events:none/);
  assert.equal(pointer.style.transform,'translate(20px,30px)');
  vm.runInContext(`(${drawOverlayCursor.toString()})(null)`,context);
  assert.equal(pointer,null);
});
