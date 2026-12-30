'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
function fixture(){
  const context=vm.createContext({require:name=>name==='node:worker_threads'?{parentPort:{},workerData:{}}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name)});
  const source=fs.readFileSync(path.join(__dirname,'../vision-worker.js'),'utf8').split("parentPort.on('message'")[0];
  vm.runInContext(source,context);
  const run=code=>vm.runInContext(code,context);
  run(`reference={kind:'base'};detailReference={kind:'detail'};wideReference=null;var calls=[];
    trackAtResolution=(_frame,atlas)=>{calls.push(atlas.kind);return {ok:true,x:10,y:20};};`);
  return {run};
}
test('HUD minimap uses detailed terrain rather than skipping it after a weak base match',()=>{
  const f=fixture(),result=f.run(`searchFrame({kind:'mini'},new Map())`);
  assert.equal(result.referenceResolution,100);assert.equal(f.run('calls.join()'),'detail');
});
test('minimap falls back to the base atlas if detailed features do not match',()=>{
  const f=fixture();f.run(`trackAtResolution=(_frame,atlas)=>{calls.push(atlas.kind);return {ok:atlas.kind==='base'};};`);
  assert.equal(f.run(`searchFrame({kind:'mini'},new Map()).ok`),true);
  assert.equal(f.run('calls.join()'),'detail,base');
});
test('large-map atlas selection is unchanged',()=>{
  const f=fixture();assert.equal(f.run(`searchFrame({kind:'map'},new Map()).ok`),true);
  assert.equal(f.run('calls.join()'),'base');
});
