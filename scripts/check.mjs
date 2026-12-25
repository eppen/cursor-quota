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

console.log('\n大小周上班周六（CSV 标「班」的周六算工作日）');
eq(q.isWorkday(d('2026-03-14'), table), true, '2026-03-14 大小周周六上班');
eq(q.isWorkday(d('2026-12-19'), table), true, '2026-12-19 大小周周六上班');
eq(q.isWorkday(d('2026-12-05'), table), true, '2026-12-05 大小周周六上班');
eq(q.isWorkday(d('2026-03-21'), table), false, '2026-03-21 非大小周周六仍休息');
eq(q.isWorkday(d('2026-10-03'), table), false, '2026-10-03 国庆假期内的周六仍休息');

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

console.log('\n额度计算（固定模式）');
const FIXED = { mode: 'fixed' };
const r1 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r1.totalWorkdays, 24, '总工作日 24');
eq(r1.elapsedWorkdays, 7, '已过工作日 7（含今天）');
eq(r1.remainingWorkdays, 17, '剩余工作日 17');
eq(r1.maxPercent, 35, '最多可消耗 35%');
eq(r1.isOverBudget, false, '未超预算');
eq(r1.todayAllowance, 5, '今天可消耗 5%');
eq(r1.mode, 'fixed', 'mode=fixed');
eq(r1.dailyPercent, 5, '固定模式使用配置值 5%');
eq(r1.autoDailyPercent, 4.17, '同时给出自动值 100/24=4.17%');

const r2 = q.computeQuota(d('2026-03-10'), table, { billingDay: 15, dailyPercent: 5, ...FIXED });
eq(r2.totalWorkdays, 16, '账单日 15：总工作日 16');
eq(r2.elapsedWorkdays, 12, '账单日 15：已过 12');
eq(r2.maxPercent, 60, '账单日 15：最多 60%');

const r3 = q.computeQuota(d('2026-03-01'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r3.maxPercent, 0, '账单日当天是周日：上限 0%');
eq(r3.remainingWorkdays, 24, '账单日当天是周日：剩余 24');

const r4 = q.computeQuota(d('2026-03-10'), table, {
  billingDay: 1,
  dailyPercent: 5,
  countToday: false,
  ...FIXED,
});
eq(r4.elapsedWorkdays, 6, 'countToday=false：已过 6');
eq(r4.maxPercent, 30, 'countToday=false：最多 30%');
eq(r4.todayAllowance, 0, 'countToday=false：今天可消耗 0%（与上限口径一致）');
eq(r4.days.find((x) => x.isToday).counted, false, 'countToday=false：今天未计入');
eq(r4.days.find((x) => x.isToday).cumulativePercent, 30, 'countToday=false：今天累计仍为 30%');

const r5 = q.computeQuota(d('2026-03-07'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r5.todayIsWorkday, false, '周六不是工作日');
eq(r5.todayAllowance, 0, '周六可消耗 0%');

const r5b = q.computeQuota(d('2026-12-19'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r5b.todayIsWorkday, true, '2026-12-19 大小周周六是工作日');
eq(r5b.todayAllowance, 5, '大小周周六今天可消耗 5%');
eq(r5b.days.find((x) => x.isToday).counted, true, 'countToday=true：今天（大小周周六）已计入');
eq(r5b.days.find((x) => x.isToday).cumulativePercent, r5b.rawPercent, '今天累计等于当前上限');

const r5c = q.computeQuota(d('2026-12-19'), table, {
  billingDay: 1,
  dailyPercent: 5,
  countToday: false,
  ...FIXED,
});
eq(r5c.todayAllowance, 0, '大小周周六 + countToday=false：今天可消耗 0%');
eq(r5c.rawPercent, r5b.rawPercent - 5, '大小周周六 + countToday=false：上限少一天');

const r6 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 10, ...FIXED });
eq(r6.maxPercent, 70, '每日 10%：已过 7 天 → 70%');

const r7 = q.computeQuota(d('2026-03-31'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r7.rawPercent, 120, '月末累计 120%');
eq(r7.maxPercent, 100, '上限截断到 100%');
eq(r7.isOverBudget, true, '标记超预算');

const r8 = q.computeQuota(d('2028-03-10'), table, { billingDay: 1, dailyPercent: 5, ...FIXED });
eq(r8.uncoveredYears, [2028], '2028 未覆盖');
eq(r8.coverageComplete, false, 'coverageComplete=false');

console.log('\n额度计算（自动模式：100% ÷ 周期工作日数）');
const a1 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5 });
eq(a1.mode, 'auto', '不传 mode 默认 auto');
eq(a1.totalWorkdays, 24, '自动：总工作日 24');
eq(a1.dailyPercent, 4.17, '自动：每工作日 100/24 = 4.17%');
eq(a1.autoDailyPercent, 4.17, '自动：autoDailyPercent 同步');
eq(a1.elapsedWorkdays, 7, '自动：已过 7');
eq(a1.maxPercent, 29.17, '自动：最多 7×100/24 = 29.17%');
eq(a1.todayAllowance, 4.17, '自动：今天可消耗 4.17%');
eq(a1.isOverBudget, false, '自动：未超预算');

