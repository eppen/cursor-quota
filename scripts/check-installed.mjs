/**
 * 用「已安装扩展」里的真实产物跑一遍：加载节假日表 + 计算当前额度。
 * 用法：node scripts/check-installed.mjs [扩展目录]
 */
import * as path from 'path';
import { createRequire } from 'module';

const extDir =
  process.argv[2] ??
  path.join(process.env.USERPROFILE ?? '', '.cursor', 'extensions', 'liuhualiang.cursor-quota-0.1.0');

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
