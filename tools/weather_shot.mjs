/* 天气阶段 9.1：真实浏览器 HUD 天气状态 + 选图页概率展示（三分辨率） */
import fs from "fs";
import http from "http";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const PORT = 9474;
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_URL = "file:///" + path.join(PROJ, "DeadExtraction.html").replace(/\\/g, "/");
const OUT = path.join(PROJ, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(os.tmpdir(), "marvis-edge", "weather-" + process.pid + "-" + Date.now());
const child = spawn(findBrowser(), ["--headless=new", "--remote-debugging-port=" + PORT, "--user-data-dir=" + PROFILE,
  "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--disable-sync",
  "--no-service-autorun", "--disable-background-networking",
  "--window-size=1380,860", "--allow-file-access-from-files", "about:blank"],
  { detached: true, stdio: "ignore" });
child.unref();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const getJSON = p => new Promise((res, rej) => {
  http.get({ host: "127.0.0.1", port: PORT, path: p }, r => {
    let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
  }).on("error", rej);
});
let tabs = null;
for (let i = 0; i < 40; i++) {
  try { tabs = await getJSON("/json/list"); if (tabs.length) break; } catch (e) { }
  await sleep(300);
}
const page = tabs.find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pend = new Map(); let mid = 0; const exceptions = [];
ws.addEventListener("message", e => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params?.exceptionDetails?.text || 'exception');
});
await new Promise(r => ws.addEventListener("open", r));
const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
async function shoot(name) {
  const s = await send("Page.captureScreenshot", { format: "png" });
  if (s.result?.data) fs.writeFileSync(path.join(OUT, name), Buffer.from(s.result.data, "base64"));
}
await send("Page.enable"); await send("Runtime.enable");

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? " :: " + extra : "")); }
}

const GEO = `(function(){
  var g=function(id){return document.getElementById(id)};
  var w=g('hudWeather'), o=g('hudObjective'), tm=g('hudTime'), st=g('hudStats'), lg=g('hudLog'), bt=g('hudBottom');
  function R(e){var r=e.getBoundingClientRect();return {l:Math.round(r.left),t:Math.round(r.top),r:Math.round(r.right),b:Math.round(r.bottom)}}
  var wr=R(w);
  function O(a,b){return !(a.b<=b.t+1 || a.t>=b.b-1 || a.r<=b.l || a.l>=b.r)}
  return JSON.stringify({
    text:w.textContent, cls:w.className, rect:wr,
    obj:o.textContent, time:tm.textContent,
    within: wr.l>=0 && wr.t>=0 && wr.r<=window.innerWidth+1 && wr.b<=window.innerHeight+1,
    overlapStats:O(wr,R(st)), overlapLog:O(wr,R(lg)), overlapBottom:O(wr,R(bt)),
    vw:window.innerWidth, vh:window.innerHeight,
    mapHasProb: document.getElementById('screen').innerHTML.indexOf('天气概率：')>=0
  });
})()`;

