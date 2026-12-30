const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
function fixture(smoke=true){
  let command;
  const events=new Map();
  const state={nativeVisible:false,opacity:0,focused:false,ignored:true,focusable:false,skipTaskbar:true,shows:0,focuses:0,loads:0,quits:0};
  const content={mainFrame:{},send(){},setBackgroundThrottling(value){state.throttled=value;},focus(){},close(){state.closed=true;},isFocused:()=>true,isDestroyed:()=>false,getZoomFactor:()=>1,getURL:()=> 'https://genshin.gamedot.org/?mid=genshinmaps#',executeJavaScript:async()=>null,loadURL(){state.loads++;}};
  const map={webContents:{...content},setVisible(value){state.mapVisible=value;},getBounds:()=>({x:0,y:96,width:1000,height:700})};
  const win={webContents:content,hide(){throw Error('native window must remain visible');},showInactive(){state.nativeVisible=true;state.shows++;},isVisible:()=>state.nativeVisible,isDestroyed:()=>false,
    focus(){state.focused=true;state.focuses++;},blur(){state.focused=false;},isFocused:()=>state.focused,setIgnoreMouseEvents(v,options){state.ignored=v;state.forwarded=Boolean(options?.forward);},setFocusable(v){state.focusable=v;},setOpacity(v){state.opacity=v;},getOpacity:()=>state.opacity,setSkipTaskbar(v){state.skipTaskbar=v;},setBounds(){},setAlwaysOnTop(v){state.topmost=v;},getContentBounds:()=>({x:0,y:0,width:1000,height:800})};
  const shortcuts=new Map(),timers=new Set(),timeouts=new Map();let timerId=0;
  const electron={app:{getPath:()=>'/tmp',setPath(){},on(name,fn){events.set(name,fn);},isReady:()=>true,requestSingleInstanceLock:()=>true,quit(){state.quits++;},whenReady:()=>({then:()=>({catch(){}})})},globalShortcut:{register(key,callback){shortcuts.set(key,callback);return true;},unregisterAll(){shortcuts.clear();}},
    Menu:{buildFromTemplate:items=>Object.assign(new EventEmitter(),{items,popup(){state.menu=items;}})},
    desktopCapturer:{},ipcMain:{handle(_name,handler){command=handler;},on(){}},screen:{getAllDisplays:()=>[],getPrimaryDisplay:()=>({workArea:{x:0,y:0,width:1280,height:900}}),getCursorScreenPoint:()=>({x:50,y:50})}};
  const mockFs={...fs,mkdirSync(){},writeFileSync(file,data){if(file.endsWith('settings.json'))state.saved=JSON.parse(data);if(file.endsWith('runtime-status.json'))state.runtime=JSON.parse(data);},readFileSync(file,...args){if(file.endsWith('settings.json'))return JSON.stringify(state.saved||{});return fs.readFileSync(file,...args);}};
  class Tracker extends EventEmitter{
    constructor(options){super();this.options=options;(state.trackers??=[]).push(this);}
    start(){this.started=true;}stop(){this.closed=true;}pause(value){this.paused=value;}
  }
  const context=vm.createContext({require:name=>name==='electron'?electron:name==='node:fs'?mockFs:name==='./game-focus'?{focusGame:async(options={})=>{if(options.fullscreenOnly){state.shellNotices=(state.shellNotices||0)+1;state.shellOpacity=state.opacity;state.shellTopmost=state.topmost;return {ok:true};}state.returns=(state.returns||0)+1;if(state.returnFailure)return {ok:false};state.focused=false;return {ok:true};}}:name==='./position-tracker'?{PositionTracker:Tracker}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name),
    process:{pid:123,argv:['test',...(smoke?['--smoke-test']:[])]},__dirname:path.join(__dirname,'..'),setTimeout(fn,delay){const id=++timerId;timeouts.set(id,{fn,delay});return id;},clearTimeout(id){timeouts.delete(id);},setInterval(){const id=++timerId;timers.add(id);return id;},clearInterval(id){timers.delete(id);},console,fixtureWin:win,fixtureMap:map});
  const run=code=>vm.runInContext(code,context);
  electron.app.relaunch=()=>{state.relaunches=(state.relaunches||0)+1;};
  run(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'));
  run('win=fixtureWin;map=fixtureMap;settings={autoMap:true,padNavigation:true,viewportSync:true};game.active=true;');
  return {state,run,shortcuts,timers,timeouts,beforeQuit:event=>events.get('before-quit')(event),command:(action,value)=>command({sender:content,senderFrame:content.mainFrame},action,value)};
}

test('runtime visibility diagnostics expose the live instance and cannot break capture on write failure',()=>{
  const f=fixture(false);
  f.run(`Date.now=()=>10000;loaded=true;settings.autoMap=true;game.game=true;
    tracker={paused:false,ready:true,busy:false,currentKind:'map',mapUi:false,stream:{},lastSceneCaptureAt:9900};recordRuntime();`);
  assert.equal(f.state.runtime.pid,123);assert.equal(f.state.runtime.visibilityRevision,3);
  assert.equal(f.state.runtime.autoMap,true);assert.equal(f.state.runtime.tracker.mapUi,false);
  assert.equal(f.state.runtime.tracker.streamActive,true);
  f.run(`Date.now=()=>10500;recordRuntime('sample-time');`);
  assert.equal(f.state.runtime.at,10000);
  assert.doesNotThrow(()=>f.run(`Date.now=()=>11000;fs.writeFileSync=()=>{throw Error('busy log file');};recordRuntime();`));
});

test('gameplay tracking continues with the overlay transparent, but pauses outside the game',()=>{
  const f=fixture();f.run(`settings.tracking=true;game.game=true;
    var pauses=[];tracker={pause:v=>pauses.push(v)};hide(false);syncRuntime();`);
  assert.equal(f.state.opacity,0);assert.equal(f.run('pauses.at(-1)'),false);
  f.run('updateForeground({allowed:false,game:false})');assert.equal(f.run('pauses.at(-1)'),true);
  f.run('updateForeground({allowed:true,game:true})');assert.equal(f.run('pauses.at(-1)'),false);
  assert.equal(f.run('overlayShown'),false);
});

test('automatic opening primes the view only from a fresh trusted gameplay position',async()=>{
  for(const [setup,automatic,expected] of [
    ['',true,true],['position.stale=true',true,false],['position.at=7000',true,false],
    ['position.at=11000',true,false],['settings.tracking=false',true,false],['',false,false]
  ]){
    const f=fixture();f.run(`Date.now=()=>10000;settings.tracking=true;position={x:100,y:200,at:9900,stale:false};
      var followed=[];refreshPosition=force=>followed.push(force);prepareView=async()=>{};${setup};show(true,${automatic});`);
    await new Promise(setImmediate);
    assert.equal(f.run('followed[0]'),expected,setup||String(automatic));
  }
});

test('late view preparation cannot center a hidden map or replace an already aligned viewport',async()=>{
  for(const action of ['hide(false)','viewportAligned=true']){
    const f=fixture();f.run(`Date.now=()=>10000;settings.tracking=true;position={x:100,y:200,at:9900,stale:false};
      var followed=[],prepared;refreshPosition=force=>followed.push(force);
      prepareView=()=>new Promise(resolve=>prepared=resolve);show(true,true);${action};prepared();`);
    await new Promise(setImmediate);
    assert.equal(f.run('followed.includes(true)'),false,action);
    if(action==='hide(false)')assert.equal(f.run('followed.length'),0);
  }
});

test('overlapping tracking initializations publish only the newest instance even with reversed replies',async()=>{
  const f=fixture();f.run(`loaded=true;game.game=true;var resolutions=[];
    map.webContents.executeJavaScript=script=>script.includes('function mapPositionContext')?new Promise(resolve=>resolutions.push(resolve)):Promise.resolve(null);`);
  const first=f.run('startTracking()'),second=f.run('startTracking()');
  f.run('resolutions[1]({type:"teyvat",target:260815})');await second;
  f.run('resolutions[0]({type:"teyvat",target:260815})');await first;
  assert.equal(f.state.trackers.length,1);assert.equal(f.state.trackers[0].started,true);
  f.run('stopTracking()');assert.equal(f.run('tracker'),null);assert.equal(f.state.trackers[0].closed,true);
});

