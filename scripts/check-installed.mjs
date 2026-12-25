/**
 * 用「已安装扩展」里的真实产物跑一遍：加载节假日表 + 计算当前额度。
 * 用法：node scripts/check-installed.mjs [扩展目录]
 */
import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';

/** 在扩展目录里找版本号最大的 liuhualiang.cursor-quota-<ver> 目录。 */
function findInstalledExtDir() {
  const base = path.join(process.env.USERPROFILE ?? '', '.cursor', 'extensions');
  const prefix = 'liuhualiang.cursor-quota-';
  let best = null;
  let bestVer = null;
  for (const name of fs.readdirSync(base)) {
    if (!name.startsWith(prefix)) continue;
    const ver = name.slice(prefix.length);
    if (!/^\d+\.\d+\.\d+/.test(ver)) continue;
    const key = ver.split('.').map((n) => Number.parseInt(n, 10));
    if (!bestVer || compareVer(key, bestVer) > 0) {
      bestVer = key;
      best = path.join(base, name);
    }
  }
  if (!best) throw new Error(`未找到已安装扩展：${base}/${prefix}*`);
  return best;
}

function compareVer(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const extDir = process.argv[2] ?? findInstalledExtDir();

const require = createRequire(import.meta.url);
const quota = require(path.join(extDir, 'dist', 'quota.js'));

const table = await quota.loadHolidayTable(
  ['data/calendar_2026.csv', 'data/calendar_2027.csv'],
  extDir
);

console.log('扩展目录：', extDir);
console.log('已加载文件：', table.loadedFiles.map((f) => path.basename(f)).join(', '));
console.log('休息日条数：', table.restDays.size, '补班日条数：', table.workDays.size);
console.log('覆盖年份：', [...table.years].sort().join(', '));
if (table.warnings.length > 0) {
  console.log('告警：', table.warnings.join(' | '));
}

const today = new Date();
for (const billingDay of [1, 13, 15]) {
  const r = quota.computeQuota(today, table, { billingDay, dailyPercent: 5 });
  console.log(
    `账单日 ${String(billingDay).padStart(2)} → ${quota.formatDate(r.period.start)} ~ ${quota.formatDate(
      r.period.end
    )}｜工作日 ${r.elapsedWorkdays}/${r.totalWorkdays}（剩 ${r.remainingWorkdays}）｜上限 ${r.maxPercent}%`
  );
}

const failures = [];
if (table.loadedFiles.length !== 2) {
  failures.push('节假日表未全部加载');
}
if (table.restDays.size === 0 || table.workDays.size === 0) {
  failures.push('节假日表解析为空');
}
console.log(`\n结果：${failures.length === 0 ? '通过' : '失败：' + failures.join('；')}`);
if (failures.length > 0) {
  process.exitCode = 1;
}
