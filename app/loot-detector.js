'use strict';
function detectLootUi(frame,template){
  const {data,width,height}=frame;
  if(!data||width!==1280||height!==720)return false;
  let matched=false;
  for(let dy=-3;dy<=3&&!matched;dy++)for(let dx=-3;dx<=3&&!matched;dx++){
    let expected=0,actual=0,overlap=0;
    for(let y=0;y<template.height;y++)for(let x=0;x<template.width;x++){
      const p=((template.y+y+dy)*width+template.x+x+dx)*4;
      const a=data[p],b=data[p+1],c=data[p+2];
      const bright=Math.min(a,b,c)>155&&Math.max(a,b,c)-Math.min(a,b,c)<70;
      const wanted=template.rows[y][x]==='1';expected+=wanted;actual+=bright;overlap+=wanted&&bright;
    }
    matched=expected>80&&overlap/expected>.78&&overlap/Math.max(actual,1)>.65;
  }
  if(!matched)return false;
  // Multiple colored pickup labels plus the adventure reward banner are a
  // suggestion signal, never proof that a particular map pin was collected.
  let rows=0,run=0;
  for(let y=250;y<480;y++){
    let count=0,dark=0;
    for(let x=805;x<950;x++){
      const p=(y*width+x)*4,r=data[p],g=data[p+1],b=data[p+2];
      if((g>180&&r>115&&b<135&&g-r>25)||(g>170&&b>170&&r<135))count++;
      if(Math.max(r,g,b)<140)dark++;
    }
    if(count>=16&&dark>=25)run++;
    else {if(run>=3)rows++;run=0;}
  }
  return rows>=2;
}
if(typeof module!=='undefined')module.exports={detectLootUi};else globalThis.detectLootUi=detectLootUi;
