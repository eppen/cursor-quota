import * as vscode from 'vscode';
import * as path from 'path';
import { HolidayTable, loadHolidayTable } from './holidayCalendar';
import { DailyPercentMode, QuotaResult, computeQuota, formatDate, normalizeMode } from './quota';
import { getPanelHtml } from './panel/html';

const CONFIG_SECTION = 'cursorQuota';
const VIEW_ID = 'cursorQuota.panel';

interface Settings {
  billingDay: number;
  dailyPercentMode: DailyPercentMode;
  dailyPercent: number;
  countToday: boolean;
  holidayCsvPaths: string[];
  statusBarAlignment: 'left' | 'right';
}

interface PanelData {
  periodStart: string;
  periodEnd: string;
  billingDay: number;
  mode: DailyPercentMode;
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
  days: Array<{
    key: string;
    isWorkday: boolean;
    isPast: boolean;
    isToday: boolean;
    counted: boolean;
    cumulativePercent: number;
  }>;
  warnings: string[];
  uncoveredYears: number[];
}

class QuotaController implements vscode.Disposable {
  private statusBar: vscode.StatusBarItem;
  private table: HolidayTable | undefined;
  private tableKey = '';
  private result: QuotaResult | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly views = new Set<vscode.Webview>();
  private standalonePanel: vscode.WebviewPanel | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.statusBar = vscode.window.createStatusBarItem(
      this.getSettings().statusBarAlignment === 'left'
        ? vscode.StatusBarAlignment.Left
        : vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBar.command = 'cursorQuota.openPanel';
    this.statusBar.show();

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(CONFIG_SECTION)) {
          this.rebuildStatusBar();
          void this.refresh();
        }
      }),
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused) {
          void this.refresh();
        }
      })
    );

    // 每 30 分钟重算一次，跨天/跨周期自动更新
    this.timer = setInterval(() => void this.refresh(), 30 * 60 * 1000);
  }

  private getSettings(): Settings {
    const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
    return {
      billingDay: cfg.get<number>('billingDay', 1),
      dailyPercentMode: normalizeMode(cfg.get<string>('dailyPercentMode', 'auto')),
      dailyPercent: cfg.get<number>('dailyPercent', 5),
      countToday: cfg.get<boolean>('countToday', true),
      holidayCsvPaths: cfg.get<string[]>('holidayCsvPaths', [
        'data/calendar_2026.csv',
        'data/calendar_2027.csv',
      ]),
      statusBarAlignment: cfg.get<'left' | 'right'>('statusBarAlignment', 'right'),
    };
  }

  private rebuildStatusBar(): void {
    const alignment = this.getSettings().statusBarAlignment;
    this.statusBar.dispose();
    this.statusBar = vscode.window.createStatusBarItem(
      alignment === 'left' ? vscode.StatusBarAlignment.Left : vscode.StatusBarAlignment.Right,
      100
    );
    this.statusBar.command = 'cursorQuota.openPanel';
    this.statusBar.show();
    if (this.result) {
      this.updateStatusBar(this.result);
    }
  }

  /**
   * 取节假日表。refresh 时强制重载（forceReload=true），
   * 避免 CSV 内容改了、或首次读取失败后文件补上了，仍沿用旧缓存。
   */
  private async getTable(settings: Settings, forceReload = false): Promise<HolidayTable> {
    const key = settings.holidayCsvPaths.join('|');
    if (!forceReload && this.table && this.tableKey === key) {
      return this.table;
    }
    const baseDir = this.context.extensionUri.fsPath;
    this.table = await loadHolidayTable(settings.holidayCsvPaths, baseDir);
    this.tableKey = key;
    return this.table;
  }

  async refresh(): Promise<QuotaResult | undefined> {
    const settings = this.getSettings();
    // 每次刷新都重读 CSV：大小周/调休安排可能中途调整
    const table = await this.getTable(settings, true);
    const result = computeQuota(new Date(), table, {
      billingDay: settings.billingDay,
      mode: settings.dailyPercentMode,
      dailyPercent: settings.dailyPercent,
      countToday: settings.countToday,
    });
    this.result = result;
    this.updateStatusBar(result);
    this.broadcast(result);
    return result;
  }

  private updateStatusBar(result: QuotaResult): void {
    const pct = Number.isInteger(result.maxPercent)
      ? String(result.maxPercent)
      : result.maxPercent.toFixed(1);
    this.statusBar.text = `$(graph) Cursor ${pct}%`;
    this.statusBar.color = result.isOverBudget
      ? new vscode.ThemeColor('statusBarItem.warningForeground')
      : undefined;
    this.statusBar.backgroundColor = result.isOverBudget
      ? new vscode.ThemeColor('statusBarItem.warningBackground')
      : undefined;

    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**Cursor 额度日历**\n\n`);
    md.appendMarkdown(
      `- 账单周期：${formatDate(result.period.start)} ~ ${formatDate(result.period.end)}（账单日 ${result.billingDay} 号）\n`
    );
    md.appendMarkdown(
      `- 工作日：已过 ${result.elapsedWorkdays} / 共 ${result.totalWorkdays}，剩余 ${result.remainingWorkdays}\n`
    );
    md.appendMarkdown(
      result.mode === 'auto'
        ? `- 每工作日额度：${result.dailyPercent}%（自动：100% ÷ ${result.totalWorkdays} 个工作日）\n`
        : `- 每工作日额度：${result.dailyPercent}%（固定值；自动模式为 ${result.autoDailyPercent}%）\n`
    );
    md.appendMarkdown(
      `- 今天：${result.todayInPeriod ? (result.todayIsWorkday ? '工作日' : '休息日') : '不在周期内'}，${
        result.countToday ? '已计入' : '未计入'
      }已过工作日\n`
    );
    md.appendMarkdown(`- 当前最多可消耗：**${pct}%**\n`);
    if (result.isOverBudget) {
      md.appendMarkdown(`- ⚠️ 已超出 100% 预算（累计 ${result.rawPercent}%）\n`);
    }
    if (result.uncoveredYears.length > 0) {
      md.appendMarkdown(
        `- ⚠️ 节假日表未覆盖 ${result.uncoveredYears.join('、')} 年，按「仅周一~周五」计算\n`
      );
    }
    md.appendMarkdown(`\n点击打开面板`);
    this.statusBar.tooltip = md;
  }

  private toPanelData(result: QuotaResult): PanelData {
    return {
      periodStart: formatDate(result.period.start),
      periodEnd: formatDate(result.period.end),
      billingDay: result.billingDay,
      mode: result.mode,
      dailyPercent: result.dailyPercent,
      autoDailyPercent: result.autoDailyPercent,
      countToday: result.countToday,
      totalWorkdays: result.totalWorkdays,
      elapsedWorkdays: result.elapsedWorkdays,
      remainingWorkdays: result.remainingWorkdays,
      maxPercent: result.maxPercent,
      rawPercent: result.rawPercent,
      isOverBudget: result.isOverBudget,
      todayAllowance: result.todayAllowance,
      todayIsWorkday: result.todayIsWorkday,
      todayInPeriod: result.todayInPeriod,
      days: result.days.map((d) => ({
        key: d.key,
        isWorkday: d.isWorkday,
        isPast: d.isPast,
        isToday: d.isToday,
        counted: d.counted,
        cumulativePercent: d.cumulativePercent,
      })),
      warnings: result.warnings,
      uncoveredYears: result.uncoveredYears,
    };
  }

  private broadcast(result: QuotaResult): void {
    const data = this.toPanelData(result);
    for (const view of this.views) {
      void view.postMessage({ type: 'update', data });
    }
    if (this.standalonePanel) {
      void this.standalonePanel.webview.postMessage({ type: 'update', data });
    }
  }

  registerView(webview: vscode.Webview): void {
    this.views.add(webview);
    if (this.result) {
      void webview.postMessage({ type: 'update', data: this.toPanelData(this.result) });
    } else {
      void this.refresh();
    }
  }

  unregisterView(webview: vscode.Webview): void {
    this.views.delete(webview);
  }

  async handleMessage(msg: { type?: string; value?: unknown }): Promise<void> {
    switch (msg.type) {
      case 'ready':
      case 'refresh':
        await this.refresh();
        break;
      case 'setBillingDay': {
        const v = Number(msg.value);
        if (Number.isFinite(v) && v >= 1 && v <= 31) {
          await vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .update('billingDay', Math.floor(v), vscode.ConfigurationTarget.Global);
        }
        break;
      }
      case 'setDailyPercent': {
        const v = Number(msg.value);
        if (Number.isFinite(v) && v > 0 && v <= 100) {
          await vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .update('dailyPercent', v, vscode.ConfigurationTarget.Global);
        }
        break;
      }
      case 'setDailyPercentMode': {
        const v = normalizeMode(msg.value);
        await vscode.workspace
          .getConfiguration(CONFIG_SECTION)
          .update('dailyPercentMode', v, vscode.ConfigurationTarget.Global);
        break;
      }
      case 'setCountToday': {
        const v = msg.value;
        if (typeof v === 'boolean') {
          await vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .update('countToday', v, vscode.ConfigurationTarget.Global);
        }
        break;
      }
      case 'openSettings':
        await vscode.commands.executeCommand(
          'workbench.action.openSettings',
          `@ext:liuhualiang.cursor-quota`
        );
        break;
      default:
        break;
    }
  }

  openStandalonePanel(): void {
    if (this.standalonePanel) {
      this.standalonePanel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'cursorQuota.standalone',
      'Cursor 额度日历',
      vscode.ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'media')],
      }
    );
    panel.webview.html = getPanelHtml(panel.webview, this.context.extensionUri);
    panel.webview.onDidReceiveMessage((m) => void this.handleMessage(m));
    panel.onDidDispose(() => {
      this.standalonePanel = undefined;
    });
    this.standalonePanel = panel;
    if (this.result) {
      void panel.webview.postMessage({ type: 'update', data: this.toPanelData(this.result) });
    }
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.statusBar.dispose();
    this.standalonePanel?.dispose();
  }
}

class QuotaViewProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly controller: QuotaController
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'media')],
    };
    view.webview.html = getPanelHtml(view.webview, this.context.extensionUri);
    view.webview.onDidReceiveMessage((m) => void this.controller.handleMessage(m));
    view.onDidDispose(() => this.controller.unregisterView(view.webview));
    this.controller.registerView(view.webview);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const controller = new QuotaController(context);

  context.subscriptions.push(
    controller,
    vscode.window.registerWebviewViewProvider(VIEW_ID, new QuotaViewProvider(context, controller), {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('cursorQuota.openPanel', () => {
      controller.openStandalonePanel();
    }),
    vscode.commands.registerCommand('cursorQuota.refresh', async () => {
      await controller.refresh();
      vscode.window.setStatusBarMessage('$(check) Cursor 额度已刷新', 2000);
    }),
    vscode.commands.registerCommand('cursorQuota.setBillingDay', async () => {
      const cfg = vscode.workspace.getConfiguration(CONFIG_SECTION);
      const current = cfg.get<number>('billingDay', 1);
      const input = await vscode.window.showInputBox({
        title: '设置 Cursor 账单日',
        prompt: '每月几号额度重置（1-31）。账单周期为「账单日 ~ 下个账单日前一天」。',
        value: String(current),
        validateInput: (v) => {
          const n = Number(v);
          if (!Number.isInteger(n) || n < 1 || n > 31) {
            return '请输入 1-31 之间的整数';
          }
          return undefined;
        },
      });
      if (input === undefined) {
        return;
      }
      await cfg.update('billingDay', Number(input), vscode.ConfigurationTarget.Global);
      await controller.refresh();
    })
  );

  void controller.refresh();
}

export function deactivate(): void {
  // 资源由 context.subscriptions 统一释放
}
