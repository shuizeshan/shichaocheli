/* 探针：PZ 衣物装备槽全链路验证
   ① 物品定义 ② 老存档兼容 ③ 装备界面与切换 ④ 出击携带
   ⑤ 减伤叠加与耐久损耗 ⑥ 死亡损耗 ⑦ 掉落池物品均可穿戴 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'DeadExtraction.html'), 'utf8');
const code = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');
const noop = () => {};
function makeCtx() {
  const c = { canvas:{width:1380,height:860}, measureText:()=>({width:10}),
    createLinearGradient:()=>({addColorStop:noop}), createRadialGradient:()=>({addColorStop:noop}),
    getImageData:()=>({data:new Uint8ClampedArray(4)}) };
  return new Proxy(c, { get:(t,k)=> k in t ? t[k] : noop, set:(t,k,v)=>(t[k]=v,true) });
}
function makeEl() {
  return new Proxy({ style:{}, dataset:{}, classList:{add:noop,remove:noop,toggle:noop,contains:()=>false},
    width:1380, height:860, innerHTML:'', textContent:'', getContext:()=>makeCtx(),
    addEventListener:noop, getBoundingClientRect:()=>({left:0,top:0,width:1380,height:860,right:1380,bottom:860}),
    querySelector:()=>makeEl(), querySelectorAll:()=>[] },
    { get:(t,k)=> k in t ? t[k] : noop, set:(t,k,v)=>(t[k]=v,true) });
}
const sb = { console, Math, JSON, Date, isNaN, parseInt, parseFloat, Uint8Array, Object, Array, String, Number, Boolean,
  setInterval:()=>0, clearInterval:noop, setTimeout:()=>0, clearTimeout:noop, requestAnimationFrame:()=>0,
  performance:{now:()=>Date.now()},
  document:{getElementById:()=>makeEl(), createElement:()=>makeEl(), addEventListener:noop, body:makeEl(), documentElement:makeEl()},
  localStorage:{getItem:()=>null,setItem:noop,removeItem:noop}, location:{href:'test',reload:noop} };
sb.window = sb; vm.createContext(sb); vm.runInContext(code, sb);
const G = sb.GAME;
let pass=0, fail=0;
function ok(n,c,x){ if(c){pass++;console.log('PASS '+n);} else {fail++;console.log('FAIL '+n+(x?' :: '+x:''));} }

/* ① 物品定义 */
const gearDefs = {
  cap: ['armor',3], hoodie: ['clothes',6], jacket: ['clothes',8],
  pants: ['pants',4], shoes: ['shoes',2], boots: ['shoes',4]
};
for (const [id,[slot,ar]] of Object.entries(gearDefs)) {
  const it = G.ITEMS[id];
  ok('物品 '+id+' 定义完整', !!it && it.t==='gear' && it.slot===slot && it.armor===ar && it.w>0 && it.w<1.5);
}

/* ② 新档 / 老存档兼容 */
G.newGame();
for (const s of ['gun','melee','armor','clothes','pants','shoes'])
  ok('newBase.loadout 含 '+s, s in G.base.loadout);
ok('老存档补齐衣物槽', html.indexOf('for (sk in d.loadout) if (b.loadout[sk] === undefined) b.loadout[sk] = d.loadout[sk]')>=0);
ok('损坏存档 loadout 自愈', html.indexOf("if (!b.loadout || typeof b.loadout !== 'object' || Array.isArray(b.loadout)) b.loadout = d.loadout;")>=0);

/* ③ 装备界面与切换 */
const uiHtml = html;
ok('装备页含 4 个衣物分区', ['上衣','裤子','鞋子','护甲 / 头部'].every(s=>uiHtml.indexOf(s)>=0));
ok('装备页渲染衣物槽', html.indexOf("eqRow('clothes', cloths, b.loadout.clothes)")>=0 &&
  html.indexOf("eqRow('pants', pantsL, b.loadout.pants)")>=0 &&
  html.indexOf("eqRow('shoes', shoesL, b.loadout.shoes)")>=0);
