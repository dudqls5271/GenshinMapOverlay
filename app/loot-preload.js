'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('loot',{onState:callback=>ipcRenderer.on('loot-state',(_event,state)=>callback(state)),command:value=>ipcRenderer.send('loot-command',value)});