test('stopped tracking clears its reference and a feature toggle can start a fresh instance',async()=>{
  const f=fixture();f.run(`loaded=true;game.game=true;map.webContents.executeJavaScript=async()=>({type:'teyvat',target:260815});`);
  await f.run('startTracking()');f.run('loaded=false');await f.run('startTracking()');
  assert.equal(f.run('tracker'),null);assert.equal(f.state.trackers[0].closed,true);
  f.run('loaded=true');await f.command('tracking',true);
  assert.equal(f.state.trackers.length,2);assert.equal(f.state.trackers[1].started,true);
  f.state.trackers[0].emit('position',{x:123,y:456,at:123});assert.equal(f.run('position'),null);
});

test('navigation, shutdown and context timeouts cannot leave or resurrect a tracker',async()=>{
  for(const action of ['stopTracking();loaded=false','quitting=true;stopTracking()','timeout']){
    const f=fixture();f.run(`loaded=true;var resolveContext;map.webContents.executeJavaScript=script=>script.includes('function mapPositionContext')?new Promise(resolve=>resolveContext=resolve):Promise.resolve(null);`);
    const pending=f.run('startTracking()');
    if(action==='timeout'){[...f.timeouts.values()].find(t=>t.delay===5000).fn();await pending;}
    else f.run(action);
    f.run('resolveContext({type:"teyvat",target:260815})');await pending;
    assert.equal(f.run('tracker'),null,action);assert.equal(f.state.trackers,undefined,action);
  }
});

test('unresponsive save releases the dialog lock without retrying or accepting a late success',async()=>{
  const f=fixture();f.run(`loaded=true;var saveCalls=0,resolveSave;
    lootPrompt={data:{token:1,pending:false,expiresAt:Date.now()+30000,candidates:[{key:'k',x:10,y:20}],position:{x:10,y:20}},
      isFocused:()=>true,update(value){Object.assign(this.data,value);},clear(){this.data=null;}};
    map.webContents.executeJavaScript=()=>{saveCalls++;return new Promise(resolve=>resolveSave=resolve);};`);
  const pending=f.run(`commandLoot({action:'confirm',token:1,key:'k'})`);
  assert.equal(f.run('lootPrompt.data.pending'),true);
  [...f.timeouts.values()].find(t=>t.delay===12000).fn();await pending;
  assert.equal(f.run('lootPrompt.data.pending'),false);assert.equal(f.run('lootPrompt.data.expired'),true);
  await f.run(`commandLoot({action:'confirm',token:1,key:'k'})`);assert.equal(f.run('saveCalls'),1);
  await f.run(`commandLoot({action:'dismiss',token:1})`);assert.equal(f.run('lootPrompt.data'),null);
  f.run('resolveSave({ok:true})');await Promise.resolve();
  assert.equal(f.run('lootPrompt.data'),null);
});

test('direct pin completion also unlocks on a renderer timeout without submitting another write',async()=>{
  const f=fixture();f.run(`loaded=true;target={key:'k',selectedAt:Date.now()};var saveCalls=0;map.webContents.executeJavaScript=()=>{saveCalls++;return new Promise(()=>{});};`);
  const saving=f.command('complete');assert.equal(f.run('pending'),true);
  [...f.timeouts.values()].find(t=>t.delay===12000).fn();await saving;
  assert.equal(f.run('pending'),false);assert.equal(f.run('saveCalls'),1);assert.equal(f.run('lastChange'),undefined);
});

test('fullscreen shell repair waits until focus return and transparent window changes are complete',async()=>{
  const f=fixture();f.run('game.game=true;settings.showTaskbar=true;show(false);returnToGame();');
  await f.run('gameReturnTask');
  assert.equal(f.state.shellNotices,undefined);
  const delayed=[...f.timeouts.values()].find(t=>t.delay===150);
  assert.ok(delayed);await delayed.fn();
  assert.equal(f.state.shellNotices,1);assert.equal(f.state.shellOpacity,0);assert.equal(f.state.shellTopmost,false);
  assert.equal(f.state.skipTaskbar,false);assert.equal(f.state.nativeVisible,true);assert.equal(f.state.returns,1);
});

test('reopening, Alt-Tab and quitting invalidate a pending fullscreen notification',async()=>{
  for(const action of ['show(false)','updateForeground({allowed:false,game:false})','quitting=true;cancelFullscreenRestore()']){
    const f=fixture();f.run('game.game=true;show(false);hide();');
    const delayed=[...f.timeouts.values()].find(t=>t.delay===150);assert.ok(delayed);
    f.run(action);await delayed.fn();
    assert.equal(f.state.shellNotices,undefined,action);
  }
});

test('gameplay return schedules one shell notification, not one per foreground heartbeat',()=>{
  const f=fixture();f.run('game.active=false;game.game=true;updateForeground({allowed:true,game:true});');
  const first=f.run('fullscreenRestoreEpoch');
  f.run('updateForeground({allowed:true,game:true});updateForeground({allowed:true,game:true});');
  assert.equal(f.run('fullscreenRestoreEpoch'),first);
  assert.equal([...f.timeouts.values()].filter(t=>t.delay===150).length,1);
  assert.equal(f.state.returns,undefined);
});

test('manual nearby button lists candidates without reward detection and only confirmed identity can write once',async()=>{
  const f=fixture();
  f.run(`var lootCalls=[],resolveSave;Date.now=()=>10300;settings.lootSuggestions=true;loaded=true;position={x:10,y:20,at:10000};
    lootPrompt={data:null,focus(){},show(value){this.data=value;},clear(){this.data=null;},update(value){Object.assign(this.data,value);},isFocused:()=>true};
    settings.displayId=1;screen.getAllDisplays=()=>[{id:1}];
    map.webContents.executeJavaScript=async script=>{lootCalls.push(script);if(script.includes("})('confirm',"))return new Promise(r=>resolveSave=r);return {ok:true,candidates:[{key:'k',x:10,y:20,name:'Chest'}]};};`);
  await f.command('nearbyLoot');
  assert.equal(f.run('lootCalls.length'),1);assert.ok(f.run(`lootCalls[0].includes("'list'")`));
  await f.run(`commandLoot({action:'confirm',token:'wrong',key:'k'})`);assert.equal(f.run('lootCalls.length'),1);
  const pending=f.run(`commandLoot({action:'confirm',token:lootPrompt.data.token,key:'k'})`);
  await f.run(`commandLoot({action:'confirm',token:lootPrompt.data.token,key:'k'})`);assert.equal(f.run('lootCalls.length'),2);
  f.run('resolveSave({ok:true})');await pending;
  assert.equal(f.run('lootPrompt.data.expired'),true);
});

test('Alt-Tab invalidates an in-flight candidate query before any popup can appear',async()=>{
  const f=fixture();f.run(`var resolveList,shown=0;Date.now=()=>10300;settings.lootSuggestions=true;loaded=true;position={x:10,y:20,at:10000};
    settings.displayId=1;screen.getAllDisplays=()=>[{id:1}];
    lootPrompt={data:null,focus(){},isFocused:()=>true,clear(){this.data=null;},show(value){this.data=value;shown++;},update(value){Object.assign(this.data,value);}};map.webContents.executeJavaScript=script=>script.includes("})('list',")?new Promise(r=>resolveList=r):Promise.resolve(null);`);
  const pending=f.run(`nearbyLoot()`);
  f.run(`updateForeground({allowed:false,game:false});resolveList({ok:true,candidates:[{key:'k'}]});`);await pending;
  assert.equal(f.run('shown'),1,'only the user-requested loading dialog was shown');
  assert.equal(f.run('lootPrompt.data'),null);
});