for (const [w, h, tag] of [[1380, 860, "1380"], [820, 620, "820"], [390, 844, "390"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await send("Page.navigate", { url: GAME_URL });
  await sleep(1800);
  await evalJS(`(function(){GAME.newGame();GAME.startRaid('military');GAME.raid.weather='storm';return 1})()`);
  await sleep(300);
  const g = JSON.parse(await evalJS(GEO));
  console.log(tag + 'x geo', JSON.stringify(g));
  ok(tag + ' HUD 天气文字渲染', g.text.indexOf('雷雨') >= 0, g.text);
  ok(tag + ' HUD 天气类名正确', g.cls === 'storm', g.cls);
  ok(tag + ' 天气节点在视口内', g.within === true, JSON.stringify(g.rect));
  ok(tag + ' 天气不遮挡状态栏', g.overlapStats === false, JSON.stringify(g.rect));
  ok(tag + ' 天气不遮挡日志区', g.overlapLog === false, JSON.stringify(g.rect));
  ok(tag + ' 天气不遮挡武器区', g.overlapBottom === false, JSON.stringify(g.rect));
  await shoot('weather_stage1_' + tag + '.png');
}
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
await evalJS("(function(){GAME.showScreen('map');return 1})()");
await sleep(200);
const mp = JSON.parse(await evalJS(GEO));
ok('选图页天气概率可见', mp.mapHasProb === true);
await shoot('weather_stage1_map.png');

/* ---- 阶段 9.2：真实画布像素差异 + 绘制性能 ---- */
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: GAME_URL });
await sleep(1800);
await evalJS("(function(){GAME.newGame();GAME.startRaid('suburb');return 1})()");
await sleep(200);
for (const [wid, file] of [['rain', 'weather_stage2_rain.png'], ['fog', 'weather_stage2_fog.png'], ['storm', 'weather_stage2_storm_normal.png']]) {
  await evalJS(`(function(){var r=GAME.raid;r.weather='${wid}';r.time=4.5;GAME.render();return 1})()`);
  await shoot(file);
}
const V = await evalJS(`(function(){
  function sample(){
    var cv=document.getElementById('cv'), g=cv.getContext('2d');
    var d=g.getImageData(0,0,cv.width,cv.height).data, step=Math.max(16,Math.floor(d.length/4/4000))*4;
    var n=0,sum=0;
    for(var i=0;i<d.length;i+=step){sum+=(d[i]+d[i+1]+d[i+2])/3;n++}
    return Math.round(sum/n*100)/100;
  }
  var r=GAME.raid,out={};
  ['clear','rain','fog','storm'].forEach(function(id){r.weather=id;r.time=4.5;GAME.render();out[id]=sample()});
  var ft=0;
  for(var i=0;i<800;i++){if(GAME.weatherFlashAt(i*0.05,true)>0.2){ft=i*0.05;break}}
  r.weather='storm';r.time=ft;GAME.render();out.stormFlash=sample();out.flashAt=ft;
  var g=document.getElementById('cv').getContext('2d'), t0=performance.now();
  for(var k=0;k<60;k++) GAME.drawWeather(g,r,window.innerWidth,window.innerHeight);
  out.ms=Math.round((performance.now()-t0)/60*1000)/1000;
  out.state=GAME.weatherVisualState();
  return JSON.stringify(out);
})()`);
const v = JSON.parse(V);
console.log('weather pixel', JSON.stringify(v));
ok('雨幕改变画面像素', v.rain > v.clear, v.clear + ' -> ' + v.rain);
ok('浓雾明显提亮画面', v.fog > v.clear + 1, v.clear + ' -> ' + v.fog);
ok('闪电瞬时提亮画面', v.stormFlash > v.storm + 2, v.storm + ' -> ' + v.stormFlash);
ok('雷雨状态绘制 160 条雨丝', v.state.drops === 160, JSON.stringify(v.state));
ok('160 雨丝绘制 <2ms/帧', v.ms < 2, v.ms + 'ms');
await shoot('weather_stage2_storm.png');

/* 室内屏蔽：进入建筑后即使雷雨也不下雨 */
const ind = JSON.parse(await evalJS(`(function(){
  var r=GAME.raid,b=r.map.buildings.find(function(x){return x&&x.w>2&&x.h>2});
  b.visited=true;r.p.x=(b.x+1.5)*GAME.TILE;r.p.y=(b.y+1.5)*GAME.TILE;
  r.weather='storm';r.time=4.5;GAME.render();
  return JSON.stringify(GAME.weatherVisualState());
})()`));
console.log('indoor', JSON.stringify(ind));
ok('室内状态屏蔽雨/闪', ind.indoor === true && ind.drops === 0 && ind.lightning === false && ind.flash === 0);
await shoot('weather_stage2_indoor.png');

