const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {detectMapUi}=require('../map-ui'),templates=require('../map-ui-templates');
function frame(scale=1,count=2){
  const width=1280*scale,height=720*scale,data=new Uint8Array(width*height*4);
  for(const t of templates.slice(0,count))for(let y=0;y<t.height;y++)for(let x=0;x<t.width;x++){
    if(t.rows[y][x]!=='1')continue;
    for(let yy=0;yy<scale;yy++)for(let xx=0;xx<scale;xx++){
      const p=(((t.y+y)*scale+yy)*width+(t.x+x)*scale+xx)*4;
      data[p]=data[p+1]=data[p+2]=240;data[p+3]=255;
    }
  }
  return {data,width,height};
}
test('map UI requires both distant controls independently of terrain and resolution',()=>{
  assert.equal(detectMapUi(frame(),templates),true);
  assert.equal(detectMapUi(frame(2),templates),true);
  assert.equal(detectMapUi(frame(1,1),templates),false);
  assert.equal(detectMapUi(frame(1,0),templates),false);
  const bright=frame();bright.data.fill(240);
  assert.equal(detectMapUi(bright,templates),false);
});
test('stalled video is rejected instead of assigning fresh capture times to old frames',async()=>{
  let now=10000,mediaTime=2;
  const context=vm.createContext({module:{exports:{}},Date:{now:()=>now},require:n=>n==='electron'?{}:require(n)});
  vm.runInContext(fs.readFileSync(require.resolve('../screen-stream'),'utf8'),context);
  const s=new context.module.exports.ScreenStream(1);
  s.request=async()=>({mediaTime});
  await s.next();now+=1000;await s.next();now+=600;
  await assert.rejects(s.next(),/화면 영상 정지/);
  mediaTime=3;await s.next();now+=1000;mediaTime=4;await s.next();
});

// Retain only thresholded control masks from the two regression frames.
function hudSample(masks){
  const sample=frame(1,0);
  for(const {x,y,rows} of masks)rows.forEach((row,dy)=>{
    for(let dx=0;dx<row.length;dx++)if(row[dx]==='1'){
      const offset=((y+dy)*sample.width+x+dx)*4;
      sample.data.fill(255,offset,offset+4);
    }
  });
  return sample;
}
test('real Korean controller select footer is recognized despite its horizontal shift',()=>{
  const sample=hudSample(require('./fixtures/map-hud-select.json'));
  assert.equal(detectMapUi(sample,templates),true);
  const footer=templates[1];
  for(let y=footer.y-5;y<footer.y+footer.height+5;y++){
    sample.data.fill(0,y*sample.width*4,(y+1)*sample.width*4);
  }
  assert.equal(detectMapUi(sample,templates),false,'the header alone cannot open the map');
});

test('footer shifts within the bounded search region do not require lowering match confidence',()=>{
  for(const shift of [-12,-4,4,12]){
    const sample=frame(1,1),footer=templates[1];
    for(let y=0;y<footer.height;y++)for(let x=0;x<footer.width;x++){
      if(footer.rows[y][x]!=='1')continue;
      const p=((footer.y+y)*sample.width+footer.x+x+shift)*4;
      sample.data[p]=sample.data[p+1]=sample.data[p+2]=240;
    }
    assert.equal(detectMapUi(sample,templates),true,`footer offset ${shift}`);
    const top=templates[0];
    for(let y=top.y;y<top.y+top.height;y++)sample.data.fill(0,y*sample.width*4,(y+1)*sample.width*4);
    assert.equal(detectMapUi(sample,templates),false,'footer without header is not a map');
  }
});

test('current antialiased controller HUD is recognized, but either control alone is rejected',()=>{
  const masks=require('./fixtures/map-hud-antialias.json');
  assert.equal(detectMapUi(hudSample(masks),templates),true);
  for(const removed of templates){
    const sample=hudSample(masks);
    for(let y=removed.y-10;y<removed.y+removed.height+10;y++)sample.data.fill(0,y*sample.width*4,(y+1)*sample.width*4);
    assert.equal(detectMapUi(sample,templates),false);
  }
});

test('edge tolerance cannot substitute solid controls, random white pixels, or missing text',()=>{
  for(const mode of ['solid','noise','missing-text']){
    const sample=frame();
    for(const t of templates)for(let y=0;y<t.height;y++)for(let x=0;x<t.width;x++){
      const p=((t.y+y)*sample.width+t.x+x)*4;
      if(mode==='solid')sample.data.fill(240,p,p+3);
      if(mode==='noise')sample.data.fill(((x*92837111^y*689287499)>>>0)%5===0?240:0,p,p+3);
      if(mode==='missing-text'&&x>30)sample.data.fill(0,p,p+3);
    }
    assert.equal(detectMapUi(sample,templates),false,mode);
  }
});