test('manual lookup refuses stale location, blocks unrelated apps, and disables saved automatic detection',async()=>{
  const f=fixture();f.run(`Date.now=()=>10000;loaded=true;settings.displayId=1;screen.getAllDisplays=()=>[{id:1}];
    var lookups=0;map.webContents.executeJavaScript=async()=>{lookups++;return {ok:true,candidates:[]}};
    lootPrompt={data:null,focus(){},show(value){this.data=value},clear(){this.data=null},update(value){Object.assign(this.data,value)},isFocused:()=>false};
    position={x:10,y:20,at:1000};`);
  await f.run('nearbyLoot()');assert.equal(f.run('lookups'),0);
  assert.match(f.run('lootPrompt.data.message'),/최근 위치/);assert.equal(f.run('lootPrompt.data.candidates.length'),0);
  f.run('clearLoot();foregroundAllowed=false;position.at=10000');await f.run('nearbyLoot()');assert.equal(f.run('lootPrompt.data'),null);
  f.state.saved={lootSuggestions:true};assert.equal(f.run('loadSettings().lootSuggestions'),false);
  const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
  assert.doesNotMatch(main,/tracker\.on\('loot'/);assert.match(main,/\['F6',nearbyLoot\]/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../screen-stream.html'),'utf8'),/loot-detector/);
});

test('repeated manual lookup while loading issues only one read and empty results stay unsavable',async()=>{
  const f=fixture();f.run(`Date.now=()=>10000;loaded=true;settings.displayId=1;screen.getAllDisplays=()=>[{id:1}];position={x:10,y:20,at:10000};
    var lookups=0,resolveList;map.webContents.executeJavaScript=()=>{lookups++;return new Promise(r=>resolveList=r)};
    lootPrompt={data:null,focus(){},show(value){this.data=value},clear(){this.data=null},update(value){Object.assign(this.data,value)},isFocused:()=>true};`);
  const pending=f.run('nearbyLoot()');await f.run('nearbyLoot()');assert.equal(f.run('lookups'),1);
  f.run('resolveList({ok:true,candidates:[]})');await pending;
  await f.run(`commandLoot({action:'confirm',token:lootPrompt.data.token,key:'invented'})`);assert.equal(f.run('lookups'),1);
  assert.equal(f.run('lootPrompt.data.pending'),false);
});

test('uncertain scene samples soften minimap loss but confirmed maps and Alt-Tab clear immediately',()=>{
  const f=fixture();f.run(`var softLoss=0,hardLoss=0;minimapOverlay={miss(){softLoss++;},clear(){hardLoss++;}};
    receiveScene('unknown');receiveScene('gameplay');`);
  assert.equal(f.run('softLoss'),1);assert.equal(f.run('hardLoss'),0);
  f.run(`receiveScene('map');`);assert.equal(f.run('hardLoss'),0);
  f.run(`receiveScene('map');`);const cleared=f.run('hardLoss');assert.ok(cleared>0);
  f.run(`updateForeground({allowed:false,game:false});`);
  assert.equal(f.run('hardLoss'),cleared+1);
});

test('minimap option persists and large maps, captures and other apps immediately clear its display',async()=>{
  const f=fixture();assert.equal(f.run('loadSettings().minimapChests'),true);
  f.run('var miniClears=0;minimapOverlay={clear(){miniClears++;}};');
  await f.command('minimapChests',false);assert.equal(f.state.saved.minimapChests,false);
  assert.equal(f.run('loadSettings().minimapChests'),false);
  f.run('show(false);updateForeground({allowed:false,game:false});receiveScene("map");');
  assert.equal(f.run('miniClears'),3,'background scene results are ignored');
});

test('position size defaults smaller and persists bounded finite values',async()=>{
  const f=fixture();assert.equal(f.run('loadSettings().positionScale'),.75);
  for(const [input,expected] of [[.6,.6],[0,.4],[4,1.2]]){
    await f.command('positionScale',input);
    assert.equal(f.state.saved.positionScale,expected);
    assert.equal(f.run('loadSettings().positionScale'),expected);
  }
  for(const value of [NaN,Infinity,'0.8'])await f.command('positionScale',value);
  assert.equal(f.state.saved.positionScale,1.2);
});

test('manual dismiss routes return focus before hiding and retain the taskbar button',async()=>{
  for(const action of ['hide','quit','toggle']){
    const f=fixture();f.run('game.game=true;settings.showTaskbar=true;show(false);');
    if(action==='toggle')f.run('toggleShortcut()');else await f.command(action);
    await f.run('gameReturnTask');
    assert.equal(f.state.returns,1,action);assert.equal(f.state.opacity,0,action);
    assert.equal(f.state.skipTaskbar,false);assert.equal(f.state.nativeVisible,true);
    assert.equal(f.state.loads,0);assert.equal(f.state.quits,0);
  }
});

test('manual dismiss does not hide on a failed focus transfer',async()=>{
  const f=fixture();f.state.returnFailure=true;
  f.run('game.game=true;show(false);dismissOverlay();');await f.run('gameReturnTask');
  assert.equal(f.state.returns,1);assert.equal(f.state.opacity,1);assert.equal(f.state.focused,true);
});

test('native menus suspend foreground and scene mutations until closed',()=>{
  const f=fixture();f.run(`show(false);var menu=controlMenu(true);menu.emit('menu-will-show');
    updateForeground({allowed:false,game:false});receiveScene('gameplay');receiveScene('gameplay');`);
  assert.equal(f.state.opacity,1);assert.equal(f.run('menuOpen'),true);
  f.run(`menu.emit('menu-will-close');updateForeground({allowed:false,game:false});`);
  assert.equal(f.run('menuOpen'),false);assert.equal(f.state.opacity,0);
});

test('gear menu exposes normal restart and exit without relying on the tray',async()=>{
  const f=fixture();await f.command('menu');
  const actions=f.state.menu.filter(item=>item.type!=='separator'&&item.type!=='checkbox');
  assert.equal(actions.length,2);
  actions[0].click();assert.equal(f.state.relaunches,1);assert.equal(f.state.quits,1);
  f.run('quitPending=true');actions[0].click();assert.equal(f.state.relaunches,1);
  actions[1].click();assert.equal(f.state.quits,2);
});

test('controller B returns game control without hiding on subsequent held samples',()=>{
  const f=fixture();f.run('show(false);loaded=true;game.game=true;settings.padEnabled=true;lastPadReport=Date.now();');
  f.run('receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0}])');
  f.run('receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0x2000}])');
  assert.equal(f.run('passthrough'),true);
  f.run('receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0x2000}])');
  assert.equal(f.state.opacity,1);assert.equal(f.state.skipTaskbar,true);
});

test('visible overlay mode switching does not require map recognition or automatic pad linkage',()=>{
  const f=fixture();
  f.run(`var now=1000;Date.now=()=>now;padModes.update=((update)=>input=>update(input,now))(padModes.update.bind(padModes));settings.padEnabled=false;game.game=false;show(true);scenes.current='unknown';
    var sample=(lt,rt)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0,lt,rt}]);
    sample(0,0);`);
  for(let i=0;i<6;i++)f.run('now+=100;sample(1,1);');
  assert.equal(f.run('passthrough'),false);
  assert.equal(f.state.focused,true);
  for(let i=0;i<10;i++)f.run('now+=100;sample(1,1);');
  assert.equal(f.run('passthrough'),false,'held chord must not bounce back');
  f.run('now+=100;sample(0,0);');
  for(let i=0;i<6;i++)f.run('now+=100;sample(1,1);');
  assert.equal(f.run('passthrough'),true);
  assert.equal(f.state.focused,false);
  assert.equal(f.state.opacity,1);
});

test('hidden overlay, disabled navigation, and capture cannot be activated by the chord',()=>{
  for(const guard of ['hide(false)','settings.padNavigation=false','capturing=true']){
    const f=fixture();f.run(`var now=1000;Date.now=()=>now;padModes.update=((update)=>input=>update(input,now))(padModes.update.bind(padModes));show(true);${guard};
      var sample=(lt,rt)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0,lt,rt}]);sample(0,0);`);
    for(let i=0;i<10;i++)f.run('now+=100;sample(1,1);');
    assert.equal(f.run('passthrough'),true,guard);assert.equal(f.state.focuses,0,guard);
  }
});

test('controller completion selects the current pin, never a stale target, and locks duplicate requests',async()=>{
  const f=fixture();
  f.run(`var calls=[],releaseSelection;
    target={key:'old',selectedAt:0};
    runAdapter=async(action,expected,desired)=>{
      calls.push({action,expected,desired});
      if(action==='select')return new Promise(resolve=>{releaseSelection=resolve;});
      return {ok:true,changed:true,target:{name:'Chest'}};
    };`);
  const pending=f.run('complete(false,true)');
  await f.run('complete(false,true)');
  assert.equal(f.run('calls.length'),1);
  f.run("releaseSelection({ok:true,target:{key:'current',name:'Chest',done:false}})");
  await pending;
  assert.equal(f.run('calls[1].expected.key'),'current');
  assert.equal(f.run('calls[1].desired'),true);
  assert.equal(f.run('pending'),false);
  assert.equal(f.run('lastChange.key'),'current');
});

test('controller completion without an open pin never writes and releases the pending lock',async()=>{
  const f=fixture();
  f.run("var calls=[];runAdapter=async(action)=>{calls.push(action);return {ok:false,message:'Select a pin'};}");
  await f.run('complete(false,true)');
  assert.equal(f.run('calls.join()'),'select');assert.equal(f.run('pending'),false);
});
test('toolbar dismiss and reopen change opacity without hiding or reloading the native window',async()=>{
  const f=fixture();f.run('show(false)');
  for(const action of ['hide','quit']){
    await f.command(action);
    assert.equal(f.state.nativeVisible,true);assert.equal(f.state.opacity,0);assert.equal(f.state.quits,0);assert.equal(f.state.loads,0);
    assert.equal(f.state.ignored,true);assert.equal(f.state.focusable,false);assert.equal(f.state.focused,false);assert.equal(f.state.skipTaskbar,true);
    f.run('toggle(false)');assert.equal(f.state.opacity,1);assert.equal(f.run('isShown()'),true);
    assert.equal(f.run('map===fixtureMap'),true);assert.equal(f.state.loads,0);
  }
  assert.equal(f.state.shows,1,'only the initial launch shows a native window');
});
test('passive opacity restore and F8 preserve game focus; F10 explicitly enables map interaction',()=>{
  const f=fixture();f.run('show(true,true)');
  assert.equal(f.state.focuses,0);assert.equal(f.run('passthrough'),true);
  f.run('game.game=true;hide();toggleShortcut()');
  assert.equal(f.state.opacity,1);assert.equal(f.state.focuses,0);
  f.run('togglePass()');assert.equal(f.state.focuses,1);assert.equal(f.state.focused,true);assert.equal(f.run('passthrough'),false);
  f.run('hide();togglePass()');assert.equal(f.state.opacity,0);assert.equal(f.state.focused,false);assert.equal(f.state.focuses,1);
  assert.equal(f.state.focusable,false);assert.equal(f.state.ignored,true);
  f.run('game.game=false;toggleShortcut()');assert.equal(f.state.focuses,2);
});

test('mouse mode offers native clicks on automatic maps without taking game focus',async()=>{
  const f=fixture();f.run('settings.mouseInteraction=true;receiveScene("map");receiveScene("map");');
  assert.equal(f.state.ignored,false);assert.equal(f.state.focusable,true);assert.equal(f.state.focused,false);assert.equal(f.state.focuses,0);
  assert.equal(f.run('padCursor'),null);assert.equal(f.run('passthrough'),false);
  f.run('togglePass()');assert.equal(f.state.ignored,true);assert.equal(f.state.focused,false);
  f.run('togglePass()');assert.equal(f.state.ignored,false);assert.equal(f.run('padCursor'),null);
  f.run('hide();game.game=true;toggleShortcut()');assert.equal(f.state.ignored,false);assert.equal(f.state.focused,true);
  f.run('receiveScene("gameplay");receiveScene("gameplay")');
  await f.run('gameReturnTask');
  assert.equal(f.state.opacity,1,'explicit F8 opening remains available for login');
  f.run('dismissOverlay()');await f.run('gameReturnTask');
  assert.equal(f.state.opacity,0);assert.equal(f.state.ignored,true);assert.equal(f.state.focused,false);
});

test('automatic map open and close never deactivate a game the user is still controlling',()=>{
  const f=fixture();f.run(`settings.mouseInteraction=true;game.game=true;var blurs=0;
    win.blur=()=>{blurs++;};receiveScene('map');receiveScene('map');
    receiveScene('gameplay');receiveScene('gameplay');`);
  assert.equal(f.state.focuses,0);assert.equal(f.run('blurs'),0);
  assert.equal(f.state.returns,undefined);assert.equal(f.state.opacity,0);
});

test('scene dismissal after a mouse click targets the game before hiding, without generic blur',async()=>{
  for(const trigger of [`receiveScene('gameplay');receiveScene('gameplay')`,'lastSceneAt=Date.now()-5000;expireScene()']){
    const f=fixture();f.run(`settings.mouseInteraction=true;game.game=true;var blurs=0;
      win.blur=()=>{blurs++;};receiveScene('map');receiveScene('map');win.focus();${trigger};`);
    assert.equal(f.state.returns,1);assert.equal(f.state.opacity,1,'wait for game activation before hiding');
    await f.run('gameReturnTask');
    assert.equal(f.run('blurs'),0);assert.equal(f.state.opacity,0);
    assert.equal(f.run('mouseDismissed'),false,'automatic exit does not block the next map');
    f.run(`receiveScene('map');receiveScene('map')`);assert.equal(f.state.opacity,1);
  }
});

test('failed targeted return leaves the clicked overlay available instead of selecting another app',async()=>{
  const f=fixture();f.state.returnFailure=true;
  f.run(`settings.mouseInteraction=true;game.game=true;var blurs=0;win.blur=()=>{blurs++;};
    receiveScene('map');receiveScene('map');win.focus();receiveScene('gameplay');receiveScene('gameplay');`);
  await f.run('gameReturnTask');
  assert.equal(f.run('blurs'),0);assert.equal(f.state.opacity,1);assert.equal(f.state.focused,true);
  assert.match(f.run('message'),/전환하지 못/);
});

test('failed automatic returns are rate limited while a deliberate B return can retry immediately',async()=>{
  const f=fixture();f.state.returnFailure=true;
  f.run(`Date.now=()=>10000;settings.mouseInteraction=true;game.game=true;show(false,true);win.focus();hideForScene();`);
  await f.run('gameReturnTask');assert.equal(f.state.returns,1);
  for(let i=0;i<5;i++){f.run('hideForScene()');await f.run('gameReturnTask');}
  assert.equal(f.state.returns,1);
  f.run('returnToGame()');await f.run('gameReturnTask');assert.equal(f.state.returns,2);
});

test('mouse preference persists, defaults on and can switch a visible passive overlay without reloading',async()=>{
  const f=fixture();assert.equal(f.run('loadSettings().mouseInteraction'),true);
  f.run('show(true)');await f.command('menu');f.state.menu[1].click({checked:true});
  assert.equal(f.state.saved.mouseInteraction,true);assert.equal(f.state.ignored,false);
  assert.equal(f.state.focused,true);assert.equal(f.run('padCursor'),null);assert.equal(f.state.loads,0);
  await f.command('mouseInteraction',false);
  assert.equal(f.run('loadSettings().mouseInteraction'),false);
  f.run('hide();show(true)');assert.equal(f.state.ignored,true);
  f.run('hide()');await f.command('mouseInteraction',true);
  assert.equal(f.state.opacity,0);assert.equal(f.state.ignored,true,'hidden window never blocks the game');
});

test('controller motion, clicks and mode chords cannot compete with mouse mode',async()=>{
  const f=fixture();
  f.run(`settings.mouseInteraction=true;show(false);loaded=true;game.game=true;settings.padEnabled=true;
    var now=1000;Date.now=()=>now;padModes.update=((update)=>input=>update(input,now))(padModes.update.bind(padModes));
    var moves=0;padNavigation.update=()=>{moves++;return {complete:true};};
    var sample=(lt,rt)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0,lx:1,rx:1,lt,rt}]);sample(0,0);`);
  for(let i=0;i<7;i++)f.run('now+=100;sample(1,1)');
  await f.run('navigatePad({index:0,buttons:0x1000,lx:1,lt:1})');
  assert.equal(f.run('moves'),0);assert.equal(f.run('padCursor'),null);
  assert.equal(f.run('passthrough'),false);assert.equal(f.state.focused,true);
});

test('mouse mode B transfers focus on release then hides without closing or reloading',async()=>{
  const f=fixture();
  f.run(`settings.mouseInteraction=true;settings.padNavigation=false;settings.padEnabled=false;
    receiveScene('map');receiveScene('map');win.focus();
    var sample=buttons=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons}]);
    sample(0);sample(0x2000);`);
  assert.equal(f.state.opacity,1,'holding B cannot transfer the held button to the game');
  assert.equal(f.state.returns,undefined);
  f.run('sample(0)');await f.run('gameReturnTask');assert.equal(f.state.returns,1);
  assert.equal(f.state.opacity,0);assert.equal(f.state.focused,false);assert.equal(f.state.ignored,true);
  assert.equal(f.state.nativeVisible,true);assert.equal(f.state.quits,0);assert.equal(f.state.loads,0);
  f.run('sample(0x2000);sample(0x2000);sample(0);');
  f.run(`for(let i=0;i<3;i++)receiveScene('unknown');receiveScene('map');receiveScene('map');`);
  assert.equal(f.state.opacity,0,'recognition flicker cannot reopen a B-dismissed map');
  f.run(`receiveScene('gameplay');receiveScene('gameplay');receiveScene('map');receiveScene('map');`);
  assert.equal(f.state.opacity,1,'a new game map restores the overlay');
  f.run('win.focus();sample(0);sample(0x2000);sample(0)');await f.run('gameReturnTask');f.run('toggleShortcut()');
  assert.equal(f.state.opacity,1,'F8 can explicitly reopen while still on the same game map');
});

test('mouse B requires a fresh release on the same controller and respects capture and focus',async()=>{
  for(const guard of ['capturing=true','win.blur()','setPass(true)','hide()']){
    const f=fixture();f.run(`settings.mouseInteraction=true;show(false);
      var sample=(buttons,index=0)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index,buttons}]);
      sample(0);${guard};sample(0x2000);`);
    assert.equal(f.run('mouseDismissed'),false,guard);
  }
  const f=fixture();f.run(`settings.mouseInteraction=true;show(false);var now=1000;Date.now=()=>now;
    var sample=(buttons,index=0)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index,buttons}]);
    sample(0x2000);`);
  assert.equal(f.state.opacity,1,'B held at activation is not a fresh press');
  f.run('sample(0);now+=300;sample(0x2000)');assert.equal(f.state.opacity,1,'stale neutral cannot arm B');
  f.run('sample(0);sample(0x2000,1)');assert.equal(f.state.opacity,1,'controllers cannot share release state');
  f.run('sample(0,1);sample(0x2000,1);sample(0,1)');await f.run('gameReturnTask');assert.equal(f.state.opacity,0);
  f.run('show(false);sample(0x2000,1)');assert.equal(f.state.opacity,1,'reopening resets the B latch');
});

test('a denied game activation keeps the overlay available and reports failure',async()=>{
  const f=fixture();f.state.returnFailure=true;
  f.run(`settings.mouseInteraction=true;show(false);
    var sample=buttons=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons}]);
    sample(0);sample(0x2000);sample(0);sample(0x2000);sample(0);`);
  await f.run('gameReturnTask');
  assert.equal(f.state.returns,1);assert.equal(f.state.opacity,1);assert.equal(f.state.focused,true);
  assert.match(f.run('message'),/전환하지 못/);
});

test('background gamepads cannot click, complete, switch modes or open maps outside game/overlay',()=>{
  for(const guard of ['updateForeground({allowed:false,game:false})','win.blur();game.active=false']){
    const f=fixture();f.run(`settings.mouseInteraction=false;settings.padEnabled=true;game.game=true;show(false);
      var actions=0;pads.update=()=>{actions++;return true};padModes.update=()=>{actions++;return {toggle:true}};padNavigation.update=()=>{actions++;return {click:true}};
      ${guard};
      receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons:0xffff,lt:1,rt:1,lx:1}]);`);
    assert.equal(f.run('actions'),0);assert.equal(f.run('mouseBackPending'),null);assert.equal(f.state.returns,undefined);
  }
});
test('map, gameplay and recognition recovery reuse the same window with no reopening latch',()=>{
  const f=fixture();f.run('hide(false)');
  assert.equal(f.state.nativeVisible,true);assert.equal(f.state.opacity,0);
  f.run('receiveScene("map");receiveScene("map")');assert.equal(f.state.opacity,1);
  f.run('receiveScene("gameplay");receiveScene("gameplay")');assert.equal(f.state.opacity,0);
  f.run('receiveScene("map");receiveScene("map")');assert.equal(f.state.opacity,1);
  f.run('var now=Date.now();Date.now=()=>now;hide();for(let i=0;i<5;i++){receiveScene("unknown");now+=500;}receiveScene("map");receiveScene("map")');
  assert.equal(f.state.opacity,1,'confirmed map recognition restores opacity without waiting for a missed gameplay scene');
  f.run('hide();scenes=new SceneGuard();mouseDismissed=false;receiveScene("map");receiveScene("map")');assert.equal(f.state.opacity,1);
  assert.equal(f.state.shows,1);assert.equal(f.state.focuses,0);assert.equal(f.state.loads,0);assert.equal(f.state.quits,0);
});
test('radial map release opens once before visual recognition, then returns to scene authority',()=>{
  const f=fixture();f.run(`settings.padEnabled=true;game.game=true;var now=10000;Date.now=()=>now;
    var sample=(buttons,ry=0)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons,rx:0,ry}]);
    sample(0);sample(0x100,1);`);
  assert.equal([...f.timeouts.values()].some(t=>t.delay===280),false,'holding the wheel cannot steal game focus');
  f.run('sample(0)');const delayed=[...f.timeouts.values()].find(t=>t.delay===280);assert.ok(delayed);
  delayed.fn();assert.equal(f.state.opacity,1);assert.equal(f.run('scenes.current'),'unknown','input does not invent visual evidence');
  f.run(`receiveScene('gameplay');receiveScene('gameplay');`);assert.equal(f.state.opacity,1,'allow the map transition to finish');
  f.run(`now+=2600;receiveScene('gameplay');`);assert.equal(f.state.opacity,0);
  f.run(`receiveScene('map');receiveScene('map');`);assert.equal(f.state.opacity,1,'visual opening still works');
  f.run(`sample(0x100,1);sample(0)`);assert.equal(f.state.opacity,1,'never toggle an open overlay closed');
});

test('wrong direction, disabled settings and non-game contexts cannot queue map gestures',()=>{
  for(const guard of ['settings.autoMap=false','settings.padEnabled=false','capturing=true','menuOpen=true','game.active=false','foregroundAllowed=false','']){
    const f=fixture();f.run(`settings.padEnabled=true;game.game=true;${guard};
      var sample=(buttons,ry)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons,rx:0,ry}]);
      sample(0,0);sample(0x100,${guard?1:-1});sample(0,0);`);
    assert.equal([...f.timeouts.values()].some(t=>t.delay===280),false,guard||'up is not down');
    assert.equal(f.run('overlayShown'),false);
  }
});

test('gesture waiting is cancelled by hide, Alt-Tab or disabling pad opening',async()=>{
  for(const action of ['hide()','updateForeground({allowed:false,game:false})','padEnabled']){
    const f=fixture();f.run('settings.padEnabled=true;game.game=true;queueMapGesture()');
    assert.equal([...f.timeouts.values()].some(t=>t.delay===280),true);
    if(action==='padEnabled')await f.command(action,false);else f.run(action);
    assert.equal([...f.timeouts.values()].some(t=>t.delay===280),false,action);
    assert.equal(f.run('overlayShown'),false);
  }
});

test('map confirmation ends input grace and unknown or stalled captures cannot leave it stuck',()=>{
  for(const mode of ['confirmed','unknown','stalled']){
    const f=fixture();f.run('game.game=true;var now=10000;Date.now=()=>now;queueMapGesture()');
    [...f.timeouts.values()].find(t=>t.delay===280).fn();assert.equal(f.state.opacity,1);
    if(mode==='confirmed'){
      f.run(`receiveScene('map');receiveScene('map');receiveScene('gameplay');receiveScene('gameplay');`);
    }else{
      f.run('now+=2600');
      if(mode==='unknown')f.run(`for(let i=0;i<5;i++){receiveScene('unknown');now+=500;}`);
      else f.run('now+=2000;expireScene()');
    }
    assert.equal(f.state.opacity,0,mode);assert.equal(f.run('mapGestureUntil'),0);
  }
});

test('new captured UI alone opens and closes interactive pinned maps without controller input',()=>{
  const f=fixture();f.run(`var now=10000;Date.now=()=>now;settings.padEnabled=false;settings.mouseInteraction=true;pinned=true;
    receiveScene('map');receiveScene('map');`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.focused,false);
  f.run(`for(let i=0;i<5;i++){receiveScene('unknown');now+=500;}`);
  assert.equal(f.state.opacity,0);assert.equal(f.state.ignored,true);
  f.run(`receiveScene('map');receiveScene('map');`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.loads,0);assert.equal(f.state.shows,1);
});

test('repeated or stale UI observations cannot confirm visibility or extend its lifetime',()=>{
  const f=fixture();f.run(`Date.now=()=>10000;receiveScene('map',9900);receiveScene('map',9900);`);
  assert.equal(f.run('overlayShown'),false);assert.equal(f.run('scenes.count'),1);
  f.run(`receiveScene('map',10000);Date.now=()=>12000;receiveScene('map',10000);receiveScene('map',10100);`);
  assert.equal(f.run('lastSceneAt'),10000);
  f.run('expireScene()');assert.equal(f.state.opacity,1,'short capture stalls must not flash the overlay');
  f.run('Date.now=()=>14600;expireScene()');assert.equal(f.state.opacity,0);
  f.run(`receiveScene('map',14500);receiveScene('map',14600);`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.loads,0);
});

test('screen expiry runs even when a native window scan is pending and respects temporary pauses',()=>{
  const f=fixture();f.run(`receiveScene('map');receiveScene('map');lastSceneAt=Date.now()-5000;
    capturing=true;expireScene();`);assert.equal(f.state.opacity,1);
  f.run('capturing=false;menuOpen=true;expireScene()');assert.equal(f.state.opacity,1);
  f.run('menuOpen=false;gameScanPending=true;startGameDetection()');assert.equal(f.state.opacity,0);
  assert.equal(f.state.nativeVisible,true);assert.equal(f.state.loads,0);
});

test('Alt-Tab restores the previously open map, then fresh gameplay can dismiss it',()=>{
  const f=fixture();f.run(`receiveScene('map');receiveScene('map');pinned=true;
    updateForeground({allowed:false,game:false});receiveScene('map');receiveScene('map');`);
  assert.equal(f.run('overlayShown'),false);assert.equal(f.run('scenes.current'),'unknown');
  f.run('updateForeground({allowed:true,game:true})');assert.equal(f.state.opacity,1);
  f.run(`receiveScene('gameplay');receiveScene('gameplay');`);assert.equal(f.state.opacity,0);
  f.run(`receiveScene('map');`);assert.equal(f.state.opacity,0);
  f.run(`receiveScene('map');`);assert.equal(f.state.opacity,1);assert.equal(f.state.loads,0);
});

test('return to an already open map survives capture startup and transient missing HUD without focus stealing',()=>{
  const f=fixture();f.run(`var now=10000;Date.now=()=>now;receiveScene('map',10000);now+=125;receiveScene('map',now);
    updateForeground({allowed:false,game:false});now+=30000;updateForeground({allowed:true,game:true});`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.focuses,0);assert.equal(f.run('lastSceneAt'),40125);
  f.run('now+=1800;expireScene()');assert.equal(f.state.opacity,1);
  f.run(`for(let i=0;i<10;i++){now+=125;receiveScene('unknown',now);}`);assert.equal(f.state.opacity,1);
  f.run(`now+=125;receiveScene('map',now);now+=125;receiveScene('map',now);`);assert.equal(f.state.opacity,1);
  f.run(`for(let i=0;i<12;i++){now+=125;receiveScene('unknown',now);}now+=125;receiveScene('map',now);`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.loads,0);assert.equal(f.state.shows,1);
});

test('return from Alt-Tab with a dead capture expires, while a deliberately hidden map stays hidden',()=>{
  const f=fixture();f.run(`var now=10000;Date.now=()=>now;receiveScene('map');receiveScene('map');
    updateForeground({allowed:false,game:false});now+=10000;updateForeground({allowed:true,game:true});now+=4600;expireScene();`);
  assert.equal(f.state.opacity,0);
  f.run(`receiveScene('map');receiveScene('map');hide();updateForeground({allowed:false,game:false});now+=10000;
    updateForeground({allowed:true,game:true});receiveScene('map');receiveScene('map');`);
  assert.equal(f.state.opacity,0);assert.equal(f.run('mouseDismissed'),true);
});

test('late automatic hide cannot override a newly confirmed map',async()=>{
  const f=fixture();f.run(`settings.mouseInteraction=true;game.game=true;receiveScene('map');receiveScene('map');win.focus();
    receiveScene('gameplay');receiveScene('gameplay');receiveScene('map');receiveScene('map');`);
  await f.run('gameReturnTask');assert.equal(f.state.opacity,1);assert.equal(f.run('scenes.current'),'map');
});
test('Alt-Tab through the owned overlay window also restores the map without waiting for a game heartbeat',()=>{
  const f=fixture();f.run(`receiveScene('map');receiveScene('map');updateForeground({allowed:false,game:false});
    updateForeground({allowed:true,game:false});`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.focuses,0);assert.equal(f.run('resumeMapOnForeground'),false);
});

test('scene detection migration enables the new default once and preserves later manual preference',async()=>{
  const f=fixture();f.state.saved={autoMap:false};assert.equal(f.run('loadSettings().autoMap'),true);
  await f.command('autoMap',false);assert.equal(f.state.saved.visibilityVersion,1);
  assert.equal(f.run('loadSettings().autoMap'),false);
  await f.command('autoMap',true);assert.equal(f.run('loadSettings().autoMap'),true);
  await f.command('pin');assert.equal(f.run('pinned'),false);
});

test('tracking restart clears an old same-map dismissal before fresh screen observations',async()=>{
  const f=fixture();f.run(`loaded=true;game.game=true;receiveScene('map');receiveScene('map');hide();
    map.webContents.executeJavaScript=async()=>({type:'teyvat',target:260815});`);
  assert.equal(f.run('mouseDismissed'),true);await f.run('startTracking()');
  assert.equal(f.run('mouseDismissed'),false);
  f.state.trackers[0].emit('scene','map');f.state.trackers[0].emit('scene','map');
  assert.equal(f.state.opacity,1);
});

test('both toolbar dismiss buttons change presentation, not application lifetime',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  assert.equal((html.match(/data-action="hide"/g)||[]).length,2);
  assert.doesNotMatch(html,/data-action="quit"/);
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'),/win\.hide\(/);
});
test('taskbar membership never changes when opacity or input mode changes',()=>{
  const f=fixture();
  for(const action of ['show(true,true)','hide(false)','show(false)','togglePass()','togglePass()','hide()','toggleShortcut()']){
    f.run(action);assert.equal(f.state.skipTaskbar,true,action);
  }
  const source=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8');
  assert.doesNotMatch(source,/setSkipTaskbar\(false\)/);
  assert.match(source,/title: '원신 지도 오버레이'[^\n]+skipTaskbar:!settings.showTaskbar/);
});
test('taskbar menu setting persists without changing visibility or recreating the map',async()=>{
  const f=fixture();f.run('hide(false)');
  await f.command('menu');assert.equal(f.state.menu[0].checked,false);
  f.state.menu[0].click({checked:true});
  assert.equal(f.state.saved.showTaskbar,true);assert.equal(f.state.opacity,0);
  assert.equal(f.run('loadSettings().showTaskbar'),true);
  for(const action of ['show(true,true)','hide(false)','show(false)','togglePass()','hide()']){
    f.run(action);assert.equal(f.state.skipTaskbar,false,action);assert.equal(f.state.focusable,true,action);
  }
  await f.command('menu');assert.equal(f.state.menu[0].checked,true);
  await f.command('showTaskbar',false);
  assert.equal(f.state.skipTaskbar,true);assert.equal(f.state.focusable,false);
  assert.equal(f.run('loadSettings().showTaskbar'),false);
  assert.equal(f.state.loads,0);assert.equal(f.state.shows,1);
});

test('leaving the game map discards its old zoom and requires a fresh initial alignment',()=>{
  const f=fixture();
  f.run('receiveScene("map");receiveScene("map");viewport={at:Date.now(),matrix:[1,0,0,0,1,0]};viewportAligned=true;');
  f.run('receiveScene("gameplay");receiveScene("gameplay");');
  assert.equal(f.run('viewport'),null);assert.equal(f.run('viewportAligned'),false);
  f.run('receiveScene("map");receiveScene("map");');
  assert.equal(f.run('viewport'),null,'reopening cannot apply the previous screen scale');
  assert.equal(f.state.skipTaskbar,true);
});

test('the first fresh passive alignment is immediate, later motion remains animated',async()=>{
  const f=fixture();
  f.run(`show(true);loaded=true;scenes.current='map';settings.displayId=1;
    screen.getAllDisplays=()=>[{id:1,bounds:{x:0,y:0,width:1000,height:800}}];
    viewport={at:Date.now(),width:1000,height:800,matrix:[1,0,0,0,1,0]};
    var scripts=[];map.webContents.executeJavaScript=async s=>{scripts.push(s);return {ok:true};};
    lastViewportLog=Date.now();`);
  await f.run('refreshViewport()');
  assert.match(f.run('scripts.at(-1)'),/\},true,false\)$/);
  assert.equal(f.run('viewportAligned'),true);
  await f.run('refreshViewport()');
  assert.match(f.run('scripts.at(-1)'),/\},false,false\)$/);
});
test('second launch exits before readiness without touching global shortcuts',()=>{
  let beforeQuit,quits=0,unregisters=0;
  const electron={app:{getPath:()=>'/tmp',setPath(){},on(name,fn){if(name==='before-quit')beforeQuit=fn;},requestSingleInstanceLock:()=>false,isReady:()=>false,quit(){quits++;beforeQuit();}},
    ipcMain:{handle(){},on(){}},globalShortcut:{unregisterAll(){unregisters++;throw Error('not ready');}}};
  const context=vm.createContext({require:name=>name==='electron'?electron:name==='./position-tracker'?{PositionTracker:class{}}:name.startsWith('.')?require(path.join(__dirname,'..',name)):require(name),
    process:{argv:['test']},__dirname:path.join(__dirname,'..'),clearTimeout(){},clearInterval(){},console});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../main.js'),'utf8'),context);
  assert.equal(quits,1);assert.equal(unregisters,0);
});

