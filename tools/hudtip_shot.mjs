/* 搜刮进度就近显示：真实浏览器三分辨率 DOM/几何断言 + 截图 */
import fs from "fs";
import http from "http";
import { spawn } from "child_process";
import path from "path";
import os from "os";
import { fileURLToPath } from "node:url";
import { findBrowser } from "./browser.mjs";

const PORT = 9471;
const PROJ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GAME_URL = "file:///" + path.join(PROJ, "DeadExtraction.html").replace(/\\/g, "/");
const OUT = path.join(PROJ, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const PROFILE = path.join(os.tmpdir(), "marvis-edge", "hudtip-" + process.pid + "-" + Date.now());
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
const pend = new Map(); let mid = 0;
ws.addEventListener("message", e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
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
  var obj=g('hudObjective'), tip=g('hudTip'), box=g('hudTipProg'), fill=g('hudTipProgFill'),
      pct=g('hudTipProgPct'), label=g('hudTipProgLabel'), txt=g('hudTipText'), slots=g('hudSlots'),
      bottom=g('hudBottom'), log=g('hudLog');
  function R(e){var r=e.getBoundingClientRect();return {l:Math.round(r.left),t:Math.round(r.top),r:Math.round(r.right),b:Math.round(r.bottom)}}
  var tr=R(tip), br=R(box), sr=R(slots), btm=R(bottom), lg=R(log);
  function O(a,b){return !(a.b<=b.t+1 || a.t>=b.b-1 || a.r<=b.l || a.l>=b.r)}
  return JSON.stringify({
    obj:obj.textContent, objPct:/\\d+%/.test(obj.textContent),
    tipOn:tip.classList.contains('on'), boxOn:box.classList.contains('on'),
    disp:getComputedStyle(box).display, label:label.textContent, pct:pct.textContent,
    fillW:fill.style.width, tipTxt:txt.textContent,
    tip:tr, bar:br, slots:sr, bottom:btm, log:lg, vw:window.innerWidth, vh:window.innerHeight,
    tipWithin: tr.l>=0 && tr.r<=window.innerWidth+1 && tr.t>=0 && tr.b<=window.innerHeight+1,
    barWithinTip: br.l>=tr.l-1 && br.r<=tr.r+1 && br.t>=tr.t-1 && br.b<=tr.b+1,
    overlapSlots: O(tr,sr), overlapBottom: O(tr,btm), overlapLog: O(tr,lg)
  });
})()`;

for (const [w, h, tag] of [[1380, 860, "1380"], [820, 620, "820"], [390, 844, "390"]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await send("Page.navigate", { url: GAME_URL });
  await sleep(2000);
  const setup = await evalJS(`(function(){
    GAME.newGame(); GAME.startRaid('suburb');
    var r=GAME.raid, p=r.p;
    r.map.containers.length=0;
    r.map.containers.push({tx:0,ty:0,x:p.x,y:p.y,type:'cabinet',searched:false,prog:0,loot:[]});
    return 1;
  })()`);
  await sleep(260);
  const pre = JSON.parse(await evalJS(GEO));
  ok(tag + ' 未按键时操作提示正常', pre.tipTxt.indexOf('按 E 搜刮') === 0 && pre.boxOn === false, pre.tipTxt);
  await evalJS("document.dispatchEvent(new KeyboardEvent('keydown',{key:'e',bubbles:true}));1");
  await sleep(240);
  const g = JSON.parse(await evalJS(GEO));
  console.log(tag + 'x geo', JSON.stringify(g));
  ok(tag + ' 右上角无百分比', g.objPct === false, g.obj);
  ok(tag + ' 右上角保留状态文字', g.obj.indexOf('搜刮中') >= 0, g.obj);
  ok(tag + ' 底部进度条可见', g.boxOn === true && g.disp === 'flex', g.disp);
  ok(tag + ' 底部提示可见', g.tipOn === true);
  ok(tag + ' 进度文案就近显示', /^(搜刮中|搜刮遗体)$/.test(g.label) && /^\d+%$/.test(g.pct), g.label + '/' + g.pct);
  ok(tag + ' 进度条宽度与百分比一致', g.fillW === g.pct, g.fillW + ' vs ' + g.pct);
  ok(tag + ' 提示不出屏', g.tipWithin === true, JSON.stringify(g.tip));
  ok(tag + ' 进度条不出提示框', g.barWithinTip === true, JSON.stringify(g.bar) + ' in ' + JSON.stringify(g.tip));
  ok(tag + ' 不遮挡底部快捷栏', g.overlapSlots === false, JSON.stringify(g.tip) + ' vs ' + JSON.stringify(g.slots));
  ok(tag + ' 不遮挡武器弹药区', g.overlapBottom === false, JSON.stringify(g.tip) + ' vs ' + JSON.stringify(g.bottom));
  ok(tag + ' 不遮挡日志区', g.overlapLog === false, JSON.stringify(g.tip) + ' vs ' + JSON.stringify(g.log));
  await shoot('hudtip_' + tag + '.png');
  await evalJS("document.dispatchEvent(new KeyboardEvent('keyup',{key:'e',bubbles:true}));1");
}

/* 无进度时：进度条隐藏、提示消失、右上角恢复原文案 */
await send("Emulation.setDeviceMetricsOverride", { width: 1380, height: 860, deviceScaleFactor: 1, mobile: false });
await evalJS("(function(){GAME.raid.map.containers.length=0;GAME.raid.corpses.length=0;GAME.raid.p.x=-2000;GAME.raid.p.y=-2000;GAME.raid.objective='搜索物资并寻找撤离点';return 1})()");
await sleep(300);
const idle = JSON.parse(await evalJS(GEO));
console.log('idle', JSON.stringify(idle));
ok('无进度时进度条隐藏', idle.boxOn === false && idle.disp === 'none', idle.disp);
ok('无进度时提示隐藏', idle.tipOn === false);
ok('无进度时右上角恢复原文案', idle.obj.indexOf('搜索物资并寻找撤离点') >= 0 && idle.objPct === false, idle.obj);
await shoot('hudtip_idle.png');

console.log('TOTAL PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
