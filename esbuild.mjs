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
  // watch 也要产出 dist/quota.js（自检用）并持续同步 media → dist/media
  const [extCtx, panelCtx, libCtx] = await Promise.all([
    esbuild.context(extensionOptions),
    esbuild.context(panelOptions),
    esbuild.context(libOptions),
  ]);
  await Promise.all([extCtx.watch(), panelCtx.watch(), libCtx.watch()]);
  await copyAssets();

  // media/ 下的 CSS 等静态资源 esbuild 不监听，单独 watch 并重新拷贝
  let copyTimer;
  const scheduleCopy = () => {
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyAssets().catch((err) => console.error('copy media failed', err));
    }, 100);
  };
  try {
    fs.watch('media', { recursive: true }, scheduleCopy);
  } catch (err) {
    console.warn('media 目录监听失败，修改 CSS 后请手动重跑 npm run compile', err);
  }
  console.log('watching…');
} else {
  await buildOnce();
}
