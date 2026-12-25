import * as fs from 'fs';
import * as path from 'path';

/**
 * 节假日/调休表。
 * CSV 只列「异常日」：法定休息日（含被调休成休息的工作日）、法定补班日，
 * 以及大小周安排里的上班周六（同样标为「班」）。
 * 普通周一~周五不在表内，因此判定规则是「默认周一~周五为工作日，再按表覆盖」。
 * 注意：普通周六默认休息，只有 CSV 标了「班」的周六才算工作日。
 */
export interface HolidayTable {
  /** 休息日（YYYY-MM-DD） */
  restDays: Set<string>;
  /** 补班日（YYYY-MM-DD），含法定调休补班与大小周上班周六 */
  workDays: Set<string>;
  /** 表里出现过的年份，用于判断覆盖范围 */
  years: Set<number>;
  /** 加载过程中的告警（文件缺失、解析失败等） */
  warnings: string[];
  /** 成功加载的文件 */
  loadedFiles: string[];
}

export function createEmptyTable(): HolidayTable {
  return {
    restDays: new Set<string>(),
    workDays: new Set<string>(),
    years: new Set<number>(),
    warnings: [],
    loadedFiles: [],
  };
}

/** 本地日期键 YYYY-MM-DD（不使用 toISOString，避免时区偏移） */
export function dateKey(date: Date): string {
  const y = date.getFullYear();
  const m = `${date.getMonth() + 1}`.padStart(2, '0');
  const d = `${date.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** 极简 CSV 解析：支持双引号包裹与转义引号 */
function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 解析一份 CSV 文本，把异常日并入 table */
export function parseCalendarCsv(text: string, table: HolidayTable, source: string): void {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let header: string[] | undefined;
  let dateIdx = 1;
  let subjectIdx = 0;
  let typeIdx = 4;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const cells = parseCsvLine(line);
    if (!header) {
      header = cells.map((c) => c.toLowerCase());
      const di = header.findIndex((c) => c === 'start date' || c === 'date');
      const si = header.findIndex((c) => c === 'subject');
      const ti = header.findIndex((c) => c === 'type');
      if (di >= 0) {
        dateIdx = di;
      }
      if (si >= 0) {
        subjectIdx = si;
      }
      if (ti >= 0) {
        typeIdx = ti;
      }
      continue;
    }

    const dateCell = cells[dateIdx] ?? '';
    const m = DATE_RE.exec(dateCell);
    if (!m) {
      continue;
    }
    const year = Number(m[1]);
    const key = dateCell;
    const subject = cells[subjectIdx] ?? '';
    const type = (cells[typeIdx] ?? '').toLowerCase();

    const isRest = type === 'rest' || subject === '休息';
    const isWork = type === 'work' || subject === '班';
    if (isRest) {
      table.restDays.add(key);
      table.workDays.delete(key);
    } else if (isWork) {
      table.workDays.add(key);
      table.restDays.delete(key);
    } else {
      table.warnings.push(`${source}: 无法识别的行「${line}」`);
      continue;
    }
    table.years.add(year);
  }

  if (!header) {
    table.warnings.push(`${source}: 文件为空`);
  }
}

/** 读取并合并多个 CSV（相对路径按 baseDir 解析） */
export async function loadHolidayTable(
  paths: string[],
  baseDir: string
): Promise<HolidayTable> {
  const table = createEmptyTable();
  for (const p of paths) {
    const abs = path.isAbsolute(p) ? p : path.join(baseDir, p);
    try {
      const text = await fs.promises.readFile(abs, 'utf8');
      parseCalendarCsv(text, table, abs);
      table.loadedFiles.push(abs);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      table.warnings.push(`读取节假日表失败：${abs}（${msg}）`);
    }
  }
  if (table.loadedFiles.length === 0) {
    table.warnings.push('未加载到任何节假日表，将退化为「仅周一~周五为工作日」。');
  }
  return table;
}

/** 该日期所在年份是否有节假日数据 */
export function hasCoverage(date: Date, table: HolidayTable): boolean {
  return table.years.has(date.getFullYear());
}

/**
 * 工作日判定：补班日（含大小周上班周六）→ 是；休息日 → 否；否则周一~周五为是。
 * 普通周六默认休息，只有 CSV 标了「班」的周六才算工作日。
 */
export function isWorkday(date: Date, table: HolidayTable): boolean {
  const key = dateKey(date);
  if (table.workDays.has(key)) {
    return true;
  }
  if (table.restDays.has(key)) {
    return false;
  }
  const dow = date.getDay();
  return dow >= 1 && dow <= 5;
}
