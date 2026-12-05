/* 阶段 9.1 探针：天气配置 / 随图 roll / 选图展示 / HUD 状态 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'DeadExtraction.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const code = scripts.join('\n;\n');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

try { new Function(code); ok('脚本语法', true); } catch (e) { ok('脚本语法', false, String(e)); }

function makeCtx() {
  const noop = () => {};
  const ctx = {
    canvas: { width: 1380, height: 860 },
    save: noop, restore: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
    arc: noop, rect: noop, fill: noop, stroke: noop, fillRect: noop, strokeRect: noop,
    clearRect: noop, translate: noop, rotate: noop, scale: noop, setTransform: noop,
    fillText: noop, strokeText: noop, drawImage: noop, clip: noop, setLineDash: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    measureText: () => ({ width: 10 }),
    createPattern: () => null, putImageData: noop, getImageData: () => ({ data: new Uint8ClampedArray(4) })
  };
  return new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => (t[k] = v, true) });
}
function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(), style: {}, dataset: {}, children: [],
    width: 1380, height: 860, innerHTML: '', textContent: '', value: '', className: '',
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    getContext: () => makeCtx(), addEventListener: () => {}, removeEventListener: () => {},
    appendChild(c) { this.children.push(c); return c; }, removeChild: () => {}, insertBefore: c => c,
    setAttribute: () => {}, getAttribute: () => null, querySelector: () => makeEl('div'),
    querySelectorAll: () => [], getBoundingClientRect: () => ({ left: 0, top: 0, width: 1380, height: 860 }),
    focus: () => {}, remove: () => {}, cloneNode: () => makeEl(tag), closest: () => null
  };
}
const sandbox = {
  console, Math, JSON, Date, isNaN, parseInt, parseFloat, Uint8Array, Object, Array, String, Number, Boolean,
  setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
  requestAnimationFrame: () => 0, performance: { now: () => Date.now() },
  document: { getElementById: () => makeEl('div'), createElement: t => makeEl(t), addEventListener: () => {}, body: makeEl('body'), documentElement: makeEl('html') },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  navigator: { userAgent: 'probe' }, location: { href: 'test', reload: () => {} }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'game.js' });
const G = sandbox.GAME;

/* 配置完整性 */
ok('WEATHER 导出四种天气', G.WEATHER && ['clear', 'rain', 'storm', 'fog'].every(k => G.WEATHER[k]));
ok('每种天气字段齐全', ['clear', 'rain', 'storm', 'fog'].every(k => {
  const w = G.WEATHER[k];
  return w && w.id === k && w.n && w.icon && typeof w.rain === 'number' && typeof w.fog === 'number' &&
    typeof w.sight === 'number' && typeof w.noise === 'number' && typeof w.lightning === 'boolean';
}));
ok('晴朗无雨无雾、雷雨有闪电', G.WEATHER.clear.rain === 0 && G.WEATHER.clear.fog === 0 && G.WEATHER.storm.lightning === true);
ok('可视半径随天气递减', G.WEATHER.fog.sight < G.WEATHER.storm.sight && G.WEATHER.storm.sight < G.WEATHER.rain.sight && G.WEATHER.rain.sight < G.WEATHER.clear.sight);

const mapIds = ['suburb', 'city', 'hospital', 'military'];
ok('四图均有天气权重', mapIds.every(id => G.MAPS[id].weather && Object.keys(G.MAPS[id].weather).length >= 3));
ok('各图权重和为 1', mapIds.every(id => {
  const w = G.MAPS[id].weather;
  return Math.abs(Object.keys(w).reduce((s, k) => s + w[k], 0) - 1) < 1e-9;
}));
ok('权重 id 全部合法', mapIds.every(id => Object.keys(G.MAPS[id].weather).every(k => !!G.WEATHER[k])));
ok('非法配置回退晴朗', G.pickWeather({ weather: { bogus: 1 } }) === 'clear' && G.pickWeather({}) === 'clear');

