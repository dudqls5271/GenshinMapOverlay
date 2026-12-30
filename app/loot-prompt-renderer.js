'use strict';
lucide.createIcons();
const select=document.getElementById('candidate'),confirm=document.getElementById('confirm'),dismiss=document.getElementById('dismiss'),mapButton=document.getElementById('map');
let state=null,token=null,optionsKey='';
function refresh(){
  const item=state?.candidates.find(c=>c.key===select.value);
  document.getElementById('location').textContent=item?`지도 좌표 ${Math.round(item.x)}, ${Math.round(item.y)}`:'';
  confirm.disabled=!item||state.pending||state.expired;
  select.disabled=Boolean(state?.pending||state?.expired);
  dismiss.disabled=Boolean(state?.pending);
  mapButton.disabled=Boolean(state?.pending);
}
window.loot.onState(value=>{
  state=value;
  const nextOptions=JSON.stringify(value.candidates.map(c=>[c.key,c.name,c.number]));
  if(token!==value.token||optionsKey!==nextOptions){
    optionsKey=nextOptions;
    token=value.token;select.replaceChildren(new Option('완료할 대상 선택',''),...value.candidates.map(c=>new Option(`${c.name} #${c.number}`,c.key)));
    if(value.candidates.length===1)select.value=value.candidates[0].key;
  }
  document.getElementById('message').textContent=value.message||(value.candidates.length?'이 대상을 완료로 표시할까요?':'근처에 켜 둔 미완료 상자·선령이 없어요.');refresh();
});
select.addEventListener('change',refresh);
confirm.addEventListener('click',()=>{if(!confirm.disabled){confirm.disabled=true;window.loot.command({action:'confirm',token,key:select.value});}});
dismiss.addEventListener('click',()=>window.loot.command({action:'dismiss',token}));
mapButton.addEventListener('click',()=>window.loot.command({action:'map',token}));