G.G.base.stash.hoodie = 1;
G.handleAction('equip','clothes:hoodie');
ok('切换上衣槽生效', G.base.loadout.clothes==='hoodie');
G.handleAction('equip','clothes:hoodie');
ok('再次点击卸下', G.base.loadout.clothes===null);
G.handleAction('equip','clothes:hoodie');

/* ④ 出击携带与仓库缺失自动卸下 */
G.G.base.stash.pants = 1; G.G.base.stash.boots = 1;
G.G.base.loadout.pants = 'pants'; G.G.base.loadout.shoes = 'boots';
G.startRaid('suburb');
let p = G.raid.p;
ok('出击携带三件衣物', p.clothes==='hoodie' && p.pants==='pants' && p.shoes==='boots',
  [p.clothes,p.pants,p.shoes].join(','));
ok('衣物耐久初始化 100', p.gearDur && p.gearDur.clothes===100 && p.gearDur.pants===100 && p.gearDur.shoes===100,
  JSON.stringify(p.gearDur));
G.newGame(); G.startRaid('suburb');
ok('仓库无该物品自动卸下', G.raid.p.clothes===null && G.raid.p.pants===null);

/* ⑤ 减伤叠加与耐久损耗 */
function hit(gear) {
  G.newGame(); G.startRaid('suburb');
  const pp = G.raid.p; pp.hurtCd = 0;
  if (gear) {
    pp.clothes='jacket'; pp.pants='pants'; pp.shoes='boots'; pp.armor='vest';
    pp.armorDur=100; pp.gearDur={clothes:100,pants:100,shoes:100};
  }
  const before = pp.hp;
  G.hurtPlayer(50, 0, null);
  return { lost: before-pp.hp, dur: pp.gearDur ? JSON.stringify(pp.gearDur) : null };
}
const naked = hit(false), armored = hit(true);
ok('全装备减伤明显', armored.lost < naked.lost*0.6,
  '裸='+naked.lost.toFixed(1)+' 全装='+armored.lost.toFixed(1));
ok('受击后衣物耐久下降', armored.dur && armored.dur.indexOf('"clothes":85')>=0, armored.dur);
ok('减伤封顶 70%', html.indexOf('red = Math.min(70, red)')>=0);

/* ⑥ 死亡损耗（stub 随机数确保命中 20% 分支） */
G.newGame(); G.startRaid('suburb');
p = G.raid.p;
p.clothes='hoodie'; p.pants='pants';
G.G.base.stash.hoodie=1; G.G.base.stash.pants=1;
const rand0 = Math.random; Math.random = () => 0.05;
try { G.endRaid(false); } finally { Math.random = rand0; }
ok('死亡衣物进损坏列表', (G.base.damaged.hoodie||0)>0 && (G.base.damaged.pants||0)>0,
  JSON.stringify(G.base.damaged));
ok('耐久字段不写入存档', G.base.gearDur===undefined && G.base.dur===undefined);

/* ⑦ 掉落池物品全部可穿戴 */
let bad = 0, ids = new Set();
for (const t of ['walker','runner','brute']) {
  for (let i=0;i<2000;i++) for (const l of G.rollZombieLoot(t)) {
    ids.add(l.id);
    const it = G.ITEMS[l.id];
    if (!it || ['gear','weapon','armor'].indexOf(it.t)<0) bad++;
    if (it && it.t==='gear' && !(it.slot in {armor:1,clothes:1,pants:1,shoes:1})) bad++;
  }
}
ok('掉落池物品均可穿戴', bad===0, 'bad='+bad+' 种类='+[...ids].join(','));

/* ⑧ 护甲效果/损耗值对玩家可见 */
ok('HUD 有装备耐久条', html.indexOf('id="vGear"')>=0 && html.indexOf('id="tGear"')>=0);
ok('HUD 更新最低耐久', html.indexOf("setBar('vGear', 'tGear'")>=0);
ok('装备按钮显示护甲值', html.indexOf("ITEMS[id].n + (ITEMS[id].armor ? ' +' + ITEMS[id].armor + '%'")>=0);
ok('装备页说明叠加与耐久', html.indexOf('减伤叠加')>=0 && html.indexOf('耐久归零后不再减伤')>=0);

console.log('PASS='+pass+' FAIL='+fail);
process.exit(fail?1:0);
