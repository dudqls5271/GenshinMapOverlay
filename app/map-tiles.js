'use strict';
function tileSource(context){
  if(!context)return null;
  const version=String(context.target);
  if(!/^[a-zA-Z0-9_-]{1,48}$/.test(version))return null;
  if(!context.modern)return context.type==='teyvat'&&/^\d{6,8}$/.test(version)?{mapCode:'teyvat',version,mapSize:27600}:null;
  let url;try{url=new URL(context.tileBaseUrl);}catch{return null;}
  if(url.origin!=='https://assets.gamedot.org'||url.search||url.hash||url.username||url.password||!/^\/(?:legacy\/)?maps\/[a-z0-9-]+(?:\/tiles)?\/?$/.test(url.pathname))return null;
  if(!/^[a-z0-9-]+$/.test(context.type)||!Number.isFinite(context.mapSize)||context.mapSize<256||context.mapSize>100000)return null;
  const tileVersion=Number(context.tileVersion)||0;if(!Number.isInteger(tileVersion)||tileVersion<0)return null;
  return {mapCode:context.type,version,mapSize:context.mapSize,tileBaseUrl:url.href.replace(/\/$/,''),tileVersion};
}
function tileUrl(source,resolution,x,y){
  const base=source.tileBaseUrl||'https://genshin.gamedot.org/file/maps/teyvat';
  return `${base}/${source.version}/genshin_${resolution}_${x}_${y}.jpeg${source.tileVersion?`?v=${source.tileVersion}`:''}`;
}
function tileCacheKey(source,resolution,x,y){return `${source.mapCode||'teyvat'}-${source.tileVersion||0}-${source.version}-${resolution}-${x}-${y}.bin`;}
module.exports={tileSource,tileUrl,tileCacheKey};
