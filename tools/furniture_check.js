/* 探针：家具/容器可视化改造专项验证
   ① 7 种容器类型均能生成 ② 各类型掉落符合预期类别 ③ 名称/提示文案齐全
   ④ 图标绘制函数可无异常执行（7 类 × 已搜刮/未搜刮）⑤ 搜刮面板显示产出预告 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const GAME_HTML = path.join(__dirname, '..', 'DeadExtraction.html');
const html = fs.readFileSync(GAME_HTML, 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const code = scripts.join('\n;\n');

let drawCalls = 0;
function makeCtx() {
  const noop = () => { drawCalls++; };
  const ctx = {
    canvas: { width: 1380, height: 860 },
    save: noop, restore: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
    arc: noop, rect: noop, fill: noop, stroke: noop, fillRect: noop, strokeRect: noop,
    clearRect: noop, translate: noop, rotate: noop, scale: noop, setTransform: noop,
    ellipse: noop,
    fillText: noop, strokeText: noop, drawImage: noop, clip: noop, setLineDash: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    measureText: () => ({ width: 10 }),
    createPattern: () => null, putImageData: noop, getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  return new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => (t[k] = v, true) });
}
function makeEl(tag) {
  const el = {
    tagName: (tag || 'div').toUpperCase(), style: {}, dataset: {}, children: [],
    width: 1380, height: 860, innerHTML: '', textContent: '', value: '',
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    getContext: () => makeCtx(),
    addEventListener: () => {}, removeEventListener: () => {}, appendChild(c) { this.children.push(c); return c; },
    removeChild: () => {}, insertBefore: c => c, setAttribute: () => {}, getAttribute: () => null,
    querySelector: () => makeEl('div'), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1380, height: 860, right: 1380, bottom: 860 }),
    focus: () => {}, remove: () => {}, cloneNode: () => makeEl(tag), closest: () => null,
  };
  return el;
}
const sandbox = {
  console, Math, JSON, Date, isNaN, parseInt, parseFloat, Uint8Array, Object, Array, String, Number, Boolean,
  setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
  requestAnimationFrame: () => 0, performance: { now: () => Date.now() },
  document: { getElementById: () => makeEl('div'), createElement: t => makeEl(t), addEventListener: () => {}, body: makeEl('body'), documentElement: makeEl('html') },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  location: { href: 'test', reload: () => {} },
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'game.js' });
const G = sandbox.GAME;
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

/* ① 7 类容器在 12 张地图中全部出现 */
const need = ['cabinet', 'fridge', 'toolbox', 'medbox', 'crate', 'wardrobe', 'nightstand'];
const seen = new Set();
for (let i = 0; i < 12; i++) {
  G.newGame(); G.startRaid(['suburb', 'city', 'hospital', 'military'][i % 4]);
  for (const c of G.raid.map.containers) seen.add(c.type);
}
for (const t of need) ok('地图中出现 ' + t, seen.has(t));

/* ② 掉落类别符合家具语义（大样本统计） */
const expect = {
  fridge: ['food', 'water', 'chem'],
  medbox: ['bandage', 'medkit', 'anti', 'chem', 'serum'],
  toolbox: ['scrap', 'tool', 'elec', 'wood', 'ammo12'],
  wardrobe: ['cloth', 'wood', 'scrap', 'ammo9', 'medkit'],
  nightstand: ['food', 'water', 'bandage', 'cloth', 'elec', 'chem', 'medkit', 'scrap', 'ammo9'],
  crate: ['ammo9', 'ammo12', 'ammo762', 'scrap', 'cloth', 'wood', 'fuel', 'bandage']
};
for (const [t, allowed] of Object.entries(expect)) {
  let bad = 0, total = 0;
  for (let i = 0; i < 300; i++) {
    /* 用郊区配置（无 rareChance/uncommonChance）验证纯家具掉落类别 */
    const loot = G.rollLoot ? G.rollLoot(t, G.MAPS.suburb) : null;
    if (!loot) break;
    for (const l of loot) { total++; if (!allowed.includes(l.id)) bad++; }
  }
  if (total) ok(t + ' 掉落类别符合预期', bad === 0, 'bad=' + bad + '/' + total);
  else ok(t + ' rollLoot 已导出', false, 'not exported');
}

/* ③ 名称与提示文案（通过 UI 静态源确认映射完整） */
const infoSrc = html.substring(html.indexOf('var CONTAINER_INFO'), html.indexOf('function containerName'));
for (const t of need) {
  ok(t + ' 有名称与产出提示', new RegExp('\\b' + t + '\\s*:\\s*\\{\\s*n:').test(infoSrc) && infoSrc.includes('hint:'));
}
ok('互动提示含产出预告', html.includes("'按 E 搜刮 ' + containerName(c.type, c) + ' · ' + containerHint(c.type, c)"));

/* ④ 图标绘制无异常（7 类 × 2 状态） */
G.newGame(); G.startRaid('suburb');
let drawErr = null;
try {
  for (const t of need) {
    for (const searched of [false, true]) {
      G.drawContainerIcon(makeCtx(), { x: 400, y: 300, type: t, searched: searched, prog: 0 });
    }
  }
} catch (e) { drawErr = e.message; }
ok('图标绘制无异常', drawErr === null, drawErr);
ok('图标绘制有实际绘图调用', drawCalls > 100, 'calls=' + drawCalls);

/* ⑤ 搜刮结算面板显示产出预告 */
G.newGame(); G.showScreen('hub'); G.startRaid('city');
const raid = G.raid;
const fc = { x: 1, y: 1, type: 'wardrobe', tx: 1, ty: 1, prog: 0, loot: [{ id: 'cloth', qty: 2 }] };
raid.map.containers.push(fc);
G.lootContainer(fc);
const lootHtml = G.uiHtml('lootResult');
ok('结算面板显示家具名', lootHtml.indexOf('衣柜') >= 0);
ok('结算面板显示产出预告', lootHtml.indexOf('布料 / 木材 / 杂物') >= 0);

console.log('PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
