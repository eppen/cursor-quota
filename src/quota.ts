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
  /** 周期结束日（含），即账单日当天 */
  end: Date;
}

export interface DayDetail {
  date: Date;
  key: string;
  isWorkday: boolean;
  isPast: boolean;
  isToday: boolean;
  /** 该日累计可消耗额度百分比（仅工作日有意义） */
  cumulativePercent: number;
}

export interface QuotaResult {
  period: BillingPeriod;
  billingDay: number;
  dailyPercent: number;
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
  /** 今天可消耗的额度百分比（非工作日为 0） */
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
  /** 是否把今天计入已过工作日，默认 true */
  countToday?: boolean;
}

/** 核心计算：周期 + 工作日 + 额度百分比 */
export function computeQuota(
  today: Date,
  table: HolidayTable,
  options: ComputeOptions
): QuotaResult {
  const countToday = options.countToday !== false;
  const dailyPercent = options.dailyPercent;
  const period = getBillingPeriod(today, options.billingDay);
  const todayKey = dateKey(today);
  const todayTime = startOfDay(today).getTime();

  const days: DayDetail[] = [];
  let totalWorkdays = 0;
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
      totalWorkdays++;
      if (counted) {
        elapsedWorkdays++;
        cumulative += dailyPercent;
      }
    }
    days.push({
      date: new Date(cur.getTime()),
      key,
      isWorkday: workday,
      isPast,
      isToday,
      cumulativePercent: workday ? Math.round(cumulative * 100) / 100 : 0,
    });
    cur.setDate(cur.getDate() + 1);
  }

  const rawPercent = Math.round(elapsedWorkdays * dailyPercent * 100) / 100;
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
    billingDay: options.billingDay,
    dailyPercent,
    totalWorkdays,
    elapsedWorkdays,
    remainingWorkdays: totalWorkdays - elapsedWorkdays,
    maxPercent,
    rawPercent,
    isOverBudget: rawPercent > 100,
    todayIsWorkday,
    todayInPeriod,
    todayAllowance: todayInPeriod && todayIsWorkday ? dailyPercent : 0,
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
