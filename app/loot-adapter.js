'use strict';
// The page owns its authenticated API. Only an explicit confirmed, stable key
// can reach its single-point completion operation; reads never write.
async function lootAdapter(action,position,expected){
  if(typeof window!=='undefined'&&window.__overlayModern)return window.__overlayModern.loot(action,position,expected);
  const fail=message=>({ok:false,message});
  if(typeof MAPS_Type==='undefined'||MAPS_Type!=='teyvat'||typeof MAPS_Target==='undefined'||String(MAPS_Target).includes('b1f')||typeof MAPS_PinLoad==='undefined'||typeof MAPS_PinGroup==='undefined')return fail('티바트 지상 지도에서 확인해 주세요.');
  if(!position||!Number.isFinite(position.x)||!Number.isFinite(position.y))return fail('획득 위치를 확인하지 못했어요.');
  const candidates=[];
  for(const [pinIndex,pin] of MAPS_PinLoad.entries()){
    if(!pin||pin.hide||pin.disable||pin.maps!==MAPS_Type||!/(상자|선령|chest|seelie)/i.test(String(pin.name))||!Array.isArray(pin.mapData))continue;
    const group=MAPS_PinGroup.source[pin.group];if(!group||!pin.server||!group.primary)continue;
    for(const [pointIndex,point] of pin.mapData.entries()){
      if(!point.id||point.tag?.includes('지하')||!Number.isFinite(point.x)||!Number.isFinite(point.y))continue;
      const x=point.x+MAPS_RelativeX,y=point.y+MAPS_RelativeY,distance=Math.hypot(x-position.x,y-position.y);
      if(distance>80)continue;
      const key=JSON.stringify([String(pin.server),String(point.id),String(group.primary)]);
      candidates.push({key,name:String(pin.name).slice(0,100),number:pointIndex+1,x,y,distance,done:Boolean(point.state),pinIndex,pointIndex});
    }
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  if(action==='list')return {ok:true,candidates:candidates.filter(p=>!p.done).slice(0,5)};
  if(action!=='confirm'||!expected?.key)return fail('완료할 대상을 선택해 주세요.');
  const matches=candidates.filter(p=>p.key===expected.key);
  if(matches.length!==1)return fail('대상이 바뀌었어요. 지도에서 다시 확인해 주세요.');
  const target=matches[0];
  if(target.x!==expected.x||target.y!==expected.y)return fail('상자 위치가 변경됐어요.');
  if(target.done)return {ok:true,changed:false,target};
  if(typeof userState==='undefined'||Number(userState)!==1)return fail('맵스에서 게임닷 로그인이 필요해요.');
  if(typeof CLS_MAPS_API==='undefined'||typeof CLS_MAPS_API.setPointState!=='function')return fail('게임닷 저장 기능을 확인하지 못했어요.');
  const pin=MAPS_PinLoad[target.pinIndex],point=pin.mapData[target.pointIndex],group=MAPS_PinGroup.source[pin.group];
  return new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(fail('저장 결과를 확인하지 못했어요. 지도에서 확인해 주세요.')),9000);
    try{
      CLS_MAPS_API.setPointState(pin.server,point.id,group.primary,true,response=>{
        clearTimeout(timer);
        if(response.state===false){resolve(fail('게임닷에서 완료 저장을 거절했어요.'));return;}
        if(response.state!==true){resolve(fail('저장 응답을 확인하지 못했어요.'));return;}
        point.state=true;point.uptime=Number(response.time)||0;
        pin.uptime=point.uptime;
        try{if(typeof setPinObjectRefresh==='function')setPinObjectRefresh();if(typeof refreshPinProgress==='function')refreshPinProgress(pin.group,true);}catch{}
        resolve({ok:true,changed:true,target:{...target,done:true}});
      });
    }catch{clearTimeout(timer);resolve(fail('게임닷 저장 연결에 실패했어요.'));}
  });
}
module.exports={lootAdapter};
