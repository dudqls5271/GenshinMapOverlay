'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, screen, globalShortcut, Tray, Menu, nativeImage, Notification, desktopCapturer, clipboard, ClipboardItem } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { PadGestures, MASKS } = require('./gestures');
const { mapAdapter } = require('./map-adapter');
const { PositionTracker } = require('./position-tracker');
const { updateMapPosition, mapPositionContext, prepareMapView } = require('./map-position');
const { SceneGuard } = require('./scene-guard');
const { cursorInView, drawOverlayCursor, MouseActivity } = require('./overlay-cursor');
const { PadNavigation, panPadMap } = require('./pad-navigation');
const { PadModeGesture, PadInputSource } = require('./pad-controls');
const { projectViewport, applyMapViewport } = require('./map-viewport');
const { installMapMotion } = require('./map-motion');
const { applyMapAppearance } = require('./map-appearance');
const { captureOverlay,copyCapture } = require('./overlay-capture');
const { createSessionPersistence } = require('./session-persistence');
const { secureNavigation } = require('./page-navigation');
const { watchForeground } = require('./foreground-watch');
const { focusGame } = require('./game-focus');
const { MinimapOverlay } = require('./minimap-overlay');
const { readMinimapPins } = require('./minimap-pins');
const { LootPrompt } = require('./loot-prompt');
const { lootAdapter } = require('./loot-adapter');
const { isMapInputPage } = require('./map-page');
const { installModernMap } = require('./modern-map');
const { tileSource } = require('./map-tiles');
const MAP_URL = 'https://genshin.gamedot.org/?mid=genshinmaps#';
const smoke = process.argv.includes('--smoke-test');
const background = process.argv.includes('--background');
const dataDir = path.join(app.getPath('appData'), smoke ? 'GenshinMapOverlay-Smoke' : 'GenshinMapOverlay');
app.setPath('userData', dataDir);
let win, map, tray, gameTimer, mapTimer, quitting = false, pending = false, target, lastChange;
let game = { game: false, active: false }, helperReady = false, connected = new Set();
let gameScanPending = false, previousButtons = new Map(), lastPadReport = 0;
const modeInputHistory=[];
let lastModeInput='';
let passthrough = false, message = '지도를 불러오는 중', loaded = false, settings;
let tracker, position=null, trackingStatus='위치 추적 준비 중', mapPositionBusy=false, lastPositionSaved=0;
let trackingEpoch=0,mapHealthTimer,mapHealthBusy=false,mapIdentity=null;
const pads = new PadGestures();
let scenes=new SceneGuard(), pinned=false, lastSceneAt=Date.now();
let overlayShown=false;
let manuallyOpened=false;
const pageWindows=new Set();
const authNavigations=new Set();
let foregroundAllowed=true,foregroundMonitor;
let mouseDismissed=false;
let resumeMapOnForeground=false;
let mapGestureUntil=0;
const mouseBackPads=new Map();
let mouseBackPending=null,gameReturnTask=null;
let nextAutomaticReturn=0;
let cursorTimer,cursorBusy=false,lastCursorKey='';
const mouseActivity=new MouseActivity();
const padNavigation=new PadNavigation();
const padModes=new PadModeGesture(),padInput=new PadInputSource();
let padCursor=null,padNavBusy=false;
let viewport=null,viewportBusy=false,viewportAligned=false,capturing=false;
let lastViewportLog=0,lastSceneLog=0;
let lastRuntimeLog=-Infinity;
let loginStorage,quitPending=false,quitReady=false;
let appliedFocusable,appliedTaskbar,appliedTopmost;
let menuOpen=false,trayMenu;
let runtimeActive,mousePolicy,shortcutsActive=false;
let fullscreenRestoreTimer,fullscreenRestoreEpoch=0;
let minimapOverlay;
let lootPrompt,lootEpoch=0,lootQuery=false,lootSerial=0;
function clearLoot(){lootEpoch++;lootPrompt?.clear();}
async function executeMapBounded(script,ms=5000){
  let timer;
  try{
    return await Promise.race([map.webContents.executeJavaScript(script),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('페이지 응답 시간 초과')),ms);})]);
  }finally{clearTimeout(timer);}
}
async function nearbyLoot(){
  if(!lootPrompt||!foregroundAllowed||capturing||!(game.active||win.isFocused()||lootPrompt.isFocused()))return;
  if(lootQuery||lootPrompt.data?.pending){lootPrompt.focus();return;}
  const display=screen.getAllDisplays().find(d=>d.id===settings.displayId);
  if(!display)return say('게임 화면을 선택해 주세요.',true);
  clearLoot();
  const now=Date.now(),found=position?{x:position.x,y:position.y,at:position.at}:null;
  const item={token:String(++lootSerial),position:found,candidates:[],expiresAt:now+30000,pending:true,message:'근처 상자 찾는 중'};
  lootPrompt.show(item,display);lootPrompt.focus();
  if(!found||position.stale||![found.x,found.y,found.at].every(Number.isFinite)||now-found.at>2500||now<found.at){lootPrompt.update({pending:false,expired:true,message:'최근 위치를 확인하지 못했어요. 지도에서 직접 선택해 주세요.'});return;}
  if(!loaded||!isMapInputPage(map.webContents.getURL())){lootPrompt.update({pending:false,expired:true,message:'맵스가 준비되지 않았어요. 지도를 확인해 주세요.'});return;}
  const epoch=lootEpoch;lootQuery=true;let timeout;
  try{
    const result=await Promise.race([
      map.webContents.executeJavaScript(`(${lootAdapter.toString()})('list',${JSON.stringify(found)})`),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('timeout')),3000);})
    ]);
    if(epoch!==lootEpoch||!foregroundAllowed||lootPrompt.data!==item)return;
    lootPrompt.update({pending:false,candidates:result.ok?result.candidates:[],message:result.ok?'':result.message,expired:!result.ok});
  }catch{if(epoch===lootEpoch&&lootPrompt.data===item)lootPrompt.update({pending:false,expired:true,message:'후보를 읽지 못했어요. 지도에서 직접 선택해 주세요.'});}
  finally{clearTimeout(timeout);lootQuery=false;}
}
async function dismissLoot(){
  if(lootPrompt?.isFocused()){
    const result=await focusGame().catch(()=>({ok:false}));
    if(!result.ok){lootPrompt?.update({message:'원신 창을 선택한 뒤 닫아 주세요.'});return;}
  }
  clearLoot();
}
async function commandLoot(value){
  const item=lootPrompt?.data;
  if(!item||item.token!==value.token||item.pending||!foregroundAllowed)return;
  if(value.action==='dismiss'){await dismissLoot();return;}
  if(value.action==='map'){show(false);return;}
  if(value.action!=='confirm'||Date.now()>item.expiresAt||item.expired||!lootPrompt.isFocused())return;
  const expected=item.candidates.find(c=>c.key===value.key);
  if(!expected)return;
  lootPrompt.update({pending:true,message:'완료 상태 저장 중'});
  try{
    const result=await executeMapBounded(`(${lootAdapter.toString()})('confirm',${JSON.stringify(item.position)},${JSON.stringify(expected)})`,12000);
    if(lootPrompt.data!==item)return;
    lootPrompt.update({pending:false,expired:true,message:result.ok?`${expected.name} #${expected.number} 완료 저장됨`:result.message});
    if(result.ok)setTimeout(()=>{if(lootPrompt?.data===item)dismissLoot();},1200);
  }catch{if(lootPrompt?.data===item)lootPrompt.update({pending:false,expired:true,message:'저장 결과를 확인하지 못했어요. 지도에서 확인해 주세요.'});}
}
function syncTaskbar(){
  const taskbar=Boolean(settings.showTaskbar);
  const focusable=taskbar||(overlayShown&&foregroundAllowed&&!passthrough);
  const changed=appliedFocusable!==focusable;
  // Reapplying Windows window styles can remove/re-add a shell taskbar button.
  // A taskbar-visible window keeps its native styles even while transparent.
  if(changed){win.setFocusable(focusable);appliedFocusable=focusable;}
  if(changed||appliedTaskbar!==taskbar){win.setSkipTaskbar(!taskbar);appliedTaskbar=taskbar;}
}
function setTopmost(value){
  if(appliedTopmost===value)return;
  win.setAlwaysOnTop(value,'screen-saver');appliedTopmost=value;
}
function isShown(){return overlayShown&&foregroundAllowed&&win.isVisible();}
function syncMousePolicy(){
  const visible=isShown(),ignore=!visible||passthrough,forward=visible&&passthrough;
  const key=`${ignore}:${forward}`;
  if(mousePolicy===key)return;
  win.setIgnoreMouseEvents(ignore,{forward});mousePolicy=key;
}
function syncRuntime(){
  const active=foregroundAllowed;
  tracker?.pause(!active||capturing||!game.game||!(tracker?.options?.sceneOnly?settings.autoMap:settings.tracking||settings.autoMap||settings.viewportSync||settings.minimapChests));
  if(runtimeActive===active)return;
  runtimeActive=active;
  win.webContents.setBackgroundThrottling(!active);
  map.webContents.setBackgroundThrottling(!active);
  map.setVisible(active);
  map.webContents.send('activity',active);
  clearInterval(cursorTimer);cursorTimer=null;
  if(active)cursorTimer=setInterval(refreshCursor,33);
  syncShortcuts(active);
}
function syncShortcuts(active){
  if(shortcutsActive===active)return;
  shortcutsActive=active;
  globalShortcut.unregisterAll();
  if(!active)return;
  const failed=[];
  for(const [key,callback] of [['F6',nearbyLoot],['F7',takeScreenshot],['F8',toggleShortcut],['F9',()=>{if(lootPrompt?.data)return;if(game.game||win.isFocused()||map.webContents.isFocused())complete();}],['F10',()=>{if(isShown())togglePass();}]]){
    if(!globalShortcut.register(key,()=>{if(foregroundAllowed)callback();}))failed.push(key);
  }
  if(failed.length)say(`${failed.join(', ')} 단축키가 다른 앱에서 사용 중이에요.`);
}
function updateForeground(value){
  if(quitting||menuOpen||!win||win.isDestroyed())return;
  const wasGameActive=game.active;
  game.active=value.game;
  if(value.game)game.game=true;
  if(!value.allowed)clearLoot();
  if(!value.game)minimapOverlay?.clear();
  const changed=foregroundAllowed!==value.allowed;
  foregroundAllowed=value.allowed;
  if(!value.game)cancelFullscreenRestore();
  if(changed){
    clearTimeout(mapTimer);pads.pads.clear();
    stopMapMotion();viewport=null;viewportAligned=false;
    if(!foregroundAllowed&&settings.autoMap){
      resumeMapOnForeground=overlayShown&&(scenes.current==='map'||authNavigations.size>0)&&!mouseDismissed;
      scenes=new SceneGuard();
      if(overlayShown)hide(false);
    }
    if(foregroundAllowed){
      // Give the resumed capture its own deadline, not the timestamp from before Alt-Tab.
      lastSceneAt=Date.now();
      if(settings.autoMap&&resumeMapOnForeground&&!mouseDismissed)show(true,true);
      resumeMapOnForeground=false;
    }
    padModes.reset();padNavigation.reset();padCursor=null;mouseBackPads.clear();mouseBackPending=null;
  }
  syncRuntime();
  const visible=overlayShown&&foregroundAllowed;
  setTopmost(visible);
  if(win.getOpacity()!==(visible?1:0))win.setOpacity(visible?1:0);
  syncMousePolicy();
  syncTaskbar();
  if(value.game&&!wasGameActive&&!overlayShown)scheduleFullscreenRestore();
  if(changed){
    lastCursorKey='';refreshCursor();broadcast();
    lastRuntimeLog=-Infinity;recordRuntime('foreground-change');
    if(!smoke)fs.writeFileSync(path.join(dataDir,'foreground-status.json'),JSON.stringify({at:Date.now(),allowed:foregroundAllowed,gameActive:game.active,requested:overlayShown,visible:isShown(),opacity:win.getOpacity()}));
  }
}
function cancelFullscreenRestore(){
  clearTimeout(fullscreenRestoreTimer);fullscreenRestoreTimer=null;fullscreenRestoreEpoch++;
}
function scheduleFullscreenRestore(){
  cancelFullscreenRestore();
  if(quitting||overlayShown||!foregroundAllowed||!game.game)return;
  const epoch=fullscreenRestoreEpoch;
  // Let transparent-window style/Z-order changes settle before notifying Shell.
  fullscreenRestoreTimer=setTimeout(async()=>{
    fullscreenRestoreTimer=null;
    if(epoch!==fullscreenRestoreEpoch||quitting||overlayShown||!foregroundAllowed)return;
    try{
      const result=await focusGame({fullscreenOnly:true});
      if(epoch===fullscreenRestoreEpoch&&!quitting&&!smoke)fs.writeFileSync(path.join(dataDir,'fullscreen-return-status.json'),JSON.stringify({at:Date.now(),...result}));
    }catch{}
  },150);
}
function stopMapMotion(){
  if(loaded&&map&&!map.webContents.isDestroyed()&&isMapInputPage(map.webContents.getURL()))map.webContents.executeJavaScript('window.__overlayMotion?.cancel()').catch(()=>{});
}
async function refreshAppearance(){
  if(!loaded)return;
  if(!isMapInputPage(map.webContents.getURL())){
    return;
  }
  try{
    const applied=await map.webContents.executeJavaScript(`(${applyMapAppearance.toString()})(${settings.terrainOpacity},${settings.pinOpacity},${settings.positionScale??.75})`);
    if(applied===false)say('지도 레이어를 찾지 못해 투명도를 적용하지 못했어요.');
  }catch{say('투명도 적용 대기');}
}
async function refreshViewport(force=false){
  if(menuOpen||!settings.viewportSync||!loaded||viewportBusy||!viewport||Date.now()-viewport.at>6500||scenes.current!=='map'||capturing||!isShown())return;
  const display=screen.getAllDisplays().find(d=>d.id===settings.displayId);
  if(!display)return;
  const target=projectViewport(viewport,display.bounds,win.getContentBounds(),map.getBounds(),map.webContents.getZoomFactor());
  if(!target){trackingStatus='지도 배율 지원 범위 밖';broadcast();return;}
  if(tracker?.options?.mapCode){target.mapCode=tracker.options.mapCode;target.mapTarget=tracker.options.version;}
  viewportBusy=true;
  const sampledViewport=viewport;
  try{
    const interactive=!passthrough&&win.isFocused();
    const result=await map.webContents.executeJavaScript(`(${applyMapViewport.toString()})(${JSON.stringify(target)},${force||(!viewportAligned&&!interactive)},${interactive})`);
    if(result?.ok&&!result.paused&&viewport===sampledViewport&&scenes.current==='map'&&isShown())viewportAligned=true;
    if(Date.now()-lastViewportLog>=1000){
      lastViewportLog=Date.now();
      const rendered=await map.webContents.executeJavaScript(`(window.__overlayModern?window.__overlayModern.diagnostics():{scale:MAPS_Scale,surfaceZoom:window.__overlaySurfaceZoom||1,effectiveScale:MAPS_Scale*(window.__overlaySurfaceZoom||1),inner:[innerWidth,innerHeight],dpr:devicePixelRatio,viewer:objectViewer.getBoundingClientRect().toJSON(),scroll:[objectViewer.scrollLeft,objectViewer.scrollTop],motion:window.__overlayMotion?.current,hidden:document.hidden})`);
      fs.writeFileSync(path.join(dataDir,'viewport-status.json'),JSON.stringify({at:Date.now(),target,result,viewport,interactive,rendered,geometry:{display:display.bounds,window:win.getContentBounds(),view:map.getBounds(),zoom:map.webContents.getZoomFactor()}}));
    }
  }catch{trackingStatus='지도 영역 연결 대기';}finally{viewportBusy=false;}
}
async function takeScreenshot(){
  if(capturing||!isShown())return;
  capturing=true;
  clearLoot();
  minimapOverlay?.clear();
  try{
    const display=screen.getAllDisplays().find(d=>d.id===settings.displayId)||screen.getPrimaryDisplay();
    const file=await captureOverlay({win,tracker,wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),
      capture:async()=>{
        const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:Math.round(display.size.width*display.scaleFactor),height:Math.round(display.size.height*display.scaleFactor)},fetchWindowIcons:false});
        return sources.find(s=>s.display_id===String(display.id))?.thumbnail;
      },
      save:async image=>{
        const directory=path.resolve(__dirname,'../captures');
        fs.mkdirSync(directory,{recursive:true});
        const file=path.join(directory,`map-${new Date().toISOString().replace(/[:.]/g,'-')}.png`);
        fs.writeFileSync(file,image.toPNG());await copyCapture(image,{clipboard,ClipboardItem});return file;
      }});
    fs.writeFileSync(path.join(dataDir,'last-capture.json'),JSON.stringify({file,at:Date.now()}));
    say('캡처 복사됨');
  }catch(error){say('캡처 실패: '+error.message);}finally{capturing=false;syncRuntime();broadcast();}
}
async function refreshCursor(){
  if(quitting||cursorBusy||!win||win.isDestroyed()||!map||map.webContents.isDestroyed()||!foregroundAllowed||!isShown())return;
  const bounds=win.getContentBounds(),view=map.getBounds();
  const navVisible=padCursor&&settings?.padNavigation&&!settings.mouseInteraction&&!passthrough&&win.isFocused();
  const mousePoint=screen.getCursorScreenPoint();
  const mouseActive=mouseActivity.update(mousePoint,Date.now());
  const visible=isShown()&&((passthrough&&mouseActive)||navVisible);
  const point=visible?(navVisible?{x:bounds.x+padCursor.x,y:bounds.y+padCursor.y}:mousePoint):null;
  const toolbar=point?cursorInView(point,bounds,{x:0,y:0,width:bounds.width,height:96},win.webContents.getZoomFactor()):null;
  const remote=point?cursorInView(point,bounds,view,map.webContents.getZoomFactor()):null;
  const key=JSON.stringify({toolbar,remote});
  if(key===lastCursorKey)return;
  cursorBusy=true;
  try{
    win.webContents.send('pointer',toolbar);
    if(loaded)await map.webContents.executeJavaScript(`(${drawOverlayCursor.toString()})(${JSON.stringify(remote)})`);
    lastCursorKey=key;
  }catch{lastCursorKey='';}finally{cursorBusy=false;}
}
function loadSettings() {
  let saved = {}; try { saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')); } catch { }
  const opacity=(value,fallback)=>Number.isFinite(value)?Math.max(0,Math.min(1,value)):fallback;
  return { terrainOpacity:opacity(saved.terrainOpacity,opacity(saved.opacity,1)),pinOpacity:opacity(saved.pinOpacity,1),viewportSync:saved.viewportSync!==false,padEnabled: saved.padEnabled !== false, pad: saved.inputVersion === 2 && Object.hasOwn(MASKS, saved.pad) ? saved.pad : 'radial-down', inputVersion: 2,
    minimapChests:saved.minimapChests!==false,lootSuggestions:false,
    positionScale:Number.isFinite(saved.positionScale)?Math.max(.4,Math.min(1.2,saved.positionScale)):.75,
    tracking: saved.tracking !== false, autoMap: saved.visibilityVersion===1?saved.autoMap!==false:true, visibilityVersion:1, mouseInteraction:saved.mouseInteraction!==false, padNavigation: saved.padNavigation !== false, showTaskbar: saved.showTaskbar === true, displayId: Number(saved.displayId)||screen.getPrimaryDisplay().id,
    seedMap: typeof saved.seedMap==='string'?saved.seedMap:'teyvat',mapBridgeVersion:saved.mapBridgeVersion,
    seed: saved.seed&&Number.isFinite(saved.seed.x)&&Number.isFinite(saved.seed.y)?saved.seed:{x:19200,y:10752} };
}
function saveSettings() {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify(settings, null, 2));
}
function taskbarMenuItem(){
  return {label:'작업 표시줄에 표시',type:'checkbox',checked:Boolean(settings.showTaskbar),click:item=>setTaskbarVisible(item.checked)};
}
function mouseMenuItem(){
  return {label:'마우스로 맵스 조작',type:'checkbox',checked:Boolean(settings.mouseInteraction),click:item=>setMouseInteraction(item.checked)};
}
function setMouseInteraction(value){
  settings.mouseInteraction=Boolean(value);
  padModes.reset();padNavigation.reset();padCursor=null;mouseBackPads.clear();mouseBackPending=null;
  if(isShown()&&settings.mouseInteraction){setPass(false);focusMapControls();}
  lastCursorKey='';refreshCursor();saveSettings();refreshTrayMenu();broadcast();
}
function controlMenu(fromTray=false){
  const items=[taskbarMenuItem(),mouseMenuItem(),{type:'separator'},
    {label:'패드 지도 열기 (LB + 오른쪽 스틱 아래)',type:'checkbox',checked:settings.padEnabled!==false,click:item=>{settings.padEnabled=item.checked;pads.pads.clear();clearTimeout(mapTimer);saveSettings();refreshTrayMenu();broadcast();}},
    {label:'다시 시작',click:()=>{if(quitPending||quitting)return;app.relaunch();app.quit();}},
    {label:'완전히 종료',click:()=>app.quit()}];
  if(fromTray)items.unshift({label:'지도 열기',click:()=>show(false)},{label:'지도 숨기기',click:()=>dismissOverlay()},{type:'separator'});
  const menu=Menu.buildFromTemplate(items);
  menu.on?.('menu-will-show',()=>{menuOpen=true;});
  menu.on?.('menu-will-close',()=>{menuOpen=false;});
  return menu;
}
function refreshTrayMenu(){
  if(tray)trayMenu=controlMenu(true);
}
function setTaskbarVisible(value){
  settings.showTaskbar=Boolean(value);
  syncTaskbar();
  saveSettings();refreshTrayMenu();broadcast();
}
function state() { return { ...settings, foregroundActive:foregroundAllowed, passthrough, message, game: game.game, gameActive: game.active, controller: connected.size > 0, helperReady, loaded, target, pending, canUndo: Boolean(lastChange),position,trackingStatus,displays:screen.getAllDisplays().map((d,i)=>({id:d.id,label:`화면 ${i+1}${d.id===screen.getPrimaryDisplay().id?' (주 화면)':''}`})) }; }
function broadcast() { if (win && !win.isDestroyed()) win.webContents.send('state', {...state(),pinned,scene:scenes.current}); }
function say(text, notify = false) {
  message = text; broadcast();
  if (notify && !smoke && !isShown() && Notification.isSupported()) new Notification({ title: '원신 지도', body: text }).show();
}
function setPass(value) {
  stopMapMotion();
  passthrough = !overlayShown||Boolean(value);
  padNavigation.reset();padCursor=null;mouseBackPads.clear();mouseBackPending=null;
  syncMousePolicy();
  if(passthrough&&win.isFocused())win.blur();
  syncTaskbar();
  lastCursorKey='';refreshCursor();
  broadcast();
}
function togglePass(){
  if(!isShown())return;
  setPass(!passthrough);
  if(!passthrough)focusMapControls();
  say(passthrough?'원신 조작':'맵스 조작');
}
function focusMapControls(){
  win.focus();map.webContents.focus();
  const bounds=map.getBounds();padCursor=settings.mouseInteraction?null:{x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};
  lastCursorKey='';refreshCursor();
}
function fit() {
  let b;
  if (game.game && game.bounds?.width > 300 && game.bounds?.height > 200) b = screen.screenToDipRect(null, game.bounds);
  else b = (screen.getAllDisplays().find(d=>d.id===settings.displayId)||screen.getPrimaryDisplay()).workArea;
  win.setBounds({ x: b.x + 24, y: b.y + 24, width: Math.max(640, b.width - 48), height: Math.max(440, b.height - 48) });
}
function show(passive = false, automatic = false) {
  nextAutomaticReturn=0;
  cancelFullscreenRestore();
  clearLoot();
  minimapOverlay?.clear();
  if(automatic&&!foregroundAllowed)return;
  // Explicit F8/tray activation is user intent; automatic restoration never focuses.
  if(!automatic&&!foregroundAllowed)updateForeground({allowed:true,game:game.active});
  clearTimeout(mapTimer);
  mouseDismissed=false;
  manuallyOpened=!automatic;
  overlayShown=true;
  if(settings.mouseInteraction||settings.padNavigation&&!settings.viewportSync)passive=false;
  fit(); setPass(passive);
  setTopmost(true);
  if(!win.isVisible())win.showInactive();
  syncMousePolicy();
  win.setOpacity(1);
  // Automatic presentation accepts a later mouse click without taking focus now.
  if(!passive&&!automatic)focusMapControls();
  prepareView().then(()=>{
    if(quitting||!isShown())return;
    // Reuse a fresh gameplay fix while the full-map alignment is still loading.
    const recent=position&&!position.stale&&Number.isFinite(position.at)&&Date.now()-position.at>=0&&Date.now()-position.at<=2500;
    if(position)refreshPosition(Boolean(automatic&&settings.tracking&&recent&&!viewportAligned));
    refreshViewport(true);
  });
  setTimeout(()=>{if(!quitting&&isShown())prepareView().then(()=>{if(quitting||!isShown())return;if(position)refreshPosition();refreshViewport(true);});},250);
  if (!smoke) fs.writeFileSync(path.join(dataDir, 'last-action.json'), JSON.stringify({ action: 'show', passive, automatic, at: new Date().toISOString() }));
}
function hide(manual = true) {
  const wasShown=overlayShown;
  manuallyOpened=false;
  mapGestureUntil=0;
  if(manual&&settings.autoMap&&scenes.current==='map')mouseDismissed=true;
  clearTimeout(mapTimer);padModes.reset();viewportAligned=false;overlayShown=false;win.setOpacity(0);setPass(true);
  setTopmost(false);
  if(!win.isVisible())win.showInactive();
  if(wasShown)scheduleFullscreenRestore();
  if (!smoke) fs.writeFileSync(path.join(dataDir, 'last-action.json'), JSON.stringify({ action: 'transparent', manual:Boolean(manual), nativeVisible:win.isVisible(), at: new Date().toISOString() }));
}
function dismissOverlay(){
  if(game.game&&isShown()&&!passthrough&&win.isFocused()&&!capturing)return returnToGame();
  hide();
}
function hideForScene(){
  // F8/tray openings and owned page dialogs must remain usable for login,
  // including when the map adapter cannot read a redesigned website.
  if(manuallyOpened||pageWindows.size>0||authNavigations.size>0)return;
  if(game.game&&foregroundAllowed&&isShown()&&!passthrough&&win.isFocused()&&!capturing)return returnToGame(false);
  hide(false);
}
function returnToGame(manual=true){
  if(gameReturnTask||!isShown()||passthrough||!win.isFocused()||capturing)return;
  if(!manual&&Date.now()<nextAutomaticReturn)return;
  if(!manual)nextAutomaticReturn=Date.now()+1500;
  // Complete the transfer before hiding; a denied activation must not leave
  // controller input directed at an unrelated application.
  gameReturnTask=focusGame().then(result=>{
    if(quitting||win.isDestroyed())return;
    // A late automatic focus return must not hide a map already reacquired.
    if(!manual&&(scenes.current==='map'||!foregroundAllowed||manuallyOpened))return;
    if(!smoke)fs.writeFileSync(path.join(dataDir,'game-return-status.json'),JSON.stringify({at:Date.now(),ok:result.ok}));
    if(result.ok){hide(manual);mouseDismissed=manual;say('원신 조작');}
    else say('원신으로 전환하지 못했어요. 원신 창을 선택해 주세요.');
  }).catch(()=>say('원신 창 전환 실패')).finally(()=>{gameReturnTask=null;});
}
function toggle(passive = false) { if (isShown())dismissOverlay(); else show(passive); }
function toggleShortcut(){toggle(Boolean(settings.viewportSync&&game.game));}
function secure(contents) {
  return secureNavigation(contents,{
    parent:win,pageWindows,
    onAuthChange:(source,active)=>{
      if(active)authNavigations.add(source);else authNavigations.delete(source);
      if(active){trackingStatus='로그인 진행 중';say('로그인을 마치면 지도로 돌아옵니다.');}
    },
    onBlocked:()=>say('게임닷과 공식 로그인 주소 외의 이동을 차단했어요.'),
    onEvent:event=>{if(!smoke)try{fs.writeFileSync(path.join(dataDir,'navigation-status.json'),JSON.stringify({at:Date.now(),...event}));}catch{}}
  });
}
async function runAdapter(action, expected, desired) {
  if (!loaded || !map.webContents.getURL().startsWith('https://genshin.gamedot.org/?mid=genshinmaps')) return { ok: false, message: '게임닷 지도 화면에서 다시 시도해 주세요.' };
  return executeMapBounded(`(${mapAdapter.toString()})(${JSON.stringify(action)},${JSON.stringify(expected ?? null)},${JSON.stringify(desired ?? true)})`,12000);
}
async function selectTarget() {
  if (pending) return;
  try {
    const result = await runAdapter('select');
    if (!result.ok) return say(result.message);
    target = { ...result.target, selectedAt: Date.now() };
    say(target.done ? '이미 완료된 위치예요.' : '완료 대상이 지정됐어요.');
  } catch { say('선택한 위치를 읽지 못했어요.'); }
}
async function complete(undo = false, selectCurrent = false) {
  if (pending) return;
  let expected = undo ? lastChange : target;
  if (!selectCurrent&&!expected) return say('완료 대상을 먼저 지정해 주세요.', true);
  if (!selectCurrent&&Date.now() - expected.selectedAt > 15 * 60 * 1000) return say('대상 지정 후 15분이 지났어요. 다시 지정해 주세요.', true);
  pending = true; broadcast();
  try {
    if(selectCurrent){
      const selection=await runAdapter('select');
      if(!selection.ok){say(selection.message);return;}
      expected={...selection.target,selectedAt:Date.now()};target=expected;
    }
    const result = await runAdapter('complete', expected, !undo);
    if (!result.ok) { say(result.message, true); return; }
    if (undo) { lastChange = undefined; target = { ...expected, done: false }; }
    else { if (result.changed) lastChange = { ...expected }; target = undefined; }
    say(undo ? '완료 표시를 되돌렸어요.' : result.changed ? `${result.target.name} 완료 저장됨` : '이미 완료된 위치예요.', true);
  } catch { say('저장 결과를 확인하지 못했어요. 지도를 확인해 주세요.', true); }
  finally { pending = false; broadcast(); }
}
function startGameDetection() {
  const scan = async () => {
    if (quitting || !foregroundAllowed) return;
    expireScene();
    if (gameScanPending) return;
    gameScanPending = true;
    try {
      const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
      if(quitting||!foregroundAllowed)return;
      const found = sources.some(source => /^(원신|Genshin Impact|原神)$/.test(source.name));
      if (game.game && !found && passthrough && isShown()) hide(false);
      game = { game: found, active: found&&game.active }; helperReady = true;
      syncRuntime();
      broadcast();
    } catch { helperReady = false; broadcast(); }
    finally { gameScanPending = false;recordRuntime(); }
  };
  scan(); gameTimer = setInterval(scan, 2000);
}
async function prepareView(){
  if(!loaded||map.webContents.isDestroyed()||!isMapInputPage(map.webContents.getURL()))return;
  try{if(map.webContents.getURL().startsWith('https://gamedot.org/'))await executeMapBounded(`(${installModernMap.toString()})()`);await refreshAppearance();await map.webContents.executeJavaScript(`(${prepareMapView.toString()})(${JSON.stringify(settings.seed)})`);await map.webContents.executeJavaScript(`(${installMapMotion.toString()})()`);}catch(error){say('지도 표시 준비 중: '+error.message.slice(0,60));}
}
async function refreshPosition(force=false) {
  if(!foregroundAllowed||!position||!loaded||mapPositionBusy||map.webContents.isDestroyed())return;
  if(!isMapInputPage(map.webContents.getURL()))return;
  mapPositionBusy=true;
  try {
    const follow=settings.tracking&&(force||!settings.viewportSync||scenes.current!=='map');
    const result=await map.webContents.executeJavaScript(`(${updateMapPosition.toString()})(${JSON.stringify(position)},${Boolean(follow)},${Boolean(force)})`);
    fs.writeFileSync(path.join(dataDir,'map-follow.json'),JSON.stringify({at:Date.now(),position,result}));
    if(!result.ok&&result.reason)trackingStatus=result.reason;
  }
  catch {trackingStatus='지도 연결 대기';}
  finally {mapPositionBusy=false;}
}
function queueMapGesture(){
  if(!foregroundAllowed||!game.active||!game.game||capturing||menuOpen||!settings.autoMap||overlayShown)return;
  clearTimeout(mapTimer);
  mapTimer=setTimeout(()=>{
    mapTimer=null;
    if(quitting||!foregroundAllowed||!game.active||!game.game||capturing||menuOpen||!settings.autoMap||settings.padEnabled===false||overlayShown)return;
    scenes=new SceneGuard();lastSceneAt=Date.now();
    mapGestureUntil=Date.now()+2500;
    show(true,true);
  },280);
}
function expireScene(){
  if(!foregroundAllowed||capturing||menuOpen||!settings.autoMap||Date.now()<mapGestureUntil||Date.now()-lastSceneAt<=4500)return;
  scenes=new SceneGuard();mouseDismissed=false;stopMapMotion();viewport=null;viewportAligned=false;
  if(overlayShown)hideForScene();
}
function recordSceneSample(scene,sampleAt,blocked,changed=false){
  const now=Date.now();
  if(!changed&&now-lastSceneLog<1000)return;
  lastSceneLog=now;
  recordRuntime(blocked);
  if(!smoke)fs.writeFileSync(path.join(dataDir,'scene-status.json'),JSON.stringify({scene:scenes.current,sample:scene,sampleAt,blocked,
    visible:isShown(),nativeVisible:win.isVisible(),opacity:win.getOpacity(),windowId:win.id,documentId:map.webContents.id,
    pinned,autoMap:settings.autoMap,mouseDismissed,capturing,menuOpen,foregroundAllowed,lastSceneAt,at:now}));
}
function recordRuntime(blocked=null){
  const now=Date.now();
  if(smoke||!settings||now-lastRuntimeLog<1000)return;
  lastRuntimeLog=now;
  // Diagnostics must never interrupt capture or visibility transitions.
  try{
    fs.writeFileSync(path.join(dataDir,'runtime-status.json'),JSON.stringify({
      at:now,pid:process.pid,visibilityRevision:3,trackingRevision:2,source:path.join(__dirname,'main.js'),dataDir,mapIdentity,resumeMapOnForeground,
      autoMap:settings.autoMap,padEnabled:settings.padEnabled,displayId:settings.displayId,
      loaded,gameActive:game.active,gamePresent:game.game,foregroundAllowed,overlayShown,manuallyOpened,pageWindows:pageWindows.size,
      scene:scenes.current,candidate:scenes.candidate,count:scenes.count,lastSceneAt,
      mouseDismissed,capturing,menuOpen,blocked,
      trackingStatus,position,seed:settings.seed,
      tracker:tracker?{sceneOnly:Boolean(tracker.options?.sceneOnly),mapCode:tracker.options?.mapCode,mapTarget:tracker.options?.version,tileBaseUrl:tracker.options?.tileBaseUrl,paused:tracker.paused,ready:tracker.ready,busy:tracker.busy,
        kind:tracker.currentKind,mapUi:tracker.mapUi,streamActive:Boolean(tracker.stream),
        streamUnavailable:Boolean(tracker.streamUnavailable),lastSceneCaptureAt:tracker.lastSceneCaptureAt,
        recovering:tracker.recovering,mapMisses:tracker.mapMisses,lastMatch:tracker.lastMatch,diagnosticError:tracker.diagnosticError}:null
    }));
  }catch{}
}
function receiveScene(scene,sampleAt){
  if(capturing||menuOpen||!foregroundAllowed){recordSceneSample(scene,sampleAt,capturing?'capture':menuOpen?'menu':'foreground');return;}
  const previousSample=scenes.lastSampleAt;
  const changed=scenes.update(scene,Date.now(),sampleAt);
  if(sampleAt!==undefined&&previousSample===scenes.lastSampleAt){recordSceneSample(scene,sampleAt,'sample-time');return;}
  if(scenes.current==='map')minimapOverlay?.clear();
  else if(scene==='unknown')minimapOverlay?.miss();
  lastSceneAt=Date.now();
  if(changed&&changed!=='map')mouseDismissed=false;
  if(changed&&changed!=='map'){stopMapMotion();viewport=null;viewportAligned=false;}
  if(settings.autoMap){
    if(scenes.current==='map'){
      mapGestureUntil=0;
      if(!mouseDismissed&&!overlayShown)show(true,true);
    }
    else if(scenes.confirmed&&Date.now()>=mapGestureUntil&&overlayShown)hideForScene();
  }
  recordSceneSample(scene,sampleAt,null,Boolean(changed));
}
function stopTracking(){
  trackingEpoch++;
  const previous=tracker;tracker=null;previous?.stop();
}
async function startTracking() {
  clearLoot();
  minimapOverlay?.clear();
  stopMapMotion();
  stopTracking();
  const epoch=trackingEpoch;
  if(!loaded||quitting)return;
  if(authNavigations.has(map.webContents)){trackingStatus='로그인 진행 중';broadcast();return;}
  let context;try{
    if(map.webContents.getURL().startsWith('https://gamedot.org/'))await executeMapBounded(`(${installModernMap.toString()})()`);
    if(epoch!==trackingEpoch||quitting||!loaded)return;
    context=await executeMapBounded(`(${mapPositionContext.toString()})()`);
  }catch{return;}
  if(epoch!==trackingEpoch||quitting||!loaded)return;
  const sceneOnly=!context&&map.webContents.getURL().startsWith('https://gamedot.org/genshin/map/');
  if(!context){
    trackingStatus=sceneOnly
      ?'지도 화면 감지 사용 중 · 지도 데이터 로딩 대기'
      :'지도 정보를 읽지 못했어요. 페이지 로딩 또는 사이트 호환성을 확인해 주세요.';
    say(trackingStatus);recordRuntime('map-context-unavailable');
    if(!sceneOnly)return;
  }
  const source=tileSource(context);
  if(!sceneOnly&&!source){trackingStatus='지도 타일 정보를 확인하지 못했어요.';broadcast();return;}
  if(context){
    const identity=JSON.stringify([context.type,context.target,context.tileVersion]);
    if(mapIdentity!==identity){position=null;target=undefined;lastChange=undefined;mapIdentity=identity;}
    if((settings.seedMap!==context.type||context.modern&&settings.mapBridgeVersion!==1)&&Number.isFinite(context.x)&&Number.isFinite(context.y)){settings.seed={x:context.x,y:context.y};settings.seedMap=context.type;settings.mapBridgeVersion=1;saveSettings();}
  }
  scenes=new SceneGuard();mouseDismissed=false;viewport=null;viewportAligned=false;
  tracker=new PositionTracker({dataDir,sceneOnly,...source,regionSeeds:context?.regionSeeds,seed:settings.seed,displayId:()=>settings.displayId,enabled:()=>foregroundAllowed&&!capturing&&(sceneOnly?settings.autoMap:settings.tracking||settings.autoMap||settings.viewportSync||settings.minimapChests)&&game.game});
  const current=tracker;
  const on=(name,callback)=>current.on(name,(...args)=>{if(tracker===current&&!quitting)callback(...args);});
  on('minimap',frame=>{
    if(!settings.minimapChests||!foregroundAllowed||!game.active||capturing||overlayShown||!loaded){minimapOverlay?.clear();return;}
    if(!frame){minimapOverlay?.miss();return;}
    frame={...frame,mapCode:current.options.mapCode,mapTarget:current.options.version};
    const display=screen.getAllDisplays().find(d=>d.id===settings.displayId);
    if(!display){minimapOverlay?.clear();return;}
    minimapOverlay?.update(frame,()=>map.webContents.executeJavaScript(`(${readMinimapPins.toString()})(${JSON.stringify(frame)})`),display).then(result=>{
      if(result&&!smoke)fs.writeFileSync(path.join(dataDir,'minimap-display-status.json'),JSON.stringify({at:Date.now(),...result}));
    }).catch(()=>{});
  });
  on('scene',receiveScene);
  on('viewport',value=>{viewport=value;refreshViewport();});
  on('status',text=>{trackingStatus=text;broadcast();});
  on('position',value=>{
    position={x:value.x,y:value.y,at:value.at,inliers:value.inliers,stale:false,mapCode:current.options.mapCode,mapTarget:current.options.version};
    if(Date.now()-lastPositionSaved>15000){settings.seed={x:value.x,y:value.y};saveSettings();lastPositionSaved=Date.now();}
    refreshPosition();broadcast();
  });
  on('stale',()=>{if(position){position.stale=true;refreshPosition();broadcast();}});
  try{current.start();}catch(error){if(tracker===current)stopTracking();throw error;}
  prepareView().catch(()=>{});
  syncRuntime();
}
async function create() {
  fs.mkdirSync(dataDir, { recursive: true });
  settings = loadSettings();
  win = new BrowserWindow({ title: '원신 지도 오버레이', width: 1280, height: 800, minWidth: 880, minHeight: 440, show: false, skipTaskbar:!settings.showTaskbar, frame: false, transparent:true, backgroundColor: '#00000000', webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  win.setContentProtection(true);
  win.setOpacity(0);win.setIgnoreMouseEvents(true,{forward:false});syncTaskbar();
  map = new WebContentsView({ webPreferences: { preload:path.join(__dirname,'map-preload.js'), partition: 'persist:gamedot', nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  loginStorage=createSessionPersistence(map.webContents.session,{onError:()=>say('로그인 상태 저장 실패. 완전히 종료하기 전에 다시 확인해 주세요.')});
  map.setBackgroundColor('#00000000');
  win.contentView.addChildView(map);
  const resize = () => { const [w,h] = win.getContentSize(); map.setBounds({ x: 0, y: 96, width: w, height: Math.max(0,h-96) }); };
  win.on('resize', resize); resize();
  secure(map.webContents);
  map.webContents.session.setPermissionRequestHandler((_w, _p, callback) => callback(false));
  map.webContents.session.setPermissionCheckHandler(() => false);
  map.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) { stopTracking();minimapOverlay?.clear();loaded = false; target = undefined; lastChange = undefined; broadcast(); } });
  map.webContents.on('dom-ready', () => { loaded = true; map.webContents.send('activity',foregroundAllowed);broadcast(); });
  map.webContents.on('did-finish-load', () => { loaded = true; say(authNavigations.has(map.webContents)?'로그인을 마치면 지도로 돌아옵니다.':'지도 준비됨'); startTracking().catch(()=>say('위치 추적 초기화 실패')); });
  map.webContents.on('did-stop-loading',()=>{
    // A blocked/cancelled navigation must not strand the existing map in an
    // unloaded state after did-start-navigation stopped its tracker.
    if(!loaded&&!map.webContents.isDestroyed()){
      loaded=true;broadcast();
      if(isMapInputPage(map.webContents.getURL()))startTracking().catch(()=>{});
    }
  });
  // React initializes after document load; a map/layer switch needs a new reference.
  mapHealthTimer=setInterval(async()=>{
    if(mapHealthBusy||quitting||!loaded||map.webContents.isLoadingMainFrame()||!isMapInputPage(map.webContents.getURL()))return;
    mapHealthBusy=true;
    try{
      if(map.webContents.getURL().startsWith('https://gamedot.org/'))await executeMapBounded(`(${installModernMap.toString()})()`);
      const context=await executeMapBounded(`(${mapPositionContext.toString()})()`);
      const identity=context?JSON.stringify([context.type,context.target,context.tileVersion]):null;
      if(context&&(!tracker||tracker.options?.sceneOnly||identity!==mapIdentity))await startTracking();
      else if(context)await refreshAppearance();
    }catch{}finally{mapHealthBusy=false;recordRuntime();}
  },2000);
  map.webContents.on('did-fail-load', (_e, code, _description, _url, main) => { if (main && code !== -3) say('지도를 불러오지 못했어요. 새로고침해 주세요.'); });
  map.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.key !== 'Escape') return;
    // GameDot binds Escape to bulk completion. In this overlay Escape only hides.
    e.preventDefault();dismissOverlay();
  });
  win.webContents.on('before-input-event', (e, input) => { if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault();dismissOverlay(); } });
  win.on('close', e => { if (!quitting) { e.preventDefault();dismissOverlay(); } });
  win.on('blur',()=>{padNavigation.reset();padCursor=null;mouseBackPads.clear();mouseBackPending=null;setTopmost(false);});
  win.on('focus',()=>{if(settings.showTaskbar&&(!overlayShown||passthrough))show(false);});
  win.webContents.on('did-finish-load', broadcast);
  map.webContents.on('did-finish-load',()=>{lastCursorKey='';});
  await win.loadFile(path.join(__dirname,'index.html'));
  minimapOverlay=new MinimapOverlay();await minimapOverlay.start();
  lootPrompt=new LootPrompt();await lootPrompt.start(commandLoot);
  map.webContents.loadURL(MAP_URL).catch(() => say('지도에 연결하지 못했어요.'));
  const icon=nativeImage.createFromPath(path.join(__dirname,'tray-icon.png')).resize({width:32,height:32});
  win.setIcon(icon);
  tray = new Tray(icon);
  tray.setToolTip('원신 지도 오버레이');
  refreshTrayMenu();
  tray.on('right-click',()=>tray.popUpContextMenu(trayMenu));
  tray.on('click',()=>show(false));
  tray.on('double-click', () => show(false));
  syncRuntime();
  startGameDetection(); saveSettings(); if(!background)show(false);else hide(false);
  recordRuntime();
  foregroundMonitor=watchForeground({onChange:updateForeground,onError:()=>say('앞쪽 창 확인 대기 중')});
  if(process.argv.includes('--verify-tracking'))setTimeout(async()=>{
    try{
      await new Promise(resolve=>setTimeout(resolve,700));
      const info=await map.webContents.executeJavaScript(`({url:location.href,scale:MAPS_Scale,viewer:[objectViewer.clientWidth,objectViewer.clientHeight,objectViewer.scrollLeft,objectViewer.scrollTop],tiles:[...objectLayerBase.querySelectorAll('img')].map(i=>({src:i.src,loaded:i.complete&&i.naturalWidth>0})),marker:document.getElementById('overlay-current-position')?.style.cssText})`);
      fs.writeFileSync(path.join(dataDir,'qa-map.json'),JSON.stringify(info));
      fs.writeFileSync(path.join(dataDir,'qa-map.png'),(await map.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(dataDir,'qa-toolbar.png'),(await win.webContents.capturePage({x:0,y:0,width:win.getContentSize()[0],height:96})).toPNG());
    }catch(error){fs.writeFileSync(path.join(dataDir,'qa-error.txt'),error.message);}
  },22000);
  if (smoke) setTimeout(async () => {
    try {
      // Inspect the committed document without waiting on third-party subframes.
      const info = await map.webContents.mainFrame.executeJavaScript(`({
        map: Boolean(document.querySelector('.leaflet-container, #mapsPointPanel')),
        title: document.title
      })`);
      const toolbar = await win.webContents.mainFrame.executeJavaScript(
        "Boolean(document.querySelector('header svg') && window.overlay?.command)");
      const report = { info, toolbar, loaded };
      hide(); report.hidden = !isShown()&&win.isVisible()&&win.getOpacity()===0;
      fs.writeFileSync(path.join(__dirname, 'smoke-result.json'), JSON.stringify(report, null, 2));
      app.quit();
    } catch (error) { fs.writeFileSync(path.join(__dirname, 'smoke-result.json'), JSON.stringify({ error: error.message })); app.quit(); }
  }, 14000);
}
ipcMain.handle('command', async (event, action, value) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return;
  switch (action) {
    case 'state': return {...state(),pinned,scene:scenes.current};
    case 'menu': controlMenu().popup({window:win});break;
    case 'mouseInteraction': if(typeof value==='boolean')setMouseInteraction(value);break;
    case 'showTaskbar': if(typeof value==='boolean')setTaskbarVisible(value);break;
    case 'pin': if(!settings.autoMap)pinned=!pinned;break;
    case 'autoMap': settings.autoMap=Boolean(value);settings.visibilityVersion=1;pinned=false;mouseDismissed=false;scenes=new SceneGuard();if(settings.autoMap)hide(false);saveSettings();if(settings.autoMap&&!tracker)await startTracking();break;
    case 'hide':
    case 'quit': dismissOverlay(); break;
    case 'fit': fit(); break;
    case 'pass': togglePass(); break;
    case 'reload': map.webContents.loadURL(MAP_URL).catch(() => say('지도 연결 실패')); target = undefined; lastChange = undefined; break;
    case 'select': await selectTarget(); break;
    case 'complete': await complete(); break;
    case 'undo': await complete(true); break;
    case 'nearbyLoot': await nearbyLoot();break;
    case 'minimapChests': if(typeof value==='boolean'){settings.minimapChests=value;saveSettings();minimapOverlay?.clear();}break;
    case 'positionScale': if(typeof value==='number'&&Number.isFinite(value)){settings.positionScale=Math.max(.4,Math.min(1.2,value));saveSettings();await refreshAppearance();}break;
    case 'terrainOpacity':
    case 'pinOpacity': if(typeof value==='number'&&Number.isFinite(value)){settings[action]=Math.max(0,Math.min(1,value));saveSettings();await refreshAppearance();}break;
    case 'viewportSync': settings.viewportSync=Boolean(value);saveSettings();if(settings.viewportSync){if(!tracker)await startTracking();await refreshViewport(true);}else stopMapMotion();break;
    case 'screenshot': await takeScreenshot();break;
    case 'padEnabled': settings.padEnabled = Boolean(value); pads.pads.clear();if(!settings.padEnabled)clearTimeout(mapTimer);saveSettings();break;
    case 'padNavigation': settings.padNavigation=Boolean(value);padNavigation.reset();padCursor=null;saveSettings();break;
    case 'pad': if (Object.hasOwn(MASKS, value)) { settings.pad = value; pads.pads.clear(); saveSettings(); } break;
    case 'tracking': settings.tracking=Boolean(value);saveSettings();if(settings.tracking&&!tracker)await startTracking();break;
    case 'locate': if(position)await refreshPosition(true);else say('현재 위치를 찾고 있어요.');break;
    case 'reseed': {
      const context=await map.webContents.executeJavaScript(`(${mapPositionContext.toString()})()`);
      if(context?.type==='teyvat'&&Number.isFinite(context.x)&&Number.isFinite(context.y)){
        settings.seed={x:context.x,y:context.y};saveSettings();
        if(!tracker||!tracker.seed(settings.seed))await startTracking();
      }
      break;
    }
    case 'display': if(screen.getAllDisplays().some(d=>d.id===Number(value))){settings.displayId=Number(value);position=null;saveSettings();await startTracking();}break;
  }
  syncRuntime();broadcast(); return state();
});
async function navigatePad(value){
  if(capturing||padNavBusy||!loaded||settings.mouseInteraction||!settings.padNavigation||passthrough||!isShown()||!win.isFocused())return;
  const bounds=win.getContentBounds();
  const result=padNavigation.update({...value,active:true},bounds,padCursor||{x:bounds.width*.65,y:bounds.height*.55});
  if(!result)return;
  if(result.close){setPass(true);say('원신 조작');return;}
  if(result.complete){complete(false,true);return;}
  padCursor=result.point;lastCursorKey='';refreshCursor();
  const view=map.getBounds(),inMap=padCursor.y>=view.y,contents=inMap?map.webContents:win.webContents;
  const x=Math.round(padCursor.x-(inMap?view.x:0)),y=Math.round(padCursor.y-(inMap?view.y:0));
  padNavBusy=true;
  try{
    if(result.locate)await refreshPosition(true);
    if((result.panX||result.panY||result.zoom)&&isMapInputPage(map.webContents.getURL())){
      const z=map.webContents.getZoomFactor();
      await map.webContents.executeJavaScript(`(${panPadMap.toString()})(${JSON.stringify({panX:result.panX/z,panY:result.panY/z,zoom:result.zoom,x:(padCursor.x-view.x)/z,y:(padCursor.y-view.y)/z})})`);
    }
    if(!isShown()||!win.isFocused())return;
    // These events are sent only to our web view, never to the game or the OS.
    contents.sendInputEvent({type:'mouseMove',x,y});
    if(result.click){
      contents.focus();
      contents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
      contents.sendInputEvent({type:'mouseUp',x,y,button:'left',clickCount:1});
    }
  }catch{say('패드 지도 조작을 적용하지 못했어요.');}finally{padNavBusy=false;}
}
function receivePads(event, values) {
  if(!win||!Array.isArray(values))return;
  const toolbar=event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame;
  const mapSource=map&&event.sender===map.webContents&&event.senderFrame===map.webContents.mainFrame&&isMapInputPage(map.webContents.getURL());
  if(!toolbar&&!mapSource)return;
  if(!foregroundAllowed||(!win.isFocused()&&!game.active)||gameReturnTask){
    pads.pads.clear();padModes.reset();padNavigation.reset();padCursor=null;mouseBackPads.clear();mouseBackPending=null;previousButtons.clear();
    return;
  }
  const validValues=values.slice(0,4).filter(v=>Number.isInteger(v.index)&&v.index>=0&&v.index<=15&&Number.isInteger(v.buttons));
  const focusedSource=isShown()&&!passthrough&&win.isFocused()?(map.webContents.isFocused()?'map':'toolbar'):null;
  if(!padInput.accept(mapSource?'map':'toolbar',validValues.length>0,focusedSource))return;
  connected.clear();
  for (const value of validValues) {
    const e = { index: value.index, connected: true, buttons: value.buttons & 0xffff, rx: Number.isFinite(value.rx) ? Math.max(-1, Math.min(1,value.rx)) : 0, ry: Number.isFinite(value.ry) ? Math.max(-1,Math.min(1,value.ry)) : 0, active: game.active && game.game && settings.padEnabled };
    connected.add(e.index);
    const openingActive=e.active&&settings.autoMap&&!capturing&&!menuOpen&&!overlayShown;
    if(pads.update({...e,active:openingActive},'radial-down'))queueMapGesture();
    const old = previousButtons.get(e.index) || 0;
    previousButtons.set(e.index, e.buttons);
    const mouseBackActive=settings.mouseInteraction&&isShown()&&!passthrough&&win.isFocused()&&!capturing;
    if(mouseBackPending!==null&&mouseBackPending!==e.index)continue;
    if(mouseBackPending===e.index){
      if(!mouseBackActive)mouseBackPending=null;
      else {if(!(e.buttons&0x2000)){mouseBackPending=null;returnToGame();}continue;}
    }
    if(!mouseBackActive)mouseBackPads.delete(e.index);
    else if(!(e.buttons&0x2000))mouseBackPads.set(e.index,Date.now());
    else if(!(old&0x2000)&&mouseBackPads.has(e.index)&&Date.now()-mouseBackPads.get(e.index)<=250){
      mouseBackPending=e.index;continue;
    }
    // A deliberate switch operates the visible overlay, independent of terrain recognition.
    const modeActive=!settings.mouseInteraction&&settings.padNavigation&&isShown()&&!capturing;
    const mode=padModes.update({...e,lt:value.lt,rt:value.rt,active:modeActive});
    const modeInput={index:e.index,lt:Math.round((Number(value.lt)||0)*100)/100,rt:Math.round((Number(value.rt)||0)*100)/100,active:modeActive,passthrough,source:mapSource?'map':'toolbar',toggle:mode.toggle};
    const modeKey=JSON.stringify(modeInput);
    if(modeKey!==lastModeInput){lastModeInput=modeKey;modeInputHistory.push({...modeInput,at:Date.now()});if(modeInputHistory.length>32)modeInputHistory.shift();}
    if(mode.toggle){togglePass();continue;}
    if(mode.consume)continue;
    if(!settings.mouseInteraction&&settings.padNavigation&&isShown()&&!passthrough&&win.isFocused()){
      navigatePad({...e,lx:value.lx,ly:value.ly,lt:value.lt,rt:value.rt});
      continue;
    }
    // Opening gestures are handled separately; they never toggle a visible map closed.
  }
  for (const index of previousButtons.keys()) if (!connected.has(index)) { previousButtons.delete(index); pads.pads.delete(index); }
  for (const index of padModes.pads.keys())if(!connected.has(index))padModes.pads.delete(index);
  for (const index of mouseBackPads.keys())if(!connected.has(index))mouseBackPads.delete(index);
  if(mouseBackPending!==null&&!connected.has(mouseBackPending))mouseBackPending=null;
  if(padNavigation.owner!==null&&!connected.has(padNavigation.owner)){padNavigation.reset();padCursor=null;}
  if (Date.now() - lastPadReport > 1000) {
    lastPadReport = Date.now();
    fs.writeFileSync(path.join(dataDir, 'input-status.json'), JSON.stringify({ controllers: connected.size, game: game.game, enabled: settings.padEnabled, mode: settings.pad,navigation:settings.padNavigation,focused:win.isFocused(),source:mapSource?'map':'toolbar',armed:padNavigation.armed,point:padCursor,shown:isShown(),passthrough,scene:scenes.current,pads:validValues.map(v=>({index:v.index,lt:v.lt,rt:v.rt,buttons:v.buttons,chord:padModes.pads.get(v.index)})),modeInputHistory,at: new Date().toISOString() }));
    broadcast();
  }
}
ipcMain.on('pads',receivePads);
ipcMain.on('map-pads',receivePads);
app.on('before-quit', event => {
  if(loginStorage&&!quitReady){
    event.preventDefault();
    if(quitPending)return;
    quitPending=true;
    const finish=()=>{if(quitReady)return;quitReady=true;app.quit();};
    const timeout=setTimeout(()=>{say('로그인 상태 저장 시간 초과');finish();},5000);
    loginStorage.flush().catch(()=>say('로그인 상태 저장 실패')).finally(()=>{clearTimeout(timeout);finish();});
    return;
  }
  quitting=true;clearInterval(mapHealthTimer);stopTracking();cancelFullscreenRestore();lootPrompt?.stop();minimapOverlay?.stop();foregroundMonitor?.stop();loginStorage?.dispose();clearTimeout(mapTimer);clearInterval(gameTimer);clearInterval(cursorTimer);
  if(app.isReady())globalShortcut.unregisterAll();if(map&&!map.webContents.isDestroyed())map.webContents.close();
});
if (!app.requestSingleInstanceLock()) app.quit();
else { app.on('second-instance', () => { if (win) show(false); }); app.whenReady().then(create).catch(error => { console.error(error); app.quit(); }); }
