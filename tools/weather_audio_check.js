/* 阶段 9.3 探针：天气环境音层（解锁前意图缓存 / 层切换不重建 BGM / 室内衰减 / 雷声定时器） */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'DeadExtraction.html'), 'utf8');
const code = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('PASS ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}
try { new Function(code); ok('脚本语法', true); } catch (e) { ok('脚本语法', false, String(e)); }

const st = { ctx: 0, gains: 0, buffers: 0, sources: 0, filters: 0, started: 0, stopped: 0, disconnected: 0, timers: new Set(), tid: 0 };
function param() {
  return { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} };
}
function base(extra) { return Object.assign({ connect() {}, disconnect() { st.disconnected++; } }, extra); }
function FakeAC() {
  st.ctx++;
  this.state = 'running'; this.currentTime = 0; this.sampleRate = 44100; this.destination = {};
  this.resume = () => Promise.resolve();
  this.createGain = () => { st.gains++; return base({ gain: param() }); };
  this.createBuffer = (ch, len, sr) => { st.buffers++; return { getChannelData: () => new Float32Array(len), length: len, numberOfChannels: ch, sampleRate: sr }; };
  this.createBufferSource = () => { st.sources++; return base({ buffer: null, loop: false, start() { st.started++; }, stop() { st.stopped++; } }); };
  this.createBiquadFilter = () => { st.filters++; return base({ type: '', frequency: param(), Q: param() }); };
  this.createOscillator = () => base({ type: '', frequency: param(), start() {}, stop() {}, onended: null });
  this.createDynamicsCompressor = () => base({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
}
const noop = () => {};
function makeCtx2() {
  const c = {
    canvas: { width: 1380, height: 860 }, save: noop, restore: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, rect: noop, fill: noop, stroke: noop, fillRect: noop, strokeRect: noop,
    clearRect: noop, translate: noop, rotate: noop, scale: noop, setTransform: noop, fillText: noop, strokeText: noop,
    drawImage: noop, clip: noop, setLineDash: noop,
    createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }),
    measureText: () => ({ width: 10 }), createPattern: () => null, putImageData: noop,
    getImageData: () => ({ data: new Uint8ClampedArray(4) })
  };
  return new Proxy(c, { get: (t, k) => (k in t ? t[k] : noop), set: (t, k, v) => (t[k] = v, true) });
}
function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(), style: {}, dataset: {}, children: [], width: 1380, height: 860,
    innerHTML: '', textContent: '', value: '', className: '',
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    getContext: () => makeCtx2(), addEventListener: noop, removeEventListener: noop,
    appendChild(c) { this.children.push(c); return c; }, removeChild: noop, insertBefore: c => c,
    setAttribute: noop, getAttribute: () => null, querySelector: () => makeEl('div'), querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1380, height: 860 }),
    focus: noop, remove: noop, cloneNode: () => makeEl(tag), closest: () => null
  };
}
const sandbox = {
  console, Math, JSON, Date, isNaN, parseInt, parseFloat, Uint8Array, Float32Array, Object, Array, String, Number, Boolean,
  setInterval: () => 0, clearInterval: noop,
  setTimeout: (fn, ms) => { const id = ++st.tid; st.timers.add(id); return id; },
  clearTimeout: id => { st.timers.delete(id); },
  requestAnimationFrame: () => 0, performance: { now: () => Date.now() },
  document: { getElementById: () => makeEl('div'), createElement: t => makeEl(t), addEventListener: noop, body: makeEl('body'), documentElement: makeEl('html') },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  navigator: { userAgent: 'probe' }, location: { href: 'test', reload: noop },
  AudioContext: FakeAC
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'game.js' });
const G = sandbox.GAME;

/* 解锁前：只记录意图，不创建音频上下文 */
ok('初始天气层未激活', G.sfxWeatherState().active === false && G.sfxWeatherState().id === null);
ok('未解锁时设置天气只缓存意图', G.sfxSetWeather('rain', false) === false && G.sfxWeatherState().want === 'rain');
ok('未解锁未创建 AudioContext', st.ctx === 0, 'ctx=' + st.ctx);