test('normal exit waits for login storage once before closing web contents',async()=>{
  const f=fixture();let prevented=0;
  f.run('var flushCalls=0,resolveFlush,disposed=false;loginStorage={flush(){flushCalls++;return new Promise(resolve=>resolveFlush=resolve);},dispose(){disposed=true;}};');
  const event={preventDefault(){prevented++;}};
  f.beforeQuit(event);f.beforeQuit(event);
  assert.equal(prevented,2);assert.equal(f.run('flushCalls'),1);assert.equal(f.state.closed,undefined);assert.equal(f.state.quits,0);
  f.run('resolveFlush()');await new Promise(setImmediate);
  assert.equal(f.state.quits,1);f.beforeQuit(event);
  assert.equal(f.run('disposed'),true);assert.equal(f.state.closed,true);
});

test('manual mode Alt-Tab suspends pinned overlays and returns without stealing game focus or reloading',()=>{
  const f=fixture();f.run(`settings.autoMap=false;settings.mouseInteraction=true;settings.showTaskbar=true;pinned=true;show(false);
    var pauses=[];tracker={pause:v=>pauses.push(v)};viewport={at:Date.now()};viewportAligned=true;
    win.blur();updateForeground({allowed:false,game:false});`);
  const focuses=f.state.focuses;
  assert.equal(f.state.opacity,0);assert.equal(f.state.topmost,false);assert.equal(f.state.ignored,true);
  assert.equal(f.state.nativeVisible,true);assert.equal(f.state.skipTaskbar,false);
  assert.equal(f.run('overlayShown'),true,'remember requested visibility separately');
  assert.equal(f.run('isShown()'),false);assert.equal(f.run('viewport'),null);assert.equal(f.run('viewportAligned'),false);
  assert.equal(f.run('pauses.at(-1)'),true);
  f.run(`receiveScene('gameplay');receiveScene('gameplay');show(true,true);`);
  assert.equal(f.state.opacity,0);assert.equal(f.state.focuses,focuses,'background recognition cannot raise/focus the map');
  f.run('updateForeground({allowed:true,game:true})');
  assert.equal(f.state.opacity,1);assert.equal(f.state.topmost,true);assert.equal(f.state.ignored,false);
  assert.equal(f.run('pauses.at(-1)'),false);assert.equal(f.state.focuses,focuses);
  assert.equal(f.state.loads,0);assert.equal(f.state.shows,1);assert.equal(f.state.quits,0);
});

