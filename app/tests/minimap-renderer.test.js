'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
test('minimap pins hold subpixel noise, animate nearby movement and snap after a large correction or clear',()=>{
  let onFrame;const children=[];
  const layer={clientWidth:200,clientHeight:200,style:{},appendChild(n){children.push(n);},replaceChildren(){children.length=0;}};
  const context={document:{getElementById:()=>layer,createElement:()=>({style:{},dataset:{},appendChild(){},remove(){children.splice(children.indexOf(this),1);}})},window:{minimap:{onFrame(f){onFrame=f;}}},lucide:{createIcons(){}},Date:{now:()=>1000},setInterval:()=>1,clearInterval(){}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../minimap-renderer.js'),'utf8'),context);
  const send=x=>onFrame({pins:[{key:'chest',x,y:.5}],at:1000});
  send(.5);const pin=children[0];assert.equal(pin.style.transition,'none');
  send(.502);assert.equal(pin.style.left,'50%');
  send(.504);assert.equal(pin.style.left,'50.4%');assert.match(pin.style.transition,/120ms/);assert.equal(children.length,1);
  send(.8);assert.equal(pin.style.transition,'none');assert.equal(pin.style.left,'80%');
  onFrame({pins:[],at:0});assert.equal(children.length,0);
  send(.6);assert.notEqual(children[0],pin);assert.equal(children[0].style.transition,'none');
});
