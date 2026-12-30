'use strict';
function createSessionPersistence(session,{onError=()=>{},schedule=setTimeout,cancel=clearTimeout}={}){
  let timer=null,queue=Promise.resolve(),disposed=false;
  function flush(){
    if(timer!==null){cancel(timer);timer=null;}
    queue=queue.catch(()=>{}).then(async()=>{
      session.flushStorageData();
      await session.cookies.flushStore();
    });
    return queue;
  }
  function changed(_event,cookie){
    const domain=String(cookie?.domain||'').replace(/^\./,'').toLowerCase();
    if(disposed||(domain!=='gamedot.org'&&!domain.endsWith('.gamedot.org')))return;
    if(timer!==null)cancel(timer);
    // Preserve the site's own expiry and logout behavior. Never export cookie values.
    timer=schedule(()=>{timer=null;flush().catch(onError);},250);
  }
  session.cookies.on('changed',changed);
  return {flush,dispose(){disposed=true;if(timer!==null)cancel(timer);timer=null;session.cookies.removeListener('changed',changed);}};
}
module.exports={createSessionPersistence};
