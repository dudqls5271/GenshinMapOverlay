'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('minimap',{onFrame:callback=>ipcRenderer.on('minimap-frame',(_event,value)=>callback(value))});
