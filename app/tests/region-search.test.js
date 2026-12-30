'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {recoveryRegions}=require('../region-search');
test('regional search covers the entire surface with overlap and tries nearby regions first',()=>{
  const seed={x:17409,y:12856},regions=recoveryRegions(seed);
  assert.equal(regions.length,25);assert.deepEqual(regions[0],{x:18432,y:13312});
  for(let i=1;i<regions.length;i++)assert.ok(Math.hypot(regions[i].x-seed.x,regions[i].y-seed.y)>=Math.hypot(regions[i-1].x-seed.x,regions[i-1].y-seed.y));
  for(let y=0;y<=27600;y+=100)for(let x=0;x<=27600;x+=100){
    assert.ok(regions.some(p=>x>=p.x-3072&&x<=p.x+4096&&y>=p.y-3072&&y<=p.y+4096),`${x},${y}`);
  }
});

test('teleport recovery tries named regions first, deduplicates tiles and still covers the entire map',()=>{
  const seed={x:12488,y:14694},hints=[{x:15559,y:12916},{x:21979,y:15402}];
  const regions=recoveryRegions(seed,27600,[...hints,...hints,{x:NaN,y:0},{x:-5,y:2}]);
  assert.deepEqual(regions.slice(0,2),hints);
  const origins=regions.map(p=>`${Math.max(0,Math.min(20,Math.floor(p.x/1024)-3))},${Math.max(0,Math.min(20,Math.floor(p.y/1024)-3))}`);
  assert.equal(new Set(origins).size,origins.length);
  for(let y=0;y<=27600;y+=100)for(let x=0;x<=27600;x+=100){
    assert.ok(regions.some(p=>{const ox=Math.max(0,Math.min(20,Math.floor(p.x/1024)-3))*1024,oy=Math.max(0,Math.min(20,Math.floor(p.y/1024)-3))*1024;return x>=ox&&x<=ox+7168&&y>=oy&&y<=oy+7168;}));
  }
});
