const test=require('node:test'),assert=require('node:assert/strict');
const {isMapInputPage}=require('../map-page');
test('both known generations of the game map accept query strings and hashes',()=>{
  for(const url of ['https://genshin.gamedot.org/?mid=genshinmaps#','https://genshin.gamedot.org/?foo=1&mid=genshinmaps','https://gamedot.org/genshin/map/teyvat','https://gamedot.org/genshin/map/teyvat/?tab=1#map','https://gamedot.org/genshin/map/frost-moon/wiki/5901?list=60ae07ada770a'])assert.equal(isMapInputPage(url),true,url);
});
test('account pages, external documents and spoofed map URLs cannot supply controller input',()=>{
  for(const url of ['https://gamedot.org/member/login','https://gamedot.org/genshin/map/','https://genshin.gamedot.org/?mid=genshinmaps-other','https://gamedot.org.evil.example/genshin/map/teyvat','http://gamedot.org/genshin/map/teyvat','https://gamedot.org:8443/genshin/map/teyvat','https://user@gamedot.org/genshin/map/teyvat','not a url'])assert.equal(isMapInputPage(url),false,url);
});
