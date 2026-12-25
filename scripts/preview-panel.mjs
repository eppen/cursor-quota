/**
 * 本地预览面板：把 src/panel/html.ts 里的模板抽出来，注入假数据，
 * 生成 .preview/panel.html 供浏览器直接打开检查渲染结果。
 * 用法：node scripts/preview-panel.mjs
 */
import * as fs from 'fs';
import * as path from 'path';

const root = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(root, 'src', 'panel', 'html.ts'), 'utf8');

const start = src.indexOf('return `');
const end = src.lastIndexOf('`;');
if (start < 0 || end < 0) {
  throw new Error('未找到 html 模板');
}
let tpl = src.slice(start + 'return `'.length, end);

tpl = tpl
  .replace(/\$\{nonce\}/g, 'preview')
  // 保留真实 CSP 语义（不加 'unsafe-inline'），只把资源源换成 file: 以便本地加载
  .replace(/\$\{webview\.cspSource\}/g, 'file:')
  .replace(/\$\{styleUri\}/g, '../dist/media/panel.css')
  .replace(/\$\{scriptUri\}/g, '../dist/media/panel.js');

// 预览用：注入假数据，替代真实扩展的 postMessage
const fake = `<script nonce="preview">
  window.acquireVsCodeApi = function () {
    return {
      postMessage: function (m) { console.log('postMessage', m); },
      getState: function () { return undefined; },
      setState: function () {},
    };
  };
  window.__PREVIEW_DATA__ = ${JSON.stringify(buildData())};
  window.addEventListener('load', function () {
    window.postMessage({ type: 'update', data: window.__PREVIEW_DATA__ }, '*');
  });
</script>`;

tpl = tpl.replace('<body>', `<body>\n${fake}`);

function buildData() {
  const days = [];
  const start = new Date(2026, 2, 13); // 账单日 13 → 2026-03-13 ~ 2026-04-12
  const today = new Date(2026, 2, 24);
  // 先按「周一~周五」数出周期工作日数，再按自动模式均分 100%
  let total = 0;
  for (let i = 0; i < 31; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const dow = d.getDay();
    if (dow >= 1 && dow <= 5) total++;
  }
  const exactDaily = 100 / total;
  const autoDaily = Math.round(exactDaily * 100) / 100;
  let cum = 0;
  for (let i = 0; i < 31; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const dow = d.getDay();
    const work = dow >= 1 && dow <= 5;
    const isToday = d.toDateString() === today.toDateString();
    const isPast = d < today;
    if (work && (isPast || isToday)) cum += exactDaily;
    days.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
      isWorkday: work,
      isPast,
      isToday,
      counted: work && (isPast || isToday),
      cumulativePercent: work ? Math.round(cum * 100) / 100 : 0,
    });
  }
  const elapsed = days.filter((d) => d.isWorkday && (d.isPast || d.isToday)).length;
  const raw = Math.round(elapsed * exactDaily * 100) / 100;
  return {
    periodStart: '2026-03-13',
    periodEnd: '2026-04-12',
    billingDay: 13,
    mode: 'auto',
    dailyPercent: autoDaily,
    autoDailyPercent: autoDaily,
    countToday: true,
    totalWorkdays: total,
    elapsedWorkdays: elapsed,
    remainingWorkdays: total - elapsed,
    maxPercent: Math.min(100, raw),
    rawPercent: raw,
    isOverBudget: raw > 100,
    todayAllowance: autoDaily,
    todayIsWorkday: true,
    todayInPeriod: true,
    days,
    warnings: [],
    uncoveredYears: [],
  };
}

const outDir = path.join(root, '.preview');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'panel.html');
fs.writeFileSync(outFile, tpl, 'utf8');
console.log(`preview → ${outFile}`);
