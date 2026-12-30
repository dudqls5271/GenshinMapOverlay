'use strict';
const { EventEmitter } = require('node:events');
const { Worker } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const { desktopCapturer } = require('electron');
const { PositionGuard } = require('./position-guard');
const { ViewportGuard } = require('./map-viewport');
const { ScreenStream } = require('./screen-stream');
const { detectMapUi } = require('./map-ui');
const mapUiTemplates = require('./map-ui-templates');
class PositionTracker extends EventEmitter {
  constructor(options) {
    super(); this.options=options; this.guard=new PositionGuard(); this.viewportGuard=new ViewportGuard(); this.paused=false; this.epoch=0; this.ready=false; this.busy=false; this.closed=false; this.last=null; this.samples=[];
    this.frameId=0;this.captureBusy=false;this.flowReady=false;this.flowBusy=false;this.fastAt=0;this.lastScan=0;this.nextCapture=0;this.lastTelemetry=0;
    this.recoveryScan=false;
    this.lastSceneCaptureAt=0;
    this.failures={worker:0,flow:0};this.retryAt={worker:0,flow:0};this.deadline={worker:0,flow:0};
    this.streamFailures=0;this.streamRetryAt=0;this.seedFailures=0;this.seedRetryAt=0;this.pendingSeed=null;
    this.mapMisses=0;this.regionRetryAt=0;this.regionFailures=0;this.recovering=false;
  }
  record(name,value){
    try{fs.writeFileSync(path.join(this.options.dataDir,name),JSON.stringify(value));}
    catch(error){this.diagnosticError=String(error.code||error.message).slice(0,100);}
  }
  start() {
    if(this.closed||this.timer||this.worker||this.flow)return;
    if(!this.options.sceneOnly){this.startWorker();this.startFlow();}
    if(!this.paused)this.timer=setInterval(()=>this.capture(),16);
  }
  backoff(count){return Math.min(60000,1000*2**Math.min(6,count-1));}
  failWorker(kind,error){
    const worker=this[kind];this[kind]=null;worker?.terminate();
    this.deadline[kind]=0;this.retryAt[kind]=Date.now()+this.backoff(++this.failures[kind]);
    if(kind==='worker'){this.ready=false;this.busy=false;this.recovering=false;if(this.last)this.emit('stale',this.last);}
    else{this.flowReady=false;this.flowBusy=false;this.fastAt=0;}
    this.emit('status','추적 재연결 대기: '+String(error.message||error).slice(0,80));
  }
  send(kind,message,transfer){
    if(!this[kind])return false;
    try{this[kind].postMessage(message,transfer);return true;}
    catch(error){this.failWorker(kind,error);return false;}
  }
  maintainWorkers(){
    if(this.options.sceneOnly)return;
    const now=Date.now();
    for(const kind of ['worker','flow']){
      if(this[kind]&&this.deadline[kind]&&now>=this.deadline[kind])this.failWorker(kind,'응답 시간 초과');
      if(!this[kind]&&now>=this.retryAt[kind]){if(kind==='worker')this.startWorker();else this.startFlow();}
    }
    if(this.pendingSeed&&this.ready&&!this.busy&&now>=this.seedRetryAt)this.seed(this.pendingSeed);
  }
  startWorker(){
    let worker;
    try{worker=new Worker(path.join(__dirname,'vision-worker.js'),{workerData:{cache:path.join(this.options.dataDir,'map-tiles'),version:this.options.version,seed:this.options.seed,mapCode:this.options.mapCode,mapSize:this.options.mapSize,tileBaseUrl:this.options.tileBaseUrl,tileVersion:this.options.tileVersion,regionSeeds:this.options.regionSeeds}});}
    catch(error){this.failWorker('worker',error);return;}
    this.worker=worker;this.ready=false;this.busy=false;this.deadline.worker=Date.now()+180000;
    worker.on('message',message=>{
      if(this.closed||this.worker!==worker)return;
      if(message.type==='ready'){
        this.ready=true;this.busy=false;this.deadline.worker=0;this.recovering=false;
        if(message.operation==='recover'){this.regionFailures=0;this.regionRetryAt=Date.now()+(message.retryAfter||2000);}
        else{this.seedFailures=0;this.seedRetryAt=0;this.pendingSeed=null;this.mapMisses=0;}
        this.emit('status','현재 위치 찾는 중');
      }
      else if(message.type==='status'){this.ready=false;this.emit('status',message.text);}
      else if(message.type==='error'){
        if(message.operation==='recover'&&message.recoverable){
          this.ready=true;this.busy=false;this.deadline.worker=0;this.recovering=false;
          this.regionRetryAt=Date.now()+(message.cancelled?0:this.backoff(++this.regionFailures));
          if(!message.cancelled)this.emit('status','다른 지역 검색 대기: '+message.text);
        }else if(message.operation==='seed'&&message.recoverable){
          this.ready=true;this.busy=false;this.deadline.worker=0;this.pendingSeed=this.options.seed;
          this.seedRetryAt=Date.now()+this.backoff(++this.seedFailures);this.emit('status',message.text);
        }else this.failWorker('worker',message.text);
      }
      else if(message.type==='position') {
        this.busy=false;this.deadline.worker=0;this.failures.worker=0;
        if(this.paused||message.epoch!==this.epoch||message.kind!==this.currentKind)return;
        this.lastMatch={at:Date.now(),kind:message.kind,ok:message.ok,reason:message.reason,inliers:message.inliers,matches:message.matches,processingMs:message.processingMs,frameAge:Date.now()-message.capturedAt,referenceResolution:message.referenceResolution||50,recovery:Boolean(message.recovery),hasPlayer:message.hasPlayer};
        this.record(message.kind==='mini'?'minimap-match-status.json':'match-status.json',this.lastMatch);
        this.mapMisses=message.kind==='map'&&this.mapUi&&!message.ok?this.mapMisses+1:0;
        const viewport=this.viewportGuard.accept(message.ok?message.viewport:null,message.capturedAt,message.evidence);
        if(message.viewport)this.record('viewport-tracking.json',{at:Date.now(),capturedAt:message.capturedAt,accepted:Boolean(viewport),viewport:message.viewport,inliers:message.inliers});
        if(viewport){
          if(this.flowReady&&!this.streamUnavailable)this.send('flow',{type:'anchor',id:message.id,epoch:message.epoch,capturedAt:message.capturedAt,viewport});
          else this.emit('viewport',viewport);
        }
        if(message.ok) {
          if(message.hasPlayer===false){
            this.emit('status',viewport?'지도 영역 동기화 중':'지도 영역 확인 중');
            if(this.last&&Date.now()-this.last.at>3000)this.emit('stale',this.last);
            if(message.edge&&(viewport||message.referenceResolution===25&&!message.recovery))this.seed({x:message.x,y:message.y});
            return;
          }
          const position=this.guard.accept(message,message.capturedAt);
          if(position){
            this.emit('minimap',message.minimap?{...message.minimap,at:message.capturedAt}:null);
            this.last=position;this.emit('position',position);this.emit('status','위치 추적 중');
            this.samples.push({x:Math.round(position.x),y:Math.round(position.y),inliers:message.inliers,at:position.at});
            this.samples=this.samples.slice(-30);
            this.record('position-status.json',{state:'tracking',position,samples:this.samples});
            if(message.edge)this.seed(position);
          } else {this.emit('minimap',null);this.emit('status','위치 확인 중');}
        } else {
          this.emit('minimap',null);
          this.emit('status',message.reason||'위치 확인 중');
          if(this.last&&Date.now()-this.last.at>3000)this.emit('stale',this.last);
        }
      }
    });
    worker.on('error',error=>{if(!this.closed&&this.worker===worker)this.failWorker('worker',error);});
    worker.on('exit',code=>{if(!this.closed&&this.worker===worker)this.failWorker('worker','작업 종료 '+code);});
  }
  startFlow(){
    let flow;
    try{flow=new Worker(path.join(__dirname,'flow-worker.js'));}catch(error){this.failWorker('flow',error);return;}
    this.flow=flow;this.flowReady=false;this.flowBusy=false;this.deadline.flow=Date.now()+30000;
    flow.on('message',message=>{
      if(this.closed||this.flow!==flow)return;
      if(message.type==='ready'){this.flowReady=true;this.deadline.flow=0;return;}
      if(message.type==='error'){this.failWorker('flow',message.text);return;}
      if(message.type==='flow'){this.flowBusy=false;this.deadline.flow=0;this.failures.flow=0;if(!message.tracked)this.fastAt=0;}
      if(this.paused||message.epoch!==this.epoch||this.currentKind!=='map')return;
      if(message.recovered)this.recoveryScan=true;
      if(message.viewport){this.fastAt=Date.now();this.emit('viewport',message.viewport);}
      if(message.type==='flow'&&Date.now()-this.lastTelemetry>=1000){
        this.lastTelemetry=Date.now();
        this.record('flow-status.json',{at:Date.now(),id:message.id,tracked:message.tracked,recovered:message.recovered,locked:Boolean(message.viewport),processingMs:message.processingMs,frameAgeMs:Date.now()-message.capturedAt,anchorAgeMs:message.viewport?message.capturedAt-message.viewport.anchorAt:null,inliers:message.inliers});
      }
    });
    flow.on('error',error=>{if(!this.closed&&this.flow===flow)this.failWorker('flow',error);});
    flow.on('exit',code=>{if(!this.closed&&this.flow===flow)this.failWorker('flow','작업 종료 '+code);});
  }
  async capture() {
    if(this.closed||this.paused||this.captureBusy)return;
    if(!this.options.enabled()){
      this.pause(true);
      return;
    }
    this.maintainWorkers();
    if(this.ready&&!this.busy&&this.currentKind==='map'&&this.mapUi&&this.mapMisses>=2&&Date.now()>=this.regionRetryAt){
      this.recovering=true;this.ready=false;this.busy=true;this.mapMisses=0;
      this.deadline.worker=Date.now()+180000;
      this.emit('status','다른 지역에서 위치 다시 찾는 중');
      this.send('worker',{type:'recover'});
    }
    if(Date.now()<this.nextCapture)return;
    const scanDue=this.ready&&!this.busy&&Date.now()-this.lastScan>=(this.recoveryScan?300:Date.now()-this.fastAt<500?2500:300);
    if(this.flowBusy&&!scanDue&&Date.now()-this.lastSceneCaptureAt<125)return;
    if(this.streamUnavailable&&Date.now()<this.streamRetryAt){
      this.nextCapture=Date.now()+850;this.captureBusy=true;try{await this.captureLegacy();}finally{this.captureBusy=false;}return;
    }
    this.captureBusy=true;
    const epoch=this.epoch,started=Date.now();
    try{
      if(!this.stream){
        const stream=new ScreenStream(this.options.displayId());this.stream=stream;
        await stream.start();
        if(this.closed||this.paused||epoch!==this.epoch||this.stream!==stream)return;
      }
      const frame=await this.stream.next({detail:!this.options.sceneOnly&&(scanDue||!this.flowReady)});
      if(this.closed||this.paused||epoch!==this.epoch)return;
      this.lastSceneCaptureAt=Date.now();
      if(this.streamUnavailable){this.send('flow',{type:'reset'});this.viewportGuard=new ViewportGuard();this.fastAt=0;}
      this.streamUnavailable=false;this.streamRetryAt=0;this.streamFailures=0;
      const bytes=new Uint8Array(frame.data),id=++this.frameId;
      const value={type:'frame',id,epoch,kind:frame.kind,mapUi:Boolean(frame.mapUi),crop:frame.crop,width:frame.width,height:frame.height,pixelWidth:frame.pixelWidth,pixelHeight:frame.pixelHeight,capturedAt:frame.capturedAt};
      if(this.currentKind!==frame.kind){this.emit('minimap',null);this.send('flow',{type:'reset'});this.fastAt=0;this.recoveryScan=false;this.viewportGuard=new ViewportGuard();}
      this.currentKind=frame.kind;
      this.mapUi=Boolean(frame.mapUi);
      if(!this.mapUi){this.mapMisses=0;if(this.recovering)this.send('worker',{type:'cancel-recovery'});}
      this.emit('scene',this.mapUi?'map':frame.kind==='mini'?'gameplay':'unknown',frame.mapUiAt??frame.capturedAt);
      const fast=frame.kind==='map'&&this.flowReady&&!this.flowBusy;
      if(scanDue&&this.ready&&!this.busy){
        this.busy=true;this.lastScan=Date.now();this.recoveryScan=false;
        this.deadline.worker=Date.now()+10000;this.send('worker',{...value,data:bytes.buffer});
      }
      if(fast){this.flowBusy=true;this.deadline.flow=Date.now()+2500;this.send('flow',{...value,data:bytes.buffer},[bytes.buffer]);}
      // Cheap scene checks stay responsive; expensive terrain scans remain bounded above.
      this.nextCapture=started+(fast?25:125);
    }catch(error){
      if(!this.closed&&!this.paused&&epoch===this.epoch){
        this.stream?.stop();this.stream=null;this.streamUnavailable=true;
        this.streamRetryAt=Date.now()+this.backoff(++this.streamFailures);
        this.emit('scene','unknown',Date.now());
        this.emit('status','연속 화면 연결 실패, 기본 추적으로 전환: '+error.message.slice(0,80));
      }
    }finally{this.captureBusy=false;}
  }
  async captureLegacy() {
    const epoch=this.epoch,worker=this.worker;
    try {
      const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:2560,height:1440},fetchWindowIcons:false});
      if(this.closed||this.worker!==worker)return;
      if(this.paused||epoch!==this.epoch)return;
      const source=sources.find(s=>s.display_id===String(this.options.displayId()));
      if(!source||source.thumbnail.isEmpty())throw Error('선택한 화면을 읽지 못했어요.');
      const {width,height}=source.thumbnail.getSize();
      const full=source.thumbnail.resize({width:1280}),fullSize=full.getSize(),fullBitmap=full.toBitmap();
      this.mapUi=detectMapUi({data:fullBitmap,...fullSize},mapUiTemplates);
      const radius=Math.round(height*.08055),cx=Math.round(width*.108),cy=Math.round(height*.125);
      const rect={x:cx-radius,y:cy-radius,width:radius*2,height:radius*2};
      if(rect.x<0||rect.y<0||rect.width<100)throw Error('화면 크기가 추적 범위를 벗어났어요.');
      let captured=source.thumbnail.crop(rect),kind='mini';
      let bitmap=captured.toBitmap(),cyan=0;
      for(let y=radius-16;y<radius+16;y++)for(let x=radius-16;x<radius+16;x++){
        const p=(y*rect.width+x)*4;
        if(bitmap[p]>140&&bitmap[p+1]>145&&bitmap[p+2]<115&&bitmap[p+1]-bitmap[p+2]>70)cyan++;
      }
      if(this.mapUi||cyan<24){captured=full;bitmap=fullBitmap;kind='map';}
      this.currentKind=kind;
      if(!this.mapUi){this.mapMisses=0;if(this.recovering)this.send('worker',{type:'cancel-recovery'});}
      this.emit('scene',this.mapUi?'map':kind==='mini'?'gameplay':'unknown',Date.now());
      if(!this.ready||this.busy)return;
      this.busy=true;
      const bytes=new Uint8Array(bitmap.byteLength);bytes.set(bitmap);
      const captureSize=captured.getSize();
      this.deadline.worker=Date.now()+10000;
      this.send('worker',{type:'frame',epoch,kind,mapUi:this.mapUi,crop:kind==='mini'?{x:rect.x/width,y:rect.y/height,width:rect.width/width,height:rect.height/height}:null,width:captureSize.width,height:captureSize.height,data:bytes.buffer,capturedAt:Date.now()},[bytes.buffer]);
    } catch(error) {
      if(this.closed||this.paused||epoch!==this.epoch)return;
      this.emit('scene','unknown',Date.now());this.emit('status',error.message);
    }
  }
  seed(position) {
    if(this.closed||!this.ready||this.busy||Date.now()<this.seedRetryAt)return false;
    this.options.seed={x:position.x,y:position.y};this.ready=false;this.guard=new PositionGuard();
    this.mapMisses=0;
    this.deadline.worker=Date.now()+180000;
    return this.send('worker',{type:'seed',seed:this.options.seed});
  }
  pause(value){
    value=Boolean(value);
    if(this.closed||this.paused===value)return;
    this.paused=value;this.epoch++;this.fastAt=0;this.nextCapture=0;this.lastScan=0;this.recoveryScan=false;this.mapMisses=0;
    if(value&&this.recovering)this.send('worker',{type:'cancel-recovery'});
    this.viewportGuard=new ViewportGuard();this.send('flow',{type:'reset'});
    clearInterval(this.timer);this.timer=null;
    if(value){this.stream?.stop();this.stream=null;}
    else{this.streamRetryAt=0;this.timer=setInterval(()=>this.capture(),16);}
  }
  stop(){this.closed=true;clearInterval(this.timer);this.stream?.stop();if(this.worker)this.worker.terminate();if(this.flow)this.flow.terminate();}
}
module.exports={PositionTracker};