const a2 = q.computeQuota(d('2026-03-31'), table, { billingDay: 1, dailyPercent: 5 });
eq(a2.elapsedWorkdays, 24, '自动：月末已过 24 个工作日');
eq(a2.rawPercent, 100, '自动：周期末正好 100%（累加用精确值，不累积取整误差）');
eq(a2.maxPercent, 100, '自动：上限截断到 100%');
eq(a2.isOverBudget, false, '自动：周期末不算超预算');

const a3 = q.computeQuota(d('2026-03-10'), table, { billingDay: 15, dailyPercent: 5 });
eq(a3.totalWorkdays, 16, '自动（账单日 15）：总工作日 16');
eq(a3.dailyPercent, 6.25, '自动（账单日 15）：100/16 = 6.25%');
eq(a3.maxPercent, 75, '自动（账单日 15）：已过 12 → 75%');

const a4 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5, mode: 'auto' });
eq(a4.dailyPercent, 4.17, '显式 mode=auto 与默认一致');

const a5 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5, mode: 'bogus' });
eq(a5.mode, 'auto', '非法 mode 回退 auto');

const a6 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 5, countToday: false });
eq(a6.elapsedWorkdays, 6, '自动 + countToday=false：已过 6');
eq(a6.maxPercent, 25, '自动 + countToday=false：6×100/24 = 25%');
eq(a6.todayAllowance, 0, '自动 + countToday=false：今天可消耗 0%');

eq(q.normalizeMode('fixed'), 'fixed', 'normalizeMode(fixed)');
eq(q.normalizeMode('auto'), 'auto', 'normalizeMode(auto)');
eq(q.normalizeMode(undefined), 'auto', 'normalizeMode(undefined) → auto');
eq(q.normalizeMode('FIXED'), 'auto', 'normalizeMode 大小写不匹配 → auto');

console.log('\n异常配置钳制');
eq(q.normalizeDailyPercent(0), 5, '每日额度 0 → 回退默认 5');
eq(q.normalizeDailyPercent(NaN), 5, '每日额度 NaN → 回退默认 5');
eq(q.normalizeDailyPercent(-3), 5, '每日额度负数 → 回退默认 5');
eq(q.normalizeDailyPercent(0.01), 0.1, '每日额度过小 → 钳到 0.1');
eq(q.normalizeDailyPercent(500), 100, '每日额度过大 → 钳到 100');
eq(q.normalizeBillingDay(0), 1, '账单日 0 → 钳到 1');
eq(q.normalizeBillingDay(99), 31, '账单日 99 → 钳到 31');
eq(q.normalizeBillingDay(NaN), 1, '账单日 NaN → 回退 1');
const r9 = q.computeQuota(d('2026-03-10'), table, { billingDay: 1, dailyPercent: 0, ...FIXED });
eq(r9.dailyPercent, 5, 'computeQuota 内部也钳制每日额度（固定模式）');

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
