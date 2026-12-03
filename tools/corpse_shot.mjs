/* 尸体系统真实浏览器验证：可搜/装饰/已搜三态视觉、HUD 提示、搜尸结算面板 */
import fs from "fs";
import http from "http";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const PORT = 9465;
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_URL = "file:///" + path.join(PROJ, "DeadExtraction.html").replace(/\\/g, "/");
const OUT = path.join(PROJ, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(os.tmpdir(), "marvis-edge", "corpse_shot-" + process.pid + "-" + Date.now());
const EDGE = findBrowser();
const child = spawn(EDGE, ["--headless=new", "--remote-debugging-port=" + PORT, "--user-data-dir=" + PROFILE,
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
const pend = new Map(); let mid = 0;
ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
await new Promise(r => ws.addEventListener("open", r));
const send = (method, params = {}) => new Promise(res => { const i = ++mid; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const evalJS = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
  return r.result?.result?.value;
};
async function shoot(name) {
  const shot = await send("Page.captureScreenshot", { format: "png" });
  if (shot.result?.data) { fs.writeFileSync(path.join(OUT, name), Buffer.from(shot.result.data, "base64")); console.log("saved " + name); }
}
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: GAME_URL });
await sleep(2500);

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log("PASS " + name); }
  else { fail++; console.log("FAIL " + name + (extra ? " :: " + extra : "")); }
}

/* 构造四类尸体：可搜普通 / 可搜精英 / 无掉落装饰 / 已搜刮 */
const setup = await evalJS(`(function(){
  GAME.newGame(); GAME.showScreen('hub'); GAME.startRaid('suburb');
  var r=GAME.raid, p=r.p, T=GAME.TILE;
  p.x = 50*T+16; p.y = 50*T+16;
  GAME.cam.x=p.x; GAME.cam.y=p.y;
  r.map.containers.length=0;
  r.corpses.length=0;
  r.corpses.push(
    {x:p.x-150,y:p.y+50,type:'corpse',ztype:'walker',nm:'行尸遗体',hint:'食物 / 弹药 / 布料',loot:[{id:'food',qty:2}],canLoot:true,searched:false,prog:0},
    {x:p.x-50,y:p.y+50,type:'corpse',ztype:'brute',nm:'暴君遗体',hint:'低阶武器 / 头盔 / 医疗品',loot:[{id:'helmet',qty:1}],canLoot:true,searched:false,prog:0},
    {x:p.x+50,y:p.y+50,type:'corpse',ztype:'dog',nm:'僵尸犬遗体',hint:'弹药 / 废料 / 小件补给',loot:[],canLoot:false,searched:false,prog:0},
    {x:p.x+150,y:p.y+50,type:'corpse',ztype:'runner',nm:'跑步丧尸遗体',hint:'弹药 / 废料 / 小件补给',loot:[{id:'ammo9',qty:5}],canLoot:true,searched:true,prog:0}
  );
  for(var i=0;i<8;i++) GAME.render();
  return JSON.stringify({corpses:r.corpses.length, screen:GAME.getScreen()});
})()`);
console.log('setup', setup);
await sleep(400);
await shoot("corpse_scene.png");

/* HUD 提示：站到可搜尸体旁 */
const tip = await evalJS(`(function(){
  var r=GAME.raid,p=r.p, c=r.corpses[0];
  p.x=c.x; p.y=c.y-25;
  GAME.cam.x=p.x; GAME.cam.y=p.y;
  GAME.updateInteract(1/60);
  return r.tip || '';
})()`);
ok('HUD 提示含遗体名与产出预告', tip.indexOf('行尸遗体') >= 0 && tip.indexOf('食物 / 弹药 / 布料') >= 0, tip);
await sleep(200);
await shoot("corpse_tip.png");

/* 按住 E 1.4 秒：进度推进后才打开面板 */
const progress = await evalJS(`(function(){
  var r=GAME.raid, c=r.corpses[1], p=r.p;
  p.x=c.x; p.y=c.y-25; GAME.cam.x=p.x; GAME.cam.y=p.y;
  GAME.keys['e']=true;
  GAME.updateInteract(0.5);
  var mid=r.objective;
  GAME.updateInteract(1.0);
  GAME.keys['e']=false;
  return JSON.stringify({mid:mid, screen:GAME.getScreen()});
})()`);
const pr = JSON.parse(progress);
ok('按住 E 先显示进度', pr.mid.indexOf('搜刮遗体') >= 0, pr.mid);
ok('满 1.4 秒打开结算面板', pr.screen === 'lootResult', pr.screen);
await sleep(300);
await shoot("corpse_loot_panel.png");

/* 面板文案：遗体名 + 产出预告 */
const sub = await evalJS(`(function(){
  var el=document.querySelector('#screen .panel .sub');
  return el ? el.textContent : '';
})()`);
ok('结算面板显示遗体名', sub.indexOf('遗体') >= 0, sub);
ok('结算面板显示产出预告', sub.indexOf('低阶武器') >= 0, sub);

console.log("RESULT PASS=" + pass + " FAIL=" + fail);
try { ws.close(); } catch (e) { }
process.exit(fail ? 1 : 0);