test('manual mode foreground restoration retains passive input and never reopens a dismissed overlay',()=>{
  const f=fixture();f.run(`settings.autoMap=false;show(true);updateForeground({allowed:false,game:false});updateForeground({allowed:true,game:true});`);
  assert.equal(f.state.opacity,1);assert.equal(f.state.ignored,true);assert.equal(f.state.focuses,0);
  f.run(`hide();updateForeground({allowed:false,game:false});updateForeground({allowed:true,game:true});`);
  assert.equal(f.state.opacity,0);assert.equal(f.state.ignored,true);assert.equal(f.state.topmost,false);
});

test('overlay login focus remains allowed and the tray can explicitly activate from another application',()=>{
  const f=fixture();f.run('show(false);updateForeground({allowed:true,game:false});');
  assert.equal(f.state.opacity,1);assert.equal(f.state.ignored,false);
  f.run('updateForeground({allowed:false,game:false});show(false);');
  assert.equal(f.state.opacity,1);assert.equal(f.state.focused,true);assert.equal(f.state.ignored,false);
});

test('manual map stays visible through missing tracker, unknown frames and gameplay until dismissed',async()=>{
  for(const trigger of ['now+=10000;expireScene()',`for(let i=0;i<4;i++)receiveScene('unknown')`,`receiveScene('gameplay');receiveScene('gameplay')`]){
    const f=fixture();f.run(`var now=10000;Date.now=()=>now;settings.mouseInteraction=true;game.game=true;show(false);${trigger}`);
    assert.equal(f.state.opacity,1,trigger);assert.equal(f.state.focused,true);
    assert.equal(f.state.returns,undefined,'automatic expiry must not focus the game during login');
    f.run('dismissOverlay()');await f.run('gameReturnTask');assert.equal(f.state.opacity,0);
    f.run(`receiveScene('map');receiveScene('map');now+=10000;expireScene()`);
    assert.equal(f.state.opacity,0,'the next automatic opening still expires');
  }
});

