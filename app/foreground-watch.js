'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
const {createInterface}=require('node:readline');

function parseForeground(line,ownerPid){
  try{
    const value=JSON.parse(line);
    if(!Number.isInteger(value.pid)||value.pid<0||typeof value.game!=='boolean')return null;
    return {allowed:value.pid===ownerPid||value.game,game:value.game};
  }catch{return null;}
}

function watchForeground({onChange,onError=()=>{},ownerPid=process.pid,launch=spawn,now=Date.now,schedule=setTimeout,cancel=clearTimeout}){
  let child,reader,watchdog,retry,stopped=false,generation=0;
  function cleanup(){
    cancel(watchdog);watchdog=null;reader?.close();reader=null;
    const old=child;child=null;old?.kill();
  }
  function start(){
    if(stopped)return;
    const token=++generation;
    const fail=()=>{
      if(stopped||token!==generation)return;
      generation++;cleanup();onChange({allowed:false,game:false});onError();
      retry=schedule(start,5000);
    };
    let last=now();
    try{
      child=launch(path.join(__dirname,'ForegroundWatch.exe'),[String(ownerPid)],{windowsHide:true,stdio:['ignore','pipe','ignore']});
      child.once('error',fail);child.once('exit',fail);
      reader=createInterface({input:child.stdout});
      reader.on('line',line=>{
        if(stopped||token!==generation)return;
        const value=parseForeground(line,ownerPid);
        if(value){last=now();onChange(value);}
      });
      function check(){
        if(stopped||token!==generation)return;
        if(now()-last>4000){fail();return;}
        watchdog=schedule(check,1000);
      }
      watchdog=schedule(check,1000);
    }catch{fail();}
  }
  onChange({allowed:false,game:false});start();
  return {stop(){stopped=true;generation++;cancel(retry);cleanup();}};
}
module.exports={watchForeground,parseForeground};
