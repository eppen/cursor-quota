import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';

const watch = process.argv.includes('--watch');
/** 发布打包：压缩 JS/CSS，关闭 sourcemap */
const minify = process.argv.includes('--minify');

/** @type {import('esbuild').BuildOptions} */
const extensionOptions = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  external: ['vscode'],
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  minify,
  sourcemap: !minify,
  sourcesContent: false,
  legalComments: minify ? 'none' : 'inline',
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions} */
const panelOptions = {
  entryPoints: ['src/panel/main.ts'],
  bundle: true,
  // 必须落在 dist/media 下：webview 的 localResourceRoots 只放行该目录
  outfile: 'dist/media/panel.js',
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify,
  sourcemap: !minify,
  sourcesContent: false,
  legalComments: minify ? 'none' : 'inline',
  logLevel: 'info',
};

/** 供 scripts/check.mjs 直接 require 的纯逻辑产物 */
/** @type {import('esbuild').BuildOptions} */
const libOptions = {
  entryPoints: ['src/quota.ts'],
  bundle: true,
  outfile: 'dist/quota.js',
  format: 'cjs',
  platform: 'node',
  target: 'node18',
  minify,
  sourcemap: false,
  legalComments: minify ? 'none' : 'inline',
  logLevel: 'info',
};

async function copyAssets() {
  const dest = path.join('dist', 'media');
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync('media', dest, { recursive: true });
  if (minify) {
    const cssPath = path.join(dest, 'panel.css');
    const css = fs.readFileSync(cssPath, 'utf8');
    const result = await esbuild.transform(css, { loader: 'css', minify: true });
    fs.writeFileSync(cssPath, result.code);
    console.log(`minified ${cssPath}`);
  }
  console.log(`copied media → ${dest}`);
}

async function buildOnce() {
  await Promise.all([
    esbuild.build(extensionOptions),
    esbuild.build(panelOptions),
    esbuild.build(libOptions),
  ]);
  await copyAssets();
  if (minify) {
    for (const mapFile of ['dist/extension.js.map', 'dist/media/panel.js.map']) {
      if (fs.existsSync(mapFile)) {
        fs.unlinkSync(mapFile);
      }
    }
  }
}

if (watch) {
  const [extCtx, panelCtx] = await Promise.all([
    esbuild.context(extensionOptions),
    esbuild.context(panelOptions),
  ]);
  await Promise.all([extCtx.watch(), panelCtx.watch()]);
  await copyAssets();
  console.log('watching…');
} else {
  await buildOnce();
}
