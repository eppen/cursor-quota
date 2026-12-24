# Cursor 额度日历（cursor-quota）

按账单日与**中国法定节假日/调休**计算 Cursor 当前账单周期的工作日，按「每个工作日 5% 额度」推算**当前最多可消耗的额度百分比**，在状态栏与侧边栏面板中展示。

## 口径

- **账单周期**：从「账单日」开始，到「下个账单日前一天」结束（闭区间）。
  - 账单日 1 → 自然月（如 2026-03-01 ~ 2026-03-31）
  - 账单日 15、今天 2026-03-10 → 2026-02-15 ~ 2026-03-14
  - 账单日超过当月天数时钳到月末（如账单日 31 在 2 月按 28/29 号算）
- **工作日**：默认周一~周五为工作日，再按节假日表覆盖（法定休息日 → 休息，周末补班日 → 工作日）。
- **额度**：`当前最多可消耗 % = 已过工作日数 × 每工作日额度 %`，上限截断到 100%；超出 100% 时状态栏与面板标红提示。
- **今天**：默认计入已过工作日（`cursorQuota.countToday` 可关闭，关闭后今天不计入，更保守）。

## 配置项

| 配置 | 默认 | 说明 |
| --- | --- | --- |
| `cursorQuota.billingDay` | `1` | 账单日（1-31），额度重置日 |
| `cursorQuota.dailyPercent` | `5` | 每个工作日可消耗的额度百分比 |
| `cursorQuota.countToday` | `true` | 是否把今天计入已过工作日 |
| `cursorQuota.holidayCsvPaths` | `data/calendar_2026.csv`、`data/calendar_2027.csv` | 节假日表路径（相对扩展目录或绝对路径） |
| `cursorQuota.statusBarAlignment` | `right` | 状态栏位置 |

## 命令

- `Cursor 额度: 打开面板` — 打开独立 Webview 面板（点击状态栏也可）
- `Cursor 额度: 刷新` — 立即重算
- `Cursor 额度: 设置账单日` — 输入框修改账单日

侧边栏「Cursor 额度」视图常驻显示：当前上限百分比、进度条、已过/总/剩余工作日、账单日与每日额度设置、周期内逐日明细日历（已过工作日绿色、未来工作日蓝色、休息日灰显、今天描边）。

## 节假日表格式

CSV 只列**异常日**（普通周一~周五不需要列）：

```csv
Subject,Start Date,All Day Event,Description,Type
休息,2026-01-01,True,,Rest
班,2026-01-04,True,十六,Work
```

- `Subject`：`休息` / `班`
- `Type`：`Rest` / `Work`
- `Start Date`：`YYYY-MM-DD`

更新方式：把新一年的 CSV 放进 `data/`，并在 `cursorQuota.holidayCsvPaths` 中追加路径。未覆盖的年份会退化为「仅周一~周五」，面板与状态栏 tooltip 会给出提示。

## 开发

```bash
npm install
npm run compile        # esbuild 打包 dist/extension.js、dist/media/panel.js、dist/quota.js
npm run compile:prod   # 同上，并压缩 JS/CSS（发布用）
npm run check          # 自检：纯逻辑（周期边界/工作日计数/额度累加）+ webview 资源路径
npm run preview        # 生成 .preview/panel.html，用浏览器直接看面板渲染
node scripts/check-installed.mjs   # 用已安装扩展的真实产物跑一遍（校验打包结果）
npm run package        # 先压缩打包，再生成 vsix
```

> ⚠️ 面板脚本必须打包到 `dist/media/` 下：webview 的 `localResourceRoots` 只放行该目录，
> 放到 `dist/` 根目录会被拦截，面板会一直停在「加载中…」。`npm run check` 会校验这一点。

按 `F5` 启动扩展开发宿主即可调试。
