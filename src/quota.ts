import {
  HolidayTable,
  dateKey,
  hasCoverage,
  isWorkday,
  loadHolidayTable,
  parseCalendarCsv,
  createEmptyTable,
} from './holidayCalendar';

export interface BillingPeriod {
  /** 周期开始日（含） */
  start: Date;
  /** 周期结束日（含），即「下个账单日前一天」 */
  end: Date;
}

export interface DayDetail {
  date: Date;
  key: string;
  isWorkday: boolean;
  isPast: boolean;
  isToday: boolean;
  /** 该日是否已计入累计额度（工作日且已过，或今天且 countToday=true） */
  counted: boolean;
  /** 该日累计可消耗额度百分比（仅工作日有意义） */
  cumulativePercent: number;
}

export interface QuotaResult {
  period: BillingPeriod;
  billingDay: number;
  /** 每日额度模式：auto = 按周期工作日数均分 100%，fixed = 用配置的固定值 */
  mode: DailyPercentMode;
  /** 实际生效的每工作日额度百分比（auto 模式下为 100 / 周期工作日数，保留 2 位小数） */
  dailyPercent: number;
  /** auto 模式下按周期工作日数算出的每工作日额度（fixed 模式下同样给出，供面板提示） */
  autoDailyPercent: number;
  /** 今天是否计入已过工作日 */
  countToday: boolean;
  /** 周期内工作日总数 */
  totalWorkdays: number;
  /** 已过工作日数（含今天，取决于 countToday） */
  elapsedWorkdays: number;
  /** 剩余工作日数 */
  remainingWorkdays: number;
  /** 当前最多可消耗额度百分比（已截断到 100） */
  maxPercent: number;
  /** 未截断的原始百分比，用于判断是否超支 */
  rawPercent: number;
  /** 是否已超出 100% 预算 */
  isOverBudget: boolean;
  /** 今天是否工作日 */
  todayIsWorkday: boolean;
  /** 今天是否在周期内 */
  todayInPeriod: boolean;
  /** 今天可消耗的额度百分比（非工作日或 countToday=false 时为 0） */
  todayAllowance: number;
  /** 周期内每一天的明细 */
  days: DayDetail[];
  /** 节假日表是否覆盖了周期内所有年份 */
  coverageComplete: boolean;
  /** 未覆盖的年份 */
  uncoveredYears: number[];
  warnings: string[];
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function clampDay(year: number, monthIndex: number, day: number): number {
  return Math.min(day, daysInMonth(year, monthIndex));
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * 计算账单周期：从「账单日」开始，到「下个账单日前一天」结束（闭区间）。
 * 与 Cursor 的额度重置语义一致：账单日当天额度重置，新周期开始。
 * 例：账单日 1 → 自然月；账单日 15、今天 03-10 → 02-15 ~ 03-14。
 * 账单日超过当月天数时钳到月末。
 */
export function getBillingPeriod(today: Date, billingDay: number): BillingPeriod {
  const day = Math.max(1, Math.floor(billingDay));
  const y = today.getFullYear();
  const m = today.getMonth();
  const todayTime = startOfDay(today).getTime();
  const thisMonthStart = new Date(y, m, clampDay(y, m, day));

  if (todayTime >= thisMonthStart.getTime()) {
    return {
      start: thisMonthStart,
      end: new Date(y, m + 1, clampDay(y, m + 1, day) - 1),
    };
  }
  return {
    start: new Date(y, m - 1, clampDay(y, m - 1, day)),
    end: new Date(y, m, clampDay(y, m, day) - 1),
  };
}

/** 统计 [start, end] 闭区间内的工作日数 */
export function countWorkdays(start: Date, end: Date, table: HolidayTable): number {
  let count = 0;
  const cur = startOfDay(start);
  const last = startOfDay(end);
  while (cur.getTime() <= last.getTime()) {
    if (isWorkday(cur, table)) {
      count++;
    }
    cur.setDate(cur.getDate() + 1);
  }
  return count;
}

export interface ComputeOptions {
  billingDay: number;
  dailyPercent: number;
  /** 每日额度模式，默认 auto（按周期工作日数自动均分 100%） */
  mode?: DailyPercentMode;
  /** 是否把今天计入已过工作日，默认 true */
  countToday?: boolean;
}

/** 每日额度模式 */
export type DailyPercentMode = 'auto' | 'fixed';

/** 归一化模式配置：只认 'fixed'，其余（含 undefined/非法值）都按 auto */
export function normalizeMode(value: unknown): DailyPercentMode {
  return value === 'fixed' ? 'fixed' : 'auto';
}

/** 保留 2 位小数，避免 100/24 这类除不尽的值在展示上抖动 */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 每日额度合法区间（与 package.json 的 minimum/maximum 一致） */
export const MIN_DAILY_PERCENT = 0.1;
export const MAX_DAILY_PERCENT = 100;

/** 钳制异常配置值：非数字/NaN 回退默认 5%，其余夹到 [0.1, 100] */
export function normalizeDailyPercent(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    return 5;
  }
  return Math.min(MAX_DAILY_PERCENT, Math.max(MIN_DAILY_PERCENT, n));
}

/** 钳制账单日：非数字回退 1，其余夹到 [1, 31] 并取整 */
export function normalizeBillingDay(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return 1;
  }
  return Math.min(31, Math.max(1, Math.floor(n)));
}

