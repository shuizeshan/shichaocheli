/* PZ 装备可视化真实浏览器验证：HUD 耐久条随受击下降、装备页显示护甲值、尸体问号可见 */
import fs from "fs";
import http from "http";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const PORT = 9467;
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_URL = "file:///" + path.join(PROJ, "DeadExtraction.html").replace(/\\/g, "/");
const OUT = path.join(PROJ, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(os.tmpdir(), "marvis-edge", "pz_shot-" + process.pid + "-" + Date.now());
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

/* 给仓库塞衣物 → 穿上 → 出击 */
const setup = await evalJS(`(function(){
  GAME.newGame();
  var b=GAME.G.base;
  b.stash.hoodie=1; b.stash.pants=1; b.stash.boots=1; b.stash.vest=1;
  GAME.handleAction('equip','clothes:hoodie');
  GAME.handleAction('equip','pants:pants');
  GAME.handleAction('equip','shoes:boots');
  GAME.handleAction('equip','armor:vest');
  GAME.startRaid('suburb');
  return JSON.stringify({clothes:GAME.raid.p.clothes, pants:GAME.raid.p.pants,
    shoes:GAME.raid.p.shoes, armor:GAME.raid.p.armor});
})()`);
console.log('setup', setup);
await sleep(600);
const gearBefore = await evalJS(`document.getElementById('tGear') ? document.getElementById('tGear').textContent : 'NO_EL'`);
ok('HUD 装备耐久初始 100', gearBefore === '100', gearBefore);
await shoot("pz_hud_full.png");

/* 受击两次，观察耐久下降 */
await evalJS(`(function(){ var p=GAME.raid.p; p.hurtCd=0; GAME.hurtPlayer(50,0,null); p.hurtCd=0; GAME.hurtPlayer(50,0,null); return 1; })()`);
await sleep(600);
const after = await evalJS(`(function(){
  var t=document.getElementById('tGear'), bar=document.getElementById('vGear');
  return JSON.stringify({txt:t?t.textContent:'NO_EL', w:bar?bar.style.width:'NO_EL',
    dur:JSON.stringify(GAME.raid.p.gearDur), hp:Math.round(GAME.raid.p.hp)});
})()`);
const a = JSON.parse(after);
ok('HUD 耐久随受击下降', parseInt(a.txt,10) < 100, after);
ok('护甲确实减伤', a.hp > 0, 'hp='+a.hp);
await shoot("pz_hud_worn.png");

/* 装备页显示护甲值 */
await evalJS(`(function(){ GAME.showScreen('loadout'); return 1; })()`);
await sleep(400);
const eqText = await evalJS(`document.getElementById('screen') ? document.getElementById('screen').textContent : ''`);
ok('装备页显示 +6% 连帽衫护甲值', eqText.indexOf('+6%') >= 0);
ok('装备页显示 +4% 工装裤护甲值', eqText.indexOf('+4%') >= 0);
ok('装备页说明耐久规则', eqText.indexOf('耐久归零后不再减伤') >= 0);
await shoot("pz_loadout.png");

/* 尸体问号：100% 掉落后每具都有标记 */
await evalJS(`(function(){
  GAME.startRaid('suburb');
  var r=GAME.raid,p=r.p,T=GAME.TILE;
  p.x=50*T+16; p.y=50*T+16; GAME.cam.x=p.x; GAME.cam.y=p.y;
  r.map.containers.length=0;
  r.corpses.length=0;
  for(var i=0;i<3;i++) r.corpses.push({
    x:p.x-80+i*80, y:p.y+50, type:'corpse', ztype:i===2?'brute':'walker',
    nm:i===2?'暴君遗体':'行尸遗体', hint:i===2?'武器 / 头盔 / 护具':'衣物 / 鞋帽',
    loot:[{id:i===2?'pistol':'hoodie',qty:1}], canLoot:true, searched:false, prog:0
  });
  for(var j=0;j<6;j++) GAME.render();
  return 1;
})()`);
await sleep(400);
await shoot("pz_corpse_mark.png");

console.log("RESULT PASS=" + pass + " FAIL=" + fail);
try { ws.close(); } catch (e) { }
process.exit(fail ? 1 : 0);