/* 分布：单图 2000 次 roll，抽样误差 < 4 个百分点 */
function dist(mapId, n) {
  const c = {};
  for (let i = 0; i < n; i++) { const w = G.pickWeather(G.MAPS[mapId]); c[w] = (c[w] || 0) + 1; }
  return c;
}
for (const id of mapIds) {
  const c = dist(id, 2000), w = G.MAPS[id].weather;
  const worst = Math.max(...Object.keys(w).map(k => Math.abs((c[k] || 0) / 2000 - w[k])));
  ok(id + ' 天气分布吻合权重', worst < 0.04, '最大偏差 ' + (worst * 100).toFixed(1) + '%');
}
ok('郊区晴朗占比最高', (() => { const c = dist('suburb', 2000); return c.clear > c.rain && c.clear > c.fog; })());
ok('军事雷雨占比高于郊区', (() => {
  const a = dist('military', 2000).storm, b = dist('suburb', 2000).storm;
  return a > b * 2;
})());

/* startRaid 接入 */
G.newGame();
let raidWeatherOk = true, logOk = true;
for (const id of mapIds) {
  for (let i = 0; i < 6; i++) {
    G.startRaid(id);
    const w = G.raid.weather;
    if (!w || !G.WEATHER[w]) raidWeatherOk = false;
    if (!G.raid.log.some(t => t.indexOf('天气：') === 0)) logOk = false;
  }
}
ok('startRaid 写入合法 weather', raidWeatherOk);
ok('出击日志包含天气说明', logOk);

/* 选图页 */
const mapHtml = G.uiHtml('map');
ok('选图页显示天气概率', mapHtml.indexOf('天气概率：') >= 0);
ok('选图页列出四图倾向文案', mapIds.every(id => mapHtml.indexOf(G.weatherTendency(G.MAPS[id])) >= 0));
ok('天气倾向按概率降序', G.weatherTendency(G.MAPS.suburb).indexOf('晴朗 55%') === 0);

/* HUD 源码断言 */
ok('HUD 存在天气节点', /id="hudWeather"/.test(html));
ok('HUD 天气设置文本', /wpEl\.textContent = '天气 ' \+ wcfg\.icon/.test(html));
ok('天气配色样式已加入', /#hudWeather\.storm\{color:#d3b0f0\}/.test(html) && /#hudWeather\.fog\{color:/.test(html));

/* ---- 阶段 9.2 视觉渲染 ---- */
ok('雨丝上限 160 条', G.WEATHER_DROPS === 160);
ok('非雷雨无闪电', [0, 4, 5, 8, 12].every(t => G.weatherFlashAt(t, false) === 0));
let flashHits = 0;
for (let t = 0; t < 24; t += 0.05) if (G.weatherFlashAt(t, true) > 0) flashHits++;
ok('雷雨存在短闪窗口', flashHits > 0 && flashHits < 120, flashHits + ' 帧');

G.newGame();
G.startRaid('suburb');
const vs = {};
for (const id of ['clear', 'rain', 'storm', 'fog']) {
  G.raid.weather = id;
  G.raid.time = 4.5;
  vs[id] = G.weatherVisualState();
}
ok('晴朗无雨无雾无闪电', vs.clear.rain === 0 && vs.clear.fog === 0 && vs.clear.drops === 0 && vs.clear.lightning === false);
ok('降雨绘制 160 条雨丝', vs.rain.drops === 160 && vs.rain.rain > 0);
ok('雷雨带闪电', vs.storm.lightning === true && vs.storm.drops === 160);
ok('浓雾无雨但雾最重', vs.fog.drops === 0 && vs.fog.fog > vs.rain.fog && vs.fog.fog > vs.storm.fog);
ok('视觉状态不在室内', Object.keys(vs).every(k => vs[k].indoor === false));

/* 室内：把玩家放进一栋已探明建筑的内部格 */
G.raid.weather = 'storm';
const b = G.raid.map.buildings.find(b2 => b2 && b2.w > 2 && b2.h > 2);
if (b) {
  b.visited = true;
  G.raid.p.x = (b.x + 1.5) * G.TILE;
  G.raid.p.y = (b.y + 1.5) * G.TILE;
}
const iv = G.weatherVisualState();
ok('室内判定真实生效', iv.indoor === true, JSON.stringify(iv));
ok('室内屏蔽雨丝与闪电', iv.drops === 0 && iv.lightning === false && iv.flash === 0);
ok('室内雾浓度削减到 35%', Math.abs(iv.fog - vs.storm.fog * 0.35) < 1e-9, iv.fog + ' vs ' + vs.storm.fog);

/* 源码断言：渲染挂点与顺序 */
ok('天气绘制挂在光照之后', /ctx\.setTransform\(DPR, 0, 0, DPR, 0, 0\);\s*\}\s*[\s\S]{0,80}drawWeather\(ctx, raid, W, H\)/.test(html));
ok('雨丝循环上限为配置常量', /for \(var i = 0; i < WEATHER_DROPS; i\+\+\)/.test(html));
ok('室内屏蔽写在雨绘制条件里', /w\.rain > 0 && !indoor/.test(html));
ok('闪电仅在雷雨触发', /weatherFlashAt\(t, !!w\.lightning\)/.test(html));

