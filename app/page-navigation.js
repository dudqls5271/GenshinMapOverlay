'use strict';
const providers={google:new Set(['accounts.google.com']),naver:new Set(['nid.naver.com']),kakao:new Set(['kauth.kakao.com','accounts.kakao.com'])};
function parse(url){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?u:null;}catch{return null;}}
function isGameDot(url){const u=parse(url);return Boolean(u&&(u.hostname==='gamedot.org'||u.hostname.endsWith('.gamedot.org')));}
function authStart(url){if(!isGameDot(url))return null;return parse(url).pathname.match(/^\/api\/auth\/(google|naver|kakao)\/authorize\/?$/)?.[1]||null;}
function createNavigationPolicy(provider=null){
  return {
    get provider(){return provider;},
    accept(url){
      if(isGameDot(url)){provider=authStart(url)||provider;return true;}
      const u=parse(url);return Boolean(u&&provider&&providers[provider]?.has(u.hostname));
    },
    commit(url){if(isGameDot(url)&&!/^\/(?:api\/auth|auth)(?:\/|$)/.test(parse(url).pathname))provider=null;},
    fork(){return createNavigationPolicy(provider);}
  };
}
function secureNavigation(contents,{parent,pageWindows,onAuthChange=()=>{},onEvent=()=>{},onBlocked=()=>{}},policy=createNavigationPolicy()){
  let active=null;
  const report=(kind,url)=>{const u=parse(url);onEvent({kind,provider:policy.provider,host:u?.hostname||'',path:u?.pathname||''});};
  const sync=()=>{const value=Boolean(policy.provider);if(value!==active){active=value;onAuthChange(contents,value);}};
  const allow=url=>{const result=policy.accept(url);sync();return result;};
  const navigate=(event,url)=>{
    if(!allow(url)){event.preventDefault();report('blocked',url);onBlocked();}
    else report('allowed',url);
  };
  contents.on('will-navigate',navigate);
  contents.on('will-redirect',navigate);
  contents.on('did-start-navigation',(_event,url,inPlace,mainFrame)=>{
    // loadURL does not emit will-navigate. Only the site's own authorize
    // endpoint can establish a new authentication chain.
    if(mainFrame&&!inPlace&&authStart(url)){allow(url);report('auth-start',url);}
  });
  contents.on('did-navigate',(_event,url)=>{policy.commit(url);sync();report('committed',url);});
  contents.once('destroyed',()=>onAuthChange(contents,false));
  contents.setWindowOpenHandler(({url})=>{
    const childPolicy=policy.fork();
    // OAuth popups may start blank and navigate after window.open returns.
    if(!(url==='about:blank'&&policy.provider)&&!childPolicy.accept(url)){report('popup-blocked',url);onBlocked();return {action:'deny'};}
    return {action:'allow',overrideBrowserWindowOptions:{width:1020,height:820,parent,autoHideMenuBar:true,webPreferences:{partition:'persist:gamedot',preload:'',nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}}};
  });
  contents.on('did-create-window',(child,details)=>{
    const childPolicy=policy.fork();childPolicy.accept(details.url);
    pageWindows.add(child);child.once('closed',()=>pageWindows.delete(child));
    secureNavigation(child.webContents,{parent,pageWindows,onAuthChange,onEvent,onBlocked},childPolicy);
    // Chromium creates and navigates the child, preserving opener, POST body
    // and the shared session. Do not cancel then recreate it with loadURL.
  });
  sync();return policy;
}
module.exports={isGameDot,authStart,createNavigationPolicy,secureNavigation};
