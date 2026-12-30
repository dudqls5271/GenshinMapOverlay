'use strict';
// Map routes include separate worlds and nested wiki/share selections.
function isMapInputPage(value){
  try{
    const url=new URL(value);
    if(url.protocol!=='https:'||url.username||url.password||url.port)return false;
    if(url.hostname==='genshin.gamedot.org')return url.pathname==='/'&&url.searchParams.get('mid')==='genshinmaps';
    return url.hostname==='gamedot.org'&&/^\/genshin\/map\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[^\s]*)?$/.test(url.pathname);
  }catch{return false;}
}
module.exports={isMapInputPage};