/* ---- 阶段 9.4 玩法挂钩：噪音被雨幕削弱、视线系数共用 ---- */
G.newGame();
G.startRaid('city'); /* noiseMul 缺省 1，隔离天气倍率 */
for (const id of ['clear', 'rain', 'storm', 'fog']) {
  G.raid.weather = id;
  ok(id + ' sightK 与配置一致', Math.abs(G.sightK(G.raid) - G.WEATHER[id].sight) < 1e-9);
}
G.raid.map.tiles.fill(0); /* 全开阔地，确保 losClear 一定通畅 */
const px = G.raid.p.x, py = G.raid.p.y;
function placed() { return [{ x: px + 450, y: py, alert: 0 }, { x: px + 550, y: py, alert: 0 }]; }
G.raid.weather = 'clear';
let zs = placed(); G.raid.zombies = zs;
G.noiseEvent(px, py, 600);
const clearAlerts = zs.filter(z => z.alert > 0).length;
G.raid.weather = 'storm';
zs = placed(); G.raid.zombies = zs;
G.noiseEvent(px, py, 600);
const stormAlerts = zs.filter(z => z.alert > 0).length;
ok('晴天 600 半径惊动两只', clearAlerts === 2, String(clearAlerts));
ok('雷雨噪音缩短到 72% 后两只都听不到', stormAlerts === 0, String(stormAlerts));
ok('噪音挂钩写在地图倍率之后', /radius \*= \(WEATHER\[raid\.weather\] \|\| WEATHER\.clear\)\.noise/.test(html));
ok('光照半径按 sightK 缩放', /var sk = sightK\(raid\), lr = 310 \* sk, fr = 350 \* sk/.test(html));
ok('丧尸视线按 sightK 缩放', /d < z\.t\.vision \* sightK\(raid\)/.test(html));

/* ---- 阶段 10：晴天薄云背景层（不遮挡玩家与丧尸） ---- */
ok('云层函数与数量已导出', typeof G.drawClouds === 'function' && G.WEATHER_CLOUDS >= 3 && G.WEATHER_CLOUDS <= 5);
ok('云层挂点在实体绘制之前', /drawClouds\(ctx, raid, ox, oy, W, H\);\s*\/\* 尸体[\s\S]{0,80}drawCorpses\(ctx, raid\);/.test(html));
ok('云层画在光照遮罩之前', html.indexOf('drawClouds(ctx, raid, ox, oy, W, H);') < html.indexOf('ctx.drawImage(lightCv, 0, 0)'));
ok('云层仅在晴天室外绘制', /raid\.weather !== 'clear' \|\| playerIndoor\(raid\)/.test(html));
const cloudBody = html.slice(html.indexOf('function drawClouds('), html.indexOf('function render()'));
ok('云层逐帧无对象分配', !/\bnew\s+[A-Z]|\bpush\s*\(|\[\s*\]/.test(cloudBody));
G.newGame(); G.startRaid('suburb');
const cloudCtx = makeCtx();
G.raid.weather = 'clear'; G.raid.time = 3;
ok('晴天室外绘制云层', G.drawClouds(cloudCtx, G.raid, 0, 0, 1380, 860) === true);
G.raid.weather = 'rain';
ok('雨天不绘制云层', G.drawClouds(cloudCtx, G.raid, 0, 0, 1380, 860) === false);
G.raid.weather = 'clear';
const ib = G.raid.map.buildings.find(b2 => b2 && b2.w > 2 && b2.h > 2);
if (ib) { ib.visited = true; G.raid.p.x = (ib.x + 1.5) * G.TILE; G.raid.p.y = (ib.y + 1.5) * G.TILE; }
ok('室内不绘制云层', G.playerIndoor(G.raid) === true && G.drawClouds(cloudCtx, G.raid, 0, 0, 1380, 860) === false);

console.log('weather_check PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