test('manual login protection never overrides switching to another application',()=>{
  const f=fixture();f.run('show(false);pageWindows.add({});updateForeground({allowed:false,game:false})');
  assert.equal(f.state.opacity,0);assert.equal(f.state.ignored,true);assert.equal(f.run('manuallyOpened'),false);
});

test('owned page window protects automatic overlay until the window closes',()=>{
  const f=fixture();f.run(`receiveScene('map');receiveScene('map');var child={};pageWindows.add(child);
    lastSceneAt=Date.now()-10000;expireScene();`);
  assert.equal(f.state.opacity,1);
  f.run('pageWindows.delete(child);expireScene()');assert.equal(f.state.opacity,0);
});

test('same-window OAuth survives scene expiry and Alt-Tab without overriding explicit dismissal',()=>{
  const f=fixture();f.run(`receiveScene('map');receiveScene('map');authNavigations.add(map.webContents);lastSceneAt=Date.now()-10000;expireScene();`);
  assert.equal(f.state.opacity,1,'same-window auth has no pageWindows entry but must remain usable');
  f.run('updateForeground({allowed:false,game:false})');assert.equal(f.state.opacity,0);
  f.run('updateForeground({allowed:true,game:true});lastSceneAt=Date.now()-10000;expireScene()');assert.equal(f.state.opacity,1);
  f.run('hide();updateForeground({allowed:false,game:false});updateForeground({allowed:true,game:true})');assert.equal(f.state.opacity,0);
});

