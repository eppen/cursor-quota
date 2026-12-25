import * as vscode from 'vscode';
import * as crypto from 'crypto';

function getNonce(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function getPanelHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = getNonce();
  const styleUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'media', 'panel.css')
  );
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, 'dist', 'media', 'panel.js')
  );

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Cursor 额度日历</title>
</head>
<body>
  <div class="section">
    <h2>当前可消耗额度</h2>
    <div class="period" id="period">加载中…</div>
    <div class="big" id="maxPercent">--<small>%</small></div>
    <div class="bar"><div class="fill" id="fill"></div><div class="mark" id="mark"></div></div>
    <div class="hint" id="allowance"></div>
    <div class="stats">
      <div class="stat"><div class="v" id="elapsed">-</div><div class="k">已过工作日</div></div>
      <div class="stat"><div class="v" id="total">-</div><div class="k">周期工作日</div></div>
      <div class="stat"><div class="v" id="remaining">-</div><div class="k">剩余工作日</div></div>
    </div>
  </div>

  <div class="section">
    <h2>设置</h2>
    <div class="row">
      <label for="billingDay">账单日（每月）</label>
      <input type="number" id="billingDay" min="1" max="31" step="1" />
      <button id="saveBillingDay">保存</button>
    </div>
    <div class="row">
      <label for="dailyPercentMode">额度模式</label>
      <select id="dailyPercentMode">
        <option value="auto">自动（100% ÷ 周期工作日数）</option>
        <option value="fixed">固定每日额度</option>
      </select>
    </div>
    <div class="row">
      <label for="dailyPercent">每工作日额度 %</label>
      <input type="number" id="dailyPercent" min="0.1" max="100" step="0.5" />
      <button id="saveDailyPercent">保存</button>
    </div>
    <div class="hint" id="dailyPercentHint"></div>
    <div class="row">
      <label for="countToday">计入今天</label>
      <input type="checkbox" id="countToday" />
      <span class="hint inline">关闭后今天不计入已过工作日，额度上限更保守</span>
    </div>
    <div class="row">
      <button class="secondary" id="refresh">刷新</button>
      <button class="secondary" id="openSettings">打开设置</button>
    </div>
  </div>

  <div class="section">
    <h2>周期明细</h2>
    <div class="calendar" id="calendar"></div>
    <div class="legend">
      <span><i class="past"></i>已计入工作日</span>
      <span><i class="future"></i>未来工作日</span>
      <span><i class="rest"></i>休息日</span>
    </div>
    <div id="warnings"></div>
  </div>

  <script nonce="${nonce}" src="${scriptUri}"></script>
  <script nonce="${nonce}">
    // 兜底：脚本加载失败或扩展未响应时给出可见提示，避免一直停在「加载中…」
    setTimeout(function () {
      var p = document.getElementById('period');
      if (p && p.textContent.indexOf('加载中') >= 0) {
        p.textContent = '未能获取数据：请执行命令「Cursor 额度: 刷新」，或查看开发者工具控制台。';
      }
    }, 3000);
  </script>
</body>
</html>`;
}
