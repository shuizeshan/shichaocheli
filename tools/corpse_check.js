/* 探针：丧尸掉落 / 可搜刮遗体专项验证
   ① 分档与掉率 ② 池子纯净（无剧情物品/高阶装备）③ 击杀生成尸体
   ④ 搜尸交互与入库 ⑤ UI 命名与绘制 ⑥ 整局保留 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const GAME_HTML = path.join(__dirname, '..', 'DeadExtraction.html');
const html = fs.readFileSync(GAME_HTML, 'utf8');
const code = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');

let drawCalls = 0;
function makeCtx() {
  const noop = () => { drawCalls++; };
  const ctx = {
    canvas: { width: 1380, height: 860 },
    save: noop, restore: noop, beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop,
    arc: noop, rect: noop, fill: noop, stroke: noop, fillRect: noop, strokeRect: noop,
    clearRect: noop, translate: noop, rotate: noop, scale: noop, setTransform: noop, ellipse: noop,
    fillText: noop, strokeText: noop, drawImage: noop, clip: noop, setLineDash: noop,
    createLinearGradient: () => ({ addColorStop: noop }),
    createRadialGradient: () => ({ addColorStop: noop }),
    measureText: () => ({ width: 10 }),
    createPattern: () => null, putImageData: noop, getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  };
  return new Proxy(ctx, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => (t[k] = v, true) });
}
function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(), style: {}, dataset: {}, children: [],
    width: 1380, height: 860, innerHTML: '', textContent: '', value: '',
    classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false },
    getContext: () => makeCtx(), addEventListener: () => {}, removeEventListener: () => {},
    appendChild(c) { this.children.push(c); return c; }, removeChild: () => {}, insertBefore: c => c,
    setAttribute: () => {}, getAttribute: () => null,
    querySelector: () => makeEl('div'), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1380, height: 860, right: 1380, bottom: 860 }),
    focus: () => {}, remove: () => {}, cloneNode: () => makeEl(tag), closest: () => null,
  };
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

/* ① 接口导出 */
for (const fn of ['rollZombieLoot', 'zombieTier', 'ZLOOT_TIER', 'nearestCorpse', 'drawCorpses', 'lootContainer', 'confirmLoot'])
  ok('导出 ' + fn, typeof G[fn] !== 'undefined');

/* ② 类型分档 */
const tierExpect = { walker: 'normal', crawler: 'normal', runner: 'fast', dog: 'fast', slow: 'elite', brute: 'elite' };
for (const [k, v] of Object.entries(tierExpect)) ok('分档 ' + k + ' → ' + v, G.zombieTier(k) === v);

/* ③ 掉率常量 */
const T = G.ZLOOT_TIER;
ok('掉率常量 12/10/30%', T.normal.p === 0.12 && T.fast.p === 0.10 && T.elite.p === 0.30);

/* ④ 大样本掉率（4000 次/档，容差 ±3.5%） */
for (const [rep, tier] of [['walker', 'normal'], ['runner', 'fast'], ['brute', 'elite']]) {
  let hit = 0; const N = 4000;
  for (let i = 0; i < N; i++) if (G.rollZombieLoot(rep).length > 0) hit++;
  const rate = hit / N;
  ok(rep + ' 掉率≈' + (T[tier].p * 100) + '%', Math.abs(rate - T[tier].p) < 0.035, '实测 ' + (rate * 100).toFixed(1) + '%');
}

/* ⑤ 池子纯净：剧情物品与高阶装备永不掉落 */
const forbidden = ['note1', 'note2', 'note3', 'note4', 'note5', 'note6', 'keycard', 'rifle', 'vest'];
let bad = [];
for (const rep of ['walker', 'runner', 'brute']) {
  for (let i = 0; i < 2500; i++) for (const l of G.rollZombieLoot(rep)) if (forbidden.includes(l.id)) bad.push(l.id);
}
ok('无剧情物品/高阶装备掉落', bad.length === 0, bad.slice(0, 3).join(','));