/** 核心计算：周期 + 工作日 + 额度百分比 */
export function computeQuota(
  today: Date,
  table: HolidayTable,
  options: ComputeOptions
): QuotaResult {
  const countToday = options.countToday !== false;
  const mode = normalizeMode(options.mode);
  const billingDay = normalizeBillingDay(options.billingDay);
  const period = getBillingPeriod(today, billingDay);
  const todayKey = dateKey(today);
  const todayTime = startOfDay(today).getTime();

  // 先数出周期内工作日总数：auto 模式的每日额度依赖它
  const totalWorkdays = countWorkdays(period.start, period.end, table);
  // 累加用未取整的精确值，保证周期末正好 100%（100/24 这类除不尽的值不会累积成 100.08%）
  const exactDaily = totalWorkdays > 0 ? 100 / totalWorkdays : 0;
  const autoDailyPercent = round2(exactDaily);
  const dailyPercent =
    mode === 'auto' ? autoDailyPercent : normalizeDailyPercent(options.dailyPercent);
  const step = mode === 'auto' ? exactDaily : dailyPercent;

  const days: DayDetail[] = [];
  let elapsedWorkdays = 0;
  let cumulative = 0;

  const cur = startOfDay(period.start);
  const last = startOfDay(period.end);
  while (cur.getTime() <= last.getTime()) {
    const key = dateKey(cur);
    const workday = isWorkday(cur, table);
    const isToday = key === todayKey;
    const isPast = cur.getTime() < todayTime;
    const counted = workday && (isPast || (isToday && countToday));
    if (workday) {
      if (counted) {
        elapsedWorkdays++;
        cumulative += step;
      }
    }
    days.push({
      date: new Date(cur.getTime()),
      key,
      isWorkday: workday,
      isPast,
      isToday,
      counted,
      cumulativePercent: workday ? round2(cumulative) : 0,
    });
    cur.setDate(cur.getDate() + 1);
  }

  const rawPercent = round2(elapsedWorkdays * step);
  const maxPercent = Math.min(100, rawPercent);
  const todayInPeriod = todayTime >= startOfDay(period.start).getTime() && todayTime <= last.getTime();
  const todayIsWorkday = isWorkday(today, table);

  const uncoveredYears: number[] = [];
  for (let y = period.start.getFullYear(); y <= period.end.getFullYear(); y++) {
    if (!table.years.has(y)) {
      uncoveredYears.push(y);
    }
  }

  return {
    period,
    billingDay,
    mode,
    dailyPercent,
    autoDailyPercent,
    countToday,
    totalWorkdays,
    elapsedWorkdays,
    remainingWorkdays: totalWorkdays - elapsedWorkdays,
    maxPercent,
    rawPercent,
    isOverBudget: rawPercent > 100,
    todayIsWorkday,
    todayInPeriod,
    // 关闭「计入今天」后今天不再贡献额度，这里必须同步为 0，否则文案与上限对不上
    todayAllowance: todayInPeriod && todayIsWorkday && countToday ? round2(step) : 0,
    days,
    coverageComplete: uncoveredYears.length === 0,
    uncoveredYears,
    warnings: table.warnings.slice(),
  };
}

/** 格式化日期为 YYYY-MM-DD */
export function formatDate(d: Date): string {
  return dateKey(d);
}

export {
  hasCoverage,
  isWorkday,
  dateKey,
  loadHolidayTable,
  parseCalendarCsv,
  createEmptyTable,
};
export type { HolidayTable };
