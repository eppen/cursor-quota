// 自检脚本：node scripts/check.mjs（需先 npm run compile 生成 dist/quota.js）
import { createRequire } from 'module';
import * as path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const q = require(path.join(root, 'dist', 'quota.js'));

let failed = 0;
let passed = 0;

function eq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    console.log(`  ✓ ${label}`);
  } else {
    failed++;
    console.log(`  ✗ ${label}\n      期望 ${e}\n      实际 ${a}`);
  }
}

function d(s) {
  const [y, m, day] = s.split('-').map(Number);
  return new Date(y, m - 1, day);
}

const table = await q.loadHolidayTable(
  ['data/calendar_2026.csv', 'data/calendar_2027.csv'],
  root
);

console.log('节假日表加载');
eq(table.loadedFiles.length, 2, '加载 2 个 CSV');
eq([...table.years].sort(), [2026, 2027], '覆盖年份 2026/2027');
eq(table.warnings, [], '无告警');

console.log('\n工作日判定（默认周一~周五 + 表覆盖）');
eq(q.isWorkday(d('2026-01-01'), table), false, '2026-01-01 元旦休息');
eq(q.isWorkday(d('2026-01-04'), table), true, '2026-01-04 周日补班');
eq(q.isWorkday(d('2026-02-17'), table), false, '2026-02-17 春节休息（周二）');
eq(q.isWorkday(d('2026-02-28'), table), true, '2026-02-28 周六补班');
eq(q.isWorkday(d('2026-03-03'), table), true, '2026-03-03 普通周二');
eq(q.isWorkday(d('2026-03-07'), table), false, '2026-03-07 普通周六');
eq(q.isWorkday(d('2028-03-04'), table), false, '2028 无表：周六仍为休息');
eq(q.isWorkday(d('2028-03-06'), table), true, '2028 无表：周一为工作日');

console.log('\n账单周期边界');
eq(
  [q.formatDate(q.getBillingPeriod(d('2026-03-10'), 1).start), q.formatDate(q.getBillingPeriod(d('2026-03-10'), 1).end)],
  ['2026-03-01', '2026-03-31'],
  '账单日 1、今天 03-10 → 03-01~03-31'
);
eq(
  [q.formatDate(q.getBillingPeriod(d('2026-03-10'), 15).start), q.formatDate(q.getBillingPeriod(d('2026-03-10'), 15).end)],
  ['2026-02-15', '2026-03-14'],
  '账单日 15、今天 03-10 → 02-15~03-14'
);
eq(
  [q.formatDate(q.getBillingPeriod(d('2026-03-01'), 1).start), q.formatDate(q.getBillingPeriod(d('2026-03-01'), 1).end)],
  ['2026-03-01', '2026-03-31'],
  '今天正好是账单日 → 新周期从今天开始'
);
eq(
  [q.formatDate(q.getBillingPeriod(d('2026-03-10'), 31).start), q.formatDate(q.getBillingPeriod(d('2026-03-10'), 31).end)],
  ['2026-02-28', '2026-03-30'],
  '账单日 31 在 2 月钳到月末'
);
eq(
  [q.formatDate(q.getBillingPeriod(d('2026-12-20'), 15).start), q.formatDate(q.getBillingPeriod(d('2026-12-20'), 15).end)],
  ['2026-12-15', '2027-01-14'],
  '跨年周期'
);

console.log('\n工作日计数');
eq(q.countWorkdays(d('2026-03-01'), d('2026-03-31'), table), 24, '2026-03 共 24 个工作日');
eq(q.countWorkdays(d('2026-02-15'), d('2026-03-14'), table), 16, '2026-02-15~03-14 共 16 个工作日');

console.log('\n额度计算');
const r1 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5 });
eq(r1.totalWorkdays, 24, '总工作日 24');
eq(r1.elapsedWorkdays, 7, '已过工作日 7（含今天）');
eq(r1.remainingWorkdays, 17, '剩余工作日 17');
eq(r1.maxPercent, 35, '最多可消耗 35%');
eq(r1.isOverBudget, false, '未超预算');
eq(r1.todayAllowance, 5, '今天可消耗 5%');

const r2 = q.computeQuota(d('2026-03-10'), table, { billingDay: 15, dailyPercent: 5 });
eq(r2.totalWorkdays, 16, '账单日 15：总工作日 16');
eq(r2.elapsedWorkdays, 12, '账单日 15：已过 12');
eq(r2.maxPercent, 60, '账单日 15：最多 60%');

const r3 = q.computeQuota(d('2026-03-01'), table, { billingDay: 1, dailyPercent: 5 });
eq(r3.maxPercent, 0, '账单日当天是周日：上限 0%');
eq(r3.remainingWorkdays, 24, '账单日当天是周日：剩余 24');

const r4 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5, countToday: false });
eq(r4.elapsedWorkdays, 6, 'countToday=false：已过 6');
eq(r4.maxPercent, 30, 'countToday=false：最多 30%');

const r5 = q.computeQuota(d('2026-03-07'), table, { billingDay: 1, dailyPercent: 5 });
eq(r5.todayIsWorkday, false, '周六不是工作日');
eq(r5.todayAllowance, 0, '周六可消耗 0%');

const r6 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 10 });
eq(r6.maxPercent, 70, '每日 10%：已过 7 天 → 70%');

const r7 = q.computeQuota(d('2026-03-31'), table, { billingDay: 1, dailyPercent: 5 });
eq(r7.rawPercent, 120, '月末累计 120%');
eq(r7.maxPercent, 100, '上限截断到 100%');
eq(r7.isOverBudget, true, '标记超预算');

const r8 = q.computeQuota(d('2028-03-10'), table, { billingDay: 1, dailyPercent: 5 });
eq(r8.uncoveredYears, [2028], '2028 未覆盖');
eq(r8.coverageComplete, false, 'coverageComplete=false');

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
