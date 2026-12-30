'use strict';
const {parentPort}=require('node:worker_threads');
const {MapFlow}=require('./map-flow');
let flow;
parentPort.on('message',message=>{
  if(!flow)return;
  try{
    if(message.type==='reset'){flow.reset();return;}
    if(message.type==='anchor'){
      if(flow.alignment.anchor(message))parentPort.postMessage({type:'flow-anchor',viewport:flow.alignment.viewport(),epoch:message.epoch});
      return;
    }
    if(message.type!=='frame')return;
    const started=performance.now(),result=flow.process(message);
    parentPort.postMessage({type:'flow',...result,id:message.id,epoch:message.epoch,capturedAt:message.capturedAt,processingMs:performance.now()-started});
  }catch(error){parentPort.postMessage({type:'error',text:String(error.message||error).slice(0,200)});}
});
require('@techstark/opencv-js').then(cv=>{flow=new MapFlow(cv);parentPort.postMessage({type:'ready'});}).catch(error=>parentPort.postMessage({type:'error',text:String(error.message||error)}));
