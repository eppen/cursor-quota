/**
 * 校验 webview 资源路径：模拟 vscode.Webview.asWebviewUri，
 * 确认 getPanelHtml 生成的 HTML 里引用的 css/js 都落在 localResourceRoots 允许的目录内。
 * 背景：panel.js 曾打包到 dist/panel.js，而 localResourceRoots 只放行 dist/media，
 * 导致脚本被 CSP/资源根拦截，面板永远停在「加载中…」。
 * 用法：node scripts/check-webview.mjs
 */
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import Module from 'module';

const root = path.resolve(import.meta.dirname, '..');
const MEDIA_ROOT = path.join(root, 'dist', 'media');

// 1. 把 src/panel/html.ts 打包成 cjs（vscode 保持 external，下面用 Module._load 拦截）
const built = await esbuild.build({
  entryPoints: [path.join(root, 'src', 'panel', 'html.ts')],
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  external: ['vscode'],
  logLevel: 'silent',
});
const code = built.outputFiles[0].text;

// 2. mock vscode 模块
const fakeUri = (fsPath) => ({
  fsPath,
  scheme: 'file',
  toString: () => `file:///${fsPath.replace(/\\/g, '/')}`,
});
const vscodeMock = {
  Uri: {
    joinPath: (base, ...parts) => fakeUri(path.join(base.fsPath, ...parts)),
  },
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'vscode') {
    return vscodeMock;
  }
  return origLoad.call(this, request, parent, isMain);
};

const mod = new Module('panel-html');
mod.filename = path.join(root, 'dist', 'panel-html.cjs');
mod.paths = Module._nodeModulePaths(path.join(root, 'dist'));
mod._compile(code, mod.filename);
Module._load = origLoad;

const { getPanelHtml } = mod.exports;

// 3. 模拟 webview：asWebviewUri 直接返回本地路径，便于比对
const webview = {
  cspSource: 'vscode-resource:',
  asWebviewUri: (uri) => uri.fsPath,
};
const extensionUri = fakeUri(root);
const html = getPanelHtml(webview, extensionUri);

// 4. 断言
const failures = [];
const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok, detail });
  if (!ok) {
    failures.push(`${name}${detail ? `：${detail}` : ''}`);
  }
}

const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
check('HTML 至少引用 1 个资源', refs.length >= 2, `实际 ${refs.length} 个`);

for (const ref of refs) {
  const abs = path.resolve(ref);
  const inside = abs === MEDIA_ROOT || abs.startsWith(MEDIA_ROOT + path.sep);
  check(
    `资源在 localResourceRoots(dist/media) 内：${path.relative(root, abs)}`,
    inside,
    inside ? '' : '不在 dist/media 下，webview 会拒绝加载'
  );
  check(
    `资源文件存在：${path.relative(root, abs)}`,
    fs.existsSync(abs),
    fs.existsSync(abs) ? '' : '文件不存在，请先 npm run compile'
  );
}

check('脚本引用指向 dist/media/panel.js', html.includes('dist/media/panel.js') || html.includes('dist\\media\\panel.js'));
check('样式引用指向 dist/media/panel.css', html.includes('dist/media/panel.css') || html.includes('dist\\media\\panel.css'));
check('CSP 含 nonce', /script-src 'nonce-[0-9a-f]{32}'/.test(html));
check('含加载失败兜底提示', html.includes('未能获取数据'));

console.log('webview 资源校验');
for (const c of checks) {
  console.log(`  ${c.ok ? '✓' : '✗'} ${c.name}${c.ok || !c.detail ? '' : `（${c.detail}）`}`);
}
console.log(`\n结果：${checks.length - failures.length} 通过，${failures.length} 失败`);
if (failures.length > 0) {
  process.exitCode = 1;
}
