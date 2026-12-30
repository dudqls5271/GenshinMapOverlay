const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('overlay', {
  command: (action, value) => ipcRenderer.invoke('command', action, value),
  onState: callback => ipcRenderer.on('state', (_event, state) => callback(state)),
  onPointer: callback => ipcRenderer.on('pointer', (_event, point) => callback(point)),
  pads: values => ipcRenderer.send('pads', values)
});
