'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {captureOverlay,copyCapture}=require('../overlay-capture');
function fixture(fail=false){
  const events=[];
  return {events,win:{setContentProtection:v=>events.push(['protection',v]),isDestroyed:()=>false,isVisible:()=>true},tracker:{pause:v=>events.push(['paused',v])},wait:async()=>events.push(['wait']),capture:async()=>{events.push(['capture']);if(fail)throw Error('test');return {isEmpty:()=>false};},save:async()=>{events.push(['save']);return 'saved';}};
}
test('screenshot pauses recognition and restores exclusion before resuming',async()=>{
  const f=fixture();assert.equal(await captureOverlay(f),'saved');
  assert.deepEqual(f.events,[['paused',true],['protection',false],['wait'],['capture'],['save'],['protection',true],['wait'],['paused',false]]);
});
test('failed screenshot also restores capture protection and tracking',async()=>{
  const f=fixture(true);await assert.rejects(captureOverlay(f),/test/);
  assert.deepEqual(f.events.slice(-3),[['protection',true],['wait'],['paused',false]]);
});
test('copies a PNG through the Electron ClipboardItem API and awaits completion',async()=>{
  let saved=false;
  class ClipboardItem{constructor(data){this.data=data;}}
  const clipboard={write:async items=>{assert.equal(items.length,1);assert.equal(items[0].data['image/png'].type,'image/png');assert.equal(await items[0].data['image/png'].text(),'png');saved=true;}};
  await copyCapture({toPNG:()=>Buffer.from('png')},{clipboard,ClipboardItem});assert.equal(saved,true);
});