/* 真实手势解锁后意图自动落地 */
ok('解锁成功', G.sfxUnlock() === true);
ok('解锁后创建唯一 AudioContext', st.ctx === 1, 'ctx=' + st.ctx);
let ws = G.sfxWeatherState();
ok('缓存意图自动播放', ws.active === true && ws.id === 'rain' && ws.want === null, JSON.stringify(ws));
const sourcesAfterUnlock = st.sources; /* BGM 阴风 + 天气层各 1 个循环源 */
ok('雨声循环源已启动', st.started === sourcesAfterUnlock && sourcesAfterUnlock === 2, JSON.stringify(st));

/* 同状态幂等：不会重复建层 */
G.sfxSetWeather('rain', false);
ok('同天气重复调用不重建', st.sources === sourcesAfterUnlock && G.sfxWeatherState().id === 'rain', 'sources=' + st.sources);

/* BGM 启动后切天气：AudioContext 不重建 */
G.sfx.bgm(true, 'raid');
const bgmCtx = st.ctx;
G.sfxSetWeather('storm', false);
ws = G.sfxWeatherState();
ok('切雷雨不重建 AudioContext', st.ctx === bgmCtx, st.ctx + ' vs ' + bgmCtx);
ok('雷雨有雷声定时器', ws.id === 'storm' && ws.thunder === true && ws.active === true, JSON.stringify(ws));
ok('切层启动新循环源', st.sources === sourcesAfterUnlock + 1 && st.started === sourcesAfterUnlock + 1, 'sources=' + st.sources);

/* 雾：无雷、音量更低 */
G.sfxSetWeather('fog', false);
ws = G.sfxWeatherState();
ok('浓雾无雷声', ws.id === 'fog' && ws.thunder === false && ws.volume < 0.05, JSON.stringify(ws));

/* 室内雷雨：音量 35% 且不打雷 */
G.sfxSetWeather('storm', true);
ws = G.sfxWeatherState();
ok('室内雷雨音量 35%', Math.abs(ws.volume - 0.085 * 0.35) < 1e-9, String(ws.volume));
ok('室内不打雷', ws.thunder === false && ws.indoor === true, JSON.stringify(ws));

/* 晴朗：停层 */
const beforeStop = st.stopped;
G.sfxSetWeather('clear');
ws = G.sfxWeatherState();
ok('晴朗停止天气层', ws.active === false && ws.id === null && st.stopped > beforeStop, JSON.stringify(ws));

/* 局内联动：updateHud 自动同步天气层；离开突袭自动停 */
G.newGame();
G.startRaid('suburb');
G.raid.weather = 'rain';
G.step(0.2);
ok('updateHud 同步天气音层', G.sfxWeatherState().id === 'rain' && G.sfxWeatherState().active === true, JSON.stringify(G.sfxWeatherState()));
G.showScreen('lootResult');
ok('搜刮弹窗不中断天气层', G.sfxWeatherState().active === true);
G.showScreen('hub');
ok('离开突袭自动停天气层', G.sfxWeatherState().active === false && G.sfxWeatherState().id === null);

/* 源码断言：没有重建 BGM 的路径 */
ok('天气层挂在 gBgm 而非重建 BGM', /g\.connect\(gBgm\)/.test(html) && /wxNodes = \{ src: src, filter: flt, gain: g, vol: vol \}/.test(html));
ok('同天气幂等判断存在', /wxId === id && wxIndoor === indoor && wxNodes/.test(html));
ok('解锁后回放缓存天气', /if \(ok && wxWant\)/.test(html));
ok('updateHud 调用 SFX.weather', /SFX\.weather\(raid\.weather \|\| 'clear', playerIndoor\(raid\)\)/.test(html));
ok('离开局内调用 stopWeather', /SFX\.stopWeather\(\);/.test(html));

console.log('weather_audio_check PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
