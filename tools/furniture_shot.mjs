/* 家具图标视觉验证：在真实浏览器里把 7 种容器并排放在玩家视野内，截图目视核对辨识度。
   同时验证：靠近时 HUD 提示含「类型 + 产出预告」，搜刮后图标变暗。 */
import fs from "fs";
import http from "http";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const PORT = 9463;
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_URL = "file:///" + path.join(PROJ, "DeadExtraction.html").replace(/\\/g, "/");
const OUT = path.join(PROJ, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(os.tmpdir(), "marvis-edge", "furniture_shot-" + process.pid + "-" + Date.now());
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

/* 构造一排 7 个容器放在玩家前方空地上（直接调绘制函数叠加到场景中） */
const setup = await evalJS(`(function(){
  GAME.newGame(); GAME.showScreen('hub'); GAME.startRaid('suburb');
  var r=GAME.raid, p=r.p;
  var T=GAME.TILE;
  /* 移到一个空旷路边，让容器整齐排列在视野中央 */
  p.x = 50*T+16; p.y = 50*T+16;
  GAME.cam.x=p.x; GAME.cam.y=p.y-40;
  var types=['cabinet','fridge','toolbox','medbox','crate','wardrobe','nightstand'];
  /* 7 种容器横排放在玩家前方 2 格，间隔 48px，避免超出视口 */
  r.map.containers.length=0;
  for(var i=0;i<types.length;i++){
    r.map.containers.push({
      tx:50-3+i, ty:52,
      x:p.x + (i-3)*48, y:p.y+62,
      type:types[i], searched:false, prog:0,
      loot:[]
    });
  }
  for(var i=0;i<6;i++) GAME.render();
  return JSON.stringify({types:types.length, screen:GAME.getScreen()});
})()`);
console.log('setup', setup);
await sleep(400);
await shoot("furniture_7icons.png");

/* 提示文案：把玩家移到冰柜旁并调用互动更新 */
const tip = await evalJS(`(function(){
  var r=GAME.raid,p=r.p;
  var c=r.map.containers[1];
  p.x=c.x; p.y=c.y+8;
  GAME.updateInteract(1/60);
  return r.tip || '';
})()`);
ok('互动提示含家具名与产出预告', tip.indexOf('冰柜') >= 0 && tip.indexOf('食物 / 净水 / 化学品') >= 0, tip);
await sleep(200);
await shoot("furniture_tip.png");

/* 已搜刮状态：全部置为 searched，视觉应变暗 */
await evalJS(`(function(){
  var cs=GAME.raid.map.containers;
  for(var i=0;i<cs.length;i++) cs[i].searched=true;
  GAME.cam.x=GAME.raid.p.x; GAME.cam.y=GAME.raid.p.y;
  for(var i=0;i<6;i++) GAME.render();
  return 'ok';
})()`);
await sleep(300);
await shoot("furniture_searched.png");

console.log("RESULT PASS=" + pass + " FAIL=" + fail);
try { ws.close(); } catch (e) { }
process.exit(fail ? 1 : 0);
