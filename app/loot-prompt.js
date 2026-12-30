'use strict';
const path=require('node:path');
class LootPrompt {
  async start(onCommand){
    const {BrowserWindow,ipcMain}=require('electron');
    this.window=new BrowserWindow({title:'획득 완료 확인',show:false,width:380,height:250,frame:false,resizable:false,skipTaskbar:true,transparent:true,backgroundColor:'#00000000',webPreferences:{preload:path.join(__dirname,'loot-preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
    this.window.setContentProtection(true);this.window.setOpacity(0);this.window.setIgnoreMouseEvents(true);
    this.window.webContents.setWindowOpenHandler(()=>({action:'deny'}));this.window.webContents.on('will-navigate',e=>e.preventDefault());
    this.receive=(e,value)=>{if(e.sender===this.window.webContents&&e.senderFrame===this.window.webContents.mainFrame&&['confirm','dismiss','map'].includes(value?.action))onCommand(value);};
    this.window.on('close',event=>{event.preventDefault();if(this.data)onCommand({action:'dismiss',token:this.data.token});});
    ipcMain.on('loot-command',this.receive);
    await this.window.loadFile(path.join(__dirname,'loot-prompt.html'));
    this.window.showInactive();
    this.timer=setInterval(()=>{if(this.data&&Date.now()>this.data.expiresAt&&!this.data.pending){if(this.window.isFocused())this.update({expired:true,message:'확인 시간이 지났어요. 지도에서 확인해 주세요.'});else this.clear();}},500);
  }
  show(data,display){
    this.data=data;
    const b=display.workArea||display.bounds;
    this.window.setBounds({x:Math.round(b.x+(b.width-380)/2),y:b.y+Math.round(b.height*.22),width:380,height:250});
    this.window.setIgnoreMouseEvents(false);this.window.setAlwaysOnTop(true,'screen-saver');this.window.setOpacity(1);this.update({});
  }
  update(value){if(!this.data)return;Object.assign(this.data,value);this.window.webContents.send('loot-state',this.data);}
  focus(){if(this.data)this.window.focus();}
  isFocused(){return Boolean(this.window&&!this.window.isDestroyed()&&this.window.isFocused());}
  clear(){this.data=null;if(this.window&&!this.window.isDestroyed()){this.window.setOpacity(0);this.window.setIgnoreMouseEvents(true);this.window.setAlwaysOnTop(false);}}
  stop(){clearInterval(this.timer);if(this.receive)require('electron').ipcMain.removeListener('loot-command',this.receive);if(this.window&&!this.window.isDestroyed())this.window.destroy();}
}
module.exports={LootPrompt};
