'use strict';
const {BrowserWindow,desktopCapturer,ipcMain}=require('electron');
const path=require('node:path');
class ScreenStream {
  constructor(displayId){this.displayId=displayId;this.pending=null;this.closed=false;}
  async start(){
    const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0},fetchWindowIcons:false});
    const source=sources.find(s=>s.display_id===String(this.displayId));
    if(!source||this.closed)throw Error('선택한 화면을 읽지 못했어요.');
    this.window=new BrowserWindow({show:false,skipTaskbar:true,width:32,height:32,webPreferences:{preload:path.join(__dirname,'screen-stream-preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,partition:'overlay-screen-capture'}});
    const contents=this.window.webContents;
    contents.setWindowOpenHandler(()=>({action:'deny'}));
    contents.on('will-navigate',event=>event.preventDefault());
    const trusted=request=>request?.requestingUrl===contents.getURL();
    contents.session.setPermissionCheckHandler((wc,permission,_origin,details)=>wc===contents&&['media','display-capture'].includes(permission)&&trusted(details));
    contents.session.setPermissionRequestHandler((wc,permission,callback)=>callback(wc===contents&&['media','display-capture'].includes(permission)));
    this.receive=(event,value)=>{
      if(event.sender!==contents||event.senderFrame!==contents.mainFrame)return;
      if(this.pending){const {resolve,reject,timer}=this.pending;this.pending=null;clearTimeout(timer);value.error?reject(Error(value.error)):resolve(value);}
    };
    ipcMain.on('screen-stream-result',this.receive);
    await this.window.loadFile(path.join(__dirname,'screen-stream.html'));
    return this.request('screen-stream-start',{id:source.id});
  }
  request(channel,value){
    if(this.closed||!this.window||this.pending)return Promise.reject(Error('화면 스트림 준비 중'));
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending=null;reject(Error('화면 스트림 응답 대기'));},5000);
      this.pending={resolve,reject,timer};this.window.webContents.send(channel,value);
    });
  }
  async next(options={detail:true}){
    const frame=await this.request('screen-stream-frame',options),now=Date.now();
    if(!Number.isFinite(frame.mediaTime))throw Error('화면 영상 시간 확인 실패');
    if(this.mediaTime!==frame.mediaTime){this.mediaTime=frame.mediaTime;this.frameAt=now;}
    else if(now-this.frameAt>1500)throw Error('화면 영상 정지 감지');
    return frame;
  }
  stop(){
    this.closed=true;
    if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(Error('화면 스트림 종료'));this.pending=null;}
    if(this.receive)ipcMain.removeListener('screen-stream-result',this.receive);
    if(this.window&&!this.window.isDestroyed())this.window.destroy();
  }
}
module.exports={ScreenStream};
