'use strict';
const path=require('node:path');
const {projectMinimap}=require('./minimap-pins');
class MinimapOverlay {
  constructor({now=Date.now}={}){this.now=now;this.epoch=0;this.visible=false;this.closed=false;this.expiresAt=0;this.bounds=null;}
  async start(){
    const {BrowserWindow}=require('electron');
    this.window=new BrowserWindow({show:false,width:200,height:200,frame:false,transparent:true,backgroundColor:'#00000000',skipTaskbar:true,focusable:false,resizable:false,hasShadow:false,webPreferences:{preload:path.join(__dirname,'minimap-preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
    this.window.setContentProtection(true);
    this.window.setIgnoreMouseEvents(true,{forward:false});
    this.window.setOpacity(0);
    this.window.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    this.window.webContents.on('will-navigate',e=>e.preventDefault());
    await this.window.loadFile(path.join(__dirname,'minimap.html'));
    this.window.showInactive();
    this.timer=setInterval(()=>this.expire(),100);
  }
  expire(){if(this.visible&&this.now()>=this.expiresAt)this.clear();}
  miss(){
    // A missed sample cancels older reads, but cannot renew the last fix.
    this.epoch++;this.expire();
  }
  clear(){
    this.epoch++;this.expiresAt=0;
    if(!this.window||this.window.isDestroyed())return;
    if(this.visible){this.window.setOpacity(0);this.window.setAlwaysOnTop(false);this.visible=false;}
    this.window.webContents.send('minimap-frame',{pins:[],at:0});
  }
  async update(frame,readPins,display){
    const epoch=++this.epoch;
    const crop=frame?.crop;
    if(!crop||![crop.x,crop.y,crop.width,crop.height].every(Number.isFinite)||crop.x<0||crop.y<0||crop.width<=0||crop.height<=0||crop.x+crop.width>1||crop.y+crop.height>1){this.clear();return;}
    try{
      const source=await readPins(),pins=projectMinimap(frame,source,this.now());
      if(this.closed||epoch!==this.epoch)return;
      if(this.now()-frame.at>1200){this.miss();return {shown:this.visible,reason:'stale',sourceCount:source.length};}
      if(!pins.length){this.clear();return {shown:false,reason:'no-nearby-pins',sourceCount:source.length};}
      const b=display.bounds;
      const bounds={x:Math.round(b.x+crop.x*b.width),y:Math.round(b.y+crop.y*b.height),width:Math.round(crop.width*b.width),height:Math.round(crop.height*b.height)};
      if(!this.bounds||Object.keys(bounds).some(key=>bounds[key]!==this.bounds[key])){this.window.setBounds(bounds);this.bounds=bounds;}
      this.at=frame.at;
      this.expiresAt=frame.at+2500;
      this.window.webContents.send('minimap-frame',{pins,at:frame.at,expiresAt:this.expiresAt});
      if(!this.visible){this.window.setAlwaysOnTop(true,'screen-saver');this.window.setOpacity(1);this.visible=true;}
      return {shown:true,count:pins.length,sourceCount:source.length};
    }catch(error){if(epoch===this.epoch){this.miss();return {shown:this.visible,reason:String(error.message).slice(0,120)};}}
  }
  stop(){this.closed=true;this.epoch++;clearInterval(this.timer);if(this.window&&!this.window.isDestroyed())this.window.destroy();}
}
module.exports={MinimapOverlay};