/* ⑥ 数量规则与单次掉落件数 */
let qtyBad = 0, multi = 0, sampled = 0;
for (let i = 0; i < 3000; i++) {
  const loot = G.rollZombieLoot(i % 3 === 0 ? 'brute' : (i % 3 === 1 ? 'runner' : 'walker'));
  if (!loot.length) continue;
  sampled++;
  if (loot.length > 1) multi++;
  for (const l of loot) {
    const it = G.ITEMS[l.id];
    if (it.t === 'ammo' && (l.qty < 3 || l.qty > 9)) qtyBad++;
    if (it.t === 'mat' && (l.qty < 1 || l.qty > 2)) qtyBad++;
    if ((it.t === 'food' || it.t === 'med') && (l.qty < 1 || l.qty > 2)) qtyBad++;
  }
}
ok('每次最多 1 件', multi === 0, 'multi=' + multi);
ok('掉落数量符合规则', qtyBad === 0, 'bad=' + qtyBad + '/' + sampled);

/* ⑦ 击杀生成尸体 */
G.newGame(); G.startRaid('suburb');
const z = G.raid.zombies[0];
z.hp = 1;
const nBefore = G.raid.corpses.length;
G.hurtZombie(z, 999, 0, 0);
ok('击杀后尸体 +1', G.raid.corpses.length === nBefore + 1);
const cp = G.raid.corpses[G.raid.corpses.length - 1];
ok('尸体字段完整', cp && cp.x !== undefined && cp.y !== undefined && cp.type === 'corpse' &&
  typeof cp.nm === 'string' && typeof cp.hint === 'string' && Array.isArray(cp.loot) &&
  typeof cp.canLoot === 'boolean' && cp.searched === false && cp.prog === 0);

/* ⑧ 无掉落尸体存在（纯装饰）与整局保留 */
let noLoot = 0;
for (let i = 0; i < 300; i++) {
  const zz = G.raid.zombies[i % G.raid.zombies.length];
  zz.hp = 1; zz.dead = false;
  G.hurtZombie(zz, 999, 0, 0);
}
noLoot = G.raid.corpses.filter(c => !c.canLoot).length;
ok('存在无掉落装饰尸体', noLoot > 0, 'count=' + noLoot);
ok('尸体整局不自动清除', !/corpses\.splice|corpses\s*=\s*\[\]/.test(html));

/* ⑨ 搜刮候选：只认可搜未搜尸体 */
G.newGame(); G.startRaid('suburb');
const p = G.raid.p;
G.raid.corpses.length = 0;
const target = { x: p.x + 10, y: p.y, type: 'corpse', ztype: 'brute', nm: '暴君遗体', hint: '低阶武器 / 头盔 / 医疗品',
  loot: [{ id: 'food', qty: 2 }], canLoot: true, searched: false, prog: 0 };
G.raid.corpses.push(target);
ok('找到附近可搜尸体', G.nearestCorpse() === target);
target.searched = true;
ok('已搜尸体不再提示', G.nearestCorpse() === null);
target.searched = false; target.canLoot = false;
ok('无掉落尸体不可搜', G.nearestCorpse() === null);
target.canLoot = true;

/* ⑩ 搜尸 → 清单 → 确认入库 */
const before = G.bagCount(p.bag, 'food');
G.lootContainer(target);
ok('搜尸生成待确认清单', G.G.pendingLoot && G.G.pendingLoot.rows.length > 0);
ok('清单物品正确', G.G.pendingLoot && G.G.pendingLoot.rows[0].id === 'food');
G.confirmLoot();
ok('确认后进背包', G.bagCount(p.bag, 'food') > before);
ok('尸体标记已搜刮', target.searched === true);

/* ⑪ UI 文案与绘制 */
ok('尸体有专用名称/提示', html.includes("corpse:") && html.includes('丧尸遗体'));
ok('提示复用容器命名函数', html.includes('containerName(cp.type, cp)') && html.includes('containerHint(cp.type, cp)'));
ok('结算页显示遗体名', html.includes('containerName(pl.c.type, pl.c)'));
let drawErr = null;
try { G.drawCorpses(makeCtx(), G.raid); } catch (e) { drawErr = e; }
ok('尸体绘制无异常且有绘图调用', !drawErr && drawCalls > 0, drawErr ? String(drawErr) : 'calls=' + drawCalls);

console.log('PASS=' + pass + ' FAIL=' + fail);
