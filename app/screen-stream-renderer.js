'use strict';
const video=document.querySelector('video'),canvas=document.createElement('canvas');
const context=canvas.getContext('2d',{willReadFrequently:true});
const miniCanvas=document.createElement('canvas'),miniContext=miniCanvas.getContext('2d',{willReadFrequently:true});
const uiCanvas=document.createElement('canvas'),uiContext=uiCanvas.getContext('2d',{willReadFrequently:true});
let stream,lastMapUi=false,lastUiAt=0;
window.captureStream.onStart(async({id})=>{
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{mandatory:{chromeMediaSource:'desktop',chromeMediaSourceId:id,maxWidth:2560,maxHeight:1440,maxFrameRate:60}}});
    video.srcObject=stream;await video.play();
    window.captureStream.result({ready:true,width:video.videoWidth,height:video.videoHeight});
  }catch(error){window.captureStream.result({error:error.message});}
});
window.captureStream.onFrame(({detail=true}={})=>{
  try{
    if(!video.videoWidth||video.readyState<2)throw Error('화면 스트림 준비 중');
    const capturedAt=Date.now(),w=video.videoWidth,h=video.videoHeight;
    if(capturedAt-lastUiAt>=125){
      const uiHeight=Math.round(h/w*1280);
      if(uiCanvas.width!==1280||uiCanvas.height!==uiHeight){uiCanvas.width=1280;uiCanvas.height=uiHeight;}
      uiContext.drawImage(video,0,0,uiCanvas.width,uiCanvas.height);
      const ui=uiContext.getImageData(0,0,uiCanvas.width,uiCanvas.height);
      lastMapUi=detectMapUi(ui,mapUiTemplates);
      lastUiAt=capturedAt;
    }
    const r=Math.round(h*.08055),cx=Math.round(w*.108),cy=Math.round(h*.125);
    if(miniCanvas.width!==r*2||miniCanvas.height!==r*2){miniCanvas.width=r*2;miniCanvas.height=r*2;}
    miniContext.drawImage(video,cx-r,cy-r,r*2,r*2,0,0,r*2,r*2);
    let pixels=miniContext.getImageData(0,0,r*2,r*2),cyan=0,kind='mini';
    for(let y=r-16;y<r+16;y++)for(let x=r-16;x<r+16;x++){
      const i=(y*r*2+x)*4,p=pixels.data;
      if(p[i+2]>140&&p[i+1]>145&&p[i]<115&&p[i+1]-p[i]>70)cyan++;
    }
    if(lastMapUi||cyan<24){
      kind='map';const size=detail?1280:640,height=Math.round(h/w*size);
      if(canvas.width!==size||canvas.height!==height){canvas.width=size;canvas.height=height;}
      context.drawImage(video,0,0,canvas.width,canvas.height);
      pixels=context.getImageData(0,0,canvas.width,canvas.height);
    }
    const data=pixels.data;
    for(let i=0;i<data.length;i+=4){const red=data[i];data[i]=data[i+2];data[i+2]=red;}
    window.captureStream.result({kind,crop:kind==='mini'?{x:(cx-r)/w,y:(cy-r)/h,width:r*2/w,height:r*2/h}:null,mapUi:lastMapUi,mapUiAt:lastUiAt,mediaTime:video.currentTime,width:kind==='map'?1280:pixels.width,height:kind==='map'?Math.round(h/w*1280):pixels.height,pixelWidth:pixels.width,pixelHeight:pixels.height,data,capturedAt});
  }catch(error){window.captureStream.result({error:error.message});}
});
window.addEventListener('unload',()=>stream?.getTracks().forEach(track=>track.stop()));
