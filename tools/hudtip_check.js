/* 搜刮进度就近显示：源码级断言（逻辑不改，只改展示） */
const fs = require('fs');
const path = require('path');
const h = fs.readFileSync(path.join(__dirname, '..', 'DeadExtraction.html'), 'utf8');
let ok = 0, bad = 0;
function t(name, cond, extra) {
  if (cond) { ok++; console.log('PASS ' + name); }
  else { bad++; console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); }
}

/* 语法 */
try {
  const s = [...h.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');
  new Function(s);
  t('脚本语法', true);
} catch (e) { t('脚本语法', false, String(e)); }

/* DOM 结构 */
t('底部提示含文字节点', h.includes('id="hudTipText"'));
t('底部提示含进度条容器', h.includes('id="hudTipProg"'));
t('进度条含标签/填充/百分比', h.includes('id="hudTipProgLabel"') && h.includes('id="hudTipProgFill"') && h.includes('id="hudTipProgPct"'));
t('右上角渲染剥离百分比', /progInfo \? progInfo\.label \+ '…' : raid\.objective/.test(h));
t('提示文字不再整体覆盖 DOM', h.includes('tipText.textContent = raid.tip') && !/tEl2\.textContent\s*=\s*raid\.tip/.test(h));
t('进度条宽度绑定百分比', h.includes("progFill.style.width = (progInfo ? progInfo.pct : 0) + '%'"));
t('无进度时进度条隐藏', /if \(progInfo\) progBox\.classList\.add\('on'\);\s*else progBox\.classList\.remove\('on'\)/.test(h));

/* 交互逻辑未动 */
t('容器搜刮 1.4 秒计算未改', h.includes('Math.round(clamp(c.prog / 1.4, 0, 1) * 100)'));
t('遗体搜刮 1.4 秒计算未改', h.includes('Math.round(clamp(cp.prog / 1.4, 0, 1) * 100)'));
t('撤离呼叫进度计算未改', h.includes('Math.round(clamp(e.prog / EXTRACT_CALL, 0, 1) * 100)'));

/* 样式与移动端 */
t('进度条默认隐藏/开启可见', /#hudTipProg\{display:none/.test(h) && /#hudTipProg\.on\{display:flex/.test(h));
t('进度条不接收鼠标事件', /#hudTip\{[^}]*pointer-events:none/.test(h));
t('窄屏适配 <=980px', /@media \(max-width:980px\)\{[\s\S]{0,240}?#hudTip\{max-width:92vw/.test(h));
t('矮屏适配 <=560px', /@media \(min-width:981px\) and \(max-height:560px\)\{[\s\S]{0,120}?#hudTip\{bottom:74px/.test(h));

console.log('hudtip_check PASS=' + ok + ' FAIL=' + bad);
process.exit(bad ? 1 : 0);
