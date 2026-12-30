'use strict';
async function captureOverlay({win,tracker,capture,save,wait}){
  tracker?.pause(true);
  try{
    win.setContentProtection(false);
    await wait(350);
    if(win.isDestroyed()||!win.isVisible())throw Error('지도를 연 상태에서 다시 캡처해 주세요.');
    const image=await capture();
    if(!image||image.isEmpty())throw Error('화면 캡처에 실패했어요.');
    return await save(image);
  }finally{
    if(!win.isDestroyed())win.setContentProtection(true);
    // Discard capture frames until the compositor applies exclusion again.
    await wait(350);
    tracker?.pause(false);
  }
}
async function copyCapture(image,{clipboard,ClipboardItem}){
  await clipboard.write([new ClipboardItem({'image/png':new Blob([image.toPNG()],{type:'image/png'})})]);
}
module.exports={captureOverlay,copyCapture};
