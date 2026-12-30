'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {createNavigationPolicy,secureNavigation}=require('../page-navigation');
const start=p=>`https://gamedot.org/api/auth/${p}/authorize?returnUrl=%2Fgenshin%2Fmap%2Fteyvat`;
const routes={google:['https://accounts.google.com/o/oauth2/v2/auth','https://accounts.google.com/v3/signin/identifier'],naver:['https://nid.naver.com/oauth2.0/authorize','https://nid.naver.com/nidlogin.login'],kakao:['https://kauth.kakao.com/oauth/authorize','https://accounts.kakao.com/login/','https://kauth.kakao.com/oauth/authorize']};
function fixture(){
  const contents=new EventEmitter();contents.setWindowOpenHandler=f=>contents.open=f;
  const active=new Set(),events=[],pageWindows=new Set(),blocked=[];
  const policy=secureNavigation(contents,{parent:{id:'overlay'},pageWindows,onAuthChange:(c,value)=>value?active.add(c):active.delete(c),onEvent:e=>events.push(e),onBlocked:()=>blocked.push(true)});
  const navigate=(event,url)=>{let prevented=false;contents.emit(event,{preventDefault(){prevented=true;}},url);return !prevented;};
  return {contents,policy,active,events,pageWindows,blocked,navigate};
}
test('all three authorization chains allow provider navigation and callback, then revoke provider access',()=>{
  for(const [provider,urls] of Object.entries(routes)){
    const f=fixture();assert.equal(f.navigate('will-navigate',urls[0]),false);
    assert.equal(f.navigate('will-navigate',start(provider)),true);assert.equal(f.active.size,1);
    for(const url of urls){assert.equal(f.navigate('will-redirect',url),true);assert.equal(f.navigate('will-navigate',url),true);}
    const callback=`https://gamedot.org/api/auth/${provider}/callback?code=PRIVATE&state=PRIVATE`;
    assert.equal(f.navigate('will-redirect',callback),true);f.contents.emit('did-navigate',{},callback);assert.equal(f.active.size,1);
    f.contents.emit('did-navigate',{},'https://gamedot.org/auth/merge');assert.equal(f.active.size,1);
    f.contents.emit('did-navigate',{},'https://gamedot.org/genshin/map/teyvat');assert.equal(f.active.size,0);
    assert.equal(f.navigate('will-navigate',urls[0]),false);
    assert.ok(!JSON.stringify(f.events).includes('PRIVATE'),'logs never include authorization parameters');
  }
});
test('redirects reject unrelated hosts, provider switching, misleading domains and unsafe URLs',()=>{
  const p=createNavigationPolicy();p.accept(start('kakao'));
  for(const url of ['https://example.com','https://accounts.kakao.com.evil.test/login','https://evil.kakao.com','https://accounts.google.com/','http://accounts.kakao.com/','https://user:pass@accounts.kakao.com/','https://accounts.kakao.com:444/','javascript:alert(1)','file:///C:/x','about:blank'])assert.equal(p.accept(url),false,url);
  p.commit('https://example.com');assert.equal(p.provider,'kakao','blocked navigation does not destroy an active login');
});
test('native popup creation keeps the opener, shared session and auth scope without manually loading a replacement',()=>{
  const f=fixture();f.navigate('will-navigate',start('kakao'));
  const response=f.contents.open({url:'about:blank',postBody:{data:[{bytes:Buffer.from('body')}]}});
  assert.equal(response.action,'allow');assert.equal(response.overrideBrowserWindowOptions.webPreferences.partition,'persist:gamedot');
  assert.equal(response.overrideBrowserWindowOptions.webPreferences.preload,'');assert.equal(response.overrideBrowserWindowOptions.webPreferences.sandbox,true);
  assert.equal(response.overrideBrowserWindowOptions.webPreferences.nodeIntegration,false);
  const child=new EventEmitter();child.webContents=new EventEmitter();child.webContents.setWindowOpenHandler=fn=>child.open=fn;
  child.loadURL=()=>assert.fail('Chromium must own popup navigation and POST submission');
  f.contents.emit('did-create-window',child,{url:'about:blank'});assert.equal(f.pageWindows.size,1);assert.equal(f.active.size,2);
  let blocked=false;child.webContents.emit('will-navigate',{preventDefault(){blocked=true;}},'https://accounts.kakao.com/login/');assert.equal(blocked,false);
  child.webContents.emit('destroyed');child.emit('closed');assert.equal(f.active.size,1);assert.equal(f.pageWindows.size,0);
  assert.equal(f.contents.open({url:'https://evil.test/'}).action,'deny');
  assert.equal(fixture().contents.open({url:'about:blank'}).action,'deny');
});
test('programmatic site authorize loads establish scope, but arbitrary provider loads do not',()=>{
  const f=fixture();f.contents.emit('did-start-navigation',{},start('naver'),false,true);
  assert.equal(f.navigate('will-redirect',routes.naver[0]),true);
  const g=fixture();g.contents.emit('did-start-navigation',{},routes.google[0],false,true);assert.equal(g.policy.provider,null);
});
