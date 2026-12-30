'use strict';
function recoveryRegions(seed,mapSize=27600,regionSeeds=[]) {
  // Seven 1024-world-unit tiles, with two tiles of overlap between searches.
  const regions=[];
  const steps=[];for(let x=0;x<Math.max(1,Math.ceil(mapSize/1024)-6);x+=5)steps.push(x);
  for(const y of steps)for(const x of steps){
    regions.push({x:Math.min(mapSize/2+Math.max(0,mapSize/2-3072),(x+3)*1024),y:Math.min(mapSize/2+Math.max(0,mapSize/2-3072),(y+3)*1024)});
  }
  const nearest=(a,b)=>Math.hypot(a.x-seed.x,a.y-seed.y)-Math.hypot(b.x-seed.x,b.y-seed.y);
  // Teleports cross large empty areas. Try the site's named regions before
  // exhaustively walking the old position's neighbouring grid squares.
  const hints=regionSeeds.filter(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)&&p.x>=0&&p.y>=0&&p.x<=mapSize&&p.y<=mapSize).slice(0,64).sort(nearest);
  const seen=new Set();
  return [...hints,...regions.sort(nearest)].filter(p=>{
    const side=Math.min(7,Math.ceil(mapSize/1024)),limit=Math.ceil(mapSize/1024)-side;
    const origin=n=>Math.max(0,Math.min(limit,Math.floor(n/1024)-Math.floor(side/2)));
    const key=`${origin(p.x)},${origin(p.y)}`;
    if(seen.has(key))return false;seen.add(key);return true;
  });
}
module.exports={recoveryRegions};
