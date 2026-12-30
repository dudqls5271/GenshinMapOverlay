const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('captureStream',{
  onStart:callback=>ipcRenderer.on('screen-stream-start',(_event,value)=>callback(value)),
  onFrame:callback=>ipcRenderer.on('screen-stream-frame',(_event,value)=>callback(value)),
  result:value=>ipcRenderer.send('screen-stream-result',value)
});