test('authentication pages do not run map tracking or report a broken map adapter',async()=>{
  const f=fixture();f.run(`loaded=true;authNavigations.add(map.webContents);map.webContents.getURL=()=> 'https://accounts.kakao.com/login/';map.webContents.executeJavaScript=()=>{throw Error('must not inject into auth pages');};`);
  await f.run('startTracking()');assert.equal(f.run('tracker'),null);assert.equal(f.run('trackingStatus'),'로그인 진행 중');
});

test('redesigned map keeps scene-driven opening independent of the unavailable position adapter',async()=>{
  const f=fixture();f.run(`loaded=true;game.game=true;map.webContents.getURL=()=> 'https://gamedot.org/genshin/map/teyvat';`);
  await f.run('startTracking()');assert.equal(f.state.trackers[0].started,true);
  assert.equal(f.state.trackers[0].options.sceneOnly,true);
  assert.match(f.run('trackingStatus'),/로딩 대기/);
  const tracker=f.state.trackers[0];tracker.emit('scene','map');tracker.emit('scene','map');
  assert.equal(f.state.opacity,1);assert.equal(f.run('position'),null);
  tracker.emit('scene','gameplay');tracker.emit('scene','gameplay');assert.equal(f.state.opacity,0);
  f.run('settings.autoMap=false;settings.viewportSync=true;syncRuntime()');
  assert.equal(tracker.paused,true,'unsupported terrain options cannot keep scene-only capture running');
});

