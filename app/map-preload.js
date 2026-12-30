const {ipcRenderer}=require('electron');
// After initial user activation, keep reading while the game has focus so a
// deliberate controller chord can return to map controls. Expose no site API.
if(process.isMainFrame){
  const masks=[0x1000,0x2000,0x4000,0x8000,0x100,0x200,0,0,0x20,0x10,0x40,0x80,1,2,4,8];
  let timer;
  const poll=()=>{
    const values=Array.from(navigator.getGamepads()).filter(Boolean).map(p=>({index:p.index,buttons:p.buttons.reduce((m,b,i)=>m|(b.pressed?(masks[i]||0):0),0),lx:p.axes[0]||0,ly:p.axes[1]||0,rx:p.axes[2]||0,ry:p.axes[3]||0,lt:p.buttons[6]?.value||0,rt:p.buttons[7]?.value||0}));
    ipcRenderer.send('map-pads',values);
  };
  ipcRenderer.on('activity',(_event,active)=>{
    clearInterval(timer);timer=null;
    if(active===true)timer=setInterval(poll,33);
  });
}
