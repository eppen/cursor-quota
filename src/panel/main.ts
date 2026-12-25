/* Cursor 额度日历 面板前端脚本（无框架，纯 DOM） */

interface DayDetail {
  key: string;
  isWorkday: boolean;
  isPast: boolean;
  isToday: boolean;
  counted: boolean;
  cumulativePercent: number;
}

interface PanelData {
  periodStart: string;
  periodEnd: string;
  billingDay: number;
  mode: 'auto' | 'fixed';
  dailyPercent: number;
  autoDailyPercent: number;
  countToday: boolean;
  totalWorkdays: number;
  elapsedWorkdays: number;
  remainingWorkdays: number;
  maxPercent: number;
  rawPercent: number;
  isOverBudget: boolean;
  todayAllowance: number;
  todayIsWorkday: boolean;
  todayInPeriod: boolean;
  days: DayDetail[];
  warnings: string[];
  uncoveredYears: number[];
}

interface VsCodeApi {
  postMessage(msg: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`missing element #${id}`);
  }
  return node as T;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** 额度百分比：最多 2 位小数（自动模式下 100/24 = 4.17 这类值需要保留精度） */
function fmtPct(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 「今天可消耗」文案：必须与 todayAllowance / 累计上限口径一致 */
function allowanceText(data: PanelData): string {
  if (!data.todayInPeriod) {
    return '今天不在当前账单周期内';
  }
  if (!data.todayIsWorkday) {
    return '今天为休息日，不消耗额度';
  }
  if (!data.countToday) {
    return `今天为工作日，但未计入已过工作日（累计上限 ${fmtPct(data.rawPercent)}%），今天不额外增加额度`;
  }
  return `今天为工作日，可消耗 ${fmtPct(data.todayAllowance)}%（累计上限 ${fmtPct(data.rawPercent)}%）`;
}

function render(data: PanelData): void {
  el('period').textContent = `账单周期 ${data.periodStart} ~ ${data.periodEnd}（账单日 ${data.billingDay} 号）`;

  const big = el('maxPercent');
  big.innerHTML = `${fmtPct(data.maxPercent)}<small>%</small>`;
  big.classList.toggle('over', data.isOverBudget);

  const fill = el('fill');
  fill.style.width = `${Math.min(100, data.maxPercent)}%`;
  fill.classList.toggle('over', data.isOverBudget);

  const mark = el('mark');
  // 减 1px 让 2px 宽的刻度在 100% 时也完整落在进度条内
  mark.style.left = `calc(${Math.min(100, data.maxPercent)}% - 1px)`;

  el('allowance').textContent = allowanceText(data);

  el('elapsed').textContent = String(data.elapsedWorkdays);
  el('total').textContent = String(data.totalWorkdays);
  el('remaining').textContent = String(data.remainingWorkdays);

  const billingInput = el<HTMLInputElement>('billingDay');
  if (document.activeElement !== billingInput) {
    billingInput.value = String(data.billingDay);
  }
  const dailyInput = el<HTMLInputElement>('dailyPercent');
  if (document.activeElement !== dailyInput) {
    dailyInput.value = String(data.dailyPercent);
  }
  const modeSelect = el<HTMLSelectElement>('dailyPercentMode');
  modeSelect.value = data.mode;
  dailyInput.disabled = data.mode === 'auto';
  el('saveDailyPercent').toggleAttribute('disabled', data.mode === 'auto');
  el('dailyPercentHint').textContent =
    data.mode === 'auto'
      ? `自动模式：100% ÷ 周期 ${data.totalWorkdays} 个工作日 = 每工作日 ${fmtPct(data.autoDailyPercent)}%，周期末正好用完 100%。`
      : `固定模式：每工作日 ${fmtPct(data.dailyPercent)}%（自动模式为 ${fmtPct(data.autoDailyPercent)}%）。`;
  const countTodayInput = el<HTMLInputElement>('countToday');
  countTodayInput.checked = data.countToday;

  renderCalendar(data.days);

  const warnBox = el('warnings');
  const msgs: string[] = [];
  if (data.isOverBudget) {
    msgs.push(`已超出 100% 预算（累计 ${fmtPct(data.rawPercent)}%），请控制消耗。`);
  }
  if (data.uncoveredYears.length > 0) {
    msgs.push(`节假日表未覆盖 ${data.uncoveredYears.join('、')} 年，该年份按「仅周一~周五」计算。`);
  }
  for (const w of data.warnings) {
    msgs.push(w);
  }
  warnBox.innerHTML = msgs.map((m) => `<div class="warn">${escapeHtml(m)}</div>`).join('');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCalendar(days: DayDetail[]): void {
  const cal = el('calendar');
  const heads = ['一', '二', '三', '四', '五', '六', '日'];
  const parts: string[] = heads.map((h) => `<div class="head">${h}</div>`);

  if (days.length > 0) {
    const first = new Date(`${days[0].key}T00:00:00`);
    const lead = (first.getDay() + 6) % 7; // 周一为 0
    for (let i = 0; i < lead; i++) {
      parts.push('<div class="cell empty"></div>');
    }
  }

  for (const d of days) {
    const cls = ['cell'];
    if (d.isWorkday) {
      cls.push('work');
      // 已计入累计额度（含 countToday=true 的今天）用「已过」色，避免今天被画成未来日
      if (d.counted) {
        cls.push('past');
      }
    } else {
      cls.push('rest');
    }
    if (d.isToday) {
      cls.push('today');
    }
    const dayNum = Number(d.key.slice(8, 10));
    const pct = d.isWorkday ? `<span class="pct">${fmtPct(d.cumulativePercent)}%</span>` : '';
    const title = d.isToday && d.isWorkday && !d.counted ? `${d.key}（今天未计入）` : d.key;
    parts.push(`<div class="${cls.join(' ')}" title="${title}">${dayNum}${pct}</div>`);
  }

  cal.innerHTML = parts.join('');
}

el('saveBillingDay').addEventListener('click', () => {
  const v = Number(el<HTMLInputElement>('billingDay').value);
  if (!Number.isFinite(v) || v < 1 || v > 31) {
    return;
  }
  vscode.postMessage({ type: 'setBillingDay', value: Math.floor(v) });
});

el('saveDailyPercent').addEventListener('click', () => {
  const v = Number(el<HTMLInputElement>('dailyPercent').value);
  if (!Number.isFinite(v) || v <= 0 || v > 100) {
    return;
  }
  vscode.postMessage({ type: 'setDailyPercent', value: v });
});

el('dailyPercentMode').addEventListener('change', (e) => {
  const v = (e.target as HTMLSelectElement).value;
  vscode.postMessage({ type: 'setDailyPercentMode', value: v === 'fixed' ? 'fixed' : 'auto' });
});

el('refresh').addEventListener('click', () => {
  vscode.postMessage({ type: 'refresh' });
});

el('countToday').addEventListener('change', (e) => {
  const checked = (e.target as HTMLInputElement).checked;
  vscode.postMessage({ type: 'setCountToday', value: checked });
});

el('openSettings').addEventListener('click', () => {
  vscode.postMessage({ type: 'openSettings' });
});

window.addEventListener('message', (event: MessageEvent) => {
  const msg = event.data as { type?: string; data?: PanelData };
  if (msg && msg.type === 'update' && msg.data) {
    render(msg.data);
  }
});

vscode.postMessage({ type: 'ready' });