test('controller opening gesture from the new map page reaches the same delayed trigger',()=>{
  const f=fixture();f.run(`settings.padEnabled=true;game.game=true;
    map.webContents.getURL=()=> 'https://gamedot.org/genshin/map/teyvat';
    var sample=(buttons,ry=0)=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons,ry}]);
    sample(0);sample(0x100,1);sample(0);`);
  const opening=[...f.timeouts.values()].find(t=>t.delay===280);assert.ok(opening);
  opening.fn();assert.equal(f.state.opacity,1);assert.equal(f.run('manuallyOpened'),false);
});

test('new map input still rejects subframes and unrelated account documents',()=>{
  for(const setup of [`map.webContents.getURL=()=> 'https://gamedot.org/member/login'`,`frame={}`]){
    const f=fixture();f.run(`settings.padEnabled=true;game.game=true;var frame=map.webContents.mainFrame;
      map.webContents.getURL=()=> 'https://gamedot.org/genshin/map/teyvat';${setup};
      var sample=(buttons,ry=0)=>receivePads({sender:map.webContents,senderFrame:frame},[{index:0,buttons,ry}]);
      sample(0);sample(0x100,1);sample(0);`);
    assert.equal([...f.timeouts.values()].some(t=>t.delay===280),false,setup);
  }
});

test('opacity change on redesigned map invokes the appearance adapter and reports missing layers',async()=>{
  const f=fixture();f.run(`loaded=true;var calls=[];map.webContents.getURL=()=> 'https://gamedot.org/genshin/map/teyvat';map.webContents.executeJavaScript=async script=>{calls.push(script);return false;};`);
  await f.command('terrainOpacity',.25);
  assert.match(f.run('message'),/레이어/);assert.equal(f.state.saved.terrainOpacity,.25);assert.equal(f.run("calls.some(s=>s.includes('applyMapAppearance'))"),true);
});

test('other games release hotkeys, background rendering and cursor polling without changing the taskbar',async()=>{
  const f=fixture();f.run(`settings.showTaskbar=true;show(true);updateForeground({allowed:true,game:true});`);
  assert.equal(f.shortcuts.size,5);assert.equal(f.state.forwarded,true);assert.equal(f.state.mapVisible,true);
  const oldToggle=f.shortcuts.get('F8'),timerCount=f.timers.size;
  assert.ok(timerCount>0);
  f.run(`var cursorReads=0;screen.getCursorScreenPoint=()=>{cursorReads++;return {x:1,y:1}};
    updateForeground({allowed:false,game:false});`);
  await f.run('refreshCursor()');oldToggle();
  assert.equal(f.run('cursorReads'),0);assert.equal(f.shortcuts.size,0);assert.equal(f.timers.size,0);
  assert.equal(f.state.opacity,0);assert.equal(f.state.forwarded,false);assert.equal(f.state.mapVisible,false);
  assert.equal(f.state.throttled,true);assert.equal(f.state.skipTaskbar,false);assert.equal(f.state.nativeVisible,true);
  f.run(`for(let i=0;i<4;i++)updateForeground({allowed:false,game:false});`);
  assert.equal(f.timers.size,0);assert.equal(f.shortcuts.size,0);
  f.run('updateForeground({allowed:true,game:true})');
  assert.equal(f.shortcuts.size,5);assert.equal(f.state.mapVisible,true);assert.equal(f.state.throttled,false);
  assert.equal(f.timers.size,timerCount);assert.equal(f.state.forwarded,false);assert.equal(f.state.loads,0);
  f.run(`receiveScene('map');receiveScene('map');`);assert.equal(f.state.forwarded,true);
});

test('background window scans never enumerate other games or apply a scan completed after Alt-Tab',async()=>{
  const f=fixture();f.run(`var enumerations=0,resolveSources;
    desktopCapturer.getSources=()=>{enumerations++;return new Promise(resolve=>resolveSources=resolve);};
    updateForeground({allowed:false,game:false});startGameDetection();`);
  assert.equal(f.run('enumerations'),0);
  f.run(`updateForeground({allowed:true,game:true});startGameDetection();`);
  assert.equal(f.run('enumerations'),1);
  f.run(`updateForeground({allowed:false,game:false});resolveSources([]);`);await new Promise(setImmediate);
  assert.equal(f.run('game.game'),true,'a late enumeration cannot change the suspended runtime');
  assert.equal(f.state.opacity,0);assert.equal(f.shortcuts.size,0);
});

test('B return and foreground heartbeats never rewrite taskbar-visible window styles',async()=>{
  const f=fixture();f.run(`var styleWrites=[],topmostWrites=[];
    win.setFocusable=((original)=>value=>{styleWrites.push(['focusable',value]);original(value)})(win.setFocusable);
    win.setSkipTaskbar=((original)=>value=>{styleWrites.push(['taskbar',value]);original(value)})(win.setSkipTaskbar);
    win.setAlwaysOnTop=((original)=>value=>{topmostWrites.push(value);original(value)})(win.setAlwaysOnTop);
    settings.showTaskbar=true;settings.mouseInteraction=true;show(false);
    var sample=buttons=>receivePads({sender:map.webContents,senderFrame:map.webContents.mainFrame},[{index:0,buttons}]);
    sample(0);sample(0x2000);sample(0);`);
  await f.run('gameReturnTask');
  assert.equal(f.state.opacity,0);assert.equal(f.state.skipTaskbar,false);assert.equal(f.state.focusable,true);
  assert.equal(f.state.nativeVisible,true);assert.equal(f.state.loads,0);assert.equal(f.state.returns,1);
  assert.equal(f.run('styleWrites.length'),2,'only initial native style installation is allowed');
  const topmostCount=f.run('topmostWrites.length');
  f.run('for(let i=0;i<10;i++)updateForeground({allowed:true,game:true})');
  assert.equal(f.run('topmostWrites.length'),topmostCount,'heartbeat must not repeatedly reorder native windows');
  f.run(`show(false);togglePass();togglePass();hide();updateForeground({allowed:false,game:false});updateForeground({allowed:true,game:true});setTaskbarVisible(true);`);
  assert.equal(f.run('styleWrites.length'),2,'hide/open/Alt-Tab do not remove and re-add the shell button');
  await f.command('showTaskbar',false);
  assert.equal(f.state.skipTaskbar,true);assert.equal(f.run('styleWrites.length'),4,'an explicit settings change can update native styles');
});
