'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
function focusGame({ownerPid=process.pid,fullscreenOnly=false,launch=spawn,schedule=setTimeout,cancel=clearTimeout}={}){
  return new Promise(resolve=>{
    let child,timer,finished=false,output='';
    const finish=value=>{if(finished)return;finished=true;cancel(timer);resolve(value);};
    try{
      const args=[String(ownerPid)];
      if(fullscreenOnly)args.push('--fullscreen-only');
      child=launch(path.join(__dirname,'GameWindowFocus.exe'),args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
      child.stdout.on('data',chunk=>{output+=String(chunk);if(output.length>1024){finish({ok:false});child.kill();}});
      child.once('error',()=>finish({ok:false}));
      child.once('close',code=>{
        try{const value=JSON.parse(output);finish({ok:code===0&&value.ok===true,reason:typeof value.reason==='string'?value.reason.slice(0,80):undefined,...(Number.isInteger(value.parked)&&value.parked>=0?{parked:value.parked}:{})});}catch{finish({ok:false});}
      });
      timer=schedule(()=>{finish({ok:false});child.kill();},1500);
    }catch{finish({ok:false});}
  });
}
module.exports={focusGame};
