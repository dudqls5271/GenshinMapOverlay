lucide.createIcons();
const $ = id => document.getElementById(id);
let padTimer;
function render(s) {
  const active=s.foregroundActive===true;
  if(active&&!padTimer)padTimer=setInterval(pollPads,33);
  else if(!active&&padTimer){clearInterval(padTimer);padTimer=null;}
  for(const name of ['terrainOpacity','pinOpacity','positionScale']){
    $(name).value=Math.round(s[name]*100);
    $(name+'Value').value=`${Math.round(s[name]*100)}%`;
  }
  $('viewportSync').checked=s.viewportSync;
  $('tracking').checked=s.tracking;
  $('autoMap').checked=s.autoMap;
  $('minimapChests').checked=s.minimapChests;
  $('padNavigation').checked=s.padNavigation&&!s.mouseInteraction;
  $('padNavigation').disabled=Boolean(s.mouseInteraction);
  $('pin').classList.toggle('active',Boolean(s.pinned));
  $('pin').setAttribute('aria-pressed',String(Boolean(s.pinned)));
  $('pin').disabled=Boolean(s.autoMap);
  $('trackingStatus').textContent=(s.tracking||s.autoMap||s.viewportSync||s.minimapChests)?s.trackingStatus:'추적 꺼짐';
  $('trackingStatus').title=s.position?`현재 위치 ${Math.round(s.position.x)}, ${Math.round(s.position.y)} · ${s.position.inliers}개 지형 일치`:s.trackingStatus;
  $('locate').disabled=!s.position;
  if($('display').options.length!==s.displays.length){$('display').replaceChildren(...s.displays.map(d=>{const o=document.createElement('option');o.value=d.id;o.textContent=d.label;return o;}));}
  $('display').value=s.displayId;
  $('padIcon').classList.toggle('connected', s.controller);
  $('padIcon').setAttribute('title', s.controller ? '패드 연결됨' : '이 창을 선택한 뒤 패드 버튼을 눌러 연결');
  $('game').textContent = !s.helperReady ? '감지 대기' : s.game ? '원신 실행 중' : '원신 미감지';
  $('game').classList.toggle('connected', s.game);
  $('pass').classList.toggle('active', s.passthrough);
  $('pass').setAttribute('aria-pressed', String(s.passthrough));
  $('inputMode').textContent=s.passthrough?'원신 조작':s.mouseInteraction?'맵스 마우스 조작':'맵스 조작';
  $('inputMode').classList.toggle('connected',!s.passthrough);
  $('target').textContent = s.target?.name || '대상 없음';
  $('target').title = s.target?.name || '';
  $('message').textContent = s.message;
  $('message').title = s.message;
  $('complete').disabled = !s.target || s.pending || !s.loaded;
  $('select').disabled = s.pending || !s.loaded;
  $('undo').disabled = !s.canUndo || s.pending || !s.loaded;
}
document.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => window.overlay.command(button.dataset.action)));
for(const name of ['terrainOpacity','pinOpacity','positionScale'])$(name).addEventListener('input',e=>window.overlay.command(name,Number(e.target.value)/100));
$('viewportSync').addEventListener('change',e=>window.overlay.command('viewportSync',e.target.checked));
$('tracking').addEventListener('change',e=>window.overlay.command('tracking',e.target.checked));
$('autoMap').addEventListener('change',e=>window.overlay.command('autoMap',e.target.checked));
$('minimapChests').addEventListener('change',e=>window.overlay.command('minimapChests',e.target.checked));
$('padNavigation').addEventListener('change',e=>window.overlay.command('padNavigation',e.target.checked));
$('display').addEventListener('change',e=>window.overlay.command('display',Number(e.target.value)));
window.overlay.onState(render);
window.overlay.onPointer(drawOverlayCursor);
window.overlay.command('state').then(render);
const BUTTON_MASK = [0x1000,0x2000,0x4000,0x8000,0x100,0x200,0,0,0x20,0x10,0x40,0x80,1,2,4,8];
function pollPads() {
  const values = Array.from(navigator.getGamepads()).filter(Boolean).map(p => ({
    index: p.index,
    buttons: p.buttons.reduce((mask,button,index) => mask | (button.pressed ? (BUTTON_MASK[index] || 0) : 0), 0),
    lx:p.axes[0]||0,ly:p.axes[1]||0,rx: p.axes[2] || 0, ry: p.axes[3] || 0,lt:p.buttons[6]?.value||0,rt:p.buttons[7]?.value||0
  }));
  window.overlay.pads(values);
}