/* ---- 阶段 9.3：真实浏览器天气音层启停与无异常 ---- */
const exBefore = exceptions.length;
const audio = JSON.parse(await evalJS(`(function(){
  var u=GAME.sfxUnlock();
  GAME.sfxSetWeather('storm',false);
  GAME.newGame();GAME.startRaid('city');GAME.raid.weather='rain';GAME.step(0.05);
  var a=GAME.sfxWeatherState();
  GAME.sfxSetWeather('fog',true);
  var b=GAME.sfxWeatherState();
  GAME.sfxStopWeather();
  var c=GAME.sfxWeatherState();
  return JSON.stringify({unlocked:u,rain:a,fogIndoor:b,stopped:c});
})()`));
console.log('weather audio', JSON.stringify(audio));
ok('浏览器音频解锁成功', audio.unlocked === true);
ok('局内雨声层激活', audio.rain.id === 'rain' && audio.rain.active === true, JSON.stringify(audio.rain));
ok('室内雾声衰减且无雷', audio.fogIndoor.id === 'fog' && audio.fogIndoor.indoor === true && audio.fogIndoor.volume < 0.04, JSON.stringify(audio.fogIndoor));
ok('离开后天气层可停止', audio.stopped.active === false && audio.stopped.id === null);
ok('音频切换无脚本异常', exceptions.length === exBefore, exceptions.slice(exBefore).join(' | '));

/* ---- 阶段 10：晴天薄云，像素对照 + 零遮挡 + 三分辨率截图 ---- */
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: GAME_URL });
await sleep(1800);
await evalJS("(function(){GAME.newGame();GAME.startRaid('suburb');GAME.raid.weather='clear';GAME.raid.time=3;return 1})()");
await sleep(200);
const CL = JSON.parse(await evalJS(`(function(){
  var r=GAME.raid, cv=document.getElementById('cv'), g=cv.getContext('2d');
  var W=window.innerWidth, H=window.innerHeight, dpr=cv.width/W;
  function snap(){GAME.render();return g.getImageData(0,0,cv.width,cv.height)}
  function diff(a,b,x0,y0,x1,y1){
    var da=a.data,db=b.data,s=0,n=0;
    for(var y=Math.floor(y0*dpr);y<Math.floor(y1*dpr);y+=2)
      for(var x=Math.floor(x0*dpr);x<Math.floor(x1*dpr);x+=2){
        var i=(y*a.width+x)*4;
        s+=Math.abs(da[i]-db[i])+Math.abs(da[i+1]-db[i+1])+Math.abs(da[i+2]-db[i+2]);n+=3;
      }
    return Math.round(s/n*100)/100;
  }
  var saved=Object.assign({},GAME.WEATHER.fog), f=GAME.WEATHER.fog;
  f.rain=0;f.fog=0;f.lightning=false;f.sight=1;f.noise=1;
  r.weather='fog';r.time=3;var noCloud=snap();
  r.weather='clear';var withCloud=snap();
  Object.assign(GAME.WEATHER.fog,saved);
  var out={dpr:dpr};
  out.cloudBand=diff(noCloud,withCloud,W*0.40,H*0.41,W*0.52,H*0.48);
  out.playerCore=diff(noCloud,withCloud,W/2-12,H/2-12,W/2+12,H/2+12);
  var t0=performance.now();
  for(var k=0;k<60;k++) GAME.drawClouds(g,r,0,0,W,H);
  out.ms=Math.round((performance.now()-t0)/60*1000)/1000;
  out.sunny=GAME.drawClouds(g,r,0,0,W,H);
  r.weather='rain';out.rainy=GAME.drawClouds(g,r,0,0,W,H);
  r.weather='clear';GAME.render();
  return JSON.stringify(out);
})()`));
console.log('cloud', JSON.stringify(CL));
ok('云层改变天空区域像素', CL.cloudBand > 3, 'cloudBand=' + CL.cloudBand);
ok('玩家中心像素不被云覆盖', CL.playerCore < 1.2, 'playerCore=' + CL.playerCore);
ok('云层绘制 <1ms/帧', CL.ms < 1, CL.ms + 'ms');
ok('晴天绘制云层且雨天不绘制', CL.sunny === true && CL.rainy === false);
await shoot('weather_stage4_clouds_1380.png');
for (const [w, h, tag] of [[820, 620, '820'], [390, 844, '390']]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await sleep(250);
  await evalJS("(function(){var r=GAME.raid;r.weather='clear';r.time=3;GAME.render();return 1})()");
  await shoot('weather_stage4_clouds_' + tag + '.png');
}
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });

console.log('TOTAL PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
